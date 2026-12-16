import type { TemporalEvaluation } from '../../../packages/page/src/period/temporal-evaluation';
import { normalizePageDocument } from '../../../packages/page/src/validate';
import { upgradePageDocument } from '../../../packages/page/src/upgrade/upgrade-document';
import {
  versionPolicy,
  supportedVersions,
  capabilityFloorErrors,
  requiredMinorVersion,
} from '../../../packages/page/src/version';
import {
  definitionSourceIds,
  resultSourceIds,
} from '../../../packages/page/src/query/data-source-references';
import { walkDocumentComponents } from '../../../packages/page/src/components/component-walk';
import { pageSchema } from '../../../packages/page/src/schema';
import { scanPageData, type DataUse } from './data-scan';
import type { DataSource } from '../../../packages/page/src/query/data-source';
import type { PageDocument } from '../../../packages/page/src/page-document';

type InspectionFieldUse = {
  [Key in 'componentId' | 'source' | 'field' | 'path' | 'slot' | 'kind']: DataUse[Key];
};
type Upgrade = ReturnType<typeof upgradePageDocument>;
interface PageInspection {
  declaredVersion: NonNullable<unknown> | null;
  targetVersion: string;
  readableVersions: string[];
  readable: boolean;
  requiredVersion: string;
  capabilityErrors: ReturnType<typeof capabilityFloorErrors>;
  validationErrors: Upgrade['errors'];
  fieldUses: InspectionFieldUse[];
  components: object[];
  dataCoverage: {
    diagnostics: ReturnType<typeof scanPageData>['diagnostics'];
    sources: object[];
    declarationScope: string;
  } | null;
  upgrade: Pick<Upgrade, 'changes' | 'warnings' | 'errors'> & { possible: boolean };
  status: string;
  note: string;
}

/** Complete static reading projection. No query execution, rows or document writes. */
export function inspectPageSchema(input: unknown, evaluation?: TemporalEvaluation): PageInspection {
  const declared =
    input && typeof input === 'object'
      ? (input as Record<string, unknown>).schemaVersion
      : undefined;
  const parsed = normalizePageDocument(input, { evaluation });
  const upgrade = upgradePageDocument(input, undefined, evaluation);
  const document = parsed.ok ? parsed.document : undefined;
  const scan = document ? scanPageData(document, pageSchema) : undefined;
  const fields = scan?.uses.filter((use): string | undefined => use.field && use.source) ?? [];
  const components: object[] = [];
  if (parsed.ok) {
    walkDocumentComponents(parsed.document, (component, path): void => {
      const section = /^\/sections\/(?<index>\d+)\//.exec(path)?.groups?.index;
      components.push({
        id: component.id,
        type: component.type,
        path,
        data: component.data ?? {},
        sectionId: section !== undefined ? parsed.document.sections[Number(section)].id : null,
      });
    });
  }
  const readableStatus = declared === versionPolicy.current ? 'current' : 'readable';
  const unreadableStatus = upgrade.ok ? 'upgrade_required' : 'needs_review';
  return {
    declaredVersion: declared ?? null,
    targetVersion: versionPolicy.current,
    readableVersions: supportedVersions(),
    readable: parsed.ok,
    requiredVersion: `${versionPolicy.major}.${requiredMinorVersion(input)}`,
    capabilityErrors: capabilityFloorErrors(input),
    validationErrors: parsed.ok ? [] : parsed.errors,
    fieldUses: fields.map(({ componentId, source, field, path, slot, kind }): InspectionFieldUse => ({
      componentId,
      source,
      field,
      path,
      slot,
      kind,
    })),
    components,
    dataCoverage: scan
      ? {
          diagnostics: scan.diagnostics,
          sources: sourceCoverage(document),
          declarationScope:
            'all declared data slots, filter branches and source dependencies; no query bodies or data rows',
        }
      : null,
    upgrade: {
      possible: upgrade.ok,
      changes: upgrade.changes,
      warnings: upgrade.warnings,
      errors: upgrade.errors,
    },
    status: parsed.ok ? readableStatus : unreadableStatus,
    note: 'Read-only diagnosis. Upgrade writes only to an explicitly chosen new directory; never edit schemaVersion alone.',
  };
}

interface SourceCoverage {
  id: string;
  type: DataSource['source']['type'];
  fields: string[];
  definitionDependencies: string[];
  resultDependencies: string[];
  computeOperations: number;
}

function sourceCoverage(document: PageDocument | undefined): SourceCoverage[] {
  if (!document) {
    return [];
  }
  return Object.entries(document.dataSources).map(([id, source]): SourceCoverage => ({
    id,
    type: source.source.type,
    fields: Object.keys(source.fields),
    definitionDependencies: definitionSourceIds(source as DataSource),
    resultDependencies: resultSourceIds(source as DataSource),
    computeOperations: source.compute?.length ?? 0,
  }));
}
