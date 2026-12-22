/**
 * R10 编码规范增量检查器。规则、正反例与手检清单见 docs/agents/coding-standard-r10.md。
 *
 *   node tools/scripts/check-coding-standard.mjs --base <ref> [--head <ref>] [--merge-base] [--json]
 *   node tools/scripts/check-coding-standard.mjs --full [--head <ref>]        # 全量硬规则阻断
 *   node tools/scripts/check-coding-standard.mjs --inventory [--head <ref>] [--json]
 *   node tools/scripts/check-coding-standard.mjs --projects
 *   node tools/scripts/check-coding-standard.mjs --project <tsconfig.json> [--list] [--json]
 *   node tools/scripts/check-coding-standard.mjs [--head <ref>] [--list]      # 存量报告，退出码 0
 *
 * 退出码：0 无新增硬规则命中；1 有新增命中；2 输入或解析失败（含无效提交）。
 * 提示级规则只报告，从不影响退出码。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'svelte/compiler';
import ts from 'typescript';
import { pathFindings, reference } from './coding-standard/conventions.mjs';
import { inventory, inventoryPath } from './coding-standard/inventory.mjs';
import * as layout from './coding-standard/layout.mjs';
import { runProject } from './coding-standard/project.mjs';
import { SYNTAX_RULES } from './coding-standard/syntax.mjs';

export const RULESET_VERSION = 'r10-v33';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const S = ts.SyntaxKind;

const isUnannotatedExportedFunction = (n) =>
  ts.isFunctionDeclaration(n) && Boolean(n.body) && !n.type && isExported(n);

const unwrap = (n) => (n && ts.isParenthesizedExpression(n) ? unwrap(n.expression) : n);
const isExported = (n) => Boolean(ts.getModifiers(n)?.some((m) => m.kind === S.ExportKeyword));
const isEquality = (n) =>
  [S.EqualsEqualsToken, S.ExclamationEqualsToken].includes(n.operatorToken.kind);
const isNullLiteral = (n) => unwrap(n).kind === S.NullKeyword;
const paramCount = (n) =>
  n.parameters.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === 'this')).length;

const PROTOTYPE_METHODS = new Set(['hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable']);

function prototypeCall(node, covered) {
  if (!ts.isCallExpression(node)) {
    return undefined;
  }
  const callee = ts.skipOuterExpressions(node.expression);
  // Biome sees parentheses, but not TS assertions on a method or a literal key.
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

/**
 * 规则表。match(node, ctx) 返回 { at, scope?, detail? } 或 undefined：
 * at = 报告位置；scope = 指纹所覆盖的语法片段（默认 at）。
 * owner = 'shared' 在匹配时区分文件与 TS 包装写法，避免同一处与 Biome 重复报告。
 * owner = 'biome' 表示 Biome 已覆盖的文件交给 Biome，检查器只补 Biome 管不到的文件（Svelte 等）。
 */
export const RULES = [
  {
    id: 'no-var',
    level: 'hard',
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
    owner: 'biome',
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
    message: '禁止 with 语句',
    bad: 'with (obj) { run(); }',
    good: 'obj.run();',
    match: (n) => (ts.isWithStatement(n) ? { at: n } : undefined),
  },
  {
    id: 'no-debugger',
    level: 'hard',
    owner: 'biome',
    message: '移除 debugger 断点语句',
    bad: 'debugger;',
    good: '// 删除断点语句',
    match: (n) => (ts.isDebuggerStatement(n) ? { at: n } : undefined),
  },
  {
    id: 'component-debugger',
    level: 'hint',
    message: 'G.AOD.05 非产品 Svelte 组件中有调试断点，核实是否保留在交付路径内',
    match: (n) => (ts.isDebuggerStatement(n) ? { at: n } : undefined),
  },
  {
    id: 'enum-initializer',
    level: 'hard',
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
    id: 'review-for-in',
    level: 'hint',
    message: 'G.OBJ.06 核实每条使用路径都排除继承属性，优先遍历 Object.keys',
    match: (n) => (ts.isForInStatement(n) ? { at: n } : undefined),
  },
  {
    id: 'non-null-assertion',
    level: 'hint',
    typedOnly: true,
    message: '非空断言 ! 绕过类型检查，优先收窄或显式判空',
    match: (n) => (ts.isNonNullExpression(n) ? { at: n } : undefined),
  },
  {
    id: 'max-params',
    level: 'hint',
    message: '形参多于 5 个，考虑改为选项对象',
    match: (n) =>
      ts.isFunctionLike(n) && n.body && paramCount(n) > 5
        ? { at: n, detail: String(paramCount(n)) }
        : undefined,
  },
  {
    id: 'exported-return-type',
    level: 'hint',
    typedOnly: true,
    message: '直接导出的函数声明建议显式返回类型',
    match: (n) => (isUnannotatedExportedFunction(n) ? { at: n } : undefined),
  },
  ...SYNTAX_RULES,
];
export const MAX_FILE_LINES = 2000;
const RULE_BY_ID = new Map(RULES.map((r) => [r.id, r]));
const FILE_LINES_RULE = 'max-file-lines';
const HINT_IDS = new Set([
  ...RULES.filter((r) => r.level === 'hint').map((r) => r.id),
  FILE_LINES_RULE,
  ...Object.keys(layout.REVIEW_MESSAGES),
]);

