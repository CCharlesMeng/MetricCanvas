import type { DataInspection, SourceInspection } from '../../../runtime/src';
import type { inspectionMessages } from '../../../runtime/src/internal';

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
interface Section {
  label: string;
  status: string;
  issue: boolean;
  zero?: boolean;
  idle?: boolean;
  notes: string[];
  component?: string;
  slot?: string;
  id: string;
}

function fieldIssues(fact?: Fact): boolean {
  return Boolean(fact?.fields?.some((field): boolean => field.code !== 'NULL_VALUE'));
}

function executionNotes(fact: Fact, ui: Messages): string[] {
  const notes: string[] = [];
  if (fact.batchId) {
    notes.push(fact.batchId);
  }
  if (fact.offset !== undefined) {
    notes.push(ui.offset + ' ' + fact.offset);
  }
  if (fact.omittedFields) {
    notes.push(ui.omittedFields + ' ' + fact.omittedFields);
  }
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
  return notes;
}

function factNotes(fact: Fact, ui: Messages): string[] {
  const notes = executionNotes(fact, ui);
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

function guidance(source: SourceInspection, ui: Messages): string[] {
  if (source.fact?.stage === 'encode' && source.error) {
    return [ui.rejectedBeforeSend, source.fact.path ?? ui.checkQuery];
  }
  if (source.blockedBy?.length) {
    return [ui.upstream + ' · ' + source.blockedBy.join(', ')];
  }
  if (source.origin === 'intersection') {
    return [ui.checkFilters];
  }
  if (source.fact?.upstreamCode === 'NO_PERMISSION') {
    return [ui.checkAccess];
  }
  return errorGuidance(source, ui);
}

function errorGuidance(source: SourceInspection, ui: Messages): string[] {
  switch (source.error?.code) {
    case 'DQE_AUTH_REQUIRED':
    case 'DQE_FORBIDDEN':
      return [ui.checkAccess];
    case 'DQE_ROW_CONTRACT_ERROR':
    case 'DQE_FIELD_MAPPING_ERROR':
      return [ui.checkFields];
    case 'DQE_TIMEOUT':
    case 'DQE_TRANSPORT_ERROR':
      return [ui.checkService];
    case 'DQE_QUERY_REJECTED':
      return source.fact?.path ? [ui.checkQuery] : [ui.checkQuery, ui.notFound];
    case 'DQE_CONFIG_ERROR':
    case 'DQE_FILTER_BINDING_ERROR':
      return [ui.checkQuery];
    default:
      return fieldIssues(source.fact) ? [ui.checkFields] : [];
  }
}

function status(source: SourceInspection, issue: boolean, ui: Messages): string {
  if (source.error) {
    return ui[source.error.code as keyof Messages] ?? ui.error;
  }
  if (source.recoveredFrom || source.warnings.includes('TABLE_RESULT_RECOVERED')) {
    return ui.recovered;
  }
  if (source.status === 'empty') {
    return source.totalCount ? ui.thisPage : ui.noRows;
  }
  return issue ? ui.warning : ui[source.status];
}

function sourceNotes(source: SourceInspection, ui: Messages): string[] {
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
  if (source.totalCount !== undefined && source.totalCount !== source.rows) {
    notes.push(ui.total + ' ' + source.totalCount);
  }
  if (source.failedMembers?.length) {
    notes.push(ui.member + ' · ' + source.failedMembers.join(', '));
  }
  if (source.recoveredFrom) {
    notes.push(source.recoveredFrom);
  }
  if (source.warnings.includes('COMPUTE_MISSING_KEY_ROWS')) {
    notes.push(ui.missingKeys + ' × ' + source.warningCount);
  }
  if (source.origin === 'gateway' || source.origin === 'unknown') {
    notes.push(ui.noEvidence);
  }
  return notes;
}

function sourceSection(source: SourceInspection, ui: Messages): Section {
  const issue = Boolean(source.error || source.recoveredFrom || source.initialFields?.length || fieldIssues(source.fact) || source.warnings.length);
  const notes = sourceNotes(source, ui);
  for (const field of source.initialFields ?? []) {
    notes.push(field.fieldId + ' · ' + ui[field.code] + ' × ' + field.count);
  }
  notes.splice(1, 0, ...guidance(source, ui));
  return {
    label: source.id, issue, notes, status: status(source, issue, ui), id: source.id,
    zero: source.rows === 0, idle: source.status === 'inactive' || source.status === 'waiting',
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

function executionStatus(fact: Execution, ui: Messages): string {
  if (fact.unavailable) {
    return ui.candidateMissing;
  }
  if (fact.errorCode) {
    return ui[fact.errorCode as keyof Messages] ?? ui.cancelled;
  }
  if (fieldIssues(fact)) {
    return ui.warning;
  }
  if (fact.rowCount === undefined) {
    return ui[fact.purpose];
  }
  return fact.rowCount === 0 ? ui.noRows : fact.rowCount + ' ' + ui.rows;
}

function executionEntry(fact: Execution, ui: Messages): Entry {
  const name = fact.sourceIds.join(', ') || ui[fact.purpose];
  const issue = Boolean(fact.errorCode && fact.errorCode !== 'DQE_CANCELLED') || fieldIssues(fact);
  const notes = factNotes(fact, ui);
  if (fact.roots?.length && fact.roots.join(', ') !== name) {
    notes.unshift(ui.source + ' · ' + fact.roots.join(', '));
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
    notes.push(fact.rowCount + ' ' + ui.rows);
  }
  return {
    name, purpose: fact.purpose, subtitle: ui[fact.purpose] + ' · ' + new Date(fact.startedAt).toLocaleTimeString(),
    sections: [{ label: ui[fact.origin], issue, notes, id: name, zero: fact.rowCount === 0,
      status: executionStatus(fact, ui) }],
  };
}

function componentSource(source: SourceInspection, component: ComponentRef): SourceInspection {
  if (source.error || !component.fields.length || Object.keys(component.slots).length !== 1) {
    return source;
  }
  const allowed = new Set(component.fields);
  const initialFields = source.initialFields?.filter((field): boolean => allowed.has(field.fieldId));
  const fact = source.fact;
  if (!fact?.fields) {
    return { ...source, initialFields };
  }
  const fields = fact.fields.filter((field): boolean => allowed.has(field.fieldId));
  return { ...source, initialFields, fact: { ...fact, fields } };
}

function componentEntry(
  component: ComponentRef, sources: Map<string, SourceInspection>, ui: Messages,
): Entry {
  const sections = Object.entries(component.slots).flatMap(([slot, id]): Section[] => {
    const raw = sources.get(id);
    if (!raw) {
      return [];
    }
    const source = sourceSection(componentSource(raw, component), ui);
    const notes = [...source.notes];
    if (component.fields.length) {
      notes.push(ui.fields + ' · ' + component.fields.join(', '));
    }
    return [{ ...source, notes, component: component.id, slot, label: slot + ' · ' + id }];
  });
  const subtitle = [component.section, component.id].filter(Boolean).join(' / ');
  return { name: component.title, componentId: component.id, subtitle, sections };
}

export function priority(row: Entry): number {
  if (row.sections.some((part): boolean => part.issue)) {
    return 0;
  }
  if (row.sections.some((part): boolean => Boolean(part.zero))) {
    return 1;
  }
  return row.sections.some((part): boolean => Boolean(part.idle)) ? 2 : 3;
}

export function entries(data: DataInspection, view: View, ui: Messages): Entry[] {
  if (view === 'history') {
    return data.history.map((fact): Entry => executionEntry(fact, ui));
  }
  const sources = new Map(data.sources.map((source): [string, SourceInspection] => [source.id, source]));
  if (view === 'sources') {
    return [...sources.values()].map((source): Entry => {
      const usedBy = data.components.filter((c): boolean => Object.values(c.slots).includes(source.id));
      const indirect = data.components.filter((c): boolean => c.upstream.includes(source.id) && !usedBy.includes(c));
      return { name: source.id, related: usedBy, indirect, subtitle: ui.impact + ' · ' + usedBy.length, sections: [sourceSection(source, ui)] };
    });
  }
  return data.components.map((c): Entry => componentEntry(c, sources, ui));
}
