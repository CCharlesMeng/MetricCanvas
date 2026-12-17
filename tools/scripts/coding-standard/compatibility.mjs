import { basename } from 'node:path';
import ts from 'typescript';

export const COMPATIBILITY_MESSAGES = {
  'library-target': 'P.19 标准库成员的声明版本晚于编译目标，核对运行环境及兼容层',
  'window-target': 'G.CORS.01 窗口消息使用通配目标，复核目标身份与通信契约',
};

// Target is a review reference only. A newer lib may be an intentional runtime guarantee.
function edition(declaration, ctx) {
  const source = declaration.getSourceFile();
  if (!ctx.program.isSourceFileDefaultLibrary(source)) {
    return undefined;
  }
  const match = /^lib\.es(?<edition>20\d\d|5)\..*d\.ts$/.exec(basename(source.fileName));
  return match && Number(match.groups.edition);
}

function libraryTarget(name, ctx) {
  const target = ts.ScriptTarget[ctx.program.getCompilerOptions().target];
  if (!target || !/^ES(?:20\d\d|5)$/.test(target)) {
    return;
  }
  const declarations = ctx.checker.getSymbolAtLocation(name)?.declarations;
  if (!declarations?.length) {
    return;
  }
  const years = declarations.map((d) => edition(d, ctx));
  if (years.every((year) => year && year > Number(target.slice(2)))) {
    ctx.report('library-target', name, `ES${Math.min(...years)}/${target}`);
  }
}

function wildcard(node) {
  return ts.isStringLiteralLike(node) && node.text === '*';
}

function optionsTarget(options) {
  for (const property of [...options.properties].reverse()) {
    if (ts.isSpreadAssignment(property) || ts.isComputedPropertyName(property.name)) {
      return undefined;
    }
    if (property.name.text === 'targetOrigin') {
      return ts.isPropertyAssignment(property)
        ? ts.skipParentheses(property.initializer)
        : undefined;
    }
  }
  return undefined;
}

function windowTarget(call, ctx) {
  if (call.arguments.length < 2) {
    return;
  }
  const declaration = ctx.checker.getResolvedSignature(call)?.getDeclaration();
  if (!declaration || !ctx.program.isSourceFileDefaultLibrary(declaration.getSourceFile())) {
    return;
  }
  const owner = declaration.parent;
  if (!ts.isInterfaceDeclaration(owner) || owner.name.text !== 'Window') {
    return;
  }
  const target = ts.skipParentheses(call.arguments[1]);
  if (wildcard(target)) {
    ctx.report('window-target', target, 'argument');
    return;
  }
  if (ts.isObjectLiteralExpression(target)) {
    const origin = optionsTarget(target);
    if (origin && wildcard(origin)) {
      ctx.report('window-target', origin, 'options');
    }
  }
}

export function compatibilityCall(node, ctx) {
  const ref = node.expression;
  if (!ts.isPropertyAccessExpression(ref)) {
    return;
  }
  libraryTarget(ref.name, ctx);
  if (ref.name.text === 'postMessage') {
    windowTarget(node, ctx);
  }
}
