import { ownEntry, setOwnEntry } from '../own-entry';
import type { FilterTextValueUsage } from '../filters/filter-text-value';
import type { TextValueComposition } from '../params/page-param';
import type { Page } from '../page-types';
import type { PageI18n, PageLocaleBundle } from '../schema/i18n';
import { CURRENT_MINOR, PAGE_SCHEMA_MAJOR } from '../version-bounds';
import { BUILTIN_GLOSSARY_EN_US } from './builtin-glossary';
import { DEFAULT_LOCALE, isEnglishLocale, normalizeLocale, resolveLocaleBundle } from './locale';
import {
  applyPartsTemplate,
  extractPartsTemplate,
  validatePartsTemplateTranslation,
} from './parts-template';
import { looksLikeHtml, validateSemanticHtmlTranslation } from './semantic-html-guard';
import {
  type LocalizableTextEntry,
  type LocalizableTextKind,
  walkLocalizableTexts,
} from './traverse';
import { isEngineHandledUnit, localizeDisplayUnit } from './units';

const CJK_PATTERN = /[\u4e00-\u9fff]/u;

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function builtinGlossaryFor(locale: string): Readonly<Record<string, string>> | undefined {
  return isEnglishLocale(locale) ? BUILTIN_GLOSSARY_EN_US : undefined;
}

function lookupTranslation(
  entry: LocalizableTextEntry,
  bundle?: PageLocaleBundle,
  builtin?: Readonly<Record<string, string>>,
): string | undefined {
  const override = ownEntry(bundle?.overrides, entry.overridePath);
  if (override !== undefined) {
    return override;
  }
  const pageMessage = ownEntry(bundle?.messages, entry.source);
  if (pageMessage !== undefined) {
    return pageMessage;
  }
  return ownEntry(builtin, entry.source);
}

/**
 * 按目标语种将页面展示文本与展示单位就地物化到副本中（纯函数，不修改原 Page）。
 * 优先级：页面 overrides > 页面 messages > 引擎内置通用词表 > 源文本兜底。
 */
export function localizePageDocument<T>(page: T, locale?: string): T {
  const targetLocale = normalizeLocale(locale);
  const record = page as Record<string, unknown> | null;
  if (!record || typeof record !== 'object') {
    return page;
  }
  const i18n = record.i18n as PageI18n | undefined;
  const sourceLocale = normalizeLocale(i18n?.defaultLocale ?? DEFAULT_LOCALE);
  if (targetLocale === sourceLocale) {
    return page;
  }

  const bundle = resolveLocaleBundle(i18n?.locales, targetLocale);
  const builtin = builtinGlossaryFor(targetLocale);
  const cloned = cloneJson(page);

  walkLocalizableTexts(cloned, {
    onText(entry): void {
      const translated = lookupTranslation(entry, bundle, builtin);
      if (translated === undefined) {
        return;
      }
      if (entry.kind === 'parts' && entry.partsInfo) {
        entry.replace(applyPartsTemplate(entry.partsInfo, translated));
      } else {
        entry.replace(translated);
      }
    },
    onUnit(unitEntry): void {
      const override = ownEntry(bundle?.overrides, unitEntry.overridePath);
      if (override !== undefined) {
        unitEntry.replace(override);
        return;
      }
      const localized = localizeDisplayUnit(unitEntry.unit, targetLocale, bundle?.messages);
      if (localized !== unitEntry.unit) {
        unitEntry.replace(localized);
      }
    },
  });

  return cloned;
}

/**
 * 按目标语种重写 `{ parts }` 动态筛选文本组合模板，确保运行时热切换语种时
 * 动态标题、期间连接词与语序即时刷新而无需重建会话。
 */
export function localizeFilterTextUsages(
  usages: readonly FilterTextValueUsage[],
  page?: { i18n?: PageI18n },
  locale?: string,
): FilterTextValueUsage[] {
  const targetLocale = normalizeLocale(locale);
  const sourceLocale = normalizeLocale(page?.i18n?.defaultLocale ?? DEFAULT_LOCALE);
  if (targetLocale === sourceLocale || usages.length === 0) {
    return [...usages];
  }
  const bundle = resolveLocaleBundle(page?.i18n?.locales, targetLocale);
  const builtin = builtinGlossaryFor(targetLocale);
  return usages.map((usage): FilterTextValueUsage => {
    if (!usage.composition) {
      return usage;
    }
    const info = extractPartsTemplate(usage.composition.value);
    if (!info) {
      return usage;
    }
    const translated =
      ownEntry(bundle?.overrides, usage.composition.path) ??
      ownEntry(bundle?.messages, info.template) ??
      ownEntry(builtin, info.template);
    if (translated === undefined) {
      return usage;
    }
    return {
      ...usage,
      composition: {
        ...usage.composition,
        value: applyPartsTemplate(info, translated) as TextValueComposition,
      },
    };
  });
}

