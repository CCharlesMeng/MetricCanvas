import type { DataInspection, SourceInspection } from '../../../runtime/src';
import type { inspectionMessages } from '../../../runtime/src/internal';
import { advice, type Advice, type Tone } from './advice';

interface Context {
  ui: Messages;
  data: DataInspection;
  editing: boolean;
}

type Execution = DataInspection['history'][number];
type Fact = NonNullable<SourceInspection['fact']>;
type Messages = ReturnType<typeof inspectionMessages>;
type ComponentRef = DataInspection['components'][number];
export type View = 'components' | 'sources' | 'history';
export interface Entry {
  name: string;
  subtitle: string;
  sections: Section[];
  purpose?: Execution['purpose'];
  related?: ComponentRef[];
  indirect?: ComponentRef[];
  componentId?: string;
}
export interface Section extends Advice {
  zero?: boolean;
  idle?: boolean;
  notes: string[];
  component?: string;
  slot?: string;
  id: string;
}

function executionNotes(fact: Fact, ui: Messages): string[] {
  const notes: string[] = [];
  if (fact.offset !== undefined) {
    notes.push(`${ui.offset} ${fact.offset}`);
  }
  if (fact.omittedFields) {
    notes.push(`${ui.omittedFields} ${fact.omittedFields}`);
  }
  if (fact.elapsedMs !== undefined && (fact.origin === 'dqe' || fact.origin === 'gateway')) {
    notes.push(`${ui.time} ${fact.elapsedMs} ms`);
  }
  if (fact.shared) {
    notes.push(ui.shared);
  }
  return notes;
}

function factNotes(fact: Fact, ui: Messages): string[] {
  const notes = executionNotes(fact, ui);
  for (const field of fact.fields ?? []) {
    notes.push(`${field.fieldId} · ${ui[field.code]} × ${field.count}`);
  }
  return notes;
}

function sourceNotes(source: SourceInspection, ui: Messages): string[] {
  const notes = [ui[source.origin]];
  if (source.rows !== undefined) {
    notes.push(`${source.rows} ${ui.rows}`);
  }
  if (source.dependencies.length) {
    notes.push(`${ui.dependencies} · ${source.dependencies.join(', ')}`);
  }
  if (source.fact) {
    notes.push(...factNotes(source.fact, ui));
  }
  if (source.totalCount !== undefined && source.totalCount !== source.rows) {
    notes.push(`${ui.total} ${source.totalCount}`);
  }
  if (source.failedMembers?.length) {
    notes.push(`${ui.member} · ${source.failedMembers.join(', ')}`);
  }
  if (source.recoveredFrom) {
    notes.push(source.recoveredFrom);
  }
  if (source.warnings.includes('COMPUTE_MISSING_KEY_ROWS')) {
    notes.push(`${ui.missingKeys} × ${source.warningCount}`);
  }
  if (source.origin === 'gateway' || source.origin === 'unknown') {
    notes.push(ui.noEvidence);
  }
  return notes;
}

function sourceSection(source: SourceInspection, context: Context): Section {
  const { ui } = context;
  const notes = sourceNotes(source, ui);
  for (const field of source.initialFields ?? []) {
    notes.push(`${field.fieldId} · ${ui[field.code]} × ${field.count}`);
  }
  return {
    ...advice({ ...context, source, fact: source.fact }),
    notes,
    id: source.id,
    zero: source.rows === 0,
    idle: source.status === 'inactive' || source.status === 'waiting',
  };
}

function dispositionLabel(fact: Execution, ui: Messages): string {
  if (fact.disposition === 'unavailable') {
    return ui.candidateMissing;
  }
  if (fact.errorCode && fact.disposition === 'adopted') {
    return ui.failedResult;
  }
  return fact.disposition ? ui[fact.disposition] : '';
}

