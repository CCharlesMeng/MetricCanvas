/**
 * 极小 HTML 标签扫描器,只为 Figma 导出稿这一种形态服务。
 *
 * 之所以自己扫而不引解析库:仓里没有任何 HTML 解析依赖,而目标文件的标签词汇表极窄
 * (正文只有 div/span/img/link,head 里只有 meta/title/script,0 个注释,属性值一律双引号),
 * 手写扫描器的行为可以逐条对着实测统计核对,比引入一个新依赖更省。
 *
 * 超出该形态的输入不做 HTML5 纠错。扫描器只保证:标签边界感知引号(所以属性值里的
 * `>` 不会把标签切断),void 元素与 raw text 元素不会污染父子栈。是否真的扫全了,
 * 由 extract 侧的 `parseWarnings` 与调用方的统计断言兜底。
 */

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/** 内容按纯文本处理、不参与父子栈的元素 */
const RAW_TEXT_TAGS = new Map([
  ['script', /<\/script\s*>/i],
  ['style', /<\/style\s*>/i],
  ['textarea', /<\/textarea\s*>/i],
  ['title', /<\/title\s*>/i],
]);

export interface ScannedElement {
  /** 文档序,同时是本数组的下标 */
  index: number;
  tag: string;
  attributes: Record<string, string>;
  /** 开标签的源文本原样切片,例如 `<div class="w-[580px]">` */
  openTagSource: string;
  parentIndex: number | null;
  childIndexes: number[];
  /** 直接文本子节点的拼接结果(未解码实体) */
  rawText: string;
}

/** 标签结束位置:感知引号,使属性值内部的 `>` 不会被当成标签结尾 */
function findTagEnd(html: string, from: number): number {
  let quote: string | null = null;
  for (let i = from; i < html.length; i += 1) {
    const ch = html[i];
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '>') {
      return i;
    }
  }
  return -1;
}

const ATTRIBUTE_PATTERN =
  /(?<name>[^\s"'>/=]+)(?:\s*=\s*(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)'|(?<uq>[^\s"'>`]+)))?/g;

function parseAttributes(openTagSource: string, skip: number): Record<string, string> {
  const body = openTagSource.slice(skip, openTagSource.endsWith('/>') ? -2 : -1);
  const attributes = new Map<string, string>();
  for (const match of body.matchAll(ATTRIBUTE_PATTERN)) {
    const name = (match.groups?.name ?? '').toLowerCase();
    if (attributes.has(name)) {
      continue;
    }
    attributes.set(name, match.groups?.dq ?? match.groups?.sq ?? match.groups?.uq ?? '');
  }
  return Object.fromEntries(attributes);
}

/** Consume comments, declarations and closing tags. Leave opening tags to the scanner. */
function skipMarkup(
  html: string,
  lt: number,
  elements: ScannedElement[],
  openStack: number[],
): number | undefined {
  if (html.startsWith('<!--', lt)) {
    const end = html.indexOf('-->', lt);
    return end === -1 ? html.length : end + 3;
  }
  if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
    const end = findTagEnd(html, lt);
    return end === -1 ? html.length : end + 1;
  }
  if (html.startsWith('</', lt)) {
    const end = findTagEnd(html, lt);
    if (end === -1) {
      return html.length;
    }
    const tag = html
      .slice(lt + 2, end)
      .trim()
      .toLowerCase();
    for (let i = openStack.length - 1; i >= 0; i -= 1) {
      if (elements[openStack[i]].tag === tag) {
        openStack.length = i;
        break;
      }
    }
    return end + 1;
  }
  return undefined;
}

export function scanElements(html: string): ScannedElement[] {
  const elements: ScannedElement[] = [];
  const openStack: number[] = [];
  let cursor = 0;

  const appendText = (raw: string): void => {
    const top = openStack.at(-1);
    if (top !== undefined) {
      elements[top].rawText += raw;
    }
  };

  while (cursor < html.length) {
    const lt = html.indexOf('<', cursor);
    if (lt === -1) {
      appendText(html.slice(cursor));
      break;
    }
    if (lt > cursor) {
      appendText(html.slice(cursor, lt));
    }

    const next = skipMarkup(html, lt, elements, openStack);
    if (next !== undefined) {
      cursor = next;
      continue;
    }

    const nameMatch = /^<(?<tag>[a-zA-Z][^\s/>]*)/.exec(html.slice(lt, lt + 64));
    if (nameMatch === null) {
      appendText('<');
      cursor = lt + 1;
      continue;
    }
    const end = findTagEnd(html, lt);
    if (end === -1) {
      break;
    }

    const openTagSource = html.slice(lt, end + 1);
    const tag = (nameMatch.groups?.tag ?? '').toLowerCase();
    const parentIndex = openStack.at(-1) ?? null;
    const element: ScannedElement = {
      index: elements.length,
      tag,
      attributes: parseAttributes(openTagSource, nameMatch[0].length),
      openTagSource,
      parentIndex,
      childIndexes: [],
      rawText: '',
    };
    elements.push(element);
    if (parentIndex !== null) {
      elements[parentIndex].childIndexes.push(element.index);
    }
    cursor = end + 1;

    const rawEnd = RAW_TEXT_TAGS.get(tag);
    if (rawEnd !== undefined) {
      const close = rawEnd.exec(html.slice(cursor));
      element.rawText =
        close === null ? html.slice(cursor) : html.slice(cursor, cursor + close.index);
      cursor += close === null ? html.length - cursor : close.index;
      continue;
    }
    if (!openTagSource.endsWith('/>') && !VOID_TAGS.has(tag)) {
      openStack.push(element.index);
    }
  }

  return elements;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

const ENTITY_PATTERN = /&(?:#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);/g;

function isInvalidCodePoint(point: number): boolean {
  if (point === 0 || point > 0x10ffff) {
    return true;
  }
  return point >= 0xd800 && point <= 0xdfff;
}

export function decodeEntities(raw: string): string {
  return raw.replace(ENTITY_PATTERN, (whole: string): string => {
    const body = whole.slice(1, -1);
    if (body.startsWith('#')) {
      const hex = body[1] === 'x' || body[1] === 'X';
      const point = hex ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
      // Preserve malformed references verbatim, just like unknown named entities.
      if (isInvalidCodePoint(point)) {
        return whole;
      }
      return String.fromCodePoint(point);
    }
    const name = body.toLowerCase();
    return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : whole;
  });
}
