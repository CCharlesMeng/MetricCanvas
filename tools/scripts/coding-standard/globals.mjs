import ts from 'typescript';
import { BROWSER_MESSAGES, browserCall, browserWrite } from './browser-boundaries.mjs';
import { COMPATIBILITY_MESSAGES, compatibilityCall } from './compatibility.mjs';
import { DISCLOSURE_MESSAGES, LOG_METHODS, outputReview } from './disclosure.mjs';
import { NODE_MESSAGES, nodeModuleName, nodeReview } from './node-boundaries.mjs';
import { aliasTarget } from './project-modules.mjs';

export const GLOBAL_MESSAGES = {
  ...BROWSER_MESSAGES,
  ...DISCLOSURE_MESSAGES,
  ...NODE_MESSAGES,
  ...COMPATIBILITY_MESSAGES,
  'global-eval': 'G.AOD.01 标准库 eval 调用，核实来源与可替代性',
  'timer-string': 'G.AOD.02 标准浏览器定时器接收字符串，核实回调契约',
  'product-console': 'G.AOD.03 产品目录控制台输出，核实构建入口和诊断必要性',
  'native-dialog': 'G.AOD.04 原生对话框调用，核实确认、取消与焦点行为',
  'builtin-prototype-write': 'G.OBJ.07 内置原型写入，核实作用范围和兼容层',
  'prototype-inheritance': 'P.07 用 Object.create 设置原型，核实继承与构造行为',
  'script-binding': 'G.SCO.01 脚本顶层值声明，核实全局可见性和模块入口',
  'decorator-use': 'G.DEC.01-TS 装饰器使用点，核实框架依赖与配置',
};

const DIALOGS = new Set(['alert', 'confirm', 'prompt']);
const TIMERS = new Set(['setTimeout', 'setInterval']);
const MUTATIONS = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf']);
const S = ts.SyntaxKind;

// Only immutable aliases preserve the declared source. A matching signature alone is insufficient.
function origin(node, ctx) {
  let current = ts.skipParentheses(node);
  const seen = new Set();
  while (ts.isIdentifier(current) && !seen.has(current)) {
    seen.add(current);
    const symbol = aliasTarget(ctx.checker.getSymbolAtLocation(current), ctx.checker);
    const d = symbol?.valueDeclaration;
    if (
      !d ||
      !ts.isVariableDeclaration(d) ||
      !d.initializer ||
      !(d.parent.flags & ts.NodeFlags.Const)
    ) {
      break;
    }
    current = ts.skipParentheses(d.initializer);
  }
  return current;
}

function libraryDeclaration(symbol, ctx) {
  return symbol?.declarations?.find((d) =>
    ctx.program.isSourceFileDefaultLibrary(d.getSourceFile()),
  );
}

// Parameter types such as Console and Window do not identify the actual receiver.
function libraryReceiver(node, ctx) {
  let base = origin(node, ctx);
  const seen = new Set();
  while (ts.isPropertyAccessExpression(base)) {
    if (seen.has(base) || !libraryDeclaration(ctx.checker.getSymbolAtLocation(base), ctx)) {
      return false;
    }
    seen.add(base);
    base = origin(base.expression, ctx);
  }
  if (!ts.isIdentifier(base)) {
    return false;
  }
  const symbol = ctx.checker.getSymbolAtLocation(base);
  if (symbol?.name === 'globalThis' && !symbol.declarations?.length) {
    return true;
  }
  return Boolean(libraryDeclaration(symbol, ctx));
}

export function libraryMember(node, ctx) {
  const ref = origin(node, ctx);
  if (!ts.isIdentifier(ref) && !ts.isPropertyAccessExpression(ref)) {
    return undefined;
  }
  const decl = libraryDeclaration(ctx.checker.getSymbolAtLocation(ref), ctx);
  if (decl && ts.isPropertyAccessExpression(ref) && !libraryReceiver(ref.expression, ctx)) {
    return undefined;
  }
  return decl;
}

function builtinPrototype(target, ctx) {
  const ref = origin(target, ctx);
  if (!ts.isPropertyAccessExpression(ref) || ref.name.text !== 'prototype') {
    return false;
  }
  const decl = libraryMember(ref, ctx);
  return (
    !!decl &&
    ts.isInterfaceDeclaration(decl.parent) &&
    decl.parent.name.text.endsWith('Constructor')
  );
}

function propertyWrite(node, ctx) {
  if (!ts.isAssignmentTarget(node) && !ts.isDeleteExpression(node.parent)) {
    return;
  }
  if (builtinPrototype(node.expression, ctx)) {
    ctx.report('builtin-prototype-write', node);
  }
}

