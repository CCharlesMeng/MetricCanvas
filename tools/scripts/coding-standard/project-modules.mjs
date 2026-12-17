import { isBuiltin } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';

export const PROJECT_MODULE_MESSAGES = {
  'negative-boolean-name': 'G.NAM.04 布尔绑定使用否定前缀，核实真实语义与调用侧条件',
  'mutable-export': 'G.MOD.01 模块公开可重绑变量，检查消费者及更新约定',
  'type-only-import': 'G.MDL.01-TS 仅见类型引用，调整时保留模块初始化和装饰器依赖',
  'undeclared-dependency': 'P.09 核实所属包的依赖声明、别名和工作区归属',
};

export function booleanName(node, { checker, report }) {
  if (!/^(?:no|not|isNot|hasNo|cannot|never|without)[A-Z]/.test(node.text)) {
    return;
  }
  const type = checker.getTypeAtLocation(node);
  if (type.flags & ts.TypeFlags.BooleanLike) {
    report('negative-boolean-name', node);
  }
}

export function aliasTarget(symbol, checker) {
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
    return checker.getAliasedSymbol(symbol);
  }
  return symbol;
}

function mutableBinding(symbol, checker) {
  let declaration = aliasTarget(symbol, checker)?.valueDeclaration;
  if (!declaration || declaration.getSourceFile().isDeclarationFile) {
    return false;
  }
  while (ts.isBindingElement(declaration)) {
    declaration = declaration.parent.parent;
  }
  if (!ts.isVariableDeclaration(declaration)) {
    return false;
  }
  const list = declaration.parent;
  return ts.isVariableDeclarationList(list) && !(list.flags & ts.NodeFlags.Const);
}

function exportedVariables(node, ctx) {
  if (!ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
    return;
  }
  if (node.declarationList.flags & ts.NodeFlags.Const) {
    return;
  }
  if (ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) {
    return;
  }
  for (const item of node.declarationList.declarations) {
    ctx.report('mutable-export', item.name, 'direct');
  }
}

function reexport(node, ctx) {
  if (node.isTypeOnly) {
    return;
  }
  if (!node.exportClause) {
    exportAll(node, ctx);
    return;
  }
  if (!ts.isNamedExports(node.exportClause)) {
    return;
  }
  for (const member of node.exportClause.elements) {
    if (member.isTypeOnly) {
      continue;
    }
    const symbol = ctx.checker.getSymbolAtLocation(member.name);
    if (mutableBinding(symbol, ctx.checker)) {
      ctx.report('mutable-export', member.name, 'named');
    }
  }
}

function exportAll(node, ctx) {
  if (!node.moduleSpecifier) {
    return;
  }
  const origin = ctx.checker.getSymbolAtLocation(node.moduleSpecifier);
  if (!origin) {
    return;
  }
  const current = ctx.checker.getSymbolAtLocation(node.getSourceFile());
  if (!current) {
    return;
  }
  const visible = new Set(ctx.checker.getExportsOfModule(current));
  const matches = ctx.checker
    .getExportsOfModule(origin)
    .filter(
      (symbol) =>
        symbol.name !== 'default' &&
        visible.has(symbol) &&
        !symbol.declarations?.some(ts.isTypeOnlyImportOrExportDeclaration) &&
        mutableBinding(symbol, ctx.checker),
    );
  if (matches.length) {
    ctx.report('mutable-export', node.moduleSpecifier, `star-${matches.length}`);
  }
}

function registerImport(name, ctx) {
  const symbol = ctx.checker.getSymbolAtLocation(name);
  if (!symbol) {
    return;
  }
  ctx.imports.set(name.text, { symbol, name, typed: false, runtime: false });
}

function trackImports(source, ctx) {
  if (ts.isSourceFileJS(source) || ctx.program.getCompilerOptions().emitDecoratorMetadata) {
    return;
  }
  for (const node of source.statements) {
    if (!ts.isImportDeclaration(node)) {
      continue;
    }
    const clause = node.importClause;
    if (!clause || clause.isTypeOnly) {
      continue;
    }
    if (clause.name) {
      registerImport(clause.name, ctx);
    }
    const bindings = clause.namedBindings;
    if (!bindings) {
      continue;
    }
    if (ts.isNamespaceImport(bindings)) {
      registerImport(bindings.name, ctx);
    } else {
      for (const specifier of bindings.elements) {
        if (!specifier.isTypeOnly) {
          registerImport(specifier.name, ctx);
        }
      }
    }
  }
}

