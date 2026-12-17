import { canonicalizeJson } from '../../../packages/page/src/canonical-json';
import { scanPageData, useFieldContract, projectDataSources } from './data-scan';
import { scopePageData } from './data-scope';
import { identifyDataUses } from './use-identity';
import { resultAssociationIssues, resultReference, requestScope } from './result-association';
import {
  issue,
  ownValue,
  type AnalysisRequest,
  type AnalysisRequirement,
  type AnalysisResultReference,
  type AnalysisIndexes,
  type ResultRecord,
  type SourceProjection,
  type Json,
  type AnalysisIssue,
  type AnalysisInput,
  type AnalysisLink,
  type AnalysisReport,
  type StableDataUse,
} from './analysis-types';

function keyed<K extends string, T extends Record<K, string>>(
  items: T[],
  key: K,
  path: string,
  issues: AnalysisIssue[],
): Map<string, T> {
  const index = new Map<string, T>();
  for (const [i, item] of items.entries()) {
    if (index.has(item[key])) {
      issues.push(
        issue(
          'ANALYSIS_ID_DUPLICATE',
          `${path}/${i}/${key}`,
          'Association identities must be unique',
        ),
      );
    }
    index.set(item[key], item);
  }
  return index;
}

function priorIssues(input: AnalysisInput, uses: StableDataUse[]): AnalysisIssue[] {
  const prior = input.priorReport;
  if (!prior) {
    return [];
  }
  if (canonicalizeJson(prior.baseline) !== canonicalizeJson(input.baseline)) {
    return [
      issue(
        'ANALYSIS_BASELINE_STALE',
        '/priorReport/baseline',
        'A report cannot be applied to a different raw document, Schema, material, binding or work version',
      ),
    ];
  }
  const positions = uses.map(useIdentity);
  const previous = prior.uses.map(useIdentity);
  return canonicalizeJson(positions) === canonicalizeJson(previous)
    ? []
    : [
        issue(
          'ANALYSIS_POSITION_STALE',
          '/priorReport/uses',
          'Report identities or pointers no longer match the complete document',
        ),
      ];
}

function useIdentity(use: StableDataUse): Json {
  const keys: Array<keyof StableDataUse> = [
    'useId',
    'componentId',
    'componentType',
    'source',
    'slot',
    'field',
    'recordListField',
    'kind',
    'pointers',
    'roles',
    'identityAmbiguous',
  ];
  return Object.fromEntries(
    keys
      .filter((key): boolean => Object.hasOwn(use, key))
      .map((key): [string, unknown] => [key, use[key]]),
  );
}

function linkIdentityIssues(
  link: AnalysisLink,
  location: string,
  requirements: Map<string, AnalysisRequirement>,
  units: Map<string, AnalysisRequest>,
  use?: StableDataUse,
): AnalysisIssue[] {
  const issues: AnalysisIssue[] = [];
  if (!requirements.has(link.requirementId)) {
    issues.push(
      issue(
        'ANALYSIS_REQUIREMENT_UNKNOWN',
        `${location}/requirementId`,
        'Unknown requirement identity',
      ),
    );
  }
  if (!units.has(link.dataRequestId)) {
    issues.push(
      issue(
        'ANALYSIS_REQUEST_UNKNOWN',
        `${location}/dataRequestId`,
        'Unknown data request unit identity',
      ),
    );
  }
  if (!use || use.identityAmbiguous) {
    issues.push(
      issue(
        'ANALYSIS_USE_UNKNOWN',
        `${location}/useId`,
        'Unknown or ambiguous semantic data-use identity',
      ),
    );
  }
  return issues;
}

