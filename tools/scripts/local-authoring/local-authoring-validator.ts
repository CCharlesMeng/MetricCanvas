import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TypedError } from '../../../packages/page/src/errors';
import { fileNameErrors } from '../../../packages/page/src/validate/file-name';
import { lintPageTables } from '../../../packages/page/src/lint/table-linter';
import { parsePage } from '../../../packages/page/src/validate';
import { versionPolicy } from '../../../packages/page/src/version';
import { pageFilesById } from '../page-files.mjs';

type ExpectedLayout = 'dashboard' | 'report';

export function inspectPageDocument(
  fileName: string,
  document: unknown,
  expectedLayout?: ExpectedLayout,
): TypedError[] {
  const parsed = parsePage(document);
  if (!parsed.ok) {
    return parsed.errors;
  }
  const errors = fileNameErrors(fileName, parsed.page);
  const actual = parsed.page.layout ?? 'report';
  if (expectedLayout && actual !== expectedLayout) {
    errors.push({
      type: 'SCHEMA_ERROR',
      path: '/layout',
      message: `布局形态与本次确认不一致：预期 ${expectedLayout}，实际 ${actual}`,
    });
  }
  return errors;
}

function validationFiles(target: string): string[] {
  const files = statSync(target).isDirectory() ? [...pageFilesById(target).values()] : [target];
  if (!files.length) {
    throw new Error('No JSON page documents found');
  }
  return files;
}

function parseValidatorArgs(rawArgs: string[]): {
  expectedLayout?: ExpectedLayout;
  lint: boolean;
  strictDqe: boolean;
  targetArg?: string;
  invalid: boolean;
} {
  let args = [...rawArgs];
  const lint = args.includes('--lint');
  if (lint) {
    args = args.filter((item): boolean => item !== '--lint');
  }
  const strictDqe = args.includes('--strict-dqe');
  if (strictDqe) {
    args = args.filter((item): boolean => item !== '--strict-dqe');
  }
  let expectedLayout: ExpectedLayout | undefined;
  const option = args.indexOf('--expected-layout');
  const value = args[option + 1];
  if (option >= 0 && (value === 'dashboard' || value === 'report')) {
    expectedLayout = value;
    args = args.filter((_, index): boolean => index !== option && index !== option + 1);
  }
  const invalid = args.length !== 1 || (option >= 0 && !expectedLayout);
  return {
    expectedLayout,
    lint,
    strictDqe,
    targetArg: args[0],
    invalid,
  };
}

export function validatePageFile(
  file: string,
  options: {
    expectedLayout?: ExpectedLayout;
    lint?: boolean;
    extraErrors?: (document: unknown) => TypedError[];
  } = {},
): { failed: boolean; receipt: Record<string, unknown> } {
  let document: unknown;
  let errors: TypedError[];
  try {
    document = JSON.parse(readFileSync(file, 'utf8'));
    errors = inspectPageDocument(basename(file), document, options.expectedLayout);
    if (options.extraErrors) {
      errors = [...errors, ...options.extraErrors(document)];
    }
  } catch (cause) {
    errors = [{ type: 'SCHEMA_ERROR', path: '/', message: String(cause) }];
  }
  const receipt: Record<string, unknown> = { file, ok: errors.length === 0, errors };
  if (options.lint && document !== undefined) {
    const lintReport = lintPageTables(document);
    receipt.warnings = lintReport.warnings;
    receipt.runtimePreconditions = lintReport.runtimePreconditions;
    if (lintReport.advisories?.length) {
      receipt.advisories = lintReport.advisories;
    }
  }
  return { failed: errors.length > 0, receipt };
}

export function runLintCli(args: string[]): number {
  if (args.length !== 1 || args[0] === '--help') {
    process.stdout.write('Usage: node cli.mjs lint <page.json>\n');
    return args.length === 1 && args[0] === '--help' ? 0 : 2;
  }
  try {
    const doc: unknown = JSON.parse(readFileSync(resolve(args[0]), 'utf8'));
    const report = lintPageTables(doc);
    process.stdout.write(`${JSON.stringify(report)}\n`);
    return report.ok ? 0 : 1;
  } catch (cause) {
    process.stderr.write(`${String(cause)}\n`);
    return 2;
  }
}

/** Distribution entrypoint: bundled with the product validator, never imports the author's checkout. */
export function runValidateCli(
  args: string[],
  strictDqeCollector?: (document: unknown) => TypedError[],
): number {
  if (args.length === 1 && args[0] === '--version') {
    process.stdout.write(
      `${JSON.stringify({ schemaVersion: versionPolicy.current, validation: 'page-and-file-name' })}\n`,
    );
    return 0;
  }
  const parsed = parseValidatorArgs(args);
  if (parsed.invalid || !parsed.targetArg) {
    process.stderr.write(
      'Usage: node cli.mjs validate [--expected-layout dashboard|report] [--lint] [--strict-dqe] <page.json|directory> | --version\n',
    );
    return 2;
  }
  let files: string[];
  try {
    files = validationFiles(resolve(parsed.targetArg));
  } catch (cause) {
    process.stderr.write(`${String(cause)}\n`);
    return 2;
  }
  let failed = 0;
  for (const file of files) {
    const outcome = validatePageFile(file, {
      expectedLayout: parsed.expectedLayout,
      lint: parsed.lint,
      extraErrors: parsed.strictDqe ? strictDqeCollector : undefined,
    });
    if (outcome.failed) {
      failed++;
    }
    process.stdout.write(`${JSON.stringify(outcome.receipt)}\n`);
  }
  return failed ? 1 : 0;
}

if (
  !/^cli\.mjs$|^local-authoring-cli-core/.test(basename(fileURLToPath(import.meta.url))) &&
  process.argv[1] &&
  realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = runValidateCli(process.argv.slice(2));
}
