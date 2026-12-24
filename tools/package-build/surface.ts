import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** 交付物的源码入口。`embed` 的 exports 指向构建产物，这里锁它的源码入口。 */
export const productReleaseGroup = [
  '@metriccanvas/data-execution',
  '@metriccanvas/page',
  '@metriccanvas/engine',
  '@metriccanvas/metric-canvas',
  '@metriccanvas/embed',
];

export const artifacts: Record<string, { manifest: string; entries: Record<string, string> }> = {
  '@metriccanvas/data-execution': {
    manifest: 'packages/data-execution/package.json',
    entries: {
      '.': 'packages/data-execution/src/index.ts',
      './runtime': 'packages/data-execution/src/runtime.ts',
      './dqe': 'packages/data-execution/src/dqe/index.ts',
      './node': 'packages/data-execution/src/node.ts',
    },
  },
  '@metriccanvas/ui': {
    manifest: 'packages/ui/package.json',
    entries: { '.': 'packages/ui/src/index.ts' },
  },
  '@metriccanvas/page': {
    manifest: 'packages/page/package.json',
    entries: {
      '.': 'packages/page/src/index.ts',
      './internal': 'packages/page/src/internal.ts',
    },
  },
  '@metriccanvas/engine': {
    manifest: 'packages/engine/package.json',
    entries: {
      '.': 'packages/engine/runtime/src/index.ts',
      './widgets': 'packages/engine/widgets/src/index.ts',
      './ui': 'packages/engine/runtime-ui/src/index.ts',
      './ui/types': 'packages/engine/runtime-ui/src/types.ts',
      './ui/navigation': 'packages/engine/runtime-ui/src/browser-drill-return.ts',
      './ui/inspector': 'packages/engine/runtime-ui/src/inspector.ts',
      './ui/composition': 'packages/engine/runtime-ui/src/composition.ts',
      './dqe': 'packages/engine/data-gateway/src/index.ts',
      './ui/ai-summary/yunbao-assistant':
        'packages/engine/runtime-ui/src/ai-summary/adapters/yunbao-assistant.ts',
    },
  },
  '@metriccanvas/metric-canvas': {
    manifest: 'packages/metric-canvas/package.json',
    entries: {
      '.': 'packages/metric-canvas/src/index.ts',
      './types': 'packages/metric-canvas/src/types.ts',
    },
  },
  '@metriccanvas/embed': {
    manifest: 'packages/embed/package.json',
    entries: { '.': 'packages/embed/src/index.ts' },
  },
};

function resolveModule(fromFile: string, specifier: string): string | undefined {
  const base = resolve(dirname(fromFile), specifier);
  const candidates = fromFile.endsWith('.d.ts')
    ? [base.replace(/\.js$/, '.d.ts'), base]
    : [base, `${base}.ts`, resolve(base, 'index.ts')];
  for (const candidate of candidates) {
    if (existsSync(candidate) && /\.(?:ts|js)$/.test(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function reexportNames(
  statement: ts.ExportDeclaration,
  file: string,
  seen: Set<string>,
  valuesOnly: boolean,
): string[] {
  if (valuesOnly && statement.isTypeOnly) {
    return [];
  }
  const clause = statement.exportClause;
  if (!clause) {
    // export * 必须递归展开，缺失的源文件不能静默落成空快照。
    const module = statement.moduleSpecifier;
    const specifier = module !== undefined && ts.isStringLiteral(module) ? module.text : undefined;
    const target = specifier ? resolveModule(file, specifier) : undefined;
    if (!target) {
      throw new Error(`${relative(root, file)} 的 export * 无法解析：${specifier}`);
    }
    return exportedNames(target, seen, valuesOnly);
  }
  if (!ts.isNamedExports(clause)) {
    return [clause.name.text];
  }
  return clause.elements
    .filter((element): boolean => !valuesOnly || !element.isTypeOnly)
    .map((element): string => element.name.text);
}

function declarationName(statement: ts.Statement): string | undefined {
  if (
    ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isEnumDeclaration(statement)
  ) {
    return statement.name?.text;
  }
  if (
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    ts.isModuleDeclaration(statement)
  ) {
    const { name } = statement;
    return ts.isIdentifier(name) ? name.text : undefined;
  }
  return undefined;
}

function localExportNames(statement: ts.Statement, valuesOnly: boolean): string[] {
  const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
  if (!modifiers?.some((modifier): boolean => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
    return [];
  }
  if (
    valuesOnly &&
    (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement))
  ) {
    return [];
  }
  if (modifiers.some((modifier): boolean => modifier.kind === ts.SyntaxKind.DefaultKeyword)) {
    return ['default'];
  }
  if (ts.isVariableStatement(statement)) {
    const names: string[] = [];
    for (const { name: identifier } of statement.declarationList.declarations) {
      if (ts.isIdentifier(identifier)) {
        names.push(identifier.text);
      }
    }
    return names;
  }
  const name = declarationName(statement);
  return name === undefined ? [] : [name];
}

function readModule(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ESNext, true);
}

/** The paired declaration must expose each explicit value, including named re-exports.
 * Star exports can also forward external packages and have no local name to compare.
 */
function explicitValues(file: string): string[] {
  const source = readModule(file);
  return source.statements.flatMap((statement): string[] => {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      return ['default'];
    }
    if (ts.isExportDeclaration(statement)) {
      return statement.exportClause === undefined
        ? []
        : reexportNames(statement, file, new Set(), true);
    }
    return localExportNames(statement, true);
  });
}

export function checkModuleDeclaration(file: string): void {
  const declaration = file.replace(/\.js$/, '.d.ts');
  if (!existsSync(declaration)) {
    throw new Error(`Missing declaration: ${declaration}`);
  }
  const declared = new Set(explicitValues(declaration));
  const missing = explicitValues(file).filter((name): boolean => !declared.has(name));
  if (missing.length > 0) {
    throw new Error(`${declaration} is missing value exports: ${missing.join(', ')}`);
  }
}

export function exportedNames(
  file: string,
  seen = new Set<string>(),
  valuesOnly = false,
): string[] {
  if (seen.has(file)) {
    return [];
  }
  seen.add(file);
  const source = readModule(file);
  return source.statements.flatMap((statement): string[] =>
    ts.isExportDeclaration(statement)
      ? reexportNames(statement, file, seen, valuesOnly)
      : localExportNames(statement, valuesOnly),
  );
}

export function renderSnapshot(name: string, entries: Record<string, string>): string {
  const sections = Object.entries(entries).map(([subpath, entry]): string => {
    const names = [...new Set(exportedNames(resolve(root, entry)))].sort();
    return `## ${subpath}\n${names.join('\n')}`;
  });
  return `# ${name}\n\n${sections.join('\n\n')}\n`;
}