function fieldIssues(
  use: StableDataUse,
  link: AnalysisLink,
  sources: Record<string, SourceProjection>,
  record: ResultRecord,
  location: string,
): AnalysisIssue[] {
  const output: Record<string, Json> | undefined = record.source
    ? projectDataSources({ result: record.source }).sources.result.fields
    : {};
  const before = useFieldContract(use, sources);
  const after = ownValue(output ?? null, link.outputField);
  if (!before || !after) {
    return [
      issue(
        'ANALYSIS_OUTPUT_FIELD_UNKNOWN',
        `${location}/outputField`,
        'The supplied output field and page use must both have explicit contracts',
      ),
    ];
  }
  const incompatible = ['type', 'role', 'unit', 'currency'].filter(
    (key): boolean =>
      canonicalizeJson(before[key] ?? null) !== canonicalizeJson(after[key] ?? null),
  );
  return incompatible.map(
    (key): AnalysisIssue =>
      issue(
        'ANALYSIS_FIELD_CONTRACT_MISMATCH',
        `${location}/outputField`,
        `Explicit field contracts differ at ${key}; no semantic equivalence was inferred`,
      ),
  );
}

function linkedResultIssues(
  link: AnalysisLink,
  use: StableDataUse,
  {
    unit,
    input,
    sources,
    location,
  }: { unit: AnalysisRequest; input: AnalysisInput; sources: Record<string, SourceProjection>; location: string },
): AnalysisIssue[] {
  if (!link.resultRef) {
    return [];
  }
  const record = ownValue(input.resultRecords ?? null, link.resultRef);
  const issues = resultAssociationIssues(`${location}/resultRef`, record, input.context);
  if (issues.length > 0 || !record) {
    return issues;
  }
  if (record.resultRef !== link.resultRef) {
    issues.push(
      issue(
        'RESULT_REFERENCE_MISMATCH',
        `${location}/resultRef`,
        'Record key and resultRef disagree',
      ),
    );
  }
  if (
    canonicalizeJson(requestScope(record.request)) !== canonicalizeJson(requestScope(unit))
  ) {
    issues.push(
      issue(
        'ANALYSIS_REQUEST_SCOPE_MISMATCH',
        `${location}/dataRequestId`,
        'Result request scope differs from the explicit data request unit',
      ),
    );
  }
  return [...issues, ...fieldIssues(use, link, sources, record, location)];
}

function associationIssues(
  input: AnalysisInput,
  uses: StableDataUse[],
  sources: Record<string, SourceProjection>,
): AnalysisIssue[] {
  const issues: AnalysisIssue[] = [];
  const requirements = keyed(input.requirements ?? [], 'id', '/requirements', issues);
  const units = keyed(input.dataRequests ?? [], 'dataSourceId', '/dataRequests', issues);
  const byUse = new Map(uses.map((use): [string, StableDataUse] => [use.useId, use]));
  const seen = new Set<string>();
  for (const [i, link] of (input.links ?? []).entries()) {
    const path = `/links/${i}`;
    const use = byUse.get(link.useId);
    const key = canonicalizeJson(link);
    if (seen.has(key)) {
      issues.push(
        issue('ANALYSIS_LINK_DUPLICATE', path, 'The same association cannot be supplied twice'),
      );
    }
    seen.add(key);
    const invalid = linkIdentityIssues(link, path, requirements, units, use);
    issues.push(...invalid);
    const unit = units.get(link.dataRequestId);
    if (!invalid.length && use && unit) {
      issues.push(...linkedResultIssues(link, use, { unit, input, sources, location: path }));
    }
  }
  return issues;
}

function reverseIndexes(links: AnalysisLink[]): AnalysisIndexes {
  const indexes: AnalysisIndexes = {
    byRequirement: Object.create(null),
    byDataRequest: Object.create(null),
    byResult: Object.create(null),
    byUse: Object.create(null),
  };
  links.forEach((link, i): void => {
    for (const [name, key] of [
      ['byRequirement', 'requirementId'],
      ['byDataRequest', 'dataRequestId'],
      ['byResult', 'resultRef'],
      ['byUse', 'useId'],
    ] as const) {
      const id = link[key];
      if (id) {
        (indexes[name][id] ??= []).push(i);
      }
    }
  });
  return indexes;
}

