import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  artifacts,
  checkModuleDeclaration,
  exportedNames,
  productReleaseGroup,
  renderSnapshot,
} from '../tools/package-build/surface';

// 六个交付物的公开面快照门禁(ADR-0071)。
//
// 交付物一旦发布，主入口与每个子路径导出的名字就是对外承诺。此前 `page` 主入口
// 是 19 个 `export *`，公开面等于那 19 个模块的全部内容，新增符号会自动成为承诺
// 且无人看见。快照把这件事变成显式的：任何名字进出都让门禁变红，评审时看到的
// 是具体哪个符号。
//
// 枚举走语法解析而非运行时导入：`ui` 子路径导出 Svelte 组件，根 vitest 没有
// svelte 插件，且公开面是「暴露了哪些名字」而不是「运行起来是什么值」。
// 产物入口与源码入口的一致性由发布构建那张票单独接管。
const root = fileURLToPath(new URL('..', import.meta.url));
const snapshotDir = resolve(root, 'tests/public-api');
const update = process.env.UPDATE_PUBLIC_API === '1';

function collectModuleSpecifier(node: ts.Node): string | undefined {
  if (
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier !== undefined
  ) {
    return ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : undefined;
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
    return ts.isStringLiteral(node.argument.literal) ? node.argument.literal.text : undefined;
  }
  return undefined;
}

describe('公开入口的递归展开', (): void => {
  it('按声明顺序保留别名和命名空间，只访问一次循环依赖，按需排除类型', (): void => {
    const dir = mkdtempSync(resolve(tmpdir(), 'mc-public-entry-'));
    try {
      const entry = resolve(dir, 'index.ts');
      writeFileSync(
        entry,
        [
          "export * from './child';",
          "export { type Shape, first as renamed } from './child';",
          "export type * from './types';",
          "export * as child from './child';",
          'export default class View {}',
        ].join('\n'),
      );
      writeFileSync(
        resolve(dir, 'child.ts'),
        [
          "export * from './index';",
          'export interface Shape {}',
          'export const first = 1, second = 2;',
        ].join('\n'),
      );
      writeFileSync(resolve(dir, 'types.ts'), 'export type Code = string;');
      expect(exportedNames(entry)).toEqual([
        'Shape',
        'first',
        'second',
        'Shape',
        'renamed',
        'Code',
        'child',
        'default',
      ]);
      expect(exportedNames(entry, new Set(), true)).toEqual([
        'first',
        'second',
        'renamed',
        'child',
        'default',
      ]);
      rmSync(resolve(dir, 'child.ts'));
      expect((): string[] => exportedNames(entry)).toThrow('export * 无法解析：./child');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

it('内部模块也须具备同名声明，并逐个声明导出的值', (): void => {
  const dir = mkdtempSync(resolve(tmpdir(), 'mc-module-declaration-'));
  try {
    const file = resolve(dir, 'registry.js');
    const declaration = resolve(dir, 'registry.d.ts');
    writeFileSync(file, "export const registry = {}; export * from 'external';");
    expect((): void => checkModuleDeclaration(file)).toThrow('Missing declaration');
    writeFileSync(declaration, "export type registry = {}; export * from 'external';");
    expect((): void => checkModuleDeclaration(file)).toThrow('missing value exports: registry');
    writeFileSync(declaration, "export declare const registry: {}; export * from 'external';");
    expect((): void => checkModuleDeclaration(file)).not.toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('六个交付物的公开面', (): void => {
  it('发布交付物解除 private 并与页面协议包锁步同版', (): void => {
    const page: typeof import('../packages/page/package.json') = JSON.parse(
      readFileSync(resolve(root, artifacts['@metriccanvas/page'].manifest), 'utf8'),
    );
    expect(page.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
    for (const [name, artifact] of Object.entries(artifacts)) {
      const manifest: { private?: boolean; version: string } = JSON.parse(
        readFileSync(resolve(root, artifact.manifest), 'utf8'),
      );
      expect(manifest.private, `${name} 必须允许发布`).not.toBe(true);
      expect(manifest.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
      if (productReleaseGroup.includes(name)) {
        expect(manifest.version, `${name} 必须与 @metriccanvas/page 同版`).toBe(page.version);
      }
    }
  });

  for (const [name, artifact] of Object.entries(artifacts)) {
    it(`${name} 的导出名与快照一致`, (): void => {
      const file = resolve(snapshotDir, `${name.replace('@metriccanvas/', '')}.txt`);
      const actual = renderSnapshot(name, artifact.entries);
      if (update) {
        mkdirSync(snapshotDir, { recursive: true });
        writeFileSync(file, actual);
        return;
      }
      expect(existsSync(file), `缺少公开面快照 ${relative(root, file)}`).toBe(true);
      expect(actual).toBe(readFileSync(file, 'utf8'));
    });
  }

  it('每个交付物声明的子路径都被快照覆盖，新增子路径不能绕过门禁', (): void => {
    for (const [name, artifact] of Object.entries(artifacts)) {
      const manifest = JSON.parse(readFileSync(resolve(root, artifact.manifest), 'utf8')) as {
        exports?: Record<string, unknown>;
      };
      expect(
        Object.keys(manifest.exports ?? {}).sort(),
        `${name} 的 exports 与快照入口不一致`,
      ).toEqual(Object.keys(artifact.entries).sort());
    }
  });

  it('engine 与 embed 的公开入口禁止导入或重导出 @metriccanvas/page/internal', (): void => {
    const publicEntries = [
      ...Object.values(artifacts['@metriccanvas/engine'].entries),
      ...Object.values(artifacts['@metriccanvas/embed'].entries),
      'packages/embed/src/types.ts',
    ];
    for (const entry of publicEntries) {
      const file = resolve(root, entry);
      const source = ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.ESNext,
        true,
      );
      const specifiers: string[] = [];
      const visit = (node: ts.Node): void => {
        const specifier = collectModuleSpecifier(node);
        if (specifier !== undefined) {
          specifiers.push(specifier);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      expect(specifiers, `${entry} 不得依赖 @metriccanvas/page/internal`).not.toContain(
        '@metriccanvas/page/internal',
      );
    }
  });
});
