import ts from 'typescript';

export const NODE_MESSAGES = {
  'node-command-input': 'P.13 G.NOD.01 外部输入到达进程执行入口，复核来源、参数边界和校验路径',
  'node-file-input': 'P.13 G.NOD.02 外部输入参与文件路径，复核范围判断与实际归属',
  'node-sql-input': 'P.13 G.NOD.03 外部输入参与 SQLite 语句文本，复核参数绑定和标识符约束',
  'node-inflate-budget': 'G.NOD.04 同步解压未见可判定的输出上限，复核资源预算和外层封装',
  'node-header-input': 'P.13 G.NOD.07 外部输入参与响应头值，核实允许值和响应策略',
};
const COMMANDS = new Set(['exec', 'execSync', 'execFile', 'execFileSync', 'spawn', 'spawnSync']);
const FILES = new Set([
  'readFile',
  'readFileSync',
  'writeFile',
  'writeFileSync',
  'open',
  'openSync',
  'createReadStream',
  'createWriteStream',
  'appendFile',
  'appendFileSync',
]);
const PATHS = new Set(['normalize', 'resolve', 'join']);
const INFLATE = new Set([
  'gunzipSync',
  'unzipSync',
  'inflateSync',
  'inflateRawSync',
  'brotliDecompressSync',
]);
const S = ts.SyntaxKind;

// Dispatch by the resolved declaration. Similar method names and unrelated ambient modules
// cannot establish the identity of a Node API.
function moduleName(declaration) {
  const source = declaration?.getSourceFile();
  if (!source?.isDeclarationFile) {
    return undefined;
  }
  const path = source.fileName.replaceAll('\\', '/');
  return /\/node_modules\/@types\/node\/(?<module>[a-z_/]+)\.d\.ts$/.exec(path)?.groups.module;
}

function signature(call, ctx) {
  const declaration = ctx.checker.getResolvedSignature(call)?.getDeclaration();
  return {
    module: moduleName(declaration),
    name: declaration?.name?.text,
    owner: declaration?.parent.name?.text,
  };
}

function property(node, ctx) {
  if (!ts.isPropertyAccessExpression(node)) {
    return undefined;
  }
  const declaration = ctx.checker.getSymbolAtLocation(node.name)?.valueDeclaration;
  const owner = declaration?.parent.name?.text;
  const module = moduleName(declaration);
  if (module === 'process' && owner === 'Process' && ['env', 'argv'].includes(node.name.text)) {
    return node.name.text;
  }
  if (module === 'http' && owner === 'IncomingMessage' && node.name.text === 'headers') {
    return 'headers';
  }
  return undefined;
}

function constant(node, ctx) {
  const declaration = ctx.checker.getSymbolAtLocation(node)?.valueDeclaration;
  if (
    declaration &&
    ts.isVariableDeclaration(declaration) &&
    declaration.parent.flags & ts.NodeFlags.Const &&
    declaration.getSourceFile() === node.getSourceFile() &&
    declaration.end < node.pos
  ) {
    return declaration.initializer;
  }
  return undefined;
}

function firstInput(nodes, ctx, seen, mode) {
  for (const part of nodes) {
    const input = inputSource(part, ctx, seen);
    if (input) {
      return { source: input.source, mode };
    }
  }
  return undefined;
}

function composed(node, ctx, seen) {
  if (ts.isTemplateExpression(node)) {
    return firstInput(
      node.templateSpans.map((span) => span.expression),
      ctx,
      seen,
      'template',
    );
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === S.PlusToken) {
    if (ctx.checker.getTypeAtLocation(node).flags & ts.TypeFlags.StringLike) {
      return firstInput([node.left, node.right], ctx, seen, 'concat');
    }
  }
  if (ts.isCallExpression(node)) {
    const api = signature(node, ctx);
    if (api.module === 'path' && PATHS.has(api.name)) {
      return firstInput(node.arguments, ctx, seen, api.name);
    }
  }
  return undefined;
}

// Deliberately stop at other calls, mutable variables, cross-file aliases and long chains.
// A resolved input says nothing about the presence or correctness of a preceding guard.
function inputSource(expression, ctx, seen = new Set()) {
  const node = ts.skipOuterExpressions(expression);
  if (seen.has(node) || seen.size >= 32) {
    return undefined;
  }
  seen.add(node);
  if (ts.isIdentifier(node)) {
    const value = constant(node, ctx);
    return value && inputSource(value, ctx, seen);
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const source = property(ts.skipOuterExpressions(node.expression), ctx);
    return source && { source, mode: 'direct' };
  }
  return composed(node, ctx, seen);
}

function sink(api) {
  if (api.module === 'child_process' && COMMANDS.has(api.name)) {
    return ['node-command-input', 0];
  }
  if (!api.owner && ['fs', 'fs/promises'].includes(api.module) && FILES.has(api.name)) {
    return ['node-file-input', 0];
  }
  if (
    api.module === 'sqlite' &&
    api.owner === 'DatabaseSync' &&
    ['prepare', 'exec'].includes(api.name)
  ) {
    return ['node-sql-input', 0];
  }
  if (api.module === 'http' && api.owner === 'OutgoingMessage' && api.name === 'setHeader') {
    return ['node-header-input', 1];
  }
  return undefined;
}

function budget(options) {
  if (!options) {
    return 'default';
  }
  if (!ts.isObjectLiteralExpression(options)) {
    return 'options';
  }
  for (const item of [...options.properties].reverse()) {
    if (ts.isSpreadAssignment(item) || ts.isComputedPropertyName(item.name)) {
      return 'options';
    }
    if (item.name.text === 'maxOutputLength') {
      return ts.isPropertyAssignment(item) &&
        ts.isNumericLiteral(item.initializer) &&
        Number.isSafeInteger(Number(item.initializer.text)) &&
        Number(item.initializer.text) > 0
        ? undefined
        : 'options';
    }
  }
  return 'default';
}

export function nodeReview(call, ctx) {
  const api = signature(call, ctx);
  if (!api.module) {
    return;
  }
  if (api.module === 'zlib' && INFLATE.has(api.name)) {
    const detail = budget(call.arguments[1]);
    if (detail) {
      ctx.report('node-inflate-budget', call.expression, detail);
    }
    return;
  }
  const target = sink(api);
  if (!target) {
    return;
  }
  const argument = call.arguments[target[1]];
  const input = argument && inputSource(argument, ctx);
  if (input) {
    ctx.report(target[0], argument, `${input.source}/${input.mode}`);
  }
}
