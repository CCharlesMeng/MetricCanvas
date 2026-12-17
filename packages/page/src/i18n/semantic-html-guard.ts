import { MAX_SEMANTIC_HTML_LENGTH } from '../fields/field';

const ALLOWED_TAGS = new Set(['div', 'span', 'strong', 'p', 'br', 'data']);
const ALLOWED_CLASSES = new Set([
  'detail-title',
  'detail-value',
  'detail-description',
  'detail-meta',
  'tone-positive',
  'tone-negative',
  'tone-neutral',
]);
const CANONICAL_DATA_NUMBER = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?$/u;

export function looksLikeHtml(value: string): boolean {
  return /<\/?[a-z][a-z0-9]*(?:\s[^>]*)?>/iu.test(value);
}

/**
 * 提取受控语义 HTML 中的 `<data>...</data>` 数值序列，用于校验译文未篡改内嵌数字。
 */
export function extractSemanticDataValues(value: string): string[] {
  const matches: string[] = [];
  const pattern = /<data>(?<value>[^<]*)<\/data>/gu;
  for (const match of value.matchAll(pattern)) {
    matches.push(match.groups?.value ?? '');
  }
  return matches;
}

function validateClassAttribute(raw: string): string | undefined {
  const classes = raw.trim().split(/\s+/).filter(Boolean);
  if (classes.length === 0) {
    return 'class 属性不能为空';
  }
  for (const name of classes) {
    if (!ALLOWED_CLASSES.has(name)) {
      return `HTML 语义类不受支持:${name}`;
    }
  }
  return undefined;
}

function validateOpenTag(token: string, stack: string[]): string | undefined {
  const selfClosing = token.endsWith('/>');
  const inner = token.slice(1, selfClosing ? -2 : -1).trim();
  const spaceIndex = inner.search(/\s/);
  const tag = (spaceIndex < 0 ? inner : inner.slice(0, spaceIndex)).toLowerCase();
  const attrs = spaceIndex < 0 ? '' : inner.slice(spaceIndex + 1).trim();
  if (!ALLOWED_TAGS.has(tag)) {
    return `HTML 标签不受支持:${token}`;
  }
  if (tag === 'data') {
    if (attrs || selfClosing) {
      return 'HTML data 标签不允许属性或自闭合';
    }
    stack.push(tag);
    return undefined;
  }
  if (attrs) {
    const attrMatch = /^class="(?<classValue>[^"]*)"$/u.exec(attrs);
    if (!attrMatch) {
      return `HTML 标签仅允许受控 class 属性:${token}`;
    }
    const classIssue = validateClassAttribute(attrMatch.groups?.classValue ?? '');
    if (classIssue) {
      return classIssue;
    }
  }
  if (tag !== 'br' && !selfClosing) {
    stack.push(tag);
  }
  return undefined;
}

function validateClosingTag(token: string, stack: string[]): string | undefined {
  const match = /^<\/(?<tag>[a-z][a-z0-9]*)\s*>$/u.exec(token);
  if (!match?.groups) {
    return `HTML 结束标签不合法:${token}`;
  }
  const tag = match.groups.tag;
  if (!ALLOWED_TAGS.has(tag) || tag === 'br') {
    return `HTML 结束标签不受支持:${token}`;
  }
  if (stack.pop() !== tag) {
    return `HTML 结束标签不匹配:${token}`;
  }
  return undefined;
}

/**
 * 校验受控语义 HTML 译文是否严格遵守标签白名单、语义类与 `<data>` 规范数字约束。
 */
export function validateSemanticHtmlTranslation(
  source: string,
  translated: string,
): string | undefined {
  if (translated.length > MAX_SEMANTIC_HTML_LENGTH) {
    return `受控语义 HTML 译文超过 ${MAX_SEMANTIC_HTML_LENGTH} 字符`;
  }
  const stack: string[] = [];
  let cursor = 0;
  while (cursor < translated.length) {
    const start = translated.indexOf('<', cursor);
    if (start < 0) {
      break;
    }
    const end = translated.indexOf('>', start + 1);
    if (end < 0) {
      return 'HTML 标签未闭合';
    }
    const token = translated.slice(start, end + 1);
    const issue = token.startsWith('</')
      ? validateClosingTag(token, stack)
      : validateOpenTag(token, stack);
    if (issue) {
      return issue;
    }
    cursor = end + 1;
  }
  if (stack.length > 0) {
    return `HTML 标签未闭合:${stack.at(-1)}`;
  }
  const sourceData = extractSemanticDataValues(source);
  const translatedData = extractSemanticDataValues(translated);
  for (const raw of translatedData) {
    if (!CANONICAL_DATA_NUMBER.test(raw)) {
      return `HTML data 必须包裹规范有限数字:${raw}`;
    }
  }
  if (
    sourceData.length !== translatedData.length ||
    sourceData.some((v, i): boolean => v !== translatedData[i])
  ) {
    return '受控语义 HTML 译文的 <data> 内嵌数值与源文本不一致';
  }
  return undefined;
}