export interface PendingI18nItem {
  source: string;
  kind: LocalizableTextKind;
  paths: string[];
  overridePaths: string[];
}

export interface ExtractPageI18nOptions {
  locale?: string;
  glossary?: Readonly<Record<string, string>>;
}

export interface ExtractPageI18nResult {
  locale: string;
  totalUnique: number;
  coveredByGlossary: number;
  coveredByPage: number;
  pending: PendingI18nItem[];
  staleKeys: string[];
}

function needsLocalization(text: string, locale: string): boolean {
  return !isEnglishLocale(locale) || CJK_PATTERN.test(text);
}

/**
 * 提取页面中待翻译的增量展示文本清单（自动剔除机器键、内置词表、外部术语表及已有译文）。
 */
export function extractPageI18n(
  document: unknown,
  options: ExtractPageI18nOptions = {},
): ExtractPageI18nResult {
  const locale = normalizeLocale(options.locale ?? 'en-US');
  const mergedGlossary: Record<string, string> = {
    ...(builtinGlossaryFor(locale) ?? {}),
    ...(options.glossary ?? {}),
  };
  const i18n = (document as { i18n?: PageI18n } | null)?.i18n;
  const existing = resolveLocaleBundle(i18n?.locales, locale);
  const grouped = new Map<string, PendingI18nItem>();

  walkLocalizableTexts(document, {
    onText(entry): void {
      if (!needsLocalization(entry.source, locale)) {
        return;
      }
      const item = grouped.get(entry.source);
      if (item) {
        item.paths.push(entry.jsonPath);
        item.overridePaths.push(entry.overridePath);
      } else {
        grouped.set(entry.source, {
          source: entry.source,
          kind: entry.kind,
          paths: [entry.jsonPath],
          overridePaths: [entry.overridePath],
        });
      }
    },
    onUnit(unitEntry): void {
      if (isEngineHandledUnit(unitEntry.unit) || !needsLocalization(unitEntry.unit, locale)) {
        return;
      }
      if (!grouped.has(unitEntry.unit)) {
        grouped.set(unitEntry.unit, {
          source: unitEntry.unit,
          kind: 'text',
          paths: [unitEntry.jsonPath],
          overridePaths: [unitEntry.overridePath],
        });
      }
    },
  });

  let coveredByGlossary = 0;
  let coveredByPage = 0;
  const pending: PendingI18nItem[] = [];
  for (const [source, item] of grouped.entries()) {
    const allOverridden = item.overridePaths.every(
      (p): boolean | undefined => existing?.overrides && Object.hasOwn(existing.overrides, p),
    );
    if (allOverridden || (existing?.messages && Object.hasOwn(existing.messages, source))) {
      coveredByPage++;
    } else if (Object.hasOwn(mergedGlossary, source)) {
      coveredByGlossary++;
    } else {
      pending.push(item);
    }
  }

  const staleKeys = Object.keys(existing?.messages ?? {}).filter(
    (key): boolean => !grouped.has(key),
  );
  pending.sort((a, b): number => a.source.localeCompare(b.source, 'zh-CN'));
  return {
    locale,
    totalUnique: grouped.size,
    coveredByGlossary,
    coveredByPage,
    pending,
    staleKeys,
  };
}

export interface FormatPageI18nOptions {
  locale?: string;
  glossary?: Readonly<Record<string, string>>;
  translations?: Readonly<Record<string, string>>;
  syncGlossary?: boolean;
  prune?: boolean;
  upgradeVersion?: boolean;
}

export interface FormatPageI18nResult {
  document: Record<string, unknown>;
  added: number;
  updated: number;
  pruned: number;
  missing: string[];
  versionUpgraded: boolean;
}

function shouldUpgradeVersion(current: unknown): boolean {
  if (typeof current !== 'string') {
    return false;
  }
  const match = /^(?<major>\d+)\.(?<minor>\d+)$/.exec(current);
  return Boolean(
    match?.groups &&
      Number(match.groups.major) === PAGE_SCHEMA_MAJOR &&
      Number(match.groups.minor) < CURRENT_MINOR,
  );
}

