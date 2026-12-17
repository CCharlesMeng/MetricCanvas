import ts from 'typescript';
import { nodeModuleName, nodeProperty, traceInput } from './node-boundaries.mjs';

export const DISCLOSURE_MESSAGES = {
  'log-sensitive-source':
    'G.NOD.05 G.OTH.06 日志参数来自凭据头、请求头集合或完整环境，复核脱敏和受众',
  'log-external-input': 'G.NOD.06 日志参数直接使用外部输入，复核结构化编码和字段边界',
  'error-sensitive-source': 'G.ERR.04 G.OTH.06 异常消息使用需复核的来源，核实脱敏和可见范围',
  'serialized-headers': 'G.EDV.01 序列化完整请求头集合，核实结构约束与所需字段',
};
const CREDENTIAL_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
]);
export const LOG_METHODS = new Set(['log', 'info', 'warn', 'error', 'debug', 'trace']);
const ERRORS = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'URIError',
  'ReferenceError',
]);

function privateKey(name) {
  return name && CREDENTIAL_HEADERS.has(name.toLowerCase());
}

function headerField(node, ctx) {
  if (ts.isPropertyAccessExpression(node)) {
    return privateKey(node.name.text) && nodeProperty(node.expression, ctx) === 'headers';
  }
  if (ts.isElementAccessExpression(node)) {
    const key = node.argumentExpression;
    return (
      ts.isStringLiteralLike(key) &&
      privateKey(key.text) &&
      nodeProperty(node.expression, ctx) === 'headers'
    );
  }
  if (!ts.isCallExpression(node) || node.arguments.length !== 1) {
    return false;
  }
  const key = node.arguments[0];
  if (!ts.isStringLiteralLike(key) || !privateKey(key.text)) {
    return false;
  }
  const declaration = ctx.checker.getResolvedSignature(node)?.getDeclaration();
  return (
    declaration?.name?.text === 'get' &&
    declaration.parent.name?.text === 'Headers' &&
    ctx.program.isSourceFileDefaultLibrary(declaration.getSourceFile())
  );
}

function serialized(node, ctx) {
  if (!ts.isCallExpression(node) || node.arguments.length !== 1) {
    return false;
  }
  const declaration = ctx.checker.getResolvedSignature(node)?.getDeclaration();
  return (
    declaration?.name?.text === 'stringify' &&
    declaration.parent.name?.text === 'JSON' &&
    ctx.program.isSourceFileDefaultLibrary(declaration.getSourceFile())
  );
}

export function sensitiveInput(node, trace) {
  const { ctx } = trace;
  const name = nodeProperty(node, ctx);
  if (name === 'env' || name === 'headers') {
    return { source: name === 'env' ? 'environment' : 'header-bag', mode: 'direct' };
  }
  if (headerField(node, ctx)) {
    return { source: 'credential', mode: 'direct' };
  }
  if (serialized(node, ctx)) {
    const value = trace.read(node.arguments[0]);
    return value && { source: value.source, mode: 'json' };
  }
  return undefined;
}

function logArgument(node, ctx) {
  const sensitive = traceInput(node, ctx, sensitiveInput);
  const input = sensitive ?? traceInput(node, ctx);
  if (input) {
    ctx.report(
      sensitive ? 'log-sensitive-source' : 'log-external-input',
      node,
      `${input.source}/${input.mode}`,
    );
  }
}

function processStream(ref, ctx) {
  if (!ts.isPropertyAccessExpression(ref) || ref.name.text !== 'write') {
    return false;
  }
  const stream = ref.expression;
  if (!ts.isPropertyAccessExpression(stream) || !['stderr', 'stdout'].includes(stream.name.text)) {
    return false;
  }
  const declaration = ctx.checker.getSymbolAtLocation(stream.name)?.valueDeclaration;
  return nodeModuleName(declaration) === 'process' && declaration.parent.name?.text === 'Process';
}

export function outputReview(node, decl, ctx) {
  if (node.arguments?.length && processStream(node.expression, ctx)) {
    logArgument(node.arguments[0], ctx);
    return;
  }
  if (!decl || !node.arguments?.length) {
    return;
  }
  reviewBuiltin(node, decl, ctx);
}

function reviewBuiltin(node, decl, ctx) {
  const name = decl.name?.text;
  const owner = decl.parent.name?.text;
  const first = node.arguments[0];
  if (owner === 'Console' && LOG_METHODS.has(name)) {
    for (const argument of node.arguments) {
      logArgument(argument, ctx);
    }
    return;
  }
  if (owner === 'JSON' && name === 'stringify' && node.arguments.length === 1) {
    const input = traceInput(first, ctx, sensitiveInput);
    if (input?.source === 'header-bag' && input.mode === 'direct') {
      ctx.report('serialized-headers', first, 'header-bag');
    }
    return;
  }
  if (ERRORS.has(name) && (ts.isVariableDeclaration(decl) || ts.isInterfaceDeclaration(decl))) {
    const input = traceInput(first, ctx, sensitiveInput);
    if (input) {
      ctx.report('error-sensitive-source', first, `${input.source}/${input.mode}`);
    }
  }
}
