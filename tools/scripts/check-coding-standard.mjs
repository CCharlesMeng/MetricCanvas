/**
 * R10 编码规范硬门禁检查器（补充 ESLint 未覆盖的 R10 专属条款、JSX/TSX 缺口与增量函数行数）。
 * 规则与分工见 docs/agents/coding-standard-r10.md。
 *
 *   node tools/scripts/check-coding-standard.mjs --base <ref> [--head <ref>] [--merge-base] [--json]
 *   node tools/scripts/check-coding-standard.mjs --full [--head <ref>]        # 全量硬规则阻断
 *   node tools/scripts/check-coding-standard.mjs [--head <ref>] [--list]      # 存量统计，退出码 0
 *
 * 退出码：0 无新增（或全量无）硬规则命中；1 有硬规则命中；2 输入或解析失败（含非法 UTF-8 / 无效提交）。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'svelte/compiler';
import ts from 'typescript';

export const RULESET_VERSION = 'r10-v36';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const S = ts.SyntaxKind;

const unwrap = (n) => (n && ts.isParenthesizedExpression(n) ? unwrap(n.expression) : n);
const isEquality = (n) =>
  [S.EqualsEqualsToken, S.ExclamationEqualsToken].includes(n.operatorToken.kind);
const isNullLiteral = (n) => unwrap(n).kind === S.NullKeyword;
const isAssignment = (n) =>
  ts.isBinaryExpression(n) &&
  n.operatorToken.kind >= S.FirstAssignment &&
  n.operatorToken.kind <= S.LastAssignment;

const PROTOTYPE_METHODS = new Set(['hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable']);
const BIT_OPERATORS = new Set([
  S.LessThanLessThanToken,
  S.GreaterThanGreaterThanToken,
  S.GreaterThanGreaterThanGreaterThanToken,
  S.AmpersandToken,
  S.BarToken,
  S.CaretToken,
]);

function prototypeCall(node, covered) {
  if (!ts.isCallExpression(node)) {
    return undefined;
  }
  const callee = ts.skipOuterExpressions(node.expression);
  // ESLint sees parentheses, but not TS assertions on a method or a literal key.
  const methodCovered = covered && callee === unwrap(node.expression);
  if (ts.isPropertyAccessExpression(callee)) {
    return methodCovered ? undefined : callee.name.text;
  }
  if (!ts.isElementAccessExpression(callee)) {
    return undefined;
  }
  const key = ts.skipOuterExpressions(callee.argumentExpression);
  if (methodCovered && key === unwrap(callee.argumentExpression)) {
    return undefined;
  }
  return ts.isStringLiteralLike(key) ? key.text : undefined;
}

function assignedValue(node) {
  if (ts.isVariableDeclaration(node)) {
    return node.initializer;
  }
  if (isAssignment(node)) {
    return node.right;
  }
  return undefined;
}

function assignmentChain(node) {
  const value = assignedValue(node);
  if (!value || !isAssignment(ts.skipOuterExpressions(value))) {
    return undefined;
  }
  let outer = node;
  while (outer.parent && ts.isOuterExpression(outer.parent) && outer.parent.expression === outer) {
    outer = outer.parent;
  }
  if (outer.parent && assignedValue(outer.parent) === outer) {
    return undefined;
  }
  return { at: node };
}

function explicitNumber(node) {
  return (
    ts.isNumericLiteral(node) ||
    (ts.isPrefixUnaryExpression(node) &&
      [S.PlusToken, S.MinusToken].includes(node.operator) &&
      ts.isNumericLiteral(ts.skipParentheses(node.operand)))
  );
}

function constantBits(expression) {
  const node = ts.skipParentheses(expression);
  if (explicitNumber(node)) {
    return true;
  }
  if (ts.isPrefixUnaryExpression(node) && node.operator === S.TildeToken) {
    return constantBits(node.operand);
  }
  return (
    ts.isBinaryExpression(node) &&
    BIT_OPERATORS.has(node.operatorToken.kind) &&
    constantBits(node.left) &&
    constantBits(node.right)
  );
}

function enumLiteral(node) {
  if (!ts.isEnumMember(node) || !node.initializer) {
    return undefined;
  }
  const value = ts.skipParentheses(node.initializer);
  if (ts.isStringLiteralLike(value) || explicitNumber(value) || constantBits(value)) {
    return undefined;
  }
  return { at: value };
}

function controlBraces(node) {
  if (ts.isIfStatement(node)) {
    const hits = [];
    if (!ts.isBlock(node.thenStatement)) {
      hits.push({ at: node.thenStatement, scope: node });
    }
    const other = node.elseStatement;
    if (other && !ts.isIfStatement(other) && !ts.isBlock(other)) {
      hits.push({ at: other, scope: node });
    }
    return hits.length ? hits : undefined;
  }
  if (ts.isIterationStatement(node, false) && !ts.isBlock(node.statement)) {
    return { at: node.statement, scope: node };
  }
  return undefined;
}

function countConditionExpressions(expr) {
  const inner = ts.skipParentheses(expr);
  if (
    ts.isBinaryExpression(inner) &&
    (inner.operatorToken.kind === S.AmpersandAmpersandToken ||
      inner.operatorToken.kind === S.BarBarToken)
  ) {
    return countConditionExpressions(inner.left) + countConditionExpressions(inner.right);
  }
  return 1;
}

function ifConditionExpressions(node) {
  if (!ts.isIfStatement(node)) {
    return undefined;
  }
  const count = countConditionExpressions(node.expression);
  return count > 3 ? { at: node, scope: node.expression, detail: String(count) } : undefined;
}

function elseIfRequireElse(node) {
  const isElseIf =
    ts.isIfStatement(node) && ts.isIfStatement(node.parent) && node.parent.elseStatement === node;
  if (isElseIf && !node.elseStatement) {
    return { at: node };
  }
  return undefined;
}

function hasDirectUndefinedUnion(typeNode) {
  return (
    ts.isUnionTypeNode(typeNode) &&
    typeNode.types.some((member) => member.kind === S.UndefinedKeyword)
  );
}

function undefinedOptional(node) {
  const isMember =
    ts.isParameter(node) || ts.isPropertySignature(node) || ts.isPropertyDeclaration(node);
  if (!isMember || !node.type || !hasDirectUndefinedUnion(node.type)) {
    return undefined;
  }
  return { at: node.type, scope: node };
}

const CANONICAL_UINT = /^(?:0|[1-9]\d*)$/;

function isUnnecessaryPropertyQuoteText(text) {
  return CANONICAL_UINT.test(text);
}

function unnecessaryPropertyQuote(node) {
  if (!ts.isPropertyAssignment(node) || ts.isAssignmentTarget(node.parent)) {
    return undefined;
  }
  const key = node.name;
  if (ts.isStringLiteral(key) && isUnnecessaryPropertyQuoteText(key.text)) {
    return { at: key, scope: node };
  }
  return undefined;
}

const MAX_FUNCTION_LINES = 100;

function functionIdentity(node, ast) {
  if (node.name && ts.isIdentifier(node.name)) {
    return `fn:${node.name.text}`;
  }
  const parent = node.parent;
  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
    return `var:${parent.name.text}`;
  }
  if (
    ts.isPropertyAssignment(parent) &&
    (ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name))
  ) {
    return `prop:${parent.name.text}`;
  }
  if (ts.isCallExpression(parent)) {
    const callee = parent.expression.getText(ast).replace(/\s+/g, '');
    const firstArg = parent.arguments[0];
    if (firstArg && ts.isStringLiteralLike(firstArg)) {
      return `call:${callee}:${firstArg.text}`;
    }
    return `call:${callee}`;
  }
  const header = ast.text
    .slice(node.getStart(ast), node.body.getStart(ast))
    .replace(/\s+/g, ' ')
    .trim();
  return `anon:${createHash('sha256').update(header).digest('hex').slice(0, 16)}`;
}

function maxFunctionLines(node, ctx) {
  if (!ts.isFunctionLike(node) || !node.body) {
    return undefined;
  }
  const startLine = ctx.ast.getLineAndCharacterOfPosition(node.getStart(ctx.ast)).line;
  const endLine = ctx.ast.getLineAndCharacterOfPosition(node.end - 1).line;
  const lines = endLine - startLine + 1;
  if (lines > MAX_FUNCTION_LINES) {
    return { at: node, stableId: functionIdentity(node, ctx.ast), detail: String(lines) };
  }
  return undefined;
}

const DIRECTIVE_COMMENT =
  /^(?:\/\/|\/\*(?!\*))\s*(?:@ts-|@test-governance-|floor-allow:|biome-ignore|eslint-|istanbul|c8|v8|vitest|SPDX-|region\b|endregion\b|---+|===+)/i;

function isDetachedCommentText(text, commentEnd, nextStart) {
  const gap = text.slice(commentEnd, nextStart);
  const newlines = gap.match(/\r\n|[\r\n]/g);
  return Boolean(newlines && newlines.length >= 2);
}

function detachedComments(ast, offset, emit) {
  const text = ast.text;
  const statements = ast.statements;
  if (!statements || statements.length === 0) {
    return;
  }
  const firstStart = statements[0].getStart(ast);
  const seen = new Set();
  const visit = (node) => {
    const start = node.getStart(ast);
    if (start > firstStart && !seen.has(start)) {
      seen.add(start);
      const ranges = ts.getLeadingCommentRanges(text, node.pos);
      if (ranges && ranges.length > 0) {
        const last = ranges[ranges.length - 1];
        const raw = text.slice(last.pos, last.end);
        const isComment =
          last.kind === S.SingleLineCommentTrivia || last.kind === S.MultiLineCommentTrivia;
        if (
          isComment &&
          !DIRECTIVE_COMMENT.test(raw) &&
          isDetachedCommentText(text, last.end, start)
        ) {
          // 指纹对行尾归一化：工作区 CRLF 与 git blob LF 的多行块注释须抵扣为同一告警。
          const normalized = raw.replace(/\r\n?/g, '\n').trim();
          const id = createHash('sha256').update(normalized).digest('hex').slice(0, 24);
          emit('detached-comment', offset + last.pos, id);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
}

/**
 * 20 条硬规则表。
 * owner = 'eslint'：ESLint 已覆盖的文件（.ts/.mts/.js/.mjs/.cjs/.svelte）交给 ESLint，本检查只补 JSX / TSX 缺口。
 * owner = 'shared'：普通写法交给 ESLint，本检查补 TS 类型断言包装覆盖缺口。
 * 无 owner：全范围由本检查负责（ESLint 核心尚无等价原生规则或需增量基线抵扣）。
 */
