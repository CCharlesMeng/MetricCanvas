type PlainRecord = Record<string, unknown>;

function isRecord(value: unknown): value is PlainRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectStrings(value: unknown, targets: Set<string>, out: Set<string>): void {
  if (typeof value === 'string') {
    if (targets.has(value)) {
      out.add(value);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value as readonly unknown[]) {
      collectStrings(item, targets, out);
    }
    return;
  }
  if (!isRecord(value)) {
    return;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (targets.has(key)) {
      out.add(key);
    }
    collectStrings(entry, targets, out);
  }
}

function collectReferencedIds(
  sections: unknown[],
  dataSources: PlainRecord,
  filters: PlainRecord[],
): { dataSourceIds: Set<string>; filterIds: Set<string> } {
  const knownSources = new Set(Object.keys(dataSources));
  const filterById = new Map<string, PlainRecord>();
  for (const filter of filters) {
    if (typeof filter.id === 'string') {
      filterById.set(filter.id, filter);
    }
  }
  const knownFilters = new Set(filterById.keys());
  const dataSourceIds = new Set<string>();
  const filterIds = new Set<string>();
  const visitedSources = new Set<string>();
  const visitedFilters = new Set<string>();

  collectStrings(sections, knownSources, dataSourceIds);
  collectStrings(sections, knownFilters, filterIds);

  let changed = true;
  while (changed) {
    changed = false;
    for (const sourceId of [...dataSourceIds]) {
      if (visitedSources.has(sourceId)) {
        continue;
      }
      visitedSources.add(sourceId);
      changed = true;
      collectStrings(dataSources[sourceId], knownSources, dataSourceIds);
      collectStrings(dataSources[sourceId], knownFilters, filterIds);
    }
    for (const filterId of [...filterIds]) {
      if (visitedFilters.has(filterId)) {
        continue;
      }
      visitedFilters.add(filterId);
      changed = true;
      collectStrings(filterById.get(filterId), knownSources, dataSourceIds);
      collectStrings(filterById.get(filterId), knownFilters, filterIds);
    }
  }
  return { dataSourceIds, filterIds };
}

function collectConsumedParamIds(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value as readonly unknown[]) {
      collectConsumedParamIds(item, out);
    }
    return;
  }
  if (!isRecord(value)) {
    return;
  }
  if (typeof value.param === 'string') {
    out.add(value.param);
  }
  if (typeof value.initialParam === 'string') {
    out.add(value.initialParam);
  }
  if (value.source === 'param' && typeof value.id === 'string') {
    out.add(value.id);
  }
  if (isRecord(value.paramBindings)) {
    for (const key of Object.keys(value.paramBindings)) {
      out.add(key);
    }
  }
  for (const entry of Object.values(value)) {
    collectConsumedParamIds(entry, out);
  }
}

function filterParamArray(items: unknown, usedTokens: Set<string>): unknown[] {
  if (!Array.isArray(items)) {
    return [];
  }
  return items.filter(
    (item: unknown): boolean =>
      isRecord(item) && typeof item.id === 'string' && usedTokens.has(item.id),
  );
}

