import { MAX_SEMANTIC_HTML_LENGTH, type ValueFormat } from '@metriccanvas/page/internal';
import { formatValue, valuePolarity, type ValuePolarity } from '../formatting/value-format';

export type SemanticHtmlTag = 'div' | 'span' | 'strong' | 'p' | 'br';

export type SemanticHtmlNode =
  | { type: 'text'; value: string }
  | { type: 'data'; raw: string; value: number }
  | {
      type: 'element';
      tag: SemanticHtmlTag;
      classes: string[];
      children: SemanticHtmlNode[];
    };

export interface SemanticHtmlDocument {
  nodes: SemanticHtmlNode[];
}

export interface SemanticDataPresentation {
  text: string;
  tone?: ValuePolarity;
}

export type SemanticHtmlParseResult =
  | { ok: true; document: SemanticHtmlDocument }
  | { ok: false; error: string };

const allowedTags: ReadonlySet<string> = new Set(['div', 'span', 'strong', 'p', 'br']);

/** 类名表达内容语义，不表达具体颜色、字号或间距。 */
const allowedClasses = new Set([
  'detail-title',
  'detail-value',
  'detail-description',
  'detail-meta',
  'tone-positive',
  'tone-negative',
  'tone-neutral',
]);

/** 生成型消费者与严格渲染器共享同一标签/语义类词表。 */
export function semanticHtmlInstructions(): string {
  return `HTML 只允许 ${[...allowedTags, 'data'].join('/')} 标签。class 只允许 ${[...allowedClasses].join('/')}；不得携带其他属性、脚本或样式。data 不允许属性，只包裹一个规范有限数字。`;
}

const MAX_NODES = 1_000;
const MAX_DEPTH = 12;
const CANONICAL_DATA_NUMBER = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?$/u;
const CANONICAL_DATA_ZERO = /^[+-]?0(?:\.0+)?$/u;

export function semanticDataPresentation(
  node: Extract<SemanticHtmlNode, { type: 'data' }>,
  format?: ValueFormat,
  visual?: 'signed',
  locale?: string,
): SemanticDataPresentation {
  const context = locale ? { locale } : undefined;
  return {
    text: format === undefined ? node.raw : formatValue(node.value, format, undefined, context),
    tone: visual === 'signed' ? valuePolarity(node.value) : undefined,
  };
}

interface ParseState {
  source: string;
  stack: Array<{ tag?: SemanticHtmlTag; children: SemanticHtmlNode[] }>;
  nodeCount: number;
}

/** The root stays on the stack until parsing finishes. */
function currentChildren(state: ParseState): SemanticHtmlNode[] {
  const parent = state.stack.at(-1);
  if (!parent) {
    throw new TypeError('The semantic HTML parser requires a root node.');
  }
  return parent.children;
}

function appendTextNode(
  state: ParseState,
  value: string,
): { ok: true } | { ok: false; error: string } {
  if (!value) {
    return { ok: true };
  }
  state.nodeCount += 1;
  if (state.nodeCount > MAX_NODES) {
    return { ok: false, error: `HTML 节点超过 ${MAX_NODES} 个` };
  }
  currentChildren(state).push({ type: 'text', value: decodeEntities(value) });
  return { ok: true };
}

function handleClosingTag(state: ParseState, token: string, tagName: string): string | undefined {
  if (!isSemanticHtmlTag(tagName)) {
    return `HTML 结束标签不受支持:${token}`;
  }
  const current = state.stack.at(-1);
  if (state.stack.length === 1 || current?.tag !== tagName) {
    return `HTML 结束标签不匹配:${token}`;
  }
  state.stack.pop();
  return undefined;
}

function handleDataTag(
  state: ParseState,
  tagEnd: number,
  opening: RegExpMatchArray,
): { ok: true; nextCursor: number } | { ok: false; error: string } {
  if (
    opening.groups?.doubleQuoted !== undefined ||
    opening.groups?.singleQuoted !== undefined ||
    opening.groups?.selfClose === '/'
  ) {
    return { ok: false, error: 'data 不允许属性或自闭合' };
  }
  const contentStart = tagEnd + 1;
  const closingStart = state.source.indexOf('</data>', contentStart);
  if (closingStart < 0) {
    return { ok: false, error: 'data 标签未闭合' };
  }
  const raw = state.source.slice(contentStart, closingStart);
  if (!CANONICAL_DATA_NUMBER.test(raw)) {
    return { ok: false, error: 'data 只能包含一个规范数字文本节点' };
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || (value === 0 && !CANONICAL_DATA_ZERO.test(raw))) {
    return { ok: false, error: 'data 数字必须可表示为有限且不下溢的原始数值' };
  }
  state.nodeCount += 1;
  if (state.nodeCount > MAX_NODES) {
    return { ok: false, error: `HTML 节点超过 ${MAX_NODES} 个` };
  }
  currentChildren(state).push({ type: 'data', raw, value });
  return { ok: true, nextCursor: closingStart + '</data>'.length };
}