export const RULES = [
  {
    id: 'no-var',
    level: 'hard',
    owner: 'eslint',
    message: '禁止 var，改用 const / let',
    bad: 'var total = 0;',
    good: 'let total = 0;',
    match: (n) =>
      ts.isVariableDeclarationList(n) &&
      !(n.flags & ts.NodeFlags.BlockScoped) &&
      !(n.parent.flags & ts.NodeFlags.Ambient)
        ? { at: n }
        : undefined,
  },
  {
    id: 'single-declarator',
    level: 'hard',
    owner: 'eslint',
    message: '一条声明语句只声明一个变量（解构与 for 初始化除外）',
    bad: 'const a = 1, b = 2;',
    good: 'const a = 1;\nconst b = 2;',
    match: (n) =>
      ts.isVariableDeclarationList(n) &&
      ts.isVariableStatement(n.parent) &&
      n.declarations.length > 1
        ? { at: n }
        : undefined,
  },
  {
    id: 'decimal-zero',
    level: 'hard',
    message: '小数点两侧不省略 0',
    bad: 'const r = .5; const s = 5.;',
    good: 'const r = 0.5; const s = 5.0;',
    match: (n, ctx) =>
      ts.isNumericLiteral(n) && /^(?:\.|\d[\d_]*\.(?:[eE]|$))/.test(n.getText(ctx.ast))
        ? { at: n }
        : undefined,
  },
  {
    id: 'no-double-equals',
    level: 'hard',
    owner: 'eslint',
    message: '使用 === / !==（与 null 比较除外）',
    bad: 'if (a == b) {}',
    good: 'if (a === b) {}  // 或 if (a == null) {}',
    match: (n) =>
      ts.isBinaryExpression(n) && isEquality(n) && ![n.left, n.right].some(isNullLiteral)
        ? { at: n }
        : undefined,
  },
  {
    id: 'no-nested-ternary',
    level: 'hard',
    owner: 'eslint',
    message: '禁止嵌套三元（直接父子，穿透括号），改用 if / 提前返回 / 查表',
    bad: 'const x = a ? b : c ? d : e;',
    good: 'function pick() {\n  if (a) return b;\n  return c ? d : e;\n}',
    match: (n) => {
      if (!ts.isConditionalExpression(n)) {
        return undefined;
      }
      const inner = [n.condition, n.whenTrue, n.whenFalse]
        .map(unwrap)
        .filter(ts.isConditionalExpression);
      return inner.map((child) => ({ at: child, scope: n }));
    },
  },
  {
    id: 'no-with',
    level: 'hard',
    owner: 'eslint',
    message: '禁止 with 语句',
    bad: 'with (obj) { run(); }',
    good: 'obj.run();',
    match: (n) => (ts.isWithStatement(n) ? { at: n } : undefined),
  },
  {
    id: 'no-debugger',
    level: 'hard',
    owner: 'eslint',
    message: '移除 debugger 断点语句',
    bad: 'debugger;',
    good: '// 删除断点语句',
    match: (n) => (ts.isDebuggerStatement(n) ? { at: n } : undefined),
  },
  {
    id: 'enum-initializer',
    level: 'hard',
    owner: 'eslint',
    typedOnly: true,
    message: '枚举成员必须显式初值',
    bad: 'enum Mode { Fast, Slow }',
    good: "enum Mode { Fast = 'fast', Slow = 'slow' }",
    match: (n) => (ts.isEnumMember(n) && !n.initializer ? { at: n } : undefined),
  },
  {
    id: 'no-prototype-builtins',
    level: 'hard',
    owner: 'shared',
    message: 'G.OBJ.05 使用 Object.hasOwn 或安全借用原型方法，避免输入覆盖同名方法',
    bad: 'obj.hasOwnProperty(key);',
    good: 'Object.hasOwn(obj, key);',
    match: (n, ctx) =>
      PROTOTYPE_METHODS.has(prototypeCall(n, ctx.covered)) ? { at: n } : undefined,
  },
  {
    id: 'no-chained-assignment',
    level: 'hard',
    owner: 'eslint',
    message: 'G.DCL.04 拆开连续赋值，每次只写入一个目标',
    bad: 'let a = b = 1;',
    good: 'b = 1; let a = b;',
    match: assignmentChain,
  },
  {
    id: 'new-parentheses',
    level: 'hard',
    owner: 'eslint',
    message: 'G.OBJ.01 无参数的构造调用也应写括号',
    bad: 'new Date;',
    good: 'new Date();',
    match: (n) => (ts.isNewExpression(n) && !n.arguments ? { at: n } : undefined),
  },
  {
    id: 'no-string-continuation',
    level: 'hard',
    owner: 'eslint',
    message: 'G.TYP.06 避免用反斜线延续普通字符串，拆成完整字面量',
    bad: "const title = 'a\\\nb';",
    good: "const title = 'a' + 'b';",
    match: (n, { ast }) =>
      ts.isStringLiteral(n) && /\\[\n\r\u2028\u2029]/.test(n.getText(ast)) ? { at: n } : undefined,
  },
  {
    id: 'enum-literal',
    level: 'hard',
    owner: 'eslint',
    typedOnly: true,
    message: 'G.ENU.03-TS 将计算得到的枚举值改为显式字面量',
    bad: 'enum Step { FIRST = source.id }',
    good: "enum Step { FIRST = 'first' }",
    match: enumLiteral,
  },
  {
    id: 'control-braces',
    level: 'hard',
    owner: 'eslint',
    message: 'G.FMT.09 条件与循环语句体必须使用大括号 {}',
    bad: 'if (ok) run();',
    good: 'if (ok) {\n  run();\n}',
    match: controlBraces,
  },
  {
    id: 'if-condition-expressions',
    level: 'hard',
    message:
      'G.EXP.07 if 条件由 && / || 连接的子表达式不得超过 3 个，请提取具名布尔变量（用 Boolean(a) || Boolean(b) 避免触发 G.AST.02-TS）或拆分支',
    bad: 'if (a && b && c && d) {\n  run();\n}',
    good: 'const ready = Boolean(a) && Boolean(b);\nif (ready && c && d) {\n  run();\n}',
    match: ifConditionExpressions,
  },
  {
    id: 'else-if-require-else',
    level: 'hard',
    message: 'G.CTL else-if 分支链末尾须包含 else 分支，或改用提前返回消除分支链',
    bad: 'if (a) {\n  f1();\n} else if (b) {\n  f2();\n}',
    good: 'if (a) {\n  f1();\n} else if (b) {\n  f2();\n} else {\n  f3();\n}',
    match: elseIfRequireElse,
  },
  {
    id: 'no-undefined-optional',
    level: 'hard',
    typedOnly: true,
    message: 'G.TYP.06-TS 可选参数或成员请使用 ? 或选项对象，不要直接写 T | undefined',
    bad: 'function run(value: string | undefined): void {\n  void value;\n}',
    good: 'function run(value?: string): void {\n  void value;\n}',
    match: undefinedOptional,
  },
  {
    id: 'unnecessary-property-quote',
    level: 'hard',
    message: "G.OBJ.02 对象数字属性键无需加引号（如 1 替代 '1'）",
    bad: "const labels = { '1': '一列' };",
    good: "const labels = { 1: '一列' };",
    match: unnecessaryPropertyQuote,
  },
  {
    id: 'detached-comment',
    level: 'hard',
    message: 'G.CMT.01 注释与紧随代码之间不应留空行',
    bad: 'const a = 1;\n// 说明\n\nconst b = 2;',
    good: 'const a = 1;\n// 说明\nconst b = 2;',
    match: () => undefined,
  },
  {
    id: 'max-function-lines',
    level: 'hard',
    incrementalOnly: true,
    message: 'G.MET.01 函数/测试块超过 100 行，请拆分独立用例或提取辅助函数',
    bad: `function big() {\n${'  void 0;\n'.repeat(100)}}`,
    good: 'function small() {\n  return 1;\n}',
    match: maxFunctionLines,
  },
];

