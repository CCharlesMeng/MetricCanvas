/** TypeScript project review. Use the project's actual roots, options and module resolution. */
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { BINDING_MESSAGES, bindingReview } from './bindings.mjs';
import { COLLECTION_MESSAGES, collectionReview } from './collections.mjs';
import { EFFECT_MESSAGES, effectReview } from './effects.mjs';
import { PROJECT_FLOW_MESSAGES, typeFlowReview } from './errors.mjs';
import { TYPE_MESSAGES, typeReview } from './expressions.mjs';
import { GLOBAL_MESSAGES, globalReview } from './globals.mjs';
import { LIFECYCLE_MESSAGES, lifecycleReview } from './lifecycle.mjs';
import {
  aliasTarget,
  booleanName,
  moduleReview,
  PROJECT_MODULE_MESSAGES,
} from './project-modules.mjs';
import {
  componentImports,
  componentInputs,
  componentTypes,
  projectHost,
} from './project-components.mjs';
import { generatedInputs } from './project-generated.mjs';
import { availableRoots } from './project-scope.mjs';
export const PROJECT_MESSAGES = {
  ...EFFECT_MESSAGES,
  ...GLOBAL_MESSAGES,
  ...COLLECTION_MESSAGES,
  ...BINDING_MESSAGES,
  ...LIFECYCLE_MESSAGES,
  ...TYPE_MESSAGES,
  ...PROJECT_FLOW_MESSAGES,
  ...PROJECT_MODULE_MESSAGES,
  'prefer-const': 'G.DCL.01 检视无静态重赋值的 let，先核实动态写入和类型收窄',
  'undefined-initializer': 'G.DCL.05 显式使用全局 undefined 初始化，核实必需初值和类型推断',
  'builtin-construction': 'G.DCL.06 核实内置构造是否需要装箱或原型，保留长度构造',
  'binding-shadow': 'G.DCL.07 内层绑定遮蔽外层值，核实两者含义和接口约定',
  'parameter-write': 'G.MET.09 形参绑定被写入，复核修改是否应改用局部变量',
  'wrapper-type': 'G.TYP.01-TS 核实内置包装类型能否改为对应基础类型',
  'broad-type': 'G.TYP.01-TS 检视宽泛类型的调用签名、属性和非空语义',
  'implementation-return-type': 'G.FUN.01-TS 区分上下文签名、重载和推断后核实返回契约',
  'exported-return-type': 'G.FUN.01-TS 对外函数未标注返回类型，核实重载和推断签名',
  'interface-candidate': 'G.TYP.04-TS 对象类型别名可检视接口表达，核实隐式索引与声明合并',
  'optional-undefined': 'G.TYP.06-TS 可选声明类型包含 undefined，核实别名复用与缺省契约',
  'method-signature': 'G.FUN.02-TS 方法签名改为函数属性前核实验参变型和重载',
  'return-this': 'G.CLS.01-TS 方法直接返回自身，检视链式调用和派生类型',
};

const WRAPPERS = new Set(['String', 'Boolean', 'Number', 'Symbol', 'BigInt']);
const BROAD = new Set(['Object', 'Function']);
const CONSTRUCTORS = new Set(['StringConstructor', 'NumberConstructor', 'BooleanConstructor']);
const sourcePath = (root, path) => relative(root, path).split(sep).join('/');

function position(source, node) {
  const at = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { line: at.line + 1, col: at.character + 1 };
}

function reporter(hints, file, source, component) {
  return (rule, node, detail = '') => {
    const at = component ? component.position(source, node) : position(source, node);
    if (!at) {
      return;
    }
    const id = createHash('sha256').update(node.getText(source)).digest('hex').slice(0, 24);
    hints.push({
      file,
      ...at,
      rule,
      level: 'hint',
      detail,
      id,
    });
  };
}

function names(binding) {
  if (ts.isIdentifier(binding)) {
    return [binding];
  }
  return binding.elements.flatMap((item) => (ts.isBindingElement(item) ? names(item.name) : []));
}

function isShadowed(name, current, checker, container = name) {
  const scope = ts.getEnclosingBlockScopeContainer(container);
  if (!scope?.parent) {
    return false;
  }
  const outer = checker.resolveName(name.text, scope.parent, ts.SymbolFlags.Value, false);
  if (
    !outer ||
    outer === current ||
    outer.declarations?.some(ts.isTypeOnlyImportOrExportDeclaration)
  ) {
    return false;
  }
  const target = aliasTarget(outer, checker);
  return Boolean(
    target?.valueDeclaration && !target.valueDeclaration.getSourceFile().isDeclarationFile,
  );
}

