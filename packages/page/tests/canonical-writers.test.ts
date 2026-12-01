import { pageFiles } from '../../../tools/scripts/page-files.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, it } from 'vitest';
import { normalizePageDocument, versionPolicy, supportedVersions } from '../src/index';
import { hasLegacyTableCandidateSearch } from '../src/table/candidate-search';
import {supportsNativePreparation,NATIVE_IOC_SCHEMA_MINOR} from '../src/ioc/native-ioc';

it('当前页面与样例使用受支持版本/layout，旧兼容夹具明确隔离', () => {
  for (const directory of ['pages', 'packages/page/fixtures/contract-valid']) {
    for (const name of pageFiles(directory)) {
      const raw = JSON.parse(readFileSync(join(directory, name), 'utf8'));
      const normalized = normalizePageDocument(raw);
      expect(normalized.ok, name).toBe(true);
      if (name.startsWith('legacy-layout-')) {
        expect(raw.schemaVersion).toBe('6.5');
        expect(raw).toHaveProperty('layoutForm');
      } else {
        expect(supportedVersions(), name).toContain(raw.schemaVersion);
        expect(raw, name).not.toHaveProperty('layoutForm');
        if (normalized.ok) {
          // This author scenario deliberately exercises tolerant reading; writing drops invalid scales.
          if (basename(name) === 'report-export-scale-fallback.json') expect(normalizePageDocument(normalized.document)).toEqual(normalized);
          else {
            const legacyDefault=raw.layout==='dashboard'&&!raw.iocHeader&&raw.dashboardToolbar===undefined&&Number(raw.schemaVersion.split('.')[1])<81;
            const current = supportsNativePreparation(raw) ? (Number(raw.schemaVersion.split('.')[1]) < 124 ? '6.123' : Number(raw.schemaVersion.split('.')[1]) < 125 ? '6.124' : versionPolicy.current) : `6.${NATIVE_IOC_SCHEMA_MINOR-1}`;
            const outputVersion=['6.5','6.13','6.14'].includes(raw.schemaVersion)?raw.schemaVersion:legacyDefault?'6.80':hasLegacyTableCandidateSearch(raw)?'6.111':current;
            expect(normalized.document, name).toEqual({...raw,schemaVersion:outputVersion});
          }
        }
      }
    }
  }
});

it('黄金矩阵保留原始旧输入，包括缺省和双字段', () => {
  const matrix = JSON.parse(readFileSync('contracts/metriccanvas/page/conformance/layout-compatibility.json', 'utf8'));
  expect(matrix.cases).toHaveLength(80);
  for (const item of matrix.cases) expect(normalizePageDocument(item.input)).toEqual(item.expected);
  const legacy = matrix.cases.filter((item: {input:{schemaVersion:string}}) => item.input.schemaVersion === '6.0');
  expect(legacy).toHaveLength(8);
  expect(legacy[0].input).not.toHaveProperty('layout');
  expect(legacy[0].input).not.toHaveProperty('layoutForm');
  expect(legacy[2].input).toMatchObject({ layoutForm: 'dashboard' });
  expect(legacy[2].input).not.toHaveProperty('layout');
});

it.each(['6.123','6.124'])('layout normalization preserves the confirmation boundary for %s', schemaVersion => {
  const fixture = JSON.parse(readFileSync('packages/page/fixtures/contract-valid/filter-source-query-pagination.json','utf8'));
  const result = normalizePageDocument({...fixture,schemaVersion});
  expect(result).toMatchObject({ok:true,document:{schemaVersion}});
  if (result.ok) expect(normalizePageDocument(result.document)).toEqual(result);
});
