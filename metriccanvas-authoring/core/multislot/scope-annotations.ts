import {
  canonicalSha256,
  clone,
  deepEqual,
  isPlainObject,
  walkSectionComponents,
  type JsonRecord,
} from './shared';

export function sourceContract(source: JsonRecord): JsonRecord {
  const value = clone(source);
  if (isPlainObject(value.source)) {
    delete value.source.initial;
  }
  return value;
}

export function scopeNote(request: JsonRecord): string {
  const time = isPlainObject(request.time) ? request.time : {};
  const group = (request.groupBy as string[]).join('、') || '总量';
  const period = `${time.start ?? '未指定'} 至 ${time.end ?? '未指定'}`;
  const filters = (request.filters as JsonRecord[])
    .map((filter): string => `${filter.dimension}=${(filter.values as string[]).join(',')}`)
    .join('；');
  const base = `${request.businessDomain}；${period}；${time.granularity ?? '未指定粒度'}；按${group}`;
  return filters ? `${base}；${filters}` : base;
}

export function scopeNotes(requests: JsonRecord[]): string[] {
  const seen = new Set<string>();
  const notes: string[] = [];
  for (const request of requests) {
    const time = isPlainObject(request.time) ? request.time : {};
    const signature = JSON.stringify([
      request.businessDomain,
      [...(request.groupBy as string[])].sort(),
      [...(request.filters as JsonRecord[])]
        .map(
          (filter): readonly [string, string[]] =>
            [filter.dimension, [...(filter.values as string[])].sort()] as const,
        )
        .sort((a, b): number => String(a[0]).localeCompare(String(b[0]))),
      time.start ?? null,
      time.end ?? null,
      time.granularity ?? null,
    ]);
    if (!seen.has(signature)) {
      seen.add(signature);
      notes.push(scopeNote(request));
    }
  }
  return notes;
}

export function scopeBody(requests: JsonRecord[]): string {
  const uniqueNotes = [...new Set(requests.map((request): string => scopeNote(request)))];
  return `数据口径：\n${uniqueNotes.join('\n')}`;
}

function indexComponentsBySection(
  document: JsonRecord,
): Map<string, { section: JsonRecord; component: JsonRecord }> {
  const map = new Map<string, { section: JsonRecord; component: JsonRecord }>();
  for (const section of document.sections ?? []) {
    for (const component of walkSectionComponents({ sections: [section] })) {
      map.set(component.id, { section, component });
    }
  }
  return map;
}

function collectValidNoteGroups(
  document: JsonRecord,
  note: JsonRecord,
  components: Map<string, { section: JsonRecord; component: JsonRecord }>,
  adjustments: JsonRecord[],
): Map<string, JsonRecord> {
  const groups = new Map<string, JsonRecord>();
  for (const [componentId, binding] of Object.entries(
    (note.members ?? {}) as Record<string, JsonRecord>,
  )) {
    const target = components.get(componentId);
    if (!target) {
      continue;
    }
    const sourceId: string = binding.sourceId;
    const currentSource = document.dataSources?.[sourceId];
    const targetDataValues = Object.values(target.component.data ?? {});
    if (
      !targetDataValues.includes(sourceId) ||
      !currentSource ||
      !deepEqual(sourceContract(currentSource), binding.source)
    ) {
      adjustments.push({ code: 'SCOPE_NOTE_REVIEW_REQUIRED', path: '/sections', componentId });
      continue;
    }
    const existingGroup = groups.get(target.section.id) ?? {};
    existingGroup[componentId] = binding;
    groups.set(target.section.id, existingGroup);
  }
  return groups;
}

function placeRefreshedNoteGroups(
  document: JsonRecord,
  noteId: string,
  {
    originSection,
    textComponent,
    position,
    groups,
    components,
    retained,
    adjustments,
  }: {
    originSection: JsonRecord;
    textComponent: JsonRecord;
    position: number;
    groups: Map<string, JsonRecord>;
    components: Map<string, { section: JsonRecord; component: JsonRecord }>;
    retained: Record<string, JsonRecord>;
    adjustments: JsonRecord[];
  },
): void {
  for (const [sectionId, members] of groups.entries()) {
    const targetSection = (document.sections as JsonRecord[]).find(
      (item): boolean => item.id === sectionId,
    );
    if (!targetSection) {
      adjustments.push({ code: 'SCOPE_NOTE_REVIEW_REQUIRED', path: '/sections' });
      continue;
    }
    const newId =
      sectionId === originSection.id
        ? noteId
        : `scope-${canonicalSha256([noteId, sectionId]).slice(0, 24)}`;
    if (newId !== noteId && components.has(newId)) {
      adjustments.push({ code: 'SCOPE_NOTE_REVIEW_REQUIRED', path: '/sections' });
      continue;
    }
    const body = scopeBody(
      Object.values(members).map((item: JsonRecord): JsonRecord => item.request),
    );
    const mergedKey = Object.keys(retained).find(
      (key): boolean =>
        retained[key].body === body &&
        (targetSection.components as JsonRecord[]).some((comp): boolean => comp.id === key),
    );
    if (mergedKey !== undefined) {
      Object.assign(retained[mergedKey].members, clone(members));
      continue;
    }
    const insertAt = targetSection === originSection ? position : targetSection.components.length;
    targetSection.components.splice(insertAt, 0, {
      ...clone(textComponent),
      id: newId,
      props: { ...clone(textComponent.props), body },
    });
    retained[newId] = { body, members: clone(members) };
  }
}

export function refreshScopeAnnotations(
  document: JsonRecord,
  notes: Record<string, JsonRecord>,
): { retained: Record<string, JsonRecord>; adjustments: JsonRecord[] } {
  const retained: Record<string, JsonRecord> = {};
  const adjustments: JsonRecord[] = [];
  const components = indexComponentsBySection(document);
  for (const [noteId, note] of Object.entries(notes)) {
    const location = components.get(noteId);
    if (!location || location.component.props?.body !== note.body) {
      continue;
    }
    const { section, component: text } = location;
    const position = (section.components as JsonRecord[]).indexOf(text);
    if (position < 0) {
      continue;
    }
    const groups = collectValidNoteGroups(document, note, components, adjustments);
    section.components.splice(position, 1);
    placeRefreshedNoteGroups(document, noteId, {
      originSection: section,
      textComponent: text,
      position,
      groups,
      components,
      retained,
      adjustments,
    });
  }
  return { retained, adjustments };
}

export function dataLocations(document: JsonRecord): Array<readonly [string, string, JsonRecord]> {
  const locations: Array<readonly [string, string, JsonRecord]> = [];
  for (const section of document.sections ?? []) {
    for (const component of walkSectionComponents({ sections: [section] })) {
      if (component.data && Object.keys(component.data).length > 0) {
        locations.push([section.id, component.id, component.data]);
      }
    }
  }
  return locations;
}