function collectUsedEntries(
  document: unknown,
  locale: string,
  explicitUnitSources?: ReadonlySet<string>,
): { sources: Set<string>; overridePaths: Set<string> } {
  const sources = new Set<string>();
  const overridePaths = new Set<string>();
  walkLocalizableTexts(document, {
    onText(entry): void {
      overridePaths.add(entry.overridePath);
      if (needsLocalization(entry.source, locale)) {
        sources.add(entry.source);
      }
    },
    onUnit(unitEntry): void {
      overridePaths.add(unitEntry.overridePath);
      if (!needsLocalization(unitEntry.unit, locale)) {
        return;
      }
      if (!isEngineHandledUnit(unitEntry.unit) || explicitUnitSources?.has(unitEntry.unit)) {
        sources.add(unitEntry.unit);
      }
    },
  });
  return { sources, overridePaths };
}

function resolveNextMessage(
  source: string,
  existingMessages: Readonly<Record<string, string>>,
  mergedGlossary: Readonly<Record<string, string>>,
  options: FormatPageI18nOptions,
): { value: string; status: 'added' | 'updated' | 'kept' } | { status: 'missing' } {
  const hasExisting = Object.hasOwn(existingMessages, source);
  const current = ownEntry(existingMessages, source);
  const glossary = ownEntry(mergedGlossary, source);
  const candidate =
    ownEntry(options.translations, source) ??
    (options.syncGlossary ? glossary : undefined) ??
    (hasExisting ? current : glossary);
  if (candidate === undefined) {
    return { status: 'missing' };
  }
  if (!hasExisting) {
    return { value: candidate, status: 'added' };
  }
  return candidate !== current
    ? { value: candidate, status: 'updated' }
    : { value: candidate, status: 'kept' };
}

function mergeMessages(
  sources: ReadonlySet<string>,
  existingMessages: Readonly<Record<string, string>>,
  mergedGlossary: Readonly<Record<string, string>>,
  options: FormatPageI18nOptions,
): Pick<FormatPageI18nResult, 'added' | 'updated' | 'pruned' | 'missing'> & {
  nextMessages: Record<string, string>;
} {
  const nextMessages: Record<string, string> = {};
  let added = 0;
  let updated = 0;
  let pruned = 0;
  const missing: string[] = [];

  for (const key of Object.keys(existingMessages)) {
    if (sources.has(key)) {
      continue;
    }
    if (options.prune !== false) {
      pruned++;
    } else {
      setOwnEntry(nextMessages, key, existingMessages[key]);
    }
  }
  for (const source of [...sources].sort((a, b): number => a.localeCompare(b, 'zh-CN'))) {
    const resolved = resolveNextMessage(source, existingMessages, mergedGlossary, options);
    if (resolved.status === 'missing') {
      missing.push(source);
      continue;
    }
    if (resolved.status === 'added') {
      added++;
    }
    if (resolved.status === 'updated') {
      updated++;
    }
    setOwnEntry(nextMessages, source, resolved.value);
  }
  return {
    nextMessages,
    added,
    updated,
    pruned,
    missing,
  };
}

function pruneOverrides(
  overridePaths: ReadonlySet<string>,
  prune: boolean,
  existingOverrides?: Readonly<Record<string, string>>,
): { nextOverrides: Record<string, string>; pruned: number } {
  const nextOverrides: Record<string, string> = {};
  let pruned = 0;
  for (const [ovrPath, val] of Object.entries(existingOverrides ?? {})) {
    if (prune && !overridePaths.has(ovrPath)) {
      pruned++;
    } else {
      setOwnEntry(nextOverrides, ovrPath, val);
    }
  }
  return { nextOverrides, pruned };
}

/**
 * 确定性回填页面 JSON 的顶层 i18n（严格不改动业务区，仅更新 schemaVersion 与 i18n）。
 * 默认保留页面已有且仍有效的人工精修译文；开启 syncGlossary 可用最新术语表刷新对应条目。
 */
