import ts from 'typescript';
import { libraryMember } from './globals.mjs';

export const LIFECYCLE_MESSAGES = {
  'listener-review': 'G.MEM.01 未见同文件直接配对的注销，核实生命周期与取消机制',
  'interval-review': 'G.MEM.02 重复计时器未见同文件直接清除，核实句柄转交与销毁',
  'loop-dom-replace': 'P.18 循环内调用 DOM 替换方法，核实重建范围和节点身份',
  'script-source': 'G.OTH.02 设置脚本元素地址，核实来源、版本与分发约定',
};
const S = ts.SyntaxKind;
const LISTENERS = new Set(['addEventListener', 'removeEventListener']);
const REPLACE = new Set(['replaceChildren', 'replaceChild', 'replaceWith']);
const TIMERS = new Set(['setInterval', 'clearInterval', 'clearTimeout']);

function captureMode(options) {
  if (!options || options.kind === S.FalseKeyword) {
    return 'bubble';
  }
  if (options.kind === S.TrueKeyword) {
    return 'capture';
  }
  if (!ts.isObjectLiteralExpression(options)) {
    return undefined;
  }
  let mode = 'bubble';
  for (const prop of options.properties) {
    if (!prop.name || !ts.isIdentifier(prop.name) || prop.name.text === 'signal') {
      return undefined;
    }
    if (prop.name.text === 'once' && prop.initializer?.kind !== S.FalseKeyword) {
      return undefined;
    }
    if (prop.name.text === 'capture') {
      mode = prop.initializer && captureBoolean(prop.initializer);
    }
  }
  return mode;
}

function captureBoolean(value) {
  if (value.kind === S.TrueKeyword) {
    return 'capture';
  }
  return value.kind === S.FalseKeyword ? 'bubble' : undefined;
}

function listener(call, target, name, state) {
  const [event, handler, options] = call.arguments;
  if (!ts.isIdentifier(target) || !event || !ts.isStringLiteralLike(event)) {
    return;
  }
  if (!handler) {
    return;
  }
  const capture = captureMode(options);
  const receiver = state.ctx.checker.getSymbolAtLocation(target);
  if (!capture || !receiver) {
    return;
  }
  if (ts.isArrowFunction(handler) || ts.isFunctionExpression(handler)) {
    if (name === 'addEventListener') {
      state.events.push({ node: handler, capture: 'inline' });
    }
    return;
  }
  if (!ts.isIdentifier(handler)) {
    return;
  }
  const callback = state.ctx.checker.getSymbolAtLocation(handler);
  if (callback) {
    const key = JSON.stringify([
      symbolId(state, receiver),
      event.text,
      symbolId(state, callback),
      capture,
    ]);
    if (name === 'addEventListener') {
      state.events.push({ key, node: call.expression, capture });
    } else {
      state.removed.add(key);
    }
  }
}

function symbolId(state, symbol) {
  if (!state.ids.has(symbol)) {
    state.ids.set(symbol, state.ids.size);
  }
  return state.ids.get(symbol);
}

function clearTimer(call, state) {
  const arg = call.arguments[0];
  if (arg && ts.isIdentifier(arg)) {
    state.cleared.add(state.ctx.checker.getSymbolAtLocation(arg));
  }
}

function timer(call, state) {
  const ref = call.expression;
  const key = ts.isPropertyAccessExpression(ref) ? ref.name : ref;
  if (!ts.isIdentifier(key) || !TIMERS.has(key.text)) {
    return;
  }
  const declaration = libraryMember(ref, state.ctx);
  if (!declaration?.name || !TIMERS.has(declaration.name.text)) {
    return;
  }
  if (declaration.name.text !== 'setInterval') {
    clearTimer(call, state);
    return;
  }
  const parent = call.parent;
  if (ts.isExpressionStatement(parent)) {
    state.intervals.push({ node: ref, detail: 'discarded' });
    return;
  }
  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
    const symbol = state.ctx.checker.getSymbolAtLocation(parent.name);
    if (symbol) {
      state.intervals.push({ symbol, node: ref, detail: 'binding' });
    }
  }
}

function inLoop(node) {
  for (let p = node.parent; p && !ts.isFunctionLike(p); p = p.parent) {
    if (ts.isIterationStatement(p, false)) {
      return true;
    }
  }
  return false;
}

function domCall(call, state) {
  const ref = call.expression;
  if (!ts.isPropertyAccessExpression(ref)) {
    return;
  }
  const name = ref.name.text;
  if (!LISTENERS.has(name) && !REPLACE.has(name)) {
    return;
  }
  const symbol = state.ctx.checker.getSymbolAtLocation(ref.name);
  if (
    !symbol?.declarations?.some((d) =>
      state.ctx.program.isSourceFileDefaultLibrary(d.getSourceFile()),
    )
  ) {
    return;
  }
  if (LISTENERS.has(name)) {
    listener(call, ref.expression, name, state);
    return;
  }
  if (inLoop(call)) {
    state.ctx.report('loop-dom-replace', ref, name);
  }
}

function scriptSource(node, ctx) {
  if (
    node.name.text === 'src' &&
    ts.isAssignmentTarget(node) &&
    ctx.builtinAt(node.expression) === 'HTMLScriptElement'
  ) {
    ctx.report('script-source', node);
  }
}

export function lifecycleReview(ctx) {
  const state = {
    ctx,
    events: [],
    ids: new Map(),
    removed: new Set(),
    intervals: [],
    cleared: new Set(),
  };
  return {
    visit(node) {
      if (ts.isCallExpression(node)) {
        timer(node, state);
        domCall(node, state);
        return;
      }
      if (ts.isPropertyAccessExpression(node)) {
        scriptSource(node, ctx);
      }
    },
    finish() {
      for (const row of state.events) {
        if (!state.removed.has(row.key)) {
          ctx.report('listener-review', row.node, row.capture);
        }
      }
      for (const { symbol, node, detail } of state.intervals) {
        if (!symbol || !state.cleared.has(symbol)) {
          ctx.report('interval-review', node, detail);
        }
      }
    },
  };
}
