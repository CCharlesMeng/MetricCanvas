import { supportedVersions, versionPolicy } from '@metriccanvas/page';
import { versionErrors } from '@metriccanvas/page/internal';
import type { RuntimeViewEvent } from './types';

/** 先检查运行时支持的版本范围。缺失或格式错误的版本仍由文档校验定位。 */
export function runtimeVersionError(
  document: unknown,
): Extract<RuntimeViewEvent, { type: 'version-error' }> | undefined {
  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    return undefined;
  }
  const declared = (document as { schemaVersion?: unknown }).schemaVersion;
  if (typeof declared !== 'string' || !/^\d+\.\d+$/.test(declared)) {
    return undefined;
  }
  if (versionErrors(document).length === 0) {
    return undefined;
  }
  const supported = supportedVersions();
  return {
    type: 'version-error',
    requiredSchemaVersion: declared,
    currentSchemaVersion: versionPolicy.current,
    supportedSchemaVersions: supported,
    message: `页面需要协议版本 ${declared}，当前引擎支持 ${supported.join(' / ')}。请使用支持该页面协议版本的引擎。`,
  };
}