export function formatPageI18n(
  document: unknown,
  options: FormatPageI18nOptions = {},
): FormatPageI18nResult {
  const locale = normalizeLocale(options.locale ?? 'en-US');
  const cloned = cloneJson(document) as Record<string, unknown>;
  const existingI18n = (cloned.i18n as PageI18n | undefined) ?? { locales: {} };
  const existingBundle = ownEntry(existingI18n.locales, locale) ?? {};
  const explicitUnitSources = new Set<string>([
    ...Object.keys(existingBundle.messages ?? {}),
    ...Object.keys(options.translations ?? {}),
  ]);
  const { sources, overridePaths } = collectUsedEntries(cloned, locale, explicitUnitSources);
  const mergedGlossary: Record<string, string> = {
    ...(builtinGlossaryFor(locale) ?? {}),
    ...(options.glossary ?? {}),
  };
  const msgResult = mergeMessages(sources, existingBundle.messages ?? {}, mergedGlossary, options);
  const ovrResult = pruneOverrides(
    overridePaths,
    options.prune !== false,
    existingBundle.overrides,
  );

  const nextBundle: PageLocaleBundle = {
    ...(Object.keys(msgResult.nextMessages).length > 0 ? { messages: msgResult.nextMessages } : {}),
    ...(Object.keys(ovrResult.nextOverrides).length > 0
      ? { overrides: ovrResult.nextOverrides }
      : {}),
  };

  let versionUpgraded = false;
  if (Object.keys(nextBundle).length > 0) {
    cloned.i18n = {
      ...(existingI18n.defaultLocale ? { defaultLocale: existingI18n.defaultLocale } : {}),
      locales: { ...existingI18n.locales, [locale]: nextBundle },
    };
    if (options.upgradeVersion !== false && shouldUpgradeVersion(cloned.schemaVersion)) {
      cloned.schemaVersion = `${PAGE_SCHEMA_MAJOR}.${CURRENT_MINOR}`;
      versionUpgraded = true;
    }
  }

  return {
    document: cloned,
    added: msgResult.added,
    updated: msgResult.updated,
    pruned: msgResult.pruned + ovrResult.pruned,
    missing: msgResult.missing,
    versionUpgraded,
  };
}

export interface PageI18nCheckIssue {
  kind:
    | 'missing'
    | 'stale'
    | 'invalid-override'
    | 'invalid-parts'
    | 'invalid-html'
    | 'residual-cjk';
  path: string;
  source: string;
  message: string;
}

export interface CheckPageI18nResult {
  ok: boolean;
  locale: string;
  issues: PageI18nCheckIssue[];
}

function collectRenderResiduals(
  document: unknown,
  locale: string,
  issues: PageI18nCheckIssue[],
): void {
  if (!isEnglishLocale(locale)) {
    return;
  }
  const localized = localizePageDocument(document as Page, locale);
  walkLocalizableTexts(localized, {
    onText(entry): void {
      if (CJK_PATTERN.test(entry.source)) {
        issues.push({
          kind: 'residual-cjk',
          path: entry.jsonPath,
          source: entry.source,
          message: `${locale} 物化后仍残留中文: ${entry.source}`,
        });
      }
    },
    onUnit(unitEntry): void {
      if (CJK_PATTERN.test(unitEntry.unit)) {
        issues.push({
          kind: 'residual-cjk',
          path: unitEntry.jsonPath,
          source: unitEntry.unit,
          message: `${locale} 物化后单位仍残留中文: ${unitEntry.unit}`,
        });
      }
    },
  });
}

interface I18nCheckState {
  locale: string;
  bundle?: PageLocaleBundle;
  builtin?: Readonly<Record<string, string>>;
  seenSources: Set<string>;
  seenOverrides: Set<string>;
  issues: PageI18nCheckIssue[];
}

function checkLocalizableTextEntry(entry: LocalizableTextEntry, state: I18nCheckState): void {
  state.seenOverrides.add(entry.overridePath);
  if (!needsLocalization(entry.source, state.locale)) {
    return;
  }
  state.seenSources.add(entry.source);
  const translated = lookupTranslation(entry, state.bundle, state.builtin);
  if (translated === undefined) {
    state.issues.push({
      kind: 'missing',
      path: entry.jsonPath,
      source: entry.source,
      message: `缺少 ${state.locale} 译文: ${entry.source}`,
    });
    return;
  }
  const partsErr = validatePartsTemplateTranslation(entry.source, translated);
  if (partsErr) {
    state.issues.push({
      kind: 'invalid-parts',
      path: entry.jsonPath,
      source: entry.source,
      message: partsErr,
    });
  }
  if (looksLikeHtml(entry.source) || looksLikeHtml(translated)) {
    const htmlErr = validateSemanticHtmlTranslation(entry.source, translated);
    if (htmlErr) {
      state.issues.push({
        kind: 'invalid-html',
        path: entry.jsonPath,
        source: entry.source,
        message: htmlErr,
      });
    }
  }
}

