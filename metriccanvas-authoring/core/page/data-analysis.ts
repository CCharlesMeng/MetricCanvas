import { isList, recordOf, ownValue, type DataUse, type Json } from './analysis-types';
import { useFieldContract, type scanPageData } from './data-scan';

export interface DocumentBlock {
  id: string;
  heading: string;
  from: number;
  to: number;
  text: string;
}

export function findBlocks(
  blocks: DocumentBlock[],
  terms: string[],
  limit: number,
): { blocks: DocumentBlock[]; searchedBlocks: number; omittedMatches: number } {
  const needles = terms.map((s): string => s.trim().toLocaleLowerCase()).filter(Boolean);
  const scored = blocks
    .map((block): { block: DocumentBlock; score: number } => ({
      block,
      score: needles.reduce(
        (n, term): number => n + (block.text.toLocaleLowerCase().includes(term) ? 1 : 0),
        0,
      ),
    }))
    .filter((b): boolean => b.score > 0)
    .sort((a, b): number => b.score - a.score || a.block.from - b.block.from);
  return {
    blocks: scored.slice(0, limit).map((b): DocumentBlock => b.block),
    searchedBlocks: blocks.length,
    omittedMatches: Math.max(0, scored.length - limit),
  };
}

interface DraftGap {
  id: string;
  blocks: 'matching';
  question: string;
  paths: string[];
}

interface DraftReport extends Json {
  entries: DraftEntry[];
  gaps: DraftGap[];
  mdSha256: string;
  pageSha256: string;
  schemaSha256: string;
}
interface DraftEntry {
  use: DataUse;
  fieldContract: Json | null;
  matching: string;
  execution: string;
  evidence: Array<{ from: number; to: number; quote: string }>;
  candidates: Omit<DocumentBlock, 'text'>[];
  omittedMatches: number;
  conditions: unknown;
  missing: string[];
}

export function draftDataAnalysis(
  scan: ReturnType<typeof scanPageData>,
  blocks: DocumentBlock[],
  identity: { pageSha256: string; mdSha256: string; schemaSha256: string },
): DraftReport {
  const gaps = new Map<string, DraftGap>();
  const entries = scan.uses
    .filter((use): string | undefined => use.field)
    .map((use): DraftEntry => {
      const field = useFieldContract(use, scan.sources);
      const terms = [use.field, field?.label, field?.queryField, use.label].filter(
        (s: unknown): s is string => typeof s === 'string',
      );
      const candidates = findBlocks(blocks, terms, 3);
      const group = `${use.source ?? 'unknown'}:${use.recordListField ? `${use.recordListField}:` : ''}${use.field}`;
      gaps.set(group, {
        id: group,
        blocks: 'matching',
        question: `确认 ${field?.label ?? use.label ?? use.field} 的指标口径、时间范围/粒度、过滤编码及查询标识；区分原文依据与建议。`,
        paths: [...(gaps.get(group)?.paths ?? []), use.path],
      });
      return {
        use,
        fieldContract: field ?? null,
        matching: 'unresolved',
        execution: 'not-run',
        evidence: [],
        candidates: candidates.blocks.map(
          (b): Omit<DocumentBlock, 'text'> => ({
            id: b.id,
            heading: b.heading,
            from: b.from,
            to: b.to,
          }),
        ),
        omittedMatches: candidates.omittedMatches,
        conditions: ownValue(scan.sources, use.source ?? '')?.source ?? null,
        missing: [group],
      };
    });
  return {
    formatVersion: 1,
    pageSha256: identity.pageSha256,
    mdSha256: identity.mdSha256,
    schemaSha256: identity.schemaSha256,
    entries,
    gaps: [...gaps.values()],
    diagnostics: scan.diagnostics,
    context: { filters: scan.filters, params: scan.params },
    coverage: { dataUses: entries.length, indexedBlocks: blocks.length },
    note: '名称检索仅给候选；语义提取与匹配由模型核对原文。无真实查询执行证据，不修改页面。',
  };
}

function hasValidEvidenceRange(
  evidence: Record<string, unknown>,
  maxLine: number,
): evidence is Record<string, unknown> & { from: number; to: number } {
  if (typeof evidence.from !== 'number' || typeof evidence.to !== 'number') {
    return false;
  }
  if (!Number.isInteger(evidence.from) || !Number.isInteger(evidence.to)) {
    return false;
  }
  return evidence.from >= 1 && evidence.to >= evidence.from && evidence.to <= maxLine;
}