// ---- 范围 -----------------------------------------------------------------

const EXTENSION = /\.(?:[cm]?[jt]s|[jt]sx|svelte)$/;
const EXCLUDED_SEGMENT =
  /(?:^|\/)(?:node_modules|dist|build|\.svelte-kit|\.worktrees|\.scratch|\.agents|test-results|coverage)(?:\/|$)/;
// 与 biome.json 的排除范围对齐，另加生成物。
const EXCLUDED_PREFIX = ['contracts/', 'docs/', 'pages/', 'tools/fixtures/'];
const AUTHORING_SOURCE = /^metriccanvas-authoring\/(?:core|contracts\/authored|test-harness)\//;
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
const BIOME_COVERED = /\.(?:ts|mts|js|mjs|cjs)$/;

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

/** product = packages/ apps/ 非测试；test = 测试；script = 其余工程脚本。 */
export function categoryOf(file) {
  if (TEST_FILE.test(file) || file.startsWith('metriccanvas-authoring/test-harness/')) {
    return 'test';
  }
  if (AUTHORING_SOURCE.test(file)) {
    return 'product';
  }
  return /^(?:packages|apps)\//.test(file) ? 'product' : 'script';
}

// ---- 解析与分析 -----------------------------------------------------------

// Svelte 的表达式入口还包括 if 条件、each 键、动态元素标签和解构默认值。
// 只取最外层的 JS/TS 片段，内部表达式统一由 TS 遍历，避免重复报告。
const EXPRESSION_FIELDS = new Set(['expression', 'test', 'key', 'tag', 'right', 'init']);

function templateBlocks(root, typed, inspect) {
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
    inspect?.(node);
    // @const 的合成声明起点不含大括号后的可选空格，直接取解构和初值。
    if (node.type === 'ConstTag') {
      collect(node.declaration.declarations);
      return;
    }
    const expression = EXPRESSION_FIELDS.has(field);
    if (expression || field === 'declaration') {
      // 编译器也会为静态标签和缩写指令合成 Literal 或 Identifier。
      if (!node.loc && (node.type === 'Identifier' || node.type === 'Literal')) {
        return;
      }
      const { start, end } = node;
      blocks.set(`${start}:${end}`, { start, end, typed, expression });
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
    // Svelte 会移除起始 BOM。用等长空格占位，使返回的偏移仍对应原文件。
    return parse(text.replace(/^\uFEFF/, ' '), { modern: true, filename: file });
  } catch (error) {
    const at = error.start ? `:${error.start.line}:${error.start.column + 1}` : '';
    throw new Error(`${file}${at}: ${error.message}`, { cause: error });
  }
}

function sourceBlocks(file, text, inspect) {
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
  return scripts.concat(templateBlocks(root, typed, inspect));
}

function parseBlock(file, text, { start, end, expression }) {
  const source = text.slice(start, end);
  const offset = expression ? start - 1 : start;
  // 括号让对象与函数表达式保持原语义。规则从原节点开始，扣除左括号偏移。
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

/** 数字与字符串取规范化后的值，避免格式化器改写 .5 / 引号时让存量命中变成新增。 */
const tokenText = (n, ast) =>
  ts.isNumericLiteral(n) || ts.isStringLiteral(n) ? n.text : n.getText(ast);

/** 指纹只取 token 的种类与文本：空白、注释、换行、缩进变化不影响，值内容变化会影响。 */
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
  const category = categoryOf(file);
  const nonProductComponent = file.endsWith('.svelte') && category !== 'product';
  return RULES.filter(
    (r) =>
      !(r.owner === 'biome' && covered) &&
      !(r.id === 'no-debugger' && nonProductComponent) &&
      !(r.id === 'component-debugger' && !nonProductComponent) &&
      !(r.typedOnly && !typed),
  );
}

