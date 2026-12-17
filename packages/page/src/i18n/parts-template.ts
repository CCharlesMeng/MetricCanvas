function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface PartsTemplateInfo {
  template: string;
  slotCount: number;
  refs: unknown[];
}

export function isPartsObject(value: unknown): value is { parts: unknown[] } {
  return isRecord(value) && Array.isArray(value.parts) && Object.keys(value).length === 1;
}

/**
 * 将 `{ parts: [...] }` 转为稳定的槽位模板（例如 `"{0} 流水分析报告"`）。
 * 仅当包含至少一段非空字面量文本时返回模板；纯引用拼接无需翻译。
 */
export function extractPartsTemplate(value: unknown): PartsTemplateInfo | undefined {
  if (!isPartsObject(value)) {
    return undefined;
  }
  const refs: unknown[] = [];
  let hasLiteral = false;
  let template = '';
  for (const part of value.parts) {
    if (typeof part === 'string') {
      if (part.trim().length > 0) {
        hasLiteral = true;
      }
      template += part;
    } else {
      template += `{${refs.length}}`;
      refs.push(part);
    }
  }
  if (!hasLiteral) {
    return undefined;
  }
  return { template, slotCount: refs.length, refs };
}

/** 提取模板字符串中引用的槽位编号集合。 */
export function placeholderIndices(template: string): number[] {
  const indices: number[] = [];
  for (const match of template.matchAll(/\{(?<index>\d+)\}/g)) {
    indices.push(Number(match.groups?.index));
  }
  return indices;
}

/**
 * 校验译文模板的 `{0}..{n-1}` 槽位与源模板严格一致，避免越界或丢槽。
 */
export function validatePartsTemplateTranslation(
  sourceTemplate: string,
  translatedTemplate: string,
): string | undefined {
  const sourceSlots = placeholderIndices(sourceTemplate);
  const translatedSlots = placeholderIndices(translatedTemplate);
  if (sourceSlots.length === 0 && translatedSlots.length === 0) {
    return undefined;
  }
  const expected = [...sourceSlots].sort((a, b): number => a - b);
  const actual = [...translatedSlots].sort((a, b): number => a - b);
  if (expected.length !== actual.length || expected.some((v, i): boolean => v !== actual[i])) {
    return `动态文本译文占位符必须与源模板一致（期望 ${expected.map((i): string => `{${i}}`).join(', ') || '无'}）`;
  }
  return undefined;
}

/**
 * 按译文模板把原引用槽位重新拼回 `{ parts: [...] }`，天然支持中英文语序反转。
 */
export function applyPartsTemplate(
  info: PartsTemplateInfo,
  translatedTemplate: string,
): { parts: unknown[] } {
  if (validatePartsTemplateTranslation(info.template, translatedTemplate)) {
    return { parts: info.refs.length > 0 ? [...info.refs] : [translatedTemplate] };
  }
  const parts: unknown[] = [];
  let cursor = 0;
  for (const match of translatedTemplate.matchAll(/\{(?<index>\d+)\}/g)) {
    const start = match.index ?? 0;
    if (start > cursor) {
      parts.push(translatedTemplate.slice(cursor, start));
    }
    const slotIndex = Number(match.groups?.index);
    const ref = info.refs[slotIndex];
    if (ref !== undefined) {
      parts.push(ref);
    }
    cursor = start + match[0].length;
  }
  if (cursor < translatedTemplate.length) {
    parts.push(translatedTemplate.slice(cursor));
  }
  return { parts };
}