function matchesAnalysisIdentity(report: Json, draft: Json): boolean {
  if (report.formatVersion !== 1 || report.pageSha256 !== draft.pageSha256) {
    return false;
  }
  return report.mdSha256 === draft.mdSha256 && report.schemaSha256 === draft.schemaSha256;
}

function hasNonEmptyText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasMatchedEvidenceDetails(entry: Json, evidenceCount: number): boolean {
  return (
    evidenceCount > 0 && hasNonEmptyText(entry.reason) && hasNonEmptyText(entry.metricName)
  );
}

function checkEvidence(
  evidence: Record<string, unknown>,
  lines: string[],
  errors: string[],
  location: string,
): void {
  if (!hasValidEvidenceRange(evidence, lines.length)) {
    errors.push(`${location}: invalid evidence range`);
    return;
  }
  if (
    typeof evidence.quote !== 'string' ||
    !evidence.quote.trim() ||
    !lines
      .slice(evidence.from - 1, evidence.to)
      .join('\n')
      .includes(evidence.quote)
  ) {
    errors.push(`${location}: quote is not present in source`);
  }
}
export function checkAnalysis(report: Json, draft: Json, md: string): string[] {
  const errors: string[] = [];
  if (!matchesAnalysisIdentity(report, draft)) {
    errors.push('Input identity mismatch; rerun analysis');
  }
  const gaps = report.gaps;
  if (!isList(report.entries) || !isList(gaps) || !isList(draft.entries)) {
    return [...errors, 'entries/gaps must be arrays'];
  }
  const originals = new Map<string, Json>(
    draft.entries.map((value): [string, Json] => {
      const use = recordOf(recordOf(value).use);
      return [`${use.path}:${use.field}`, use];
    }),
  );
  const expected = new Set(originals.keys());
  const seen = new Set<string>();
  report.entries.forEach((value, i): void => {
    const entry = recordOf(value);
    const use = recordOf(entry.use);
    const key = `${use.path}:${use.field}`;
    seen.add(key);
    if (!expected.has(key)) {
      errors.push(`entries/${i}: unknown data use`);
    }
    for (const prop of [
      'source',
      'slot',
      'componentId',
      'componentType',
      'kind',
      'recordListField',
    ]) {
      if (use[prop] !== originals.get(key)?.[prop]) {
        errors.push(`entries/${i}: changed use identity ${prop}`);
      }
    }
    if (
      typeof entry.matching !== 'string' ||
      !['unresolved', 'matched', 'ambiguous', 'not-found', 'conflict'].includes(entry.matching)
    ) {
      errors.push(`entries/${i}: invalid matching state`);
    }
    if (entry.execution !== 'not-run') {
      errors.push(
        `entries/${i}: analysis cannot attest execution; use external request/response evidence separately`,
      );
    }
    checkEntryEvidence(entry, i, md, errors);
    checkEntryGaps(entry, i, gaps, errors);
  });
  if (seen.size !== report.entries.length) {
    errors.push('Duplicate data uses');
  }
  for (const key of expected) {
    if (!seen.has(key)) {
      errors.push(`Missing data use: ${key}`);
    }
  }
  return errors;
}

function checkEntryEvidence(entry: Json, i: number, md: string, errors: string[]): void {
  if (!Array.isArray(entry.evidence)) {
    errors.push(`entries/${i}: evidence must be an array`);
    return;
  }
  entry.evidence.forEach((e: unknown, j: number): void =>
    checkEvidence(recordOf(e), md.split('\n'), errors, `entries/${i}/evidence/${j}`),
  );
  if (entry.matching === 'matched' && !hasMatchedEvidenceDetails(entry, entry.evidence.length)) {
    errors.push(`entries/${i}: matched requires metricName, evidence and reasoning`);
  }
}

function checkEntryGaps(entry: Json, i: number, gaps: unknown[], errors: string[]): void {
  if (entry.matching !== 'matched' && (!Array.isArray(entry.missing) || !entry.missing.length)) {
    errors.push(`entries/${i}: unresolved use needs a gap`);
  }
  const missing = entry.missing ?? [];
  if (!isList(missing)) {
    errors.push(`entries/${i}: missing must be an array`);
    return;
  }
  for (const gap of missing) {
    if (typeof gap !== 'string' || !gap.trim()) {
      errors.push(`entries/${i}: invalid gap id`);
      continue;
    }
    if (
      !gaps.some(
        (value): boolean => {
          const item = recordOf(value);
          return item.id === gap && isList(item.paths) && item.paths.includes(recordOf(entry.use).path);
        },
      )
    ) {
      errors.push(`entries/${i}: missing gap ${gap}`);
    }
  }
}
