import type { DataInspection, SourceInspection } from '../../../runtime/src';
import type { inspectionMessages } from '../../../runtime/src/internal';

type Fact = DataInspection['history'][number];
type Messages = ReturnType<typeof inspectionMessages>;
type ComponentRef = DataInspection['components'][number];
export type View = 'components' | 'sources' | 'history';
export interface Entry {
  name: string;
  subtitle: string;
  sections: Section[];
}
interface Section {
  label: string;
  status: string;
  issue: boolean;
  notes: string[];
  component?: string;
  slot?: string;
  id: string;
}

function fieldIssues(fact?: Fact): boolean {
  return Boolean(fact?.fields?.some((field): boolean => field.code !== 'NULL_VALUE'));
}

function factNotes(fact: Fact, ui: Messages): string[] {
  const notes: string[] = [];
  if (fact.executionId) {
    notes.push(fact.executionId);
  }
  if (fact.stage) {
    notes.push(ui[fact.stage]);
  }
  if (fact.elapsedMs !== undefined && (fact.origin === 'dqe' || fact.origin === 'gateway')) {
    notes.push(ui.time + ' ' + fact.elapsedMs + ' ms');
  }
  if (fact.shared) {
    notes.push(ui.shared);
  }
  if (fact.upstreamCode && fact.upstreamCode !== 'SUCCESS') {
    notes.push(fact.upstreamCode + (fact.errorCode ? '' : ' · ' + ui.accepted));
  }
  if (fact.fieldId) {
    notes.push(ui.fields + ' · ' + fact.fieldId);
  }
  if (fact.path) {
    notes.push(fact.path);
  }
  if (fact.errorCode) {
    notes.push(fact.errorCode);
  }
  for (const field of fact.fields ?? []) {
    notes.push(field.fieldId + ' · ' + ui[field.code] + ' × ' + field.count);
  }
  return notes;
}

function status(source: SourceInspection, issue: boolean, ui: Messages): string {
  if (source.error) {
    return ui[source.error.code as keyof Messages] ?? ui.error;
  }
  if (source.status === 'empty') {
    return source.totalCount ? ui.thisPage : ui.noRows;
  }
  return issue ? ui.warning : ui[source.status];
}

function sourceSection(source: SourceInspection, ui: Messages): Section {
  const issue = Boolean(source.error || fieldIssues(source.fact) || source.warnings.length);
  const notes = [ui[source.origin]];
  if (source.rows !== undefined) {
    notes.push(source.rows + ' ' + ui.rows);
  }
  if (source.dependencies.length) {
    notes.push(ui.dependencies + ' · ' + source.dependencies.join(', '));
  }
  if (source.fact) {
    notes.push(...factNotes(source.fact, ui));
  }
  if (source.error && !notes.includes(source.error.code)) {
    notes.push(source.error.code);
  }
  notes.push(...source.warnings);
  return { label: source.id, issue, notes, status: status(source, issue, ui), id: source.id };
}

function executionEntry(fact: Fact, ui: Messages): Entry {
  const name = fact.sourceIds.join(', ');
  const issue = Boolean(fact.errorCode && fact.errorCode !== 'DQE_CANCELLED') || fieldIssues(fact);
  const notes = factNotes(fact, ui);
  if (fact.rowCount !== undefined) {
    notes.push(fact.rowCount + ' ' + ui.rows);
  }
  return {
    name, subtitle: new Date(fact.startedAt).toLocaleTimeString(),
    sections: [{ label: ui[fact.origin], issue, notes, id: name, status: fact.errorCode ?? ui[fact.origin] }],
  };
}

function componentEntry(
  component: ComponentRef, sources: Map<string, Section>,
): Entry {
  const sections = Object.entries(component.slots).flatMap(([slot, id]): Section[] => {
    const source = sources.get(id);
    return source ? [{ ...source, component: component.id, slot, label: slot + ' · ' + id }] : [];
  });
  return { name: component.title, subtitle: component.id, sections };
}

export function entries(data: DataInspection, view: View, ui: Messages): Entry[] {
  if (view === 'history') {
    return data.history.map((fact): Entry => executionEntry(fact, ui));
  }
  const sources = new Map(data.sources.map((source): [string, Section] => [source.id, sourceSection(source, ui)]));
  if (view === 'sources') {
    return [...sources.values()].map((source): Entry => {
      const usedBy = data.components.filter((c): boolean => Object.values(c.slots).includes(source.id));
      return { name: source.id, subtitle: usedBy.map((c): string => c.title).join(', '), sections: [source] };
    });
  }
  return data.components.map((c): Entry => componentEntry(c, sources));
}