function objectCall(node, name, ctx) {
  const target = node.arguments[0];
  if (!target) {
    return;
  }
  if (MUTATIONS.has(name) && builtinPrototype(target, ctx)) {
    ctx.report('builtin-prototype-write', target, name);
  }
  if (
    name !== 'create' ||
    !ts.isPropertyAccessExpression(target) ||
    target.name.text !== 'prototype'
  ) {
    return;
  }
  const assignment = node.parent;
  if (
    ts.isBinaryExpression(assignment) &&
    assignment.operatorToken.kind === S.EqualsToken &&
    ts.isPropertyAccessExpression(assignment.left) &&
    assignment.left.name.text === 'prototype'
  ) {
    ctx.report('prototype-inheritance', assignment.left);
  }
}

function platformCall(node, name, ctx) {
  if (name === 'fetch') {
    ctx.effects.fetch(node.expression);
  } else if (name === 'eval') {
    ctx.report('global-eval', node.expression);
  } else if (DIALOGS.has(name)) {
    ctx.report('native-dialog', node.expression, name);
  } else if (TIMERS.has(name) && node.arguments.length) {
    const handler = node.arguments[0];
    if (ctx.checker.getTypeAtLocation(handler).flags & ts.TypeFlags.StringLike) {
      ctx.report('timer-string', handler, name);
    }
  }
}

function nodeConsoleMember(ref, ctx) {
  if (!ts.isPropertyAccessExpression(ref) || !LOG_METHODS.has(ref.name.text)) {
    return undefined;
  }
  const base = origin(ref.expression, ctx);
  if (!ts.isIdentifier(base) || base.text !== 'console') {
    return undefined;
  }
  const declarations = ctx.checker.getSymbolAtLocation(base)?.declarations;
  if (!declarations?.some((d) => ['globals', 'console'].includes(nodeModuleName(d)))) {
    return undefined;
  }
  return ctx.checker
    .getSymbolAtLocation(ref.name)
    ?.declarations?.find((d) => nodeModuleName(d) === 'console');
}

function standardCall(node, ctx) {
  compatibilityCall(node, ctx);
  browserCall(node, ctx, libraryMember);
  nodeReview(node, ctx);
  const decl = libraryMember(node.expression, ctx);
  outputReview(node, decl ?? nodeConsoleMember(node.expression, ctx), ctx);
  if (!decl?.name || !ts.isIdentifier(decl.name)) {
    return;
  }
  const owner = ts.isInterfaceDeclaration(decl.parent) ? decl.parent.name.text : undefined;
  const name = decl.name.text;
  if (owner === 'ObjectConstructor') {
    objectCall(node, name, ctx);
  } else if (owner === 'Console' && ctx.product) {
    ctx.report('product-console', node.expression, name);
  } else if (
    ts.isFunctionDeclaration(decl) ||
    owner === 'Window' ||
    owner === 'WindowOrWorkerGlobalScope'
  ) {
    platformCall(node, name, ctx);
  }
}

function scriptBindings(source, ctx) {
  if (ts.isExternalModule(source) || source.commonJsModuleIndicator) {
    return;
  }
  for (const statement of source.statements) {
    if (ts.getModifiers(statement)?.some((m) => m.kind === S.DeclareKeyword)) {
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      for (const d of statement.declarationList.declarations) {
        ctx.report('script-binding', d.name);
      }
    } else if (
      (ts.isFunctionDeclaration(statement) && statement.body) ||
      ts.isClassDeclaration(statement) ||
      ts.isEnumDeclaration(statement)
    ) {
      ctx.report('script-binding', statement.name);
    }
  }
}

const CHECKS = new Map([
  [S.SourceFile, scriptBindings],
  [S.BinaryExpression, (node, ctx) => browserWrite(node, ctx, libraryMember)],
  [S.CallExpression, standardCall],
  [S.NewExpression, (node, ctx) => outputReview(node, libraryMember(node.expression, ctx), ctx)],
  [S.PropertyAccessExpression, propertyWrite],
  [S.ElementAccessExpression, propertyWrite],
  [
    S.Decorator,
    (node, ctx) =>
      ctx.report(
        'decorator-use',
        node,
        ctx.program.getCompilerOptions().experimentalDecorators ? 'legacy' : 'standard',
      ),
  ],
]);
export function globalReview(node, ctx) {
  CHECKS.get(node.kind)?.(node, ctx);
}