/** 分析单个文件，返回 [{file,line,col,rule,level,detail,id}]。解析失败直接抛错（失败即关闭）。 */
export function analyze(file, text, { review = false, references } = {}) {
  const rows = [];
  const lineStarts = ts.computeLineStarts(text);
  const push = (rule, offset, id, detail = '') => {
    const { line, character } = ts.computeLineAndCharacterOfPosition(lineStarts, offset);
    rows.push({
      file,
      line: line + 1,
      col: character + 1,
      rule,
      level: levelOf(rule),
      detail,
      id,
    });
  };
  const lineCount = lineStarts.length - Number(/[\r\n\u2028\u2029]$/.test(text));
  if (lineCount > MAX_FILE_LINES) {
    push(FILE_LINES_RULE, 0, 'size', String(lineCount));
  }
  const covered = BIOME_COVERED.test(file) && !AUTHORING_SOURCE.test(file);
  const directiveCovered = covered && !file.endsWith('.cjs');
  const report = review && layout.reviewReporter(text, lineStarts, push);
  for (const block of sourceBlocks(file, text)) {
    const { ast, root, offset } = parseBlock(file, text, block);
    const rules = applicableRules(file, block.typed, covered);
    const checks = review
      ? layout.createReview(ast, directiveCovered, block.expression === false, (rule, at, detail) =>
          report(rule, offset + at, detail),
        )
      : undefined;
    const ctx = {
      ast,
      file,
      covered,
      offset,
      lineStarts,
      references,
    };
    const visit = (n) => {
      checks?.visit(n);
      if (references) {
        reference(n, ctx);
      }
      for (const rule of rules) {
        const hits = rule.match(n, ctx);
        if (!hits) {
          continue;
        }
        for (const hit of Array.isArray(hits) ? hits : [hits]) {
          push(
            rule.id,
            offset + hit.at.getStart(ast),
            rule.id === 'decimal-zero'
              ? hit.at.getText(ast)
              : fingerprint(hit.scope ?? hit.at, ast),
            hit.detail,
          );
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(root);
    checks?.finish();
  }
  return rows;
}

const levelOf = (rule) => (HINT_IDS.has(rule) ? 'hint' : 'hard');

export function scan(tree, paths = tree.keys(), cache = new Map()) {
  const batches = [layout.directoryFindings(paths)];
  const references = [];
  for (const [file, text] of tree) {
    let item = cache.get(file);
    if (item?.text !== text) {
      const imports = [];
      item = {
        text,
        findings: analyze(file, text, { review: true, references: imports }),
        imports,
      };
      cache.set(file, item);
    }
    references.push(item.imports);
    batches.push(item.findings);
  }
  batches.push(pathFindings(tree, references.flat()));
  return batches.flat();
}

// ---- 增量比较 -------------------------------------------------------------

const keyOf = (x) => [x.rule, x.id, x.detail].join('\0');

function consume(pool, row) {
  const k = keyOf(row);
  if (!pool.get(k)) {
    return false;
  }
  pool.set(k, pool.get(k) - 1);
  return true;
}

// 路径清单包括未扫描文件。只有唯一消失、唯一新增且全文一致的文件可自动继承。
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

/** 按文件、规则、指纹、细节逐次消耗。没有原始树的调用方只能抵扣同路径。 */
export function newFindings(before, after, trees) {
  const moves = trees ? verifiedMoves(trees) : new Map();
  const pools = new Map();
  const directories = new Map();
  for (const row of before) {
    if (row.rule === 'directory-size') {
      directories.set(row.file, Number(row.detail));
      continue;
    }
    const pool = pools.get(row.file) ?? new Map();
    const key = keyOf(row);
    pool.set(key, (pool.get(key) ?? 0) + 1);
    pools.set(row.file, pool);
  }
  return after.filter((row) => {
    if (row.rule === 'directory-size') {
      return !directories.has(row.file) || Number(row.detail) > directories.get(row.file);
    }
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

// Preserve a leading BOM so the component and TS parsers report original offsets.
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
  if (argv.includes('--projects')) {
    if (argv.length !== 1) {
      throw new Error('--projects 不能与其他模式合用');
    }
    return { projects: true };
  }
  const opts = {
    base: null,
    head: null,
    mergeBase: false,
    json: false,
    list: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--base', '--head', '--project'].includes(a)) {
      if (a === '--project' && opts.project) {
        throw new Error('--project 仅接收一个配置');
      }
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
    } else if (a === '--inventory') {
      opts.inventory = true;
    } else if (a === '--list') {
      opts.list = true;
    } else {
      throw new Error(`未知参数 ${a}\n用法：${RERUN} [--merge-base] [--json] [--list]`);
    }
  }
  return validateModes(opts);
}

function hasAnyOption(opts, keys) {
  return keys.some((key) => Boolean(opts[key]));
}

function validateModes(opts) {
  if (opts.full && hasAnyOption(opts, ['base', 'inventory', 'project'])) {
    throw new Error('--full 仅检查一棵树，不与基线、清单或项目合并');
  }
  if (opts.inventory && hasAnyOption(opts, ['project', 'base', 'mergeBase'])) {
    throw new Error('--inventory 仅统计一棵树，不与项目或基线合并');
  }
  if (opts.project && hasAnyOption(opts, ['base', 'head', 'mergeBase'])) {
    throw new Error('--project 仅检查当前工作树，不能与 Git 参数组合');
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

const describe = (r) => {
  const rule = RULE_BY_ID.get(r.rule);
  return `${r.file}:${r.line}:${r.col} [${r.rule}] ${rule?.message ?? layout.REVIEW_MESSAGES[r.rule] ?? '物理行数超过 2000，建议拆分'}`;
};

function loadTree(head, paths, include) {
  return head ? committedTree(resolveCommit(head), paths, include) : workingTree(paths, include);
}

function inventoryScope(file) {
  return !EXCLUDED_SEGMENT.test(file) && inventoryPath(file, inScope(file));
}

export function reviewInventory(tree, paths = tree.keys()) {
  const result = inventory(tree, paths, { inScope, categoryOf, sourceBlocks, parseBlock });
  return { ruleset: RULESET_VERSION, counts: countBy(result.hints), ...result };
}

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
    writeLine(process.stdout, `\n规则说明与正反例：docs/agents/coding-standard-r10.md\n复跑：${RERUN}`);
  }
  writeLine(
    process.stdout,
    `${fresh.length ? '失败' : '通过'} 规则集 ${RULESET_VERSION} 基线 ${result.base.slice(0, 9)}：新增硬规则 ${fresh.length}，新增提示 ${result.hints.length}（只报告）`,
  );
  if (opts.list) {
    for (const r of result.hints) {
      writeLine(process.stdout, `  hint ${describe(r)}`);
    }
  }
}

function reportTree(files, rows, opts) {
  const hard = rows.filter((r) => r.level === 'hard');
  writeLine(
    process.stdout,
    JSON.stringify({
      ruleset: RULESET_VERSION,
      files,
      hard: countBy(hard),
      hints: countBy(rows.filter((r) => r.level === 'hint')),
    }),
  );
  if (opts.list) {
    for (const r of rows) {
      writeLine(process.stdout, describe(r));
    }
  }
  if (opts.full && hard.length) {
    for (const row of hard) {
      writeLine(process.stderr, describe(row));
    }
    return 1;
  }
  return 0;
}

function projectIncludes(file) {
  const config = ts.readConfigFile(join(ROOT, file), ts.sys.readFile);
  if (config.error) {
    throw new Error(`无法读取项目 ${file}`);
  }
  return config.config.include ?? [];
}

export function projectCommands(files, includes = projectIncludes) {
  const configs = files.filter((file) => file && file !== 'tsconfig.base.json');
  if (!configs.length) {
    throw new Error('项目清单为空');
  }
  return configs.map((file) => {
    if (!includes(file).some((glob) => glob.includes('.svelte-kit/package-input'))) {
      return [fileURLToPath(import.meta.url), '--project', file];
    }
    const match = /^packages\/(?<pkg>[^/]+)\/tsconfig\.build\.json$/.exec(file);
    if (!match) {
      throw new Error(`无法准备 package-input: ${file}`);
    }
    return [join(ROOT, 'tools/package-build/build.mjs'), match.groups.pkg, '--check-project'];
  });
}

function reviewProjects() {
  const files = git(['ls-files', '-z', '*tsconfig*.json'], { encoding: 'utf8' }).split('\0');
  const commands = projectCommands(files);
  for (const args of commands) {
    execFileSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
  }
  writeLine(process.stdout, `已检视 ${commands.length} 个项目`);
  return 0;
}

export function run(argv) {
  const opts = parseArgs(argv);
  if (opts.projects) {
    return reviewProjects();
  }
  if (opts.project) {
    return runProject(ROOT, opts, RULESET_VERSION, categoryOf, GENERATED);
  }
  const headPaths = new Set();
  const head = loadTree(opts.head, headPaths, opts.inventory ? inventoryScope : inScope);
  if (!head.size) {
    throw new Error('空扫描范围');
  }
  if (opts.inventory) {
    writeLine(process.stdout, JSON.stringify(reviewInventory(head, headPaths), null, opts.json ? 2 : 0));
    return 0;
  }
  const cache = new Map();
  const rows = scan(head, headPaths, cache);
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
  const trees = { base: original, head, basePaths, headPaths };
  const fresh = newFindings(scan(original, basePaths, cache), rows, trees);
  const result = {
    ruleset: RULESET_VERSION,
    base,
    files: head.size,
    hard: fresh.filter((r) => r.level === 'hard'),
    hints: fresh.filter((r) => r.level === 'hint'),
  };
  printGate(result, opts);
  return result.hard.length ? 1 : 0;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    writeLine(process.stderr, error.message);
    process.exitCode = 2;
  }
}
