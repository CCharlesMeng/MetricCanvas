import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';

const filterDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '../src/components/table/filter',
);

const filterSvelteFiles = readdirSync(filterDir)
  .filter((name): boolean => name.endsWith('.svelte'))
  .sort();

describe('表格浮层纯渲染子组件 Shadow DOM 样式注入与焦点样式', (): void => {
  it('table/filter 目录下所有 Svelte 组件均在首行声明 css="injected"', (): void => {
    expect(filterSvelteFiles).toEqual([
      'ColumnCandidateOptions.svelte',
      'SelectAllOptions.svelte',
      'TableHeaderFilter.svelte',
    ]);
    for (const file of filterSvelteFiles) {
      const source = readFileSync(join(filterDir, file), 'utf8');
      expect(source.startsWith('<svelte:options css="injected" />'), file).toBe(true);
    }
  });

  it('默认 Svelte 客户端编译下自包含注入组件样式，不依赖外层 emitCss:false', (): void => {
    for (const file of filterSvelteFiles) {
      const source = readFileSync(join(filterDir, file), 'utf8');
      const compiled = compile(source, { filename: file, generate: 'client' });
      expect(compiled.js.code, file).toContain('append_styles');
      expect(compiled.js.code, file).toContain('$$css');
      expect(compiled.css, file).toBeNull();
    }
  });

  it('保留浮层候选项布局、滚动限制与键盘焦点可见性规则', (): void => {
    const candidateSource = readFileSync(join(filterDir, 'ColumnCandidateOptions.svelte'), 'utf8');
    expect(candidateSource).toContain('max-height: 240px');
    expect(candidateSource).toContain('overflow: auto');

    const selectAllSource = readFileSync(join(filterDir, 'SelectAllOptions.svelte'), 'utf8');
    expect(selectAllSource).toContain('display: flex');
    expect(selectAllSource).toContain('input.checked = allSelected');

    const headerFilterSource = readFileSync(join(filterDir, 'TableHeaderFilter.svelte'), 'utf8');
    expect(headerFilterSource).toContain(':focus-visible');
    expect(headerFilterSource).toContain('popover="auto"');
  });
});
