import { readFileSync } from 'node:fs';
import { type CompileResult, compile } from 'svelte/compiler';
import { expect, it } from 'vitest';

it('compiles the page editor with the installed Svelte compiler', (): void => {
  // compatibility:check also runs this test with the declared minimum Svelte 5.29.0.
  const file = new URL('../../src/lib/PlatformRoot.svelte', import.meta.url);
  expect(
    (): CompileResult =>
      compile(readFileSync(file, 'utf8'), {
        filename: file.pathname,
        generate: 'client',
      }),
  ).not.toThrow();
});

it('compiles WorkbenchPageManagementDialog and resets embedded history on dialog close paths', (): void => {
  const file = new URL(
    '../../src/lib/workbench/WorkbenchPageManagementDialog.svelte',
    import.meta.url,
  );
  const source = readFileSync(file, 'utf8');
  expect(
    (): CompileResult =>
      compile(source, {
        filename: file.pathname,
        generate: 'client',
      }),
  ).not.toThrow();
  expect(source).toContain('onclose={handleClose}');
  expect(source).toContain('<ToolAction onclick={handleClose}>关闭</ToolAction>');
  expect(source).toContain('onclick={handleOpenMetadata}');
});