const RULE_BY_ID = new Map(RULES.map((r) => [r.id, r]));

// ---- 范围 -----------------------------------------------------------------

const EXTENSION = /\.(?:[cm]?[jt]s|[jt]sx|svelte)$/;
const EXCLUDED_SEGMENT =
  /(?:^|\/)(?:node_modules|dist|build|\.svelte-kit|\.worktrees|\.scratch|\.agents|test-results|coverage)(?:\/|$)/;
const EXCLUDED_PREFIX = ['contracts/', 'docs/', 'pages/', 'tools/fixtures/'];
const AUTHORING_SOURCE = /^metriccanvas-authoring\/(?:core|contracts\/authored)\//;
const GENERATED = new Set(
  [
    'report-pdf-capture',
    'report-pdf-worker-source',
    'report-png-worker-source',
    'report-theme-properties',
  ].map((name) => `packages/engine/runtime-ui/src/report-export/${name}.ts`),
);
const TEST_FILE =
  /\.(?:test|spec|browser)\.(?:[cm]?[jt]s|[jt]sx)$|[-.]browser\.mjs$|(?:^|\/)(?:tests?|__tests__)\//;
const ESLINT_COVERED = /\.(?:ts|mts|js|mjs|cjs|svelte)$/;

export function inScope(file) {
  return (
    EXTENSION.test(file) &&
    !/\.d\.[cm]?ts$/.test(file) &&
    !EXCLUDED_SEGMENT.test(file) &&
    (!file.startsWith('metriccanvas-authoring/') || AUTHORING_SOURCE.test(file)) &&
    !EXCLUDED_PREFIX.some((p) => file.startsWith(p)) &&
    !GENERATED.has(file)
  );
}

