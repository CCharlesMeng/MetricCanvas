/**
 * Shared pure-JS offline CLI core bundled into `<profile-pack>/mc-tools/cli.mjs`.
 * Zero Python, zero runtime npm dependencies, zero network side effects.
 */
import './cli-network-guard';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalizeJson } from '../../packages/page/src/canonical-json';
import { lintPageTables } from '../../packages/page/src/lint/table-linter';
import { parsePage } from '../../packages/page/src/validate';
import { fileNameErrors } from '../../packages/page/src/validate/file-name';

export interface OperationResult {
  status: 'ok' | 'partial' | 'error';
  data: Record<string, unknown>;
  diagnostics: Array<Record<string, unknown>>;
}

export interface SelfTestVector {
  operation: string;
  input: Record<string, unknown>;
  expectedStatus: 'ok' | 'partial' | 'error';
  expectedDiagnostic?: string;
}

export interface ProfileCliConfig {
  profile: 'dashboard' | 'report';
  dispatch: (
    contentRoot: string,
    operation: string,
    input: Record<string, unknown>,
  ) => OperationResult;
  vectors: () => SelfTestVector[];
  directScaffold?: (intent: unknown) => { code: number; payload: unknown };
}

class CliError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function writeOut(value: unknown): void {
  process.stdout.write(`${canonicalizeJson(value)}\n`);
}

function errorReceipt(code: string, message: string, path = '/'): OperationResult {
  return { status: 'error', data: {}, diagnostics: [{ code, message, path }] };
}

function sha256Bytes(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function listPackFiles(dir: string, root: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new CliError('RELEASE_PATH_INVALID', `Symlink forbidden: ${entry.name}`);
    }
    if (entry.isDirectory()) {
      listPackFiles(abs, root, out);
      continue;
    }
    if (entry.isFile()) {
      out.push(relative(root, abs).replaceAll('\\', '/'));
    }
  }
}

function checkNodeRuntime(): void {
  const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  if (major < 22) {
    throw new CliError(
      'PRODUCT_RUNTIME_UNAVAILABLE',
      `Node.js >=22 is required; found ${process.versions.node}`,
    );
  }
}

function collectInventoryMismatches(
  packRoot: string,
  expectedFiles: Record<string, string>,
): string[] {
  const actual: string[] = ['mc-content.md', 'mc-tools.md'];
  listPackFiles(join(packRoot, 'mc-content'), packRoot, actual);
  listPackFiles(join(packRoot, 'mc-tools'), packRoot, actual);
  const filtered = actual.filter((item): boolean => item !== 'mc-tools/release.json').sort();
  const mismatches: string[] = [];
  for (const rel of filtered) {
    if (!(rel in expectedFiles)) {
      mismatches.push(`EXTRA_FILE:${rel}`);
      continue;
    }
    if (sha256Bytes(readFileSync(join(packRoot, rel))) !== expectedFiles[rel]) {
      mismatches.push(`HASH_MISMATCH:${rel}`);
    }
  }
  for (const rel of Object.keys(expectedFiles)) {
    if (!filtered.includes(rel)) {
      mismatches.push(`MISSING_FILE:${rel}`);
    }
  }
  return mismatches;
}