function handleOpeningElement(
  state: ParseState,
  token: string,
  opening: RegExpMatchArray,
): string | undefined {
  const tagName = opening.groups?.tag ?? '';
  if (!isSemanticHtmlTag(tagName)) {
    return `HTML 标签不受支持:${tagName}`;
  }
  const classes = (opening.groups?.doubleQuoted ?? opening.groups?.singleQuoted ?? '')
    .trim()
    .split(/\s+/u)
    .filter(Boolean);
  const unsupportedClass = classes.find((className): boolean => !allowedClasses.has(className));
  if (unsupportedClass) {
    return `HTML 语义类不受支持:${unsupportedClass}`;
  }
  state.nodeCount += 1;
  if (state.nodeCount > MAX_NODES) {
    return `HTML 节点超过 ${MAX_NODES} 个`;
  }
  const node: Extract<SemanticHtmlNode, { type: 'element' }> = {
    type: 'element',
    tag: tagName,
    classes,
    children: [],
  };
  currentChildren(state).push(node);
  const selfClosing = opening.groups?.selfClose === '/';
  if (tagName === 'br') {
    if (!selfClosing && token !== '<br>') {
      return 'br 只能写成 <br> 或 <br/>';
    }
    return undefined;
  }
  if (selfClosing) {
    return `HTML 标签不能自闭合:${tagName}`;
  }
  state.stack.push(node);
  if (state.stack.length > MAX_DEPTH) {
    return `HTML 嵌套超过 ${MAX_DEPTH - 1} 层`;
  }
  return undefined;
}

function parseNextTag(
  state: ParseState,
  tagStart: number,
): { ok: true; nextCursor: number } | { ok: false; error: string } {
  const tagEnd = state.source.indexOf('>', tagStart + 1);
  if (tagEnd < 0) {
    return { ok: false, error: 'HTML 标签未闭合' };
  }
  const token = state.source.slice(tagStart, tagEnd + 1);
  const closing = token.match(/^<\/(?<tag>[a-z][a-z0-9]*)\s*>$/u);
  if (closing) {
    const closingError = handleClosingTag(state, token, closing.groups?.tag ?? '');
    return closingError ? { ok: false, error: closingError } : { ok: true, nextCursor: tagEnd + 1 };
  }
  const opening = token.match(
    /^<(?<tag>[a-z][a-z0-9]*)(?:\s+class=(?:"(?<doubleQuoted>[^"]*)"|'(?<singleQuoted>[^']*)'))?\s*(?<selfClose>\/?)>$/u,
  );
  if (!opening) {
    return { ok: false, error: `HTML 标签或属性不受支持:${token}` };
  }
  if (opening.groups?.tag === 'data') {
    return handleDataTag(state, tagEnd, opening);
  }
  const elementError = handleOpeningElement(state, token, opening);
  return elementError ? { ok: false, error: elementError } : { ok: true, nextCursor: tagEnd + 1 };
}

/**
 * 把受控语义 HTML 解析成安全节点。调用方只渲染这些节点，绝不把原文
 * 交给 {@html}；未知标签、属性、类名和不闭合结构全部失败关闭。
 */
export function parseSemanticHtml(source: string): SemanticHtmlParseResult {
  if (source.length > MAX_SEMANTIC_HTML_LENGTH) {
    return { ok: false, error: `内容超过 ${MAX_SEMANTIC_HTML_LENGTH} 字符` };
  }

  const root: { children: SemanticHtmlNode[] } = { children: [] };
  const state: ParseState = { source, stack: [root], nodeCount: 0 };
  let cursor = 0;

  while (cursor < source.length) {
    const tagStart = source.indexOf('<', cursor);
    if (tagStart < 0) {
      const appended = appendTextNode(state, source.slice(cursor));
      if (!appended.ok) {
        return appended;
      }
      break;
    }
    if (tagStart > cursor) {
      const appended = appendTextNode(state, source.slice(cursor, tagStart));
      if (!appended.ok) {
        return appended;
      }
    }
    const parsed = parseNextTag(state, tagStart);
    if (!parsed.ok) {
      return parsed;
    }
    cursor = parsed.nextCursor;
  }

  if (state.stack.length !== 1) {
    return { ok: false, error: `HTML 标签未闭合:${state.stack.at(-1)?.tag ?? ''}` };
  }
  return { ok: true, document: { nodes: root.children } };
}

function decodeEntities(value: string): string {
  return value.replace(
    /&(?:amp|lt|gt|quot|#39);/gu,
    (entity): string =>
      ({
        '&amp;': '&',
        '&lt;': '<',
        '&gt;': '>',
        '&quot;': '"',
        '&#39;': "'",
      })[entity] ?? entity,
  );
}

function isSemanticHtmlTag(value: string): value is SemanticHtmlTag {
  return allowedTags.has(value);
}