function namedDeclaration(node, ctx) {
  if (!node.name || (ts.isFunctionDeclaration(node) && !node.body)) {
    return;
  }
  const symbol = ctx.checker.getSymbolAtLocation(node.name);
  if (symbol && isShadowed(node.name, symbol, ctx.checker, node)) {
    ctx.report('binding-shadow', node.name);
  }
}

function registerBindings(declaration, ctx) {
  const { checker, report } = ctx;
  const symbols = [];
  for (const id of names(declaration.name)) {
    if (id.text === 'this') {
      continue;
    }
    const symbol = checker.getSymbolAtLocation(id);
    if (!symbol) {
      continue;
    }
    booleanName(id, ctx);
    if (isShadowed(id, symbol, checker)) {
      report('binding-shadow', id);
    }
    if (ts.isParameter(declaration)) {
      ctx.parameters.add(symbol);
    }
    symbols.push(symbol);
  }
  return symbols;
}

function declaration(node, ctx) {
  const symbols = registerBindings(node, ctx);
  const list = node.parent;
  if (!ts.isVariableDeclarationList(list) || !node.initializer) {
    return;
  }
  const init = ts.skipParentheses(node.initializer);
  if (
    ts.isIdentifier(init) &&
    ctx.checker.isUndefinedSymbol(ctx.checker.getSymbolAtLocation(init))
  ) {
    ctx.report('undefined-initializer', init, node.type ? 'explicit' : 'inferred');
    return;
  }
  if (!(list.flags & ts.NodeFlags.Let) || list.declarations.length !== 1 || !symbols.length) {
    return;
  }
  if (!ts.isVariableStatement(list.parent)) {
    return;
  }
  ctx.mutable.push({ name: node.name, symbols, report: ctx.report });
}

// Type assertions can wrap a write target. A write to obj.key does not rebind obj.
function writeTarget(id) {
  let node = id;
  while (ts.isOuterExpression(node.parent) && node.parent.expression === node) {
    node = node.parent;
  }
  return ts.isAssignmentTarget(node);
}

function write(node, ctx) {
  if (!writeTarget(node)) {
    return;
  }
  const symbol = ts.isShorthandPropertyAssignment(node.parent)
    ? ctx.checker.getShorthandAssignmentValueSymbol(node.parent)
    : ctx.checker.getSymbolAtLocation(node);
  if (!symbol) {
    return;
  }
  ctx.written.add(symbol);
  ctx.effects.write(node, symbol);
  if (ctx.parameters.has(symbol)) {
    ctx.report('parameter-write', node);
  }
}

function builtin(type, ctx) {
  const symbol = type.getSymbol();
  if (
    symbol?.declarations?.some((d) => ctx.program.isSourceFileDefaultLibrary(d.getSourceFile()))
  ) {
    return symbol.name;
  }
  return undefined;
}

function construction(node, ctx) {
  const name = builtin(ctx.checker.getTypeAtLocation(node.expression), ctx);
  if (!name) {
    return;
  }
  const empty =
    (name === 'ObjectConstructor' || name === 'ArrayConstructor') && !node.arguments?.length;
  if (empty || CONSTRUCTORS.has(name)) {
    ctx.report('builtin-construction', node.expression, name);
  }
}

function typeUse(node, ctx) {
  const type = ctx.checker.getTypeFromTypeNode(node);
  const key = builtin(type, ctx);
  if (WRAPPERS.has(key)) {
    ctx.report('wrapper-type', node, key);
    return;
  }
  if (BROAD.has(key)) {
    ctx.report('broad-type', node, key);
    return;
  }
  if (emptyType(type, node)) {
    ctx.report('broad-type', node, 'empty-object');
  }
}

function emptyType(type, node) {
  if (ts.isIntersectionTypeNode(node.parent) || ts.isTypeParameterDeclaration(node.parent)) {
    return false;
  }
  const declarations = type.getSymbol()?.declarations;
  return declarations?.some((item) => ts.isTypeLiteralNode(item) && item.members.length === 0);
}

function hasDirectUndefinedUnion(typeNode) {
  return (
    ts.isUnionTypeNode(typeNode) &&
    typeNode.types.some((t) => t.kind === ts.SyntaxKind.UndefinedKeyword)
  );
}

