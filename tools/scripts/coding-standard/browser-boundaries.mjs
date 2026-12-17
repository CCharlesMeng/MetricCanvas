import ts from 'typescript';
import { sensitiveInput } from './disclosure.mjs';
import { traceInput } from './node-boundaries.mjs';

export const BROWSER_MESSAGES = {
  'nonce-random-source': 'G.OTH.01 普通随机值用于脚本或样式元素的 nonce，复核随机源与生成责任',
  'template-input': 'G.EDV.05 外部输入参与组件模板编译，核实来源与允许的模板范围',
  'storage-sensitive-source': 'G.WST.01 网页存储的值来自需复核的来源，核对授权、脱敏和保存期限',
  'session-persistence': 'G.WST.02 会话存储值写入持久存储，核实清理策略和用户意愿',
  'database-sensitive-source': 'G.WSQ.01 浏览器数据库写入需复核的值，核实离线需求与字段分级',
  'control-html-output': 'G.EDV.03 表单控件值进入 HTML 输出位置，核实该上下文的处理方式',
};
const STORAGE = new Set(['sessionStorage', 'localStorage']);
const CONTROLS = new Set(['HTMLInputElement', 'HTMLTextAreaElement']);

function libraryOwner(node, ctx) {
  const symbol = ctx.checker.getSymbolAtLocation(node);
  const declaration = symbol?.declarations?.find((d) =>
    ctx.program.isSourceFileDefaultLibrary(d.getSourceFile()),
  );
  return declaration?.parent.name?.text;
}

// A value typed as Storage need not be either of the two browser globals.
function storageName(call, ctx, member) {
  const ref = call.expression;
  if (!ts.isPropertyAccessExpression(ref) || libraryOwner(ref.name, ctx) !== 'Storage') {
    return undefined;
  }
  const name = member(ref.expression, ctx)?.name?.text;
  return STORAGE.has(name) ? name : undefined;
}

function sessionRead(node, trace, member) {
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
  ) {
    const input = trace.read(node.left);
    return input && { source: 'session', mode: 'fallback' };
  }
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) {
    return undefined;
  }
  if (
    node.expression.name.text !== 'getItem' ||
    storageName(node, trace.ctx, member) !== 'sessionStorage'
  ) {
    return undefined;
  }
  return { source: 'session', mode: 'direct' };
}

function storeValue(call, ctx, member) {
  const name = storageName(call, ctx, member);
  const value = call.arguments[1];
  if (!name || !value) {
    return;
  }
  const input = traceInput(value, ctx, sensitiveInput);
  if (input) {
    ctx.report('storage-sensitive-source', value, `${name}/${input.source}`);
  }
  if (name === 'localStorage') {
    const session = traceInput(value, ctx, (node, trace) => sessionRead(node, trace, member));
    if (session) {
      ctx.report('session-persistence', value, session.mode);
    }
  }
}

function database(call, ctx) {
  const ref = call.expression;
  const value = call.arguments[0];
  if (!value || libraryOwner(ref.name, ctx) !== 'IDBObjectStore') {
    return;
  }
  const input = traceInput(value, ctx, sensitiveInput);
  if (input) {
    ctx.report('database-sensitive-source', value, `${ref.name.text}/${input.source}`);
  }
}

function inputValue(node, { ctx }) {
  if (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === 'value' &&
    CONTROLS.has(libraryOwner(node.name, ctx))
  ) {
    return { source: 'control', mode: 'direct' };
  }
  return undefined;
}

function htmlValue(name, value, ctx) {
  if (!value) {
    return;
  }
  const owner = libraryOwner(name, ctx);
  if (owner !== 'Element' && owner !== 'ShadowRoot') {
    return;
  }
  if (traceInput(value, ctx, inputValue)) {
    ctx.report('control-html-output', value, name.text);
  }
}

function ordinaryRandom(node, trace, member) {
  if (!ts.isCallExpression(node)) {
    return undefined;
  }
  const ref = node.expression;
  const declaration = member(ref, trace.ctx);
  if (declaration?.name?.text === 'random' && declaration.parent.name?.text === 'Math') {
    return { source: 'ordinary', mode: 'direct' };
  }
  if (declaration?.name?.text === 'String' && node.arguments.length === 1) {
    return trace.read(node.arguments[0]);
  }
  if (
    ts.isPropertyAccessExpression(ref) &&
    ref.name.text === 'toString' &&
    libraryOwner(ref.name, trace.ctx) === 'Number'
  ) {
    return trace.read(ref.expression);
  }
  return undefined;
}

function nonceSource(target, value, ctx, member) {
  const owner = ctx.builtinAt(target.expression);
  if (owner !== 'HTMLScriptElement' && owner !== 'HTMLStyleElement') {
    return;
  }
  if (libraryOwner(target.name, ctx) !== 'HTMLOrSVGElement') {
    return;
  }
  if (traceInput(value, ctx, (node, trace) => ordinaryRandom(node, trace, member))) {
    ctx.report('nonce-random-source', value, owner);
  }
}

export function browserWrite(node, ctx, member) {
  const left = node.left;
  if (
    node.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
    !ts.isPropertyAccessExpression(left)
  ) {
    return;
  }
  if (left.name.text === 'innerHTML' || left.name.text === 'outerHTML') {
    htmlValue(left.name, node.right, ctx);
    return;
  }
  if (left.name.text === 'nonce') {
    nonceSource(left, node.right, ctx, member);
  }
}

export function browserCall(call, ctx, member) {
  compilerInput(call, ctx);
  const ref = call.expression;
  if (!ts.isPropertyAccessExpression(ref)) {
    return;
  }
  const name = ref.name.text;
  if (name === 'setItem') {
    storeValue(call, ctx, member);
    return;
  }
  if (name === 'put' || name === 'add') {
    database(call, ctx);
    return;
  }
  if (name === 'insertAdjacentHTML') {
    htmlValue(ref.name, call.arguments[1], ctx);
  }
}

function compilerInput(call, ctx) {
  const declaration = ctx.checker.getResolvedSignature(call)?.getDeclaration();
  if (declaration?.name?.text !== 'compile' || !ts.isFunctionDeclaration(declaration)) {
    return;
  }
  const source = declaration.getSourceFile();
  const path = source.fileName.replaceAll('\\', '/');
  if (!source.isDeclarationFile || !path.endsWith('/node_modules/svelte/types/index.d.ts')) {
    return;
  }
  if (ts.findAncestor(declaration, ts.isModuleDeclaration)?.name.text !== 'svelte/compiler') {
    return;
  }
  const argument = call.arguments[0];
  const input = argument && (traceInput(argument, ctx) ?? traceInput(argument, ctx, inputValue));
  if (input) {
    ctx.report('template-input', argument, `${input.source}/${input.mode}`);
  }
}
