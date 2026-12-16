import type { TypedError } from '../errors';
import type { PageI18n, PageLocaleBundle } from '../schema/i18n';
import { validatePartsTemplateTranslation } from './parts-template';
import { looksLikeHtml, validateSemanticHtmlTranslation } from './semantic-html-guard';
import { walkLocalizableTexts } from './traverse';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function escapePointer(segment: string): string {
  return segment.replaceAll('~', '~0').replaceAll('/', '~1');
}

function schemaError(path: string, message: string): TypedError {
  return { type: 'SCHEMA_ERROR', path, message };
}

function validateTranslationValue(
  source: string,
  translated: string,
  path: string,
  errors: TypedError[],
): void {
  const partsIssue = validatePartsTemplateTranslation(source, translated);
  if (partsIssue) {
    errors.push(schemaError(path, partsIssue));
  }
  if (looksLikeHtml(source) || looksLikeHtml(translated)) {
    const htmlIssue = validateSemanticHtmlTranslation(source, translated);
    if (htmlIssue) {
      errors.push(schemaError(path, htmlIssue));
    }
  }
}

function validateLocaleBundle(
  locale: string,
  bundle: PageLocaleBundle,
  overrideSourceMap: ReadonlyMap<string, string>,
  errors: TypedError[],
): void {
  const basePath = `/i18n/locales/${escapePointer(locale)}`;
  const msgCount = bundle.messages ? Object.keys(bundle.messages).length : 0;
  const ovrCount = bundle.overrides ? Object.keys(bundle.overrides).length : 0;
  if (msgCount === 0 && ovrCount === 0) {
    errors.push(schemaError(basePath, `语种 ${locale} 译文块至少声明一条 messages 或 overrides`));
    return;
  }
  if (bundle.messages) {
    for (const [source, translated] of Object.entries(bundle.messages)) {
      if (!translated.trim()) {
        errors.push(
          schemaError(`${basePath}/messages/${escapePointer(source)}`, '译文不能为空白字符'),
        );
        continue;
      }
      validateTranslationValue(
        source,
        translated,
        `${basePath}/messages/${escapePointer(source)}`,
        errors,
      );
    }
  }
  if (bundle.overrides) {
    for (const [targetPath, translated] of Object.entries(bundle.overrides)) {
      const ovrJsonPath = `${basePath}/overrides/${escapePointer(targetPath)}`;
      if (!translated.trim()) {
        errors.push(schemaError(ovrJsonPath, '局部覆盖译文不能为空白字符'));
        continue;
      }
      const source = overrideSourceMap.get(targetPath);
      if (source !== undefined) {
        validateTranslationValue(source, translated, ovrJsonPath, errors);
      }
    }
  }
}

/**
 * 校验页面顶层 i18n 语义约束：
 * - locales 不能为空；单个语种块至少包含 messages 或 overrides；
 * - 译文不可纯空白；
 * - 动态 parts 槽位与源模板严格一致；
 * - 受控语义 HTML 译文遵守标签、语义类与 <data> 数值一致性约束。
 */
export function pageI18nErrors(document: unknown): TypedError[] {
  if (!isRecord(document) || document.i18n === undefined) {
    return [];
  }
  const i18n = document.i18n as PageI18n;
  const errors: TypedError[] = [];
  const localeEntries = isRecord(i18n.locales) ? Object.entries(i18n.locales) : [];
  if (localeEntries.length === 0) {
    errors.push(schemaError('/i18n/locales', 'i18n.locales 至少声明一个目标语种'));
    return errors;
  }
  const overrideSourceMap = new Map<string, string>();
  walkLocalizableTexts(document, {
    onText(entry): void {
      overrideSourceMap.set(entry.overridePath, entry.source);
    },
  });
  for (const [locale, bundle] of localeEntries) {
    validateLocaleBundle(locale, bundle, overrideSourceMap, errors);
  }
  return errors;
}
