import type { Component, DataSource, DraftPage, Section } from './model';
import {
  canonicalSha256,
  clone,
  deepEqual,
  isList,
  isPlainObject,
  ownValue,
  writeEntry,
  walkSectionComponents,
  type JsonRecord,
} from './shared';

export function sourceContract(source: DataSource): DataSource {
  const value = clone(source);
  if (value.source.type !== 'inline') {
    delete value.source.initial;
  }
  return value;
}

interface ScopeRequest extends JsonRecord {
  groupBy: string[];
  filters: Array<{ dimension: string; values: string[] }>;
}
interface Member {
  sourceId: string;
  source: unknown;
  request: ScopeRequest;
}
interface Note {
  body: string;
  members: Record<string, Member>;
}
type Locations = Map<string, { section: Section; component: Component }>;

function validStrings(value: unknown): value is string[] {
  return isList(value) && value.every((item): boolean => typeof item === 'string');
}

function validMember(value: unknown): value is Member {
  if (!isPlainObject(value) || typeof value.sourceId !== 'string') {
    return false;
  }
  if (!isPlainObject(value.source) || !isPlainObject(value.request)) {
    return false;
  }
  const { groupBy, filters } = value.request;
  return (
    validStrings(groupBy) &&
    isList(filters) &&
    filters.every(
      (filter): boolean =>
        isPlainObject(filter) &&
        typeof filter.dimension === 'string' &&
        validStrings(filter.values),
    )
  );
}

function validNote(value: unknown): value is Note {
  if (!isPlainObject(value) || typeof value.body !== 'string' || !isPlainObject(value.members)) {
    return false;
  }
  const members = Object.values(value.members);
  return members.length > 0 && members.every(validMember);
}

export function scopeNote(request: ScopeRequest): string {
  const time = isPlainObject(request.time) ? request.time : {};
  const group = request.groupBy.join('、') || '总量';
  const period = `${time.start ?? '未指定'} 至 ${time.end ?? '未指定'}`;
  const filters = request.filters
    .map((filter): string => `${filter.dimension}=${filter.values.join(',')}`)
    .join('；');
  const base = `${request.businessDomain}；${period}；${time.granularity ?? '未指定粒度'}；按${group}`;
  return filters.length > 0 ? `${base}；${filters}` : base;
}

export function scopeNotes(requests: ScopeRequest[]): string[] {
  const seen = new Set<string>();
  const notes: string[] = [];
  for (const request of requests) {
    const time = isPlainObject(request.time) ? request.time : {};
    const signature = JSON.stringify([
      request.businessDomain,
      [...request.groupBy].sort(),
      [...request.filters]
        .map(
          (filter): readonly [string, string[]] =>
            [filter.dimension, [...filter.values].sort()] as const,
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

export function scopeBody(requests: ScopeRequest[]): string {
  const uniqueNotes = [...new Set(requests.map((request): string => scopeNote(request)))];
  return `数据口径：\n${uniqueNotes.join('\n')}`;
}

function indexComponentsBySection(document: DraftPage): Locations {
  const map: Locations = new Map();
  for (const section of document.sections ?? []) {
    for (const component of walkSectionComponents({ sections: [section] })) {
      map.set(component.id, { section, component });
    }
  }
  return map;
}

function collectValidNoteGroups(
  document: DraftPage,
  members: Record<string, Member>,
  components: Locations,
  adjustments: JsonRecord[],
): Map<string, Record<string, Member>> {
  const groups = new Map<string, Record<string, Member>>();
  for (const [componentId, binding] of Object.entries(members)) {
    const target = components.get(componentId);
    if (!target) {
      continue;
    }
    const sourceId: string = binding.sourceId;
    const currentSource = ownValue(document.dataSources, sourceId);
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
    writeEntry(existingGroup, componentId, binding);
    groups.set(target.section.id, existingGroup);
  }
  return groups;
}

function placeRefreshedNoteGroups(
  document: DraftPage,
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
    originSection: Section;
    textComponent: Component;
    position: number;
    groups: Map<string, Record<string, Member>>;
    components: Locations;
    retained: Record<string, Note>;
    adjustments: JsonRecord[];
  },
): void {
  for (const [sectionId, members] of groups.entries()) {
    const targetSection = document.sections.find((item): boolean => item.id === sectionId);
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
    const body = scopeBody(Object.values(members).map((item): ScopeRequest => item.request));
    const mergedKey = Object.keys(retained).find(
      (key): boolean =>
        retained[key].body === body &&
        targetSection.components.some((comp): boolean => comp.id === key),
    );
    if (mergedKey !== undefined) {
      retained[mergedKey].members = { ...retained[mergedKey].members, ...clone(members) };
      continue;
    }
    const insertAt = targetSection === originSection ? position : targetSection.components.length;
    targetSection.components.splice(insertAt, 0, {
      ...clone(textComponent),
      id: newId,
      props: { ...clone(textComponent.props), body },
    });
    writeEntry(retained, newId, { body, members: clone(members) });
  }
}

export function refreshScopeAnnotations(
  document: DraftPage,
  notes: JsonRecord,
): { retained: Record<string, Note>; adjustments: JsonRecord[] } {
  const retained: Record<string, Note> = {};
  const adjustments: JsonRecord[] = [];
  const components = indexComponentsBySection(document);
  for (const [noteId, note] of Object.entries(notes)) {
    const location = components.get(noteId);
    if (!location) {
      continue;
    }
    if (location.component.type !== 'text' || !validNote(note)) {
      adjustments.push({ code: 'SCOPE_NOTE_REVIEW_REQUIRED', path: '/sections', componentId: noteId });
      continue;
    }
    if (location.component.props.body !== note.body) {
      continue;
    }
    const { section, component: text } = location;
    const position = section.components.indexOf(text);
    if (position < 0) {
      continue;
    }
    const groups = collectValidNoteGroups(document, note.members, components, adjustments);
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

export function dataLocations(document: DraftPage): Array<readonly [string, string, JsonRecord]> {
  const locations: Array<readonly [string, string, JsonRecord]> = [];
  for (const section of document.sections ?? []) {
    for (const component of walkSectionComponents({ sections: [section] })) {
      if (component.data !== undefined && Object.keys(component.data).length > 0) {
        locations.push([section.id, component.id, component.data]);
      }
    }
  }
  return locations;
}
