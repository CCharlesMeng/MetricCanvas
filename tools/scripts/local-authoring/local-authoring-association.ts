import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAnalysisOperation } from '../authoring-analysis-program';
import { runPresentationOperation } from '../../../metriccanvas-authoring/core/presentation/operation';
import { rawSha256 } from '../authoring-analysis-adapter';

/** Local file wrapper, bundled by the same product builder; stdout candidates only. */
export function runAssociateDataCli(args: string[]): number {
  const [operation, pageFlag, page, inputFlag, inputFile] = args;
  if (
    !['page.analyze', 'page.rebind', 'page.presentation'].includes(operation) ||
    pageFlag !== '--page' ||
    inputFlag !== '--input' ||
    !page ||
    !inputFile ||
    args.length !== 5
  ) {
    process.stderr.write(
      'Usage: node cli.mjs associate page.analyze|page.rebind|page.presentation --page page.json --input association.json\n',
    );
    return 3;
  }
  try {
    const documentJson = readFileSync(page, 'utf8');
    const input: Record<string, unknown> = JSON.parse(readFileSync(inputFile, 'utf8'));
    const baseline = { source: 'file', documentSha256: rawSha256(documentJson) };
    const result =
      operation === 'page.presentation'
        ? runPresentationOperation({ ...input, document: JSON.parse(documentJson) })
        : runAnalysisOperation(operation, { ...input, documentJson, baseline });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return result.status === 'error' ? 2 : 0;
  } catch (cause) {
    process.stderr.write(`${String(cause)}\n`);
    return 3;
  }
}

if (
  !/(?:^|\/)(?:cli\.mjs|local-authoring-cli-core[^/]*)$/.test(fileURLToPath(import.meta.url)) &&
  process.argv[1] &&
  realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = runAssociateDataCli(process.argv.slice(2));
}
