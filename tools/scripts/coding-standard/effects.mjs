/** Same implementation only. Record syntactic co-occurrence without inferring execution order. */
import ts from 'typescript';

export const EFFECT_MESSAGES = {
  'nonlocal-writes': 'P.03 同一函数写入多个外层绑定，核实初始化、批量更新与职责边界',
  'fetch-dom-branch': 'P.04 同一函数包含分支、标准 fetch 和 DOM 修改，核实适配层职责',
};

const DOM_OPERATIONS = new Set([
  'append',
  'appendChild',
  'insertBefore',
  'prepend',
  'removeChild',
  'replaceChild',
  'replaceChildren',
]);
const DOM_OWNERS = new Set(['Node', 'ParentNode', 'Document', 'DocumentFragment', 'Element']);

function owner(node) {
  for (let current = node; current.parent; current = current.parent) {
    const parent = current.parent;
    if (ts.isClassLike(parent)) {
      return undefined;
    }
    if (ts.isFunctionLike(parent)) {
      return parent.body === current ? parent : undefined;
    }
  }
  return undefined;
}

function externalWrite(node, symbol, groups) {
  const declaration = symbol.valueDeclaration;
  if (
    !declaration ||
    declaration.flags & ts.NodeFlags.Ambient ||
    declaration.getSourceFile() !== node.getSourceFile()
  ) {
    return;
  }
  if (
    !ts.isVariableDeclaration(declaration) &&
    !ts.isParameter(declaration) &&
    !ts.isBindingElement(declaration)
  ) {
    return;
  }
  const fn = owner(node);
  if (!fn || (declaration.pos >= fn.pos && declaration.end <= fn.end)) {
    return;
  }
  const writes = groups.get(fn) ?? new Map();
  if (!writes.has(symbol)) {
    writes.set(symbol, node);
  }
  groups.set(fn, writes);
}

function domChange(call, ctx) {
  const ref = call.expression;
  if (!ts.isPropertyAccessExpression(ref) || !DOM_OPERATIONS.has(ref.name.text)) {
    return false;
  }
  const declaration = ctx.checker.getResolvedSignature(call)?.getDeclaration();
  return (
    declaration &&
    ctx.program.isSourceFileDefaultLibrary(declaration.getSourceFile()) &&
    ts.isInterfaceDeclaration(declaration.parent) &&
    DOM_OWNERS.has(declaration.parent.name.text)
  );
}

function branch(node) {
  return ts.isIfStatement(node) || ts.isConditionalExpression(node) || ts.isSwitchStatement(node);
}

export function effectReview(ctx) {
  const writes = new Map();
  const branches = new Set();
  const dom = new Set();
  const transport = new Map();
  return {
    write(node, symbol) {
      externalWrite(node, symbol, writes);
    },
    fetch(node) {
      const fn = owner(node);
      if (fn && !transport.has(fn)) {
        transport.set(fn, node);
      }
    },
    visit(node) {
      if (branch(node)) {
        branches.add(owner(node));
        return;
      }
      if (ts.isCallExpression(node) && domChange(node, ctx)) {
        dom.add(owner(node));
      }
    },
    finish() {
      for (const group of writes.values()) {
        if (group.size > 1) {
          ctx.report('nonlocal-writes', group.values().next().value, String(group.size));
        }
      }
      for (const [fn, node] of transport) {
        if (branches.has(fn) && dom.has(fn)) {
          ctx.report('fetch-dom-branch', node);
        }
      }
    },
  };
}