function referenceSymbol(node, checker) {
  if (ts.isExportSpecifier(node.parent)) {
    return checker.getExportSpecifierLocalTargetSymbol(node.parent);
  }
  if (ts.isShorthandPropertyAssignment(node.parent)) {
    return checker.getShorthandAssignmentValueSymbol(node.parent);
  }
  return checker.getSymbolAtLocation(node);
}

function usage(node, ctx) {
  const candidate = ctx.imports.get(node.text);
  if (!candidate || candidate.runtime || node === candidate.name) {
    return;
  }
  if (ts.isImportSpecifier(node.parent)) {
    return;
  }
  if (referenceSymbol(node, ctx.checker) !== candidate.symbol) {
    return;
  }
  if (
    ts.isPartOfTypeNode(node) ||
    ts.isInTypeQuery(node) ||
    ts.isTypeOnlyImportOrExportDeclaration(node.parent)
  ) {
    candidate.typed = true;
  } else {
    candidate.runtime = true;
  }
}

function resolveManifest(directory, ctx) {
  const path = join(directory, 'package.json');
  const text = ts.sys.readFile(path);
  if (text !== undefined) {
    const data = JSON.parse(text);
    const groups = [
      data.dependencies,
      data.devDependencies,
      data.peerDependencies,
      data.optionalDependencies,
    ];
    return {
      name: data.name,
      development: new Set(Object.keys(data.devDependencies ?? {})),
      dependencies: new Set(groups.flatMap((group) => Object.keys(group ?? {}))),
    };
  }
  if (directory !== ctx.root && dirname(directory) !== directory) {
    return manifest(dirname(directory), ctx);
  }
  return undefined;
}

function manifest(directory, ctx) {
  if (ctx.manifests.has(directory)) {
    return ctx.manifests.get(directory);
  }
  const item = resolveManifest(directory, ctx);
  ctx.manifests.set(directory, item);
  return item;
}

function pathAlias(specifier, paths) {
  return Object.keys(paths ?? {}).some((pattern) => {
    const [prefix, suffix] = pattern.split('*');
    if (suffix === undefined) {
      return pattern === specifier;
    }
    if (!prefix && !suffix) {
      return false;
    }
    return specifier.startsWith(prefix) && specifier.endsWith(suffix);
  });
}

function dependency(specifier, ctx) {
  if (!specifier || !ts.isStringLiteralLike(specifier) || !ctx.owner) {
    return;
  }
  const path = specifier.text;
  if (!/^(?:@[a-z0-9_.-]+\/)?[a-z0-9][a-z0-9_.-]*(?:\/|$)/i.test(path) || isBuiltin(path)) {
    return;
  }
  if (pathAlias(path, ctx.program.getCompilerOptions().paths)) {
    return;
  }
  const name = path
    .split('/')
    .slice(0, path.startsWith('@') ? 2 : 1)
    .join('/');
  if (ctx.test && manifest(ctx.root, ctx)?.development.has(name)) {
    return;
  }
  if (name !== ctx.owner.name && !ctx.owner.dependencies.has(name)) {
    ctx.report('undeclared-dependency', specifier, name);
  }
}

function dynamicDependency(node, ctx) {
  const fn = node.expression;
  if (fn.kind === ts.SyntaxKind.ImportKeyword) {
    dependency(node.arguments[0], ctx);
    return;
  }
  if (ts.isIdentifier(fn) && fn.text === 'require') {
    const symbol = ctx.checker.getSymbolAtLocation(fn);
    if (symbol?.valueDeclaration?.getSourceFile().isDeclarationFile) {
      dependency(node.arguments[0], ctx);
    }
  }
}

const S = ts.SyntaxKind;
const CHECKS = new Map([
  [S.ImportDeclaration, (node, ctx) => dependency(node.moduleSpecifier, ctx)],
  [
    S.ExportDeclaration,
    (node, ctx) => {
      dependency(node.moduleSpecifier, ctx);
      reexport(node, ctx);
    },
  ],
  [S.CallExpression, dynamicDependency],
  [S.Identifier, usage],
  [
    S.VariableStatement,
    (node, ctx) => {
      if (ts.isSourceFile(node.parent)) {
        exportedVariables(node, ctx);
      }
    },
  ],
]);

export function moduleReview(source, ctx) {
  ctx.imports = new Map();
  trackImports(source, ctx);
  const directory = dirname(resolve(source.fileName));
  if (!relative(ctx.root, directory).startsWith('..')) {
    ctx.owner = manifest(directory, ctx);
  }
  return {
    visit(node) {
      CHECKS.get(node.kind)?.(node, ctx);
    },
    finish() {
      for (const entry of ctx.imports.values()) {
        if (entry.typed && !entry.runtime) {
          ctx.report('type-only-import', entry.name);
        }
      }
    },
  };
}