/** product = packages/ apps/ 及创作源码非测试；test = 测试；script = 其余工程脚本。 */
export function categoryOf(file) {
  if (TEST_FILE.test(file)) {
    return 'test';
  }
  if (AUTHORING_SOURCE.test(file)) {
    return 'product';
  }
  return /^(?:packages|apps)\//.test(file) ? 'product' : 'script';
}

// ---- 解析与分析 -----------------------------------------------------------

const EXPRESSION_FIELDS = new Set(['expression', 'test', 'key', 'tag', 'right', 'init']);

function templateBlocks(root, typed) {
  const blocks = new Map();
  function collect(node, field) {
    if (Array.isArray(node)) {
      for (const child of node) {
        collect(child, field);
      }
      return;
    }
    if (!node?.type) {
      return;
    }
    if (node.type === 'ConstTag') {
      collect(node.declaration.declarations);
      return;
    }
    const expression = EXPRESSION_FIELDS.has(field);
    if (expression || field === 'declaration') {
      if (!node.loc && (node.type === 'Identifier' || node.type === 'Literal')) {
        return;
      }
      blocks.set(`${node.start}:${node.end}`, {
        start: node.start,
        end: node.end,
        typed,
        expression,
      });
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'key' && node.type !== 'EachBlock' && !node.computed) {
        continue;
      }
      collect(child, key);
    }
  }
  collect(root.options?.attributes);
  collect(root.fragment);
  return [...blocks.values()].sort((a, b) => a.start - b.start);
}