function optionalUndefined(node, ctx) {
  if (!node.type) {
    return;
  }
  const options = ctx.program.getCompilerOptions();
  if (!(options.strictNullChecks ?? options.strict)) {
    return;
  }
  if (!ts.isParameter(node) && options.exactOptionalPropertyTypes) {
    return;
  }
  if (!node.questionToken) {
    if (hasDirectUndefinedUnion(node.type)) {
      ctx.report('optional-undefined', node.type, 'missing-question');
    }
    return;
  }
  const type = ctx.checker.getTypeFromTypeNode(node.type);
  if (!type.isUnion() || !type.types.some((t) => t.flags & ts.TypeFlags.Undefined)) {
    return;
  }
  const direct = hasDirectUndefinedUnion(node.type);
  const indirect = ts.isTypeReferenceNode(node.type) ? 'alias' : 'derived';
  ctx.report('optional-undefined', node.type, direct ? 'direct' : indirect);
}

function interfaceCandidate(node, ctx) {
  if (ts.isTypeLiteralNode(node.type) && node.type.members.length) {
    ctx.report('interface-candidate', node.name);
  }
}

function returnMode(node, checker) {
  if (node.type) {
    return 'explicit';
  }
  if (checker.isImplementationOfOverload(node)) {
    return 'overload';
  }
  if (ts.isMethodDeclaration(node) && ts.isObjectLiteralExpression(node.parent)) {
    if (checker.getContextualTypeForObjectLiteralElement(node)?.getCallSignatures().length) {
      return 'contextual';
    }
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    if (checker.getContextualType(node)?.getCallSignatures().length) {
      return 'contextual';
    }
  }
  return 'inferred';
}

function containsReturnThis(node) {
  let found = false;
  const visit = (n) => {
    if (found) {
      return;
    }
    if (ts.isFunctionLike(n) || ts.isClassLike(n)) {
      return;
    }
    if (
      ts.isReturnStatement(n) &&
      n.expression &&
      ts.skipParentheses(n.expression).kind === ts.SyntaxKind.ThisKeyword
    ) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(node, visit);
  return found;
}

function referencesClassName(typeNode, className) {
  if (!typeNode || !className) {
    return false;
  }
  if (
    ts.isTypeReferenceNode(typeNode) &&
    ts.isIdentifier(typeNode.typeName) &&
    typeNode.typeName.text === className
  ) {
    return true;
  }
  if (ts.isUnionTypeNode(typeNode)) {
    return typeNode.types.some((member) => referencesClassName(member, className));
  }
  return false;
}

function returnsThis(node) {
  if (!ts.isMethodDeclaration(node) || !ts.isClassLike(node.parent)) {
    return false;
  }
  if (
    node.type?.kind === ts.SyntaxKind.ThisType ||
    ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)
  ) {
    return false;
  }
  const statements = node.body.statements;
  if (statements.length === 1 && ts.isReturnStatement(statements[0])) {
    const expression = statements[0].expression;
    if (expression && ts.skipParentheses(expression).kind === ts.SyntaxKind.ThisKeyword) {
      return true;
    }
  }
  const className = node.parent.name?.text;
  return referencesClassName(node.type, className) && containsReturnThis(node.body);
}

function implementation(node, ctx) {
  if (!node.body || ts.isConstructorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
    return;
  }
  if (ctx.component && !ctx.component.position(node.getSourceFile(), node)) {
    return;
  }
  const mode = returnMode(node, ctx.checker);
  ctx.returns[mode]++;
  if (mode !== 'explicit') {
    const exported =
      ts.isFunctionDeclaration(node) &&
      ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    ctx.report(exported ? 'exported-return-type' : 'implementation-return-type', node, mode);
  }
  if (returnsThis(node)) {
    ctx.report('return-this', node.name, mode);
  }
}

const S = ts.SyntaxKind;
const checks = new Map([
  [S.FunctionDeclaration, namedDeclaration],
  [S.ClassDeclaration, namedDeclaration],
  [S.TypeAliasDeclaration, interfaceCandidate],
  [S.PropertySignature, optionalUndefined],
  [S.PropertyDeclaration, optionalUndefined],
  [S.VariableDeclaration, declaration],
  [
    S.Parameter,
    (node, ctx) => {
      registerBindings(node, ctx);
      optionalUndefined(node, ctx);
    },
  ],
  [S.Identifier, write],
  [S.NewExpression, construction],
  [S.TypeReference, typeUse],
  [S.TypeLiteral, typeUse],
  [S.MethodSignature, (node, ctx) => ctx.report('method-signature', node.name)],
]);

