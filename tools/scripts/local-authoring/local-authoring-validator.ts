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
  if (!parsed.ok) return parsed.errors;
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
  if (!files.length) throw new Error('No JSON page documents found');
  return files;
}

function parseValidatorArgs(rawArgs: string[]): {
  expectedLayout?: ExpectedLayout;
  lint: boolean;
  targetArg?: string;
  invalid: boolean;
} {
  let args = [...rawArgs];
  let lint = false;
  if (args.includes('--lint')) {
    lint = true;
    args = args.filter((item) => item !== '--lint');
  }
  let expectedLayout: ExpectedLayout | undefined;
  const option = args.indexOf('--expected-layout');
  const value = args[option + 1];
  if (option >= 0 && (value === 'dashboard' || value === 'report')) {
    expectedLayout = value;
    args = args.filter((_, index) => index !== option && index !== option + 1);
  }
  const invalid = args.length !== 1 || (option >= 0 && !expectedLayout);
  return { expectedLayout, lint, targetArg: args[0], invalid };
}

function buildReceipt(
  file: string,
  expectedLayout: ExpectedLayout | undefined,
  lint: boolean,
): { failed: boolean; receipt: Record<string, unknown> } {
  let document: unknown;
  let errors: TypedError[];
  try {
    document = JSON.parse(readFileSync(file, 'utf8'));
    errors = inspectPageDocument(basename(file), document, expectedLayout);
  } catch (cause) {
    errors = [{ type: 'SCHEMA_ERROR', path: '/', message: String(cause) }];
  }
  const receipt: Record<string, unknown> = { file, ok: errors.length === 0, errors };
  if (lint && document !== undefined) {
    const lintReport = lintPageTables(document);
    receipt.warnings = lintReport.warnings;
    receipt.runtimePreconditions = lintReport.runtimePreconditions;
  }
  return { failed: errors.length > 0, receipt };
}

/** Distribution entrypoint: bundled with the product validator, never imports the author's checkout. */
function main(args: string[]): number {
  if (args.length === 1 && args[0] === '--version') {
    console.log(
      JSON.stringify({ schemaVersion: versionPolicy.current, validation: 'page-and-file-name' }),
    );
    return 0;
  }
  const parsed = parseValidatorArgs(args);
  if (parsed.invalid || !parsed.targetArg) {
    console.error(
      'Usage: node validate-page.mjs [--expected-layout dashboard|report] [--lint] <page.json|directory> | --version',
    );
    return 2;
  }
  let files: string[];
  try {
    files = validationFiles(resolve(parsed.targetArg));
  } catch (cause) {
    console.error(String(cause));
    return 2;
  }
  let failed = 0;
  for (const file of files) {
    const outcome = buildReceipt(file, parsed.expectedLayout, parsed.lint);
    if (outcome.failed) failed++;
    console.log(JSON.stringify(outcome.receipt));
  }
  return failed ? 1 : 0;
}

if (
  process.argv[1] &&
  realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = main(process.argv.slice(2));
}