function parseComponent(file, text) {
  try {
    return parse(text.replace(/^\uFEFF/, ' '), { modern: true, filename: file });
  } catch (error) {
    const at = error.start ? `:${error.start.line}:${error.start.column + 1}` : '';
    throw new Error(`${file}${at}: ${error.message}`, { cause: error });
  }
}

function sourceBlocks(file, text) {
  if (!file.endsWith('.svelte')) {
    return [{ start: 0, end: text.length, typed: /\.(?:[cm]?ts|tsx)$/.test(file) }];
  }
  const root = parseComponent(file, text);
  const scripts = [root.module, root.instance].filter(Boolean).map((script) => ({
    start: script.content.start,
    end: script.content.end,
    typed: script.attributes.some((a) => a.name === 'lang' && a.value[0]?.data === 'ts'),
  }));
  const typed = scripts.some((script) => script.typed);
  return scripts.concat(templateBlocks(root, typed));
}

function parseBlock(file, text, { start, end, expression }) {
  const source = text.slice(start, end);
  const offset = expression ? start - 1 : start;
  const ast = ts.createSourceFile(
    file.endsWith('.svelte') ? 'script.ts' : file,
    expression ? `(${source})` : source,
    ts.ScriptTarget.Latest,
    true,
  );
  if (ast.parseDiagnostics.length) {
    const first = ast.parseDiagnostics[0];
    const at = ts.computeLineAndCharacterOfPosition(
      ts.computeLineStarts(text),
      offset + first.start,
    );
    const message = ts.flattenDiagnosticMessageText(first.messageText, '\n');
    throw new Error(`${file}:${at.line + 1}:${at.character + 1}: ${message}`);
  }
  const root = expression ? ast.statements[0].expression.expression : ast;
  return { ast, root, offset };
}