function verifyInstalledPack(
  toolsDir: string,
  packRoot: string,
): { release: Record<string, unknown>; iface: Record<string, unknown> } {
  checkNodeRuntime();
  for (const item of ['mc-content', 'mc-tools', 'mc-content.md', 'mc-tools.md']) {
    if (!existsSync(join(packRoot, item))) {
      throw new CliError('RELEASE_LAYOUT_INVALID', `Missing artifact: ${item}`);
    }
  }
  const release = JSON.parse(readFileSync(join(toolsDir, 'release.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  const expectedFiles = (release.files ?? {}) as Record<string, string>;
  const mismatches = collectInventoryMismatches(packRoot, expectedFiles);
  const { releaseId, ...body } = release;
  const computedId = sha256Bytes(Buffer.from(`${canonicalizeJson(body)}\n`, 'utf8'));
  if (computedId !== releaseId) {
    mismatches.push('RELEASE_ID_MISMATCH');
  }
  if (mismatches.length > 0) {
    throw new CliError('RELEASE_CONTENT_MISMATCH', mismatches.join('; '));
  }
  const iface = JSON.parse(readFileSync(join(toolsDir, 'interface.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  return { release, iface };
}

function invokeChecked(
  cfg: ProfileCliConfig,
  contentRoot: string,
  iface: Record<string, unknown>,
  operation: string,
  input: Record<string, unknown>,
): OperationResult {
  const operations = (iface.operations ?? {}) as Record<string, unknown>;
  if (!(operation in operations)) {
    return errorReceipt('PRODUCT_OPERATION_UNKNOWN', `Unknown operation: ${operation}`);
  }
  const before = canonicalizeJson(input);
  const result = cfg.dispatch(contentRoot, operation, input);
  if (before !== canonicalizeJson(input)) {
    throw new CliError('PRODUCT_INPUT_MUTATED', `Operation mutated its input: ${operation}`);
  }
  return result;
}

function hasEnvelopeKeys(obj: Record<string, unknown>): boolean {
  const keys = Object.keys(obj).sort();
  return keys.length === 3 && keys[0] === 'format' && keys[1] === 'input' && keys[2] === 'requestId';
}

function parseEnvelope(raw: string): { requestId: string; input: Record<string, unknown> } {
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CliError('PRODUCT_REQUEST_INVALID', 'Request envelope must be a JSON object');
  }
  const obj = parsed as Record<string, unknown>;
  if (!hasEnvelopeKeys(obj)) {
    throw new CliError('PRODUCT_REQUEST_INVALID', 'Expected format, requestId and input');
  }
  if (obj.format !== 'metriccanvas-mc-request/1') {
    throw new CliError('PRODUCT_REQUEST_INVALID', 'Unknown request format');
  }
  if (typeof obj.requestId !== 'string' || !obj.requestId.trim()) {
    throw new CliError('PRODUCT_REQUEST_INVALID', 'requestId must be a nonempty string');
  }
  if (!obj.input || typeof obj.input !== 'object' || Array.isArray(obj.input)) {
    throw new CliError('PRODUCT_REQUEST_INVALID', 'input must be an object');
  }
  return { requestId: obj.requestId, input: obj.input as Record<string, unknown> };
}

function handleInvoke(
  cfg: ProfileCliConfig,
  contentRoot: string,
  iface: Record<string, unknown>,
  operation: string,
): number {
  let requestId = '';
  let result: OperationResult;
  try {
    const req = parseEnvelope(readFileSync(0, 'utf8'));
    requestId = req.requestId;
    result = invokeChecked(cfg, contentRoot, iface, operation, req.input);
  } catch (err) {
    if (err instanceof CliError && err.code === 'PRODUCT_INPUT_MUTATED') {
      throw err;
    }
    const code = err instanceof CliError ? err.code : 'PRODUCT_REQUEST_INVALID';
    result = errorReceipt(code, err instanceof Error ? err.message : String(err));
  }
  writeOut({
    format: 'metriccanvas-mc-result/1',
    requestId,
    operation,
    status: result.status,
    data: result.data,
    diagnostics: result.diagnostics,
  });
  return result.status === 'error' ? 2 : 0;
}

function handleSelfTest(
  cfg: ProfileCliConfig,
  contentRoot: string,
  iface: Record<string, unknown>,
): number {
  const ops = (iface.operations ?? {}) as Record<string, unknown>;
  const vectors = cfg.vectors().filter((vec): boolean => vec.operation in ops);
  const checks = vectors.map((vec): { operation: string; passed: boolean; status: 'error' | 'ok' | 'partial' } => {
    const res = invokeChecked(cfg, contentRoot, iface, vec.operation, structuredClone(vec.input));
    const observed = res.diagnostics.map((d): string => String(d.code ?? d.type ?? ''));
    const diagOk = !vec.expectedDiagnostic || observed.includes(vec.expectedDiagnostic);
    return {
      operation: vec.operation,
      passed: res.status === vec.expectedStatus && diagOk,
      status: res.status,
    };
  });
  if (!checks.every((c): boolean => c.passed)) {
    throw new CliError('PRODUCT_SELF_TEST_FAILED', JSON.stringify(checks.filter((c): boolean => !c.passed)));
  }
  writeOut({
    format: 'metriccanvas-mc-self-test/1',
    status: 'ok',
    checks,
    scope: 'offline pure-JS product samples; Relay, authorization, save and deployment not tested',
  });
  return 0;
}

function readJsonInput(fileArg?: string): unknown {
  const raw = fileArg ? readFileSync(resolve(fileArg), 'utf8') : readFileSync(0, 'utf8');
  return JSON.parse(raw);
}

function handleDirectValidate(fileArg?: string): number {
  const doc = readJsonInput(fileArg);
  const parsed = parsePage(doc);
  let errors: ReturnType<typeof fileNameErrors>;
  if (parsed.ok) {
    if (fileArg) {
      errors = fileNameErrors(basename(fileArg), parsed.page);
    } else {
      errors = [];
    }
  } else {
    errors = parsed.errors;
  }
  const lint = lintPageTables(doc);
  const ok = errors.length === 0;
  writeOut({
    ok,
    errors,
    warnings: lint.warnings,
    runtimePreconditions: lint.runtimePreconditions,
    ...(lint.advisories?.length ? { advisories: lint.advisories } : {}),
  });
  return ok ? 0 : 2;
}

function handleDirectLint(fileArg?: string): number {
  const report = lintPageTables(readJsonInput(fileArg));
  writeOut(report);
  return report.ok ? 0 : 2;
}

function handleDirectScaffold(cfg: ProfileCliConfig, fileArg?: string): number {
  if (!cfg.directScaffold) {
    writeOut({ ok: false, code: 'OPERATION_NOT_SUPPORTED_IN_PROFILE' });
    return 2;
  }
  const out = cfg.directScaffold(readJsonInput(fileArg));
  writeOut(out.payload);
  return out.code;
}

function dispatchCliCommand(
  cfg: ProfileCliConfig,
  contentRoot: string,
  release: Record<string, unknown>,
  iface: Record<string, unknown>,
  args: string[],
): number {
  const [command, arg1] = args;
  if (command === 'check-release' && args.length === 1) {
    writeOut({
      format: 'metriccanvas-relay-release-check/1',
      status: 'ok',
      ok: true,
      profile: release.profile,
      code: 'RELEASE_VERIFIED',
      details: [],
      mismatches: [],
      releaseId: release.releaseId,
      eligibleForSmoke: false,
      automaticPromotion: false,
    });
    return 0;
  }
  if (command === 'describe' && args.length === 1) {
    writeOut(iface);
    return 0;
  }
  if (command === 'self-test' && args.length === 1) {
    return handleSelfTest(cfg, contentRoot, iface);
  }
  if (command === 'invoke' && args.length === 2 && arg1) {
    return handleInvoke(cfg, contentRoot, iface, arg1);
  }
  if (command === 'validate') {
    return handleDirectValidate(arg1);
  }
  if (command === 'lint') {
    return handleDirectLint(arg1);
  }
  if (command === 'scaffold') {
    return handleDirectScaffold(cfg, arg1);
  }
  throw new CliError(
    'PRODUCT_COMMAND_INVALID',
    'Usage: node mc-tools/cli.mjs <check-release|describe|self-test|invoke <op>|validate|lint|scaffold> [arg]',
  );
}

export function executeProfileCli(importMetaUrl: string, cfg: ProfileCliConfig): void {
  const toolsDir = dirname(fileURLToPath(importMetaUrl));
  const packRoot = resolve(toolsDir, '..');
  const contentRoot = join(packRoot, 'mc-content');
  try {
    const { release, iface } = verifyInstalledPack(toolsDir, packRoot);
    process.exitCode = dispatchCliCommand(cfg, contentRoot, release, iface, process.argv.slice(2));
  } catch (err) {
    const code = err instanceof CliError ? err.code : 'PRODUCT_ENVIRONMENT_INVALID';
    const msg = err instanceof Error ? err.message : String(err);
    writeOut({
      format: 'metriccanvas-mc-result/1',
      requestId: '',
      operation: '',
      ...errorReceipt(code, msg),
    });
    process.exitCode = 3;
  }
}
