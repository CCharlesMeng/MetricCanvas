/** Only the reproducible third-party PDF bundle may supply a declaration in place of its body. */
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const workspace = fileURLToPath(new URL('../../../', import.meta.url));
const capture = 'runtime-ui/src/report-export/report-pdf-capture.ts';
const original = `packages/engine/${capture}`;

function captureDeclaration(path, text) {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const statement = source.statements.at(-1);
  if (source.parseDiagnostics.length || !statement || !ts.isVariableStatement(statement)) {
    return undefined;
  }
  const declaration = statement.declarationList.declarations[0];
  if (!statement.modifiers?.some((token) => token.kind === ts.SyntaxKind.ExportKeyword)) {
    return undefined;
  }
  if (
    declaration.name.getText(source) !== 'prepareReportCapture' ||
    !declaration.type ||
    declaration.initializer?.getText(source) !== 'metricCanvasCapture.prepareReportCapture'
  ) {
    return undefined;
  }
  // Keep the actual exported type in a checked .ts file. The body is bundled JS, not authored TS.
  return `export declare const prepareReportCapture: ${declaration.type.getText(source)};`;
}

export function generatedInputs(root, result, generated) {
  const contexts = new Map();
  if (resolve(root) !== resolve(workspace) || !generated?.has(original)) {
    return contexts;
  }
  const files = [original];
  if (result.project === 'packages/engine/tsconfig.build.json') {
    files.push(`packages/engine/.svelte-kit/package-input/${capture}`);
  }
  for (const file of files) {
    const path = resolve(root, file);
    const source = resolve(root, original);
    if (!ts.sys.fileExists(path) || !ts.sys.fileExists(source)) {
      continue;
    }
    if (realpathSync(path) !== path || realpathSync(source) !== source) {
      continue;
    }
    if (!readFileSync(path).equals(readFileSync(source))) {
      continue;
    }
    contexts.set(path, file);
  }
  return contexts;
}

export function verifiedDeclaration(path, file, result) {
  const check = spawnSync(process.execPath, ['tools/scripts/build-report-pdf.mjs', '--check'], {
    cwd: workspace,
    encoding: 'utf8',
  });
  if (check.status !== 0) {
    result.unresolved.push({ file, code: 'generated-mismatch' });
    return undefined;
  }
  const declaration = captureDeclaration(path, ts.sys.readFile(path));
  if (!declaration) {
    result.unresolved.push({ file, code: 'generated-signature' });
    return undefined;
  }
  result.generatedContext.push({ file, source: original, unchecked: 'bundled-js' });
  return declaration;
}