const tokenText = (n, ast) =>
  ts.isNumericLiteral(n) || ts.isStringLiteral(n) ? n.text : n.getText(ast);

function fingerprint(node, ast) {
  const tokens = [];
  const collect = (n) => {
    if (ts.isToken(n)) {
      tokens.push([n.kind, tokenText(n, ast)]);
    } else {
      for (const child of n.getChildren(ast)) {
        collect(child);
      }
    }
  };
  collect(node);
  return createHash('sha256').update(JSON.stringify(tokens)).digest('hex').slice(0, 24);
}

function applicableRules(file, typed, covered) {
  const nonProductComponent = file.endsWith('.svelte') && categoryOf(file) !== 'product';
  return RULES.filter(
    (r) =>
      !(r.owner === 'eslint' && covered) &&
      !(r.id === 'no-debugger' && nonProductComponent) &&
      !(r.typedOnly && !typed),
  );
}

function visitBlock(root, rules, ctx, emit) {
  const visit = (n) => {
    for (const rule of rules) {
      const hits = rule.match(n, ctx);
      if (!hits) {
        continue;
      }
      for (const hit of Array.isArray(hits) ? hits : [hits]) {
        let id;
        if (hit.stableId !== undefined) {
          id = hit.stableId;
        } else if (rule.id === 'decimal-zero') {
          id = hit.at.getText(ctx.ast);
        } else {
          id = fingerprint(hit.scope ?? hit.at, ctx.ast);
        }
        emit(rule.id, ctx.offset + hit.at.getStart(ctx.ast), id, hit.detail);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(root);
}

/** 分析单个文件，返回 [{file,line,col,rule,level,detail,id}]。解析失败直接抛错（失败即关闭）。 */
export function analyze(file, text) {
  const rows = [];
  const lineStarts = ts.computeLineStarts(text);
  const emit = (rule, offset, id, detail = '') => {
    const { line, character } = ts.computeLineAndCharacterOfPosition(lineStarts, offset);
    rows.push({ file, line: line + 1, col: character + 1, rule, level: 'hard', detail, id });
  };
  const covered = ESLINT_COVERED.test(file);
  for (const block of sourceBlocks(file, text)) {
    const { ast, root, offset } = parseBlock(file, text, block);
    const rules = applicableRules(file, block.typed, covered);
    visitBlock(root, rules, { ast, file, covered, offset, lineStarts }, emit);
    if (!block.expression) {
      detachedComments(ast, offset, emit);
    }
  }
  return rows;
}

export function scan(tree, cache = new Map()) {
  const batches = [];
  for (const [file, text] of tree) {
    let item = cache.get(file);
    if (item?.text !== text) {
      item = { text, findings: analyze(file, text) };
      cache.set(file, item);
    }
    batches.push(item.findings);
  }
  return batches.flat();
}

// ---- 增量比较 -------------------------------------------------------------

const STABLE_ID_RULES = new Set(['max-function-lines']);
const keyOf = (x) =>
  STABLE_ID_RULES.has(x.rule) ? [x.rule, x.id].join('\0') : [x.rule, x.id, x.detail].join('\0');

function consume(pool, row) {
  const k = keyOf(row);
  if (!pool.get(k)) {
    return false;
  }
  pool.set(k, pool.get(k) - 1);
  return true;
}

function uniqueChanges(tree, otherPaths) {
  const byText = new Map();
  for (const [file, text] of tree) {
    if (!otherPaths.has(file)) {
      byText.set(text, byText.has(text) ? null : file);
    }
  }
  return byText;
}

function verifiedMoves({ base, head, basePaths = base, headPaths = head }) {
  const removed = uniqueChanges(base, headPaths);
  const added = uniqueChanges(head, basePaths);
  const moves = new Map();
  for (const [text, target] of added) {
    const source = removed.get(text);
    if (source && target) {
      moves.set(target, source);
    }
  }
  return moves;
}

/** 按文件、规则、指纹、细节逐次消耗；max-function-lines 按稳定身份抵扣存量，拦截一切新增超长函数。 */
export function newFindings(before, after, trees) {
  const moves = trees ? verifiedMoves(trees) : new Map();
  const pools = new Map();
  for (const row of before) {
    const pool = pools.get(row.file) ?? new Map();
    const key = keyOf(row);
    pool.set(key, (pool.get(key) ?? 0) + 1);
    pools.set(row.file, pool);
  }
  return after.filter((row) => {
    const pool = pools.get(moves.get(row.file) ?? row.file);
    return !pool || !consume(pool, row);
  });
}

// ---- 取树 -----------------------------------------------------------------

const git = (args, options = {}) =>
  execFileSync('git', args, { cwd: ROOT, maxBuffer: 256 * 1024 * 1024, ...options });

export function resolveCommit(ref) {
  return git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function sourceText(file, bytes) {
  try {
    return utf8.decode(bytes);
  } catch (cause) {
    throw new Error(`${file}: G.PRJ.01 文件不是合法的 UTF-8，请先检查原始字节`, { cause });
  }
}

export function workingTree(paths = new Set(), include = inScope) {
  const listed = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    encoding: 'utf8',
  });
  const tree = new Map();
  for (const file of listed.split('\0').filter(Boolean)) {
    const path = join(ROOT, file);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) {
      continue;
    }
    paths.add(file);
    if (stat.isFile() && include(file)) {
      tree.set(file, sourceText(file, readFileSync(path)));
    }
  }
  return tree;
}

export function committedTree(commit, paths = new Set(), include = inScope) {
  const listed = git(['ls-tree', '-rz', '--full-tree', commit], { encoding: 'utf8' });
  const entries = [];
  for (const line of listed.split('\0').filter(Boolean)) {
    const { mode, type, oid, file } =
      /^(?<mode>\d+) (?<type>\w+) (?<oid>[0-9a-f]+)\t(?<file>.*)$/s.exec(line).groups;
    paths.add(file);
    if (type === 'blob' && mode !== '120000' && include(file)) {
      entries.push([oid, file]);
    }
  }
  if (!entries.length) {
    throw new Error('空扫描范围');
  }
  const bytes = git(['cat-file', '--batch'], {
    input: `${entries.map(([oid]) => oid).join('\n')}\n`,
  });
  const tree = new Map();
  let offset = 0;
  for (const [, file] of entries) {
    const bodyStart = bytes.indexOf(10, offset) + 1;
    const size = Number(bytes.toString('ascii', offset, bodyStart - 1).split(' ')[2]);
    tree.set(file, sourceText(file, bytes.subarray(bodyStart, bodyStart + size)));
    offset = bodyStart + size + 1;
  }
  return tree;
}

// ---- CLI ------------------------------------------------------------------

const RERUN = 'node tools/scripts/check-coding-standard.mjs --base <ref> [--head <ref>]';

export function parseArgs(argv) {
  const opts = {
    base: null,
    head: null,
    mergeBase: false,
    json: false,
    full: false,
    list: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base' || a === '--head') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error(`${a} 需要参数`);
      }
      opts[a.slice(2)] = value;
    } else if (a === '--merge-base') {
      opts.mergeBase = true;
    } else if (a === '--json') {
      opts.json = true;
    } else if (a === '--full') {
      opts.full = true;
    } else if (a === '--list') {
      opts.list = true;
    } else {
      throw new Error(`未知参数 ${a}\n用法：${RERUN} [--merge-base] [--json] [--list]`);
    }
  }
  if (opts.full && opts.base) {
    throw new Error('--full 仅检查一棵树，不与基线合并');
  }
  if (opts.mergeBase && !opts.base) {
    throw new Error('--merge-base 需要 --base');
  }
  return opts;
}

