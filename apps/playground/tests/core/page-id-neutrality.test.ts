import { playgroundPageEntries } from '../../../../tools/scripts/page-files.mjs';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const sourceExtensions = new Set(['.css', '.js', '.json', '.svelte', '.ts']);

const productSourceRoots = ['apps', 'packages'].flatMap((scope): string[] =>
  readdirSync(resolve(repoRoot, scope), { withFileTypes: true })
    .filter((entry): boolean => entry.isDirectory())
    .map((entry): string => resolve(repoRoot, scope, entry.name, 'src'))
    .filter(existsSync),
);

function productSourceFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry): string[] => {
    const path = resolve(root, entry.name);
    // Prototype routes may link to concrete examples; runtime product logic stays page-neutral.
    if (entry.isDirectory() && entry.name === 'prototypes') {
      return [];
    }
    if (entry.isDirectory()) {
      return productSourceFiles(path);
    }
    return sourceExtensions.has(extname(entry.name)) ? [path] : [];
  });
}

const versionRegistry = resolve(repoRoot, 'packages/page/src/version.ts');
const versionRegistryDir = `${resolve(repoRoot, 'packages/page/src/version')}${sep}`;

function isVersionCapabilityRegistryFile(file: string): boolean {
  return file === versionRegistry || file.startsWith(versionRegistryDir);
}

// Capability identifiers can match example ids. Mask only registry keys and
// the canonical capability key ordering list; a page id used inside a capability
// predicate is still product logic and must be rejected.
function pageIdCheckSource(file: string, source: string): string {
  if (!isVersionCapabilityRegistryFile(file)) {
    return source;
  }
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const characters = source.split('');
  function maskRegistryKeys(expression: ts.Expression): void {
    const value = ts.isSatisfiesExpression(expression) ? expression.expression : expression;
    if (!ts.isObjectLiteralExpression(value)) {
      return;
    }
    for (const property of value.properties) {
      if (ts.isPropertyAssignment(property) && ts.isStringLiteral(property.name)) {
        characters.fill(' ', property.name.getStart(ast), property.name.end);
      }
    }
  }
  function maskCapabilityOrderList(expression: ts.Expression): void {
    const value =
      ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)
        ? expression.expression
        : expression;
    if (!ts.isArrayLiteralExpression(value)) {
      return;
    }
    for (const element of value.elements) {
      if (ts.isStringLiteral(element)) {
        characters.fill(' ', element.getStart(ast), element.end);
      }
    }
  }
  function visit(node: ts.Node): void {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (node.name.text.endsWith('Capabilities')) {
        maskRegistryKeys(node.initializer);
      }
      if (file === versionRegistry && node.name.text === 'CANONICAL_CAPABILITY_ORDER') {
        maskCapabilityOrderList(node.initializer);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return characters.join('');
}

function literalPageIds(source: string): Set<string> {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    ts.LanguageVariant.Standard,
    source,
  );
  const values = new Set<string>();
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (
      token === ts.SyntaxKind.StringLiteral ||
      token === ts.SyntaxKind.NoSubstitutionTemplateLiteral
    ) {
      values.add(scanner.getTokenValue());
    }
  }
  return values;
}

describe('页面 id 中立性', (): void => {
  it('检查完整页面 id 字面量，不误报导入路径与注释', (): void => {
    const values = literalPageIds(
      "import './ioc-header-controls'; // ioc-header-controls\nif(page.id==='ioc-header-controls'){}",
    );
    expect(values.has('ioc-header-controls')).toBe(true);
    expect(
      literalPageIds("import './ioc-header-controls'; // ioc-header-controls").has(
        'ioc-header-controls',
      ),
    ).toBe(false);
  });
  it.each(['', ' satisfies Record<string, unknown>'])(
    '仅忽略能力登记键，保留真实分支检查（%s）',
    (annotation): void => {
      const declaration = `export const pageCapabilities = {'example-page': {minor:89}}${annotation};`;
      expect(pageIdCheckSource(versionRegistry, declaration)).not.toContain('example-page');
      const predicate = `export const pageCapabilities = {'example-page': {usedAt: page => page.id === 'example-page'}}${annotation};`;
      expect(pageIdCheckSource(versionRegistry, predicate)).toContain('example-page');
      expect(
        pageIdCheckSource(resolve(repoRoot, 'packages/page/src/validate.ts'), declaration),
      ).toContain('example-page');
    },
  );

  it('产品源码不得根据任何正式页面 id 分支', (): void => {
    const pageIds = playgroundPageEntries(repoRoot)
      .map(
        (item): { id: string } => JSON.parse(readFileSync(item.fullPath, 'utf8')) as { id: string },
      )
      .map((page): string => page.id);
    const violations = productSourceRoots
      .flatMap(productSourceFiles)
      .flatMap((file): Array<{ file: string; id: string }> => {
        const source = pageIdCheckSource(file, readFileSync(file, 'utf8'));
        const values = literalPageIds(source);
        return pageIds
          .filter((id): boolean => values.has(id))
          .map((id): { file: string; id: string } => ({ file, id }));
      });

    expect(violations).toEqual([]);
  });
});