function pruneParams(params: unknown, usedTokens: Set<string>): unknown {
  if (Array.isArray(params)) {
    const kept = filterParamArray(params, usedTokens);
    return kept.length > 0 ? kept : undefined;
  }
  if (!isRecord(params)) {
    return params;
  }
  const next: PlainRecord = {};
  if (isRecord(params.query)) {
    const nextQuery: PlainRecord = {};
    for (const key of ['dimensions', 'times'] as const) {
      const kept = filterParamArray(params.query[key], usedTokens);
      if (kept.length > 0) {
        nextQuery[key] = kept;
      }
    }
    if (Object.keys(nextQuery).length > 0) {
      next.query = nextQuery;
    }
  }
  const display = filterParamArray(params.display, usedTokens);
  if (display.length > 0) {
    next.display = display;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

function pruneSectionGroups(groups: unknown, keptSectionIds: Set<string>): PlainRecord[] {
  if (!Array.isArray(groups)) {
    return [];
  }
  const result: PlainRecord[] = [];
  for (const group of groups as readonly unknown[]) {
    if (!isRecord(group) || !Array.isArray(group.sectionIds)) {
      continue;
    }
    const ids = group.sectionIds.filter(
      (id: unknown): id is string => typeof id === 'string' && keptSectionIds.has(id),
    );
    if (ids.length > 0) {
      result.push({ ...group, sectionIds: ids });
    }
  }
  return result;
}

function applyScopedGroups(scoped: PlainRecord, keptGroups: PlainRecord[]): void {
  if (keptGroups.length === 0) {
    delete scoped.sectionGroups;
    delete scoped.defaultSectionGroup;
    delete scoped.sectionGroupParam;
    return;
  }
  scoped.sectionGroups = keptGroups;
  const groupIds = new Set(keptGroups.map((group): string => String(group.id)));
  if (typeof scoped.defaultSectionGroup === 'string' && !groupIds.has(scoped.defaultSectionGroup)) {
    scoped.defaultSectionGroup = String(keptGroups[0].id);
  }
}

function filterDetailViews(detailViews: unknown, sections: unknown[]): PlainRecord[] {
  if (!Array.isArray(detailViews)) {
    return [];
  }
  const all = detailViews.filter(isRecord);
  const knownIds = new Set(
    all.map((view): unknown => view.id).filter((id): id is string => typeof id === 'string'),
  );
  const referenced = new Set<string>();
  collectStrings(sections, knownIds, referenced);
  return all.filter((view): boolean => typeof view.id === 'string' && referenced.has(view.id));
}

function filterDataSources(allSources: PlainRecord, dataSourceIds: Set<string>): PlainRecord {
  const nextSources: PlainRecord = {};
  for (const [id, spec] of Object.entries(allSources)) {
    if (dataSourceIds.has(id)) {
      nextSources[id] = spec;
    }
  }
  return nextSources;
}

function applyScopedParams(scoped: PlainRecord, document: PlainRecord, parts: unknown[]): void {
  if (!('params' in document)) {
    return;
  }
  const usedParams = new Set<string>();
  if (typeof scoped.sectionGroupParam === 'string') {
    usedParams.add(scoped.sectionGroupParam);
  }
  for (const part of parts) {
    collectConsumedParamIds(part, usedParams);
  }
  const nextParams = pruneParams(document.params, usedParams);
  if (nextParams !== undefined) {
    scoped.params = nextParams;
  } else {
    delete scoped.params;
  }
}

function parseRequestedSections(rawSectionParam: string | null): Set<string> | null {
  if (!rawSectionParam) {
    return null;
  }
  const requested = new Set(
    rawSectionParam
      .split(',')
      .map((item): string => item.trim())
      .filter(Boolean),
  );
  return requested.size > 0 ? requested : null;
}

/**
 * Slices a page document to the requested section IDs and prunes unreferenced
 * dataSources, filters, detailViews, params, and sectionGroups so Playground
 * can preview or test a single L2 section without mounting unrelated components.
 */
export function scopeDocumentToSections(
  document: unknown,
  rawSectionParam: string | null,
): unknown {
  const requested = parseRequestedSections(rawSectionParam);
  if (!requested || !isRecord(document) || !Array.isArray(document.sections)) {
    return document;
  }

  const sections = document.sections.filter(
    (section: unknown): section is PlainRecord =>
      isRecord(section) && typeof section.id === 'string' && requested.has(section.id),
  );
  if (sections.length === 0) {
    return document;
  }

  const keptSectionIds = new Set(sections.map((section): string => String(section.id)));
  const keptDetailViews = filterDetailViews(document.detailViews, sections);
  const keptGroups =
    'sectionGroups' in document ? pruneSectionGroups(document.sectionGroups, keptSectionIds) : [];
  const allSources = isRecord(document.dataSources) ? document.dataSources : {};
  const allFilters = Array.isArray(document.filters) ? document.filters.filter(isRecord) : [];
  const { dataSourceIds, filterIds } = collectReferencedIds(
    [...sections, ...keptDetailViews, ...keptGroups],
    allSources,
    allFilters,
  );

  const nextSources = filterDataSources(allSources, dataSourceIds);
  const nextFilters = allFilters.filter(
    (filter): boolean => typeof filter.id === 'string' && filterIds.has(filter.id),
  );

  const scoped: PlainRecord = { ...document, sections };
  if (isRecord(document.dataSources)) {
    scoped.dataSources = nextSources;
  }
  if (Array.isArray(document.filters)) {
    scoped.filters = nextFilters;
  }
  if ('detailViews' in document) {
    if (keptDetailViews.length > 0) {
      scoped.detailViews = keptDetailViews;
    } else {
      delete scoped.detailViews;
    }
  }
  if ('sectionGroups' in document) {
    applyScopedGroups(scoped, keptGroups);
  }
  applyScopedParams(scoped, document, [sections, keptDetailViews, nextSources, nextFilters]);
  return scoped;
}
