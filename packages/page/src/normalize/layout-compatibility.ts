import { documentIocHeader, hasLegacyDefaultHeader } from '../ioc/header-binding';
import type { TypedError } from '../errors';
import type { PageLayoutForm } from '../page';
import {
  supportsUnrestrictedFilterClear,
  supportsIndependentExclusionCandidates,
  INDEPENDENT_EXCLUSION_CANDIDATES_MINOR,
  UNRESTRICTED_FILTER_CLEAR_MINOR,
  versionPolicy,
} from '../version';
import { hasLegacyTableCandidateSearch } from '../table/candidate-search';
import {
  supportsNativePreparation,
  NATIVE_IOC_SCHEMA_MINOR,
} from '../ioc/native-preparation-capability';

function canonicalTargetMinor(schemaVersion: string): number {
  if (schemaVersion === '6.5') {
    return 5;
  }
  if (['6.13', '6.14'].includes(schemaVersion)) {
    return Number(schemaVersion.split('.')[1]);
  }
  if (!supportsNativePreparation({ schemaVersion })) {
    return Math.min(versionPolicy.minor, NATIVE_IOC_SCHEMA_MINOR - 1);
  }
  if (!supportsUnrestrictedFilterClear(schemaVersion)) {
    return Math.min(versionPolicy.minor, UNRESTRICTED_FILTER_CLEAR_MINOR - 1);
  }
  const parsed = /^(?<major>\d+)\.(?<minor>\d+)$/.exec(schemaVersion)?.groups;
  if (parsed && Number(parsed.major) === versionPolicy.major && Number(parsed.minor) > versionPolicy.minor) {
    return Number(parsed.minor);
  }
  return supportsIndependentExclusionCandidates(schemaVersion)
    ? versionPolicy.minor
    : Math.min(versionPolicy.minor, INDEPENDENT_EXCLUSION_CANDIDATES_MINOR - 1);
}

/** 6.1 增量兼容规则；两字段即使同值也不建立双真源。 */
export function layoutCompatibilityErrors(document: unknown): TypedError[] {
  if (typeof document !== 'object' || document === null) {
    return [];
  }
  if ('layout' in document && 'layoutForm' in document) {
    return [
      {
        type: 'SCHEMA_ERROR',
        path: '/layoutForm',
        message: 'layout 与 layoutForm 不得同时声明；仅保留一个布局真源',
      },
    ];
  }
  return [];
}

/** 仅供已完成校验的文档/运行态调用；不修改输入。 */
export function canonicalLayoutDocument<
  T extends {
    schemaVersion: string;
    layout?: PageLayoutForm;
    layoutForm?: PageLayoutForm;
  },
>(document: T): Omit<T, 'layoutForm'> & { layout: PageLayoutForm } {
  const { layoutForm, ...rest } = document;
  // 6.13/6.14 的页头日期文字语义必须保留；不能升级版本后静默取消旧联动。
  const canonicalMinor = canonicalTargetMinor(document.schemaVersion);
  const legacyDefault =
    (document.layout ?? layoutForm) === 'dashboard' &&
    !('dashboardToolbar' in document) &&
    !documentIocHeader(document) &&
    hasLegacyDefaultHeader(document);
  const candidateMinor = hasLegacyTableCandidateSearch(document)
    ? Math.min(canonicalMinor, 111)
    : canonicalMinor;
  const outputMinor = legacyDefault ? Math.min(candidateMinor, 80) : candidateMinor;
  return {
    ...rest,
    schemaVersion: `${versionPolicy.major}.${outputMinor}`,
    layout: document.layout ?? layoutForm ?? 'report',
  };
}