function coverageGaps(input: AnalysisInput, uses: StableDataUse[]): Json[] {
  const links = input.links ?? [];
  const useGaps = uses
    .filter(
      (use): boolean | '' | undefined =>
        use.field && !links.some((link): boolean => link.useId === use.useId),
    )
    .map((use): { code: string; useId: string; path: string } => ({
      code: 'ANALYSIS_USE_UNMAPPED',
      useId: use.useId,
      path: use.path,
    }));
  const requirementGaps = (input.requirements ?? [])
    .filter(
      (requirement): boolean =>
        !links.some((link): boolean => link.requirementId === requirement.id),
    )
    .map((requirement): { code: string; requirementId: string } => ({
      code: 'ANALYSIS_REQUIREMENT_UNMAPPED',
      requirementId: requirement.id,
    }));
  const evidenceGaps = links
    .filter(
      (link): boolean => !link.resultRef || !ownValue(input.resultRecords ?? null, link.resultRef),
    )
    .map((link): { code: string; useId: string; dataRequestId: string } => ({
      code: 'ANALYSIS_EXECUTION_EVIDENCE_MISSING',
      useId: link.useId,
      dataRequestId: link.dataRequestId,
    }));
  return [...useGaps, ...requirementGaps, ...evidenceGaps];
}

/** Pure association over the complete working copy; never executes queries or stores rows. */
export function analyzePageData(input: AnalysisInput): {
  report: AnalysisReport;
  issues: AnalysisIssue[];
} {
  const scan = scanPageData(input.document, input.schema);
  const identified = identifyDataUses(input.document, scan.uses);
  const links = structuredClone(input.links ?? []);
  const issues = [
    ...identified.diagnostics,
    ...materialIssues(input),
    ...priorIssues(input, identified.uses),
    ...associationIssues(input, identified.uses, scan.sources),
  ];
  const reading = input.componentIds != null && input.componentIds.length > 0
    ? scopePageData(input.document, scan, input.componentIds)
    : scan;
  const references = [
    ...new Set(links.flatMap((link): string[] => (link.resultRef ? [link.resultRef] : []))),
  ];
  const records = references.flatMap((ref): AnalysisResultReference[] => {
    const record = ownValue(input.resultRecords ?? null, ref);
    return record ? [resultReference(record)] : [];
  });
  return {
    issues,
    report: {
      format: 'metriccanvas-analysis/1',
      baseline: structuredClone(input.baseline),
      execution: 'not-run',
      uses: identified.uses,
      sources: scan.sources,
      requirements: structuredClone(input.requirements ?? []),
      dataRequests: (input.dataRequests ?? []).map(requestScope),
      links,
      results: records,
      indexes: reverseIndexes(links),
      reading: {
        requestedComponentIds: input.componentIds ?? [],
        componentIds: [
          ...new Set(
            reading.uses
              .filter((use): boolean => use.componentType !== 'page')
              .map((use): string => use.componentId),
          ),
        ],
        sourceIds: Object.keys(reading.sources),
        useIds: identified.uses
          .filter((use): boolean =>
            reading.uses.some((original): boolean => use.pointers.includes(original.path)),
          )
          .map((use): string => use.useId),
        note: 'Reading scope only; association coverage and diagnostics always include the complete document',
      },
      diagnostics: [...scan.diagnostics, ...issues],
      gaps: coverageGaps(input, identified.uses),
    },
  };
}

function materialIssues(input: AnalysisInput): AnalysisIssue[] {
  const issues: AnalysisIssue[] = [];
  for (const [i, requirement] of (input.requirements ?? []).entries()) {
    const evidence = requirement.evidence ?? [];
    for (const [j, entry] of evidence.entries()) {
      const lines = input.materialText?.split('\n');
      const valid = lines && entry.from >= 1 && entry.to >= entry.from && entry.to <= lines.length;
      if (
        !valid ||
        !lines
          .slice(entry.from - 1, entry.to)
          .join('\n')
          .includes(entry.quote)
      ) {
        issues.push(
          issue(
            'ANALYSIS_MATERIAL_EVIDENCE_INVALID',
            `/requirements/${i}/evidence/${j}`,
            'Material ranges and quoted text must match the supplied original material',
          ),
        );
      }
    }
  }
  return issues;
}