function reviewSource(program, source, summary, root, bindings) {
  const component = bindings.components.get(source.fileName);
  const file = sourcePath(root, component?.path ?? source.fileName);
  const ctx = {
    program,
    checker: program.getTypeChecker(),
    component,
    report: reporter(summary.hints, file, source, component),
    returns: summary.returns,
    product: bindings.categoryOf?.(file) === 'product',
    test: bindings.categoryOf?.(file) === 'test',
    parameters: new Set(),
    pendingReads: new Map(),
    builtinAt: (node) => builtin(ctx.checker.getTypeAtLocation(node), ctx),
    ...bindings,
  };
  ctx.effects = effectReview(ctx);
  const modules = moduleReview(source, ctx);
  const lifecycle = lifecycleReview(ctx);
  function visit(node) {
    ctx.effects.visit(node);
    modules.visit(node);
    lifecycle.visit(node);
    globalReview(node, ctx);
    collectionReview(node, ctx);
    bindingReview(node, ctx);
    typeReview(node, ctx);
    typeFlowReview(node, ctx);
    checks.get(node.kind)?.(node, ctx);
    if (!ts.isSourceFileJS(source) && ts.isFunctionLike(node)) {
      implementation(node, ctx);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  ctx.effects.finish();
  modules.finish();
  lifecycle.finish();
}

function reviewRoots({ program, sources }, result, root, categoryOf, components) {
  const bindings = {
    components,
    mutable: [],
    written: new Set(),
    root: resolve(root),
    manifests: new Map(),
    categoryOf,
  };
  for (const source of sources) {
    reviewSource(program, source, result, root, bindings);
  }
  for (const { name, symbols, report } of bindings.mutable) {
    if (!symbols.some((symbol) => bindings.written.has(symbol))) {
      report('prefer-const', name);
    }
  }
}

function diagnostics(items, root, components) {
  return items
    .filter((d) => d.category === ts.DiagnosticCategory.Error)
    .map((d) => {
      const result = { code: d.code };
      if (d.code === 2578) {
        result.reason = 'unused-expect-error';
      }
      if (d.file) {
        const component = components?.get(d.file.fileName);
        result.file = sourcePath(root, component?.path ?? d.file.fileName);
        if (component) {
          const at = component.locate(d.file, d.start ?? 0);
          if (at) {
            result.line = at.line;
            result.col = at.col;
          } else {
            result.reason = 'generated-location';
          }
          return result;
        }
        const at = d.file.getLineAndCharacterOfPosition(d.start ?? 0);
        result.line = at.line + 1;
        result.col = at.character + 1;
      }
      return result;
    });
}

function parseProject(path, root, result) {
  const host = {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic(diagnostic) {
      result.unresolved.push(...diagnostics([diagnostic], root));
    },
  };
  // Ask TS to enumerate Svelte files using exactly this config’s include/exclude rules.
  const parsed = ts.getParsedCommandLineOfConfigFile(path, undefined, host, undefined, undefined, [
    { extension: '.svelte', isMixedContent: true, scriptKind: ts.ScriptKind.Deferred },
  ]);
  if (!parsed) {
    return undefined;
  }
  const errors = diagnostics(parsed.errors, root);
  if (
    path.endsWith('tsconfig.build.json') &&
    parsed.raw.include?.includes('.svelte-kit/package-input/**/*')
  ) {
    for (const row of errors) {
      if (row.code === 18003) {
        row.reason = 'temporary-build-input';
      }
    }
  }
  result.unresolved.push(...errors);
  // The compiler replaces invalid byte sequences before parsing, even inside comments.
  for (const file of parsed.fileNames) {
    if (ts.sys.fileExists(file) && !isUtf8(readFileSync(file))) {
      result.unresolved.push({ file: sourcePath(root, file), code: 'invalid-utf8' });
    }
  }
  if (parsed.options.noCheck) {
    result.unresolved.push({ code: 'noCheck' });
  }
  if (parsed.projectReferences?.length) {
    result.unresolved.push({ code: 'project-references' });
  }
  return parsed;
}

function checkedSource(source, options) {
  if (source.isDeclarationFile || source.scriptKind === ts.ScriptKind.JSON) {
    return undefined;
  }
  if (source.checkJsDirective?.enabled === false) {
    return 'disabled-file';
  }
  if (ts.isSourceFileJS(source) && !options.checkJs && !source.checkJsDirective?.enabled) {
    return 'unchecked-js';
  }
  return undefined;
}

function collectRoots(parsed, program, result, display) {
  for (const source of program.getSourceFiles()) {
    const code = checkedSource(source, parsed.options);
    if (code) {
      result.unresolved.push({ file: display(source.fileName), code });
    }
  }
  const sources = [];
  for (const path of parsed.fileNames) {
    const file = display(path);
    const source = program.getSourceFile(path);
    if (!source) {
      result.unresolved.push({ file, code: 'missing-source' });
    } else if (
      source.isDeclarationFile ||
      source.scriptKind === ts.ScriptKind.JSON ||
      result.generatedContext.some((row) => row.file === file)
    ) {
      result.context.push(file);
    } else {
      sources.push(source);
    }
  }
  if (!sources.length) {
    result.unresolved.push({ code: 'empty-project' });
  }
  return sources;
}

export function reviewProject(root, config, ruleset, categoryOf, generated) {
  const path = resolve(root, config);
  const result = {
    ruleset,
    project: sourcePath(root, path),
    typescript: ts.version,
    state: 'unresolved',
    files: 0,
    roots: [],
    context: [],
    components: [],
    componentImports: [],
    declarationImports: [],
    generatedContext: [],
    excludedRoots: [],
    unresolved: [],
    returns: { explicit: 0, contextual: 0, overload: 0, inferred: 0 },
    hints: [],
  };
  const parsed = parseProject(path, root, result);
  if (!parsed || result.unresolved.length) {
    return result;
  }
  const components = componentInputs(parsed, result, (file) => sourcePath(root, file));
  if (result.unresolved.some((row) => row.code !== 'svelte')) {
    return result;
  }
  // A missing side-effect import normally produces no diagnostic.
  const options = { ...parsed.options, noUncheckedSideEffectImports: true };
  const display = (file) => sourcePath(root, components.get(file)?.path ?? file);
  const host = projectHost(
    options,
    components,
    generatedInputs(root, result, generated),
    result,
    display,
  );
  const rootNames = [...parsed.fileNames, ...componentTypes(components, parsed, result, display)];
  const program = ts.createProgram({ rootNames, options, host });
  result.unresolved.push(...diagnostics(ts.getPreEmitDiagnostics(program), root, components));
  componentImports(program, components, result, display);
  const sources = collectRoots(parsed, program, result, display);
  const available = availableRoots(program, sources, result, { root, generated, host, display });
  if (!available) {
    return result;
  }
  reviewRoots(available, result, root, categoryOf, components);
  result.files = available.sources.length;
  result.roots = available.sources.map((source) => display(source.fileName));
  result.state = result.unresolved.length ? 'partial-ts' : 'checked-ts';
  return result;
}

function writeLine(stream, ...parts) {
  stream.write(`${parts.join(' ')}\n`);
}

export function runProject(root, opts, ruleset, categoryOf, generated) {
  const result = reviewProject(root, opts.project, ruleset, categoryOf, generated);
  if (opts.json) {
    writeLine(process.stdout, JSON.stringify(result, null, 2));
  } else {
    for (const d of result.unresolved) {
      writeLine(process.stderr, d.file ?? result.project, d.line ?? '', d.code, d.reason ?? '');
    }
    for (const row of result.generatedContext) {
      writeLine(process.stderr, row.file, 'generated-context', row.unchecked);
    }
    if (opts.list) {
      for (const file of result.excludedRoots) {
        writeLine(process.stderr, file, 'excluded-root');
      }
      for (const row of result.hints) {
        writeLine(
          process.stdout,
          row.file,
          row.line,
          row.col,
          row.rule,
          row.detail,
          PROJECT_MESSAGES[row.rule],
        );
      }
    }
    writeLine(
      process.stdout,
      ruleset,
      result.project,
      result.state,
      '文件',
      result.files,
      '组件输入',
      result.components.length,
      '仅声明导入',
      result.declarationImports.length,
      '提示',
      result.hints.length,
      '未决',
      result.unresolved.length,
    );
  }
  return result.unresolved.length ? 2 : 0;
}