function countBy(rows) {
  const out = {};
  for (const r of rows) {
    out[r.rule] = (out[r.rule] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(out).sort());
}

const describe = (r) =>
  `${r.file}:${r.line}:${r.col} [${r.rule}] ${RULE_BY_ID.get(r.rule)?.message ?? r.rule}`;

function writeLine(stream, message) {
  stream.write(`${message}\n`);
}

function printGate(result, opts) {
  const fresh = result.hard;
  if (opts.json) {
    writeLine(process.stdout, JSON.stringify(result, null, 2));
    return;
  }
  for (const r of fresh) {
    writeLine(process.stdout, describe(r));
  }
  if (fresh.length) {
    writeLine(
      process.stdout,
      `\n规则说明与正反例：docs/agents/coding-standard-r10.md\n复跑：${RERUN}`,
    );
  }
  writeLine(
    process.stdout,
    `${fresh.length ? '失败' : '通过'} 规则集 ${RULESET_VERSION} 基线 ${result.base.slice(0, 9)}：新增硬规则 ${fresh.length}`,
  );
}

const INCREMENTAL_ONLY_RULES = new Set(RULES.filter((r) => r.incrementalOnly).map((r) => r.id));

function reportTree(files, rows, opts) {
  const active = opts.full ? rows.filter((r) => !INCREMENTAL_ONLY_RULES.has(r.rule)) : rows;
  writeLine(
    process.stdout,
    JSON.stringify({ ruleset: RULESET_VERSION, files, hard: countBy(active), hints: {} }),
  );
  if (opts.list) {
    for (const r of active) {
      writeLine(process.stdout, describe(r));
    }
  }
  if (opts.full && active.length) {
    for (const row of active) {
      writeLine(process.stderr, describe(row));
    }
    return 1;
  }
  return 0;
}

export function run(argv) {
  const opts = parseArgs(argv);
  const headPaths = new Set();
  const head = opts.head
    ? committedTree(resolveCommit(opts.head), headPaths)
    : workingTree(headPaths);
  if (!head.size) {
    throw new Error('空扫描范围');
  }
  const cache = new Map();
  const rows = scan(head, cache);
  if (!opts.base) {
    return reportTree(head.size, rows, opts);
  }
  let base = resolveCommit(opts.base);
  if (opts.mergeBase) {
    base = git(['merge-base', base, resolveCommit(opts.head ?? 'HEAD')], {
      encoding: 'utf8',
    }).trim();
  }
  const basePaths = new Set();
  const original = committedTree(base, basePaths);
  const fresh = newFindings(scan(original, cache), rows, {
    base: original,
    head,
    basePaths,
    headPaths,
  });
  const result = {
    ruleset: RULESET_VERSION,
    base,
    files: head.size,
    hard: fresh,
    hints: [],
  };
  printGate(result, opts);
  return fresh.length ? 1 : 0;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    writeLine(process.stderr, error.message);
    process.exitCode = 2;
  }
}