function executionEntry(fact: Execution, context: Context): Entry {
  const { ui, data } = context;
  const ids = fact.roots?.length ? fact.roots : fact.sourceIds;
  const related = data.components.filter((c): boolean =>
    Object.values(c.slots).some((id): boolean => ids.includes(id)),
  );
  const name = fact.sourceIds.join(', ') || ui[fact.purpose];
  const notes = factNotes(fact, ui);
  if (fact.roots?.length && fact.roots.join(', ') !== name) {
    notes.unshift(`${ui.source} · ${fact.roots.join(', ')}`);
  }
  if (fact.recovery) {
    notes.unshift(ui.retryRead);
  }
  if (fact.trigger) {
    notes.unshift(ui[fact.trigger]);
  }
  if (fact.disposition) {
    notes.unshift(dispositionLabel(fact, ui));
  }
  if (fact.rowCount !== undefined) {
    notes.push(`${fact.rowCount} ${ui.rows}`);
  }
  return {
    name: related.map((component): string => component.title).join(', ') || name,
    related,
    purpose: fact.purpose,
    subtitle: [
      ui[fact.purpose],
      ui[fact.origin],
      new Date(fact.startedAt).toLocaleTimeString(),
    ].join(' · '),
    sections: [
      {
        ...advice({ ...context, fact, execution: fact }),
        notes,
        id: name,
        zero: fact.rowCount === 0,
      },
    ],
  };
}

function componentSource(source: SourceInspection, component: ComponentRef): SourceInspection {
  if (source.error || !component.fields.length || Object.keys(component.slots).length !== 1) {
    return source;
  }
  const allowed = new Set(component.fields);
  const initialFields = source.initialFields?.filter((field): boolean =>
    allowed.has(field.fieldId),
  );
  const fact = source.fact;
  if (!fact?.fields) {
    return { ...source, initialFields };
  }
  const fields = fact.fields.filter((field): boolean => allowed.has(field.fieldId));
  return { ...source, initialFields, fact: { ...fact, fields } };
}

function componentEntry(
  component: ComponentRef,
  sources: Map<string, SourceInspection>,
  context: Context,
): Entry {
  const sections = Object.entries(component.slots).flatMap(([slot, id]): Section[] => {
    const raw = sources.get(id);
    if (!raw) {
      return [];
    }
    const source = sourceSection(componentSource(raw, component), context);
    const notes = [...source.notes];
    if (component.fields.length) {
      notes.push(`${context.ui.fields} · ${component.fields.join(', ')}`);
    }
    return [{ ...source, notes, component: component.id, slot }];
  });
  const subtitle = component.section ?? '';
  return { name: component.title, componentId: component.id, subtitle, sections };
}

export function verdict(row: Entry): Tone | 'unbound' {
  if (!row.sections.length) {
    return 'unbound';
  }
  const tones = row.sections.map((section): Tone => section.tone);
  return (
    (['fail', 'attention', 'pendingCheck', 'pass'] as const).find((tone): boolean =>
      tones.includes(tone),
    ) ?? 'pendingCheck'
  );
}

export function priority(row: Entry): number {
  const tone = verdict(row);
  if (tone === 'unbound') {
    return 4;
  }
  if (tone === 'fail' || tone === 'attention') {
    return tone === 'fail' ? -1 : 0;
  }
  if (row.sections.some((part): boolean => Boolean(part.zero))) {
    return 1;
  }
  return row.sections.some((part): boolean => Boolean(part.idle)) ? 2 : 3;
}

export function entries(data: DataInspection, view: View, ui: Messages, editing: boolean): Entry[] {
  const context = { data, ui, editing };
  if (view === 'history') {
    return data.history.map((fact): Entry => executionEntry(fact, context));
  }
  const sources = new Map(
    data.sources.map((source): [string, SourceInspection] => [source.id, source]),
  );
  if (view === 'sources') {
    return [...sources.values()].map((source): Entry => {
      const usedBy = data.components.filter((c): boolean =>
        Object.values(c.slots).includes(source.id),
      );
      const indirect = data.components.filter(
        (c): boolean => c.upstream.includes(source.id) && !usedBy.includes(c),
      );
      return {
        name: source.id,
        related: usedBy,
        indirect,
        subtitle: `${ui.impact} · ${usedBy.length}`,
        sections: [sourceSection(source, context)],
      };
    });
  }
  return data.components.map((c): Entry => componentEntry(c, sources, context));
}