function checkLocalizableUnitEntry(
  unitEntry: { unit: string; jsonPath: string; overridePath: string },
  state: I18nCheckState,
): void {
  state.seenOverrides.add(unitEntry.overridePath);
  if (!needsLocalization(unitEntry.unit, state.locale)) {
    return;
  }
  const hasOverride = Boolean(
    state.bundle?.overrides && Object.hasOwn(state.bundle.overrides, unitEntry.overridePath),
  );
  const hasMessage = Boolean(
    state.bundle?.messages && Object.hasOwn(state.bundle.messages, unitEntry.unit),
  );
  if (hasMessage) {
    state.seenSources.add(unitEntry.unit);
  }
  if (isEngineHandledUnit(unitEntry.unit) || hasOverride || hasMessage) {
    return;
  }
  state.seenSources.add(unitEntry.unit);
  state.issues.push({
    kind: 'missing',
    path: unitEntry.jsonPath,
    source: unitEntry.unit,
    message: `缺少自定义单位 ${state.locale} 译文: ${unitEntry.unit}`,
  });
}

/**
 * 静态 + 可选物化冒烟门禁：检查漏翻、死词条、overrides 路径、占位符/HTML 安全及英文物化残留中文。
 */
export function checkPageI18n(
  document: unknown,
  options: { locale?: string; verifyRender?: boolean } = {},
): CheckPageI18nResult {
  const locale = normalizeLocale(options.locale ?? 'en-US');
  const i18n = (document as { i18n?: PageI18n } | null)?.i18n;
  const state: I18nCheckState = {
    locale,
    bundle: resolveLocaleBundle(i18n?.locales, locale),
    builtin: builtinGlossaryFor(locale),
    seenSources: new Set<string>(),
    seenOverrides: new Set<string>(),
    issues: [],
  };

  walkLocalizableTexts(document, {
    onText(entry): void {
      checkLocalizableTextEntry(entry, state);
    },
    onUnit(unitEntry): void {
      checkLocalizableUnitEntry(unitEntry, state);
    },
  });

  for (const key of Object.keys(state.bundle?.messages ?? {})) {
    if (!state.seenSources.has(key)) {
      state.issues.push({
        kind: 'stale',
        path: `/i18n/locales/${locale}/messages`,
        source: key,
        message: `译文死词条（正文已不存在）: ${key}`,
      });
    }
  }
  for (const ovrPath of Object.keys(state.bundle?.overrides ?? {})) {
    if (!state.seenOverrides.has(ovrPath)) {
      state.issues.push({
        kind: 'invalid-override',
        path: `/i18n/locales/${locale}/overrides`,
        source: ovrPath,
        message: `局部覆盖路径未命中页面节点: ${ovrPath}`,
      });
    }
  }
  if (options.verifyRender) {
    collectRenderResiduals(document, locale, state.issues);
  }
  return { ok: state.issues.length === 0, locale, issues: state.issues };
}

export interface GlossaryMineCandidate {
  source: string;
  pageCount: number;
  pages: string[];
  builtinTranslation?: string;
}

/** 扫描一批存量页面 JSON，挖掘跨页高频中文展示词条供沉淀业务术语表。 */
export function mineGlossaryCandidates(
  documents: ReadonlyArray<{ id: string; document: unknown }>,
  minPages = 2,
): GlossaryMineCandidate[] {
  const map = new Map<string, Set<string>>();
  for (const { id, document } of documents) {
    const seen = new Set<string>();
    walkLocalizableTexts(document, {
      onText(entry): void {
        if (CJK_PATTERN.test(entry.source)) {
          seen.add(entry.source);
        }
      },
      onUnit(unitEntry): void {
        if (!isEngineHandledUnit(unitEntry.unit) && CJK_PATTERN.test(unitEntry.unit)) {
          seen.add(unitEntry.unit);
        }
      },
    });
    for (const source of seen) {
      const pages = map.get(source) ?? new Set<string>();
      pages.add(id);
      map.set(source, pages);
    }
  }
  return [...map.entries()]
    .filter(([, pages]): boolean => pages.size >= minPages)
    .map(
      ([source, pages]): GlossaryMineCandidate => ({
        source,
        pageCount: pages.size,
        pages: [...pages].sort(),
        ...(BUILTIN_GLOSSARY_EN_US[source]
          ? { builtinTranslation: BUILTIN_GLOSSARY_EN_US[source] }
          : {}),
      }),
    )
    .sort((a, b): number => b.pageCount - a.pageCount || a.source.localeCompare(b.source, 'zh-CN'));
}
