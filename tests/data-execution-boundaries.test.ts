import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
it('shared execution owns pure policies and imports no presentation or encoding modules', (): void => {
  const files: string[] = [];
  function walk(dir: string): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      if (path.endsWith('.ts')) {
        files.push(path);
      }
    }
  }
  walk('packages/data-execution/src');
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    expect(text, file).not.toMatch(
      /(?:from|import\s*\()\s*['"][^'"]*(?:runtime-ui|widgets|@metriccanvas\/engine|svelte|exceljs|echarts)/,
    );
  }
  const entrySource = readFileSync('packages/data-execution/src/runtime.ts', 'utf8');
  expect(entrySource).not.toMatch(/query-runner|paged-join\/(?:execute|plan|member-query|rows|export)/);
});
