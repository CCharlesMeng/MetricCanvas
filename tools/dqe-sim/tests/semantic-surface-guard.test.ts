/**
 * 同面守卫:docs/examples/schema-metadata.example.json 中两个业务域声明的
 * 指标、维度、取值域与时间粒度必须与组合式语义面的支持集合完全一致。
 * 比对基准由语义面唯一真源(semantic-surface.ts)经同面投影推导,
 * 本测试不手抄第二份指标/维度清单。
 */
import { describe, expect, it } from 'vitest';
import schemaMetadataExample from '../../../docs/examples/schema-metadata.example.json';
import { executeDqeItem } from '../src/execute';
import { semanticSurface } from '../src/semantic-surface';
import {
  projectDomainFields,
  projectDomainMetrics,
  type MetadataField,
  type MetadataMetricEntry,
} from '../src/semantic-surface-metadata';
import { requiredFixture } from './required-fixture';

interface ExampleSchema {
  id: string;
  name: string;
  metrics: MetadataMetricEntry[];
  objects: Array<{ id: string; fields: MetadataField[] }>;
  verifiedQueries: Array<{
    id: string;
    body: { dsl_list: unknown[] };
    resultFields: Array<{ name: string }>;
  }>;
}

type VerifiedCase = readonly [string, string, ExampleSchema['verifiedQueries'][number]];

const exampleSchemas = (
  schemaMetadataExample.executionEnvironments as unknown as Array<{
    schemas: ExampleSchema[];
  }>
).flatMap((environment): ExampleSchema[] => environment.schemas);

describe('数据上下文同面守卫', (): void => {
  it.each(semanticSurface.map((domain): [string, typeof domain] => [domain.name, domain] as const))(
    '业务域「%s」在 Schema 元数据示例中恰好声明一次',
    (_name, domain): void => {
      const matches = exampleSchemas.filter((schema): boolean => schema.id === domain.id);
      expect(
        matches,
        `schema-metadata.example.json 应恰好声明一个 id 为 ${domain.id} 的 schema`,
      ).toHaveLength(1);
      expect(matches[0].name).toBe(domain.name);
      expect(matches[0].objects).toHaveLength(1);
    },
  );

  it.each(semanticSurface.map((domain): [string, typeof domain] => [domain.name, domain] as const))(
    '业务域「%s」的字段、取值域与时间粒度与语义面完全一致',
    (_name, domain): void => {
      const schema = requiredFixture(
        exampleSchemas.find((candidate): boolean => candidate.id === domain.id),
        domain.id,
      );
      const actualFields = schema.objects[0].fields;
      const expectedFields = projectDomainFields(domain);

      const differences = diffFields(actualFields, expectedFields);
      expect(
        differences,
        `业务域「${domain.name}」的 Schema 元数据与语义面不同步:${differences.join(';')}`,
      ).toEqual([]);
      expect(actualFields).toEqual(expectedFields);
    },
  );

  // 指标自 Schema 元数据 1.1 起是业务域级指标条目(ADR-0044),不再是
  // roleHints 含 'measure' 的字段,可加性与时间聚合方式为结构化闭集。
  it.each(semanticSurface.map((domain): [string, typeof domain] => [domain.name, domain] as const))(
    '业务域「%s」的指标条目与语义面完全一致',
    (_name, domain): void => {
      const schema = requiredFixture(
        exampleSchemas.find((candidate): boolean => candidate.id === domain.id),
        domain.id,
      );
      const actualMetrics = schema.metrics;
      const expectedMetrics = projectDomainMetrics(domain);

      const differences = diffEntries(actualMetrics, expectedMetrics, '指标条目');
      expect(
        differences,
        `业务域「${domain.name}」的指标条目与语义面不同步:${differences.join(';')}`,
      ).toEqual([]);
      expect(actualMetrics).toEqual(expectedMetrics);
    },
  );

  it('示例中的字段声明不含 measure 角色(指标已迁出为指标条目)', (): void => {
    const measureFields = exampleSchemas
      .flatMap((schema): MetadataField[] =>
        schema.objects.flatMap((object): MetadataField[] => object.fields),
      )
      .filter((field): boolean => (field.roleHints as string[]).includes('measure'))
      .map((field): string => field.name);
    expect(measureFields).toEqual([]);
  });

  it('语义面指标名与维度名不与示例中其他 schema 的声明冲突', (): void => {
    const surfaceSchemaIds = new Set(semanticSurface.map((domain): string => domain.id));
    const otherSchemas = exampleSchemas.filter(
      (schema): boolean => !surfaceSchemaIds.has(schema.id),
    );
    const otherFieldNames = new Set([
      ...otherSchemas
        .flatMap((schema): MetadataField[] =>
          schema.objects.flatMap((object): MetadataField[] => object.fields),
        )
        .map((field): string => field.name),
      ...otherSchemas.flatMap((schema): string[] =>
        schema.metrics.map((metric): string => metric.name),
      ),
    ]);
    const surfaceNames = semanticSurface.flatMap((domain): string[] => [
      ...domain.metrics.map((metric): string => metric.name),
      ...domain.dimensions.map((dimension): string => dimension.name),
    ]);

    // 「客户级别」在客户活动 schema 中已有精确匹配场景的声明,语义面沿用
    // 同名维度但取值域不同,这是刻意保留的近义场景;其余名称不得撞名。
    const collisions = surfaceNames.filter(
      (name): boolean => name !== '客户级别' && otherFieldNames.has(name),
    );
    expect(collisions).toEqual([]);
  });

  it.each(
    semanticSurface.flatMap((domain): VerifiedCase[] => {
      const schema = exampleSchemas.find((candidate): boolean => candidate.id === domain.id);
      return (schema?.verifiedQueries ?? []).map(
        (query): VerifiedCase => [domain.name, query.id, query] as const,
      );
    }),
  )('业务域「%s」的已验证查询 %s 可经语义面真实执行', (_domainName, _queryId, query): void => {
    expect(query.body.dsl_list).toHaveLength(1);
    const result = executeDqeItem(query.body.dsl_list[0]);

    expect(result.code).toBe('SUCCESS');
    expect(result.data.length).toBeGreaterThan(0);
    for (const field of query.resultFields) {
      expect(result.data[0]).toHaveProperty(field.name);
      expect(result.dqe.columns.map((column): string => column.caption)).toContain(field.name);
    }
  });
});

function diffFields(actual: MetadataField[], expected: MetadataField[]): string[] {
  return diffEntries(actual, expected, '字段');
}

function diffEntries<Entry extends { name: string }>(
  actual: Entry[],
  expected: Entry[],
  label: string,
): string[] {
  const actualByName = new Map(actual.map((entry): [string, Entry] => [entry.name, entry]));
  const expectedByName = new Map(expected.map((entry): [string, Entry] => [entry.name, entry]));
  const differences: string[] = [];
  for (const name of expectedByName.keys()) {
    if (!actualByName.has(name)) {
      differences.push(`示例缺少${label}「${name}」`);
    }
  }
  for (const name of actualByName.keys()) {
    if (!expectedByName.has(name)) {
      differences.push(`示例多出${label}「${name}」`);
    }
  }
  for (const [name, expectedEntry] of expectedByName) {
    const actualEntry = actualByName.get(name);
    if (!actualEntry) {
      continue;
    }
    if (stableStringify(actualEntry) !== stableStringify(expectedEntry)) {
      differences.push(
        `${label}「${name}」声明不一致(期望 ${JSON.stringify(expectedEntry)},实际 ${JSON.stringify(actualEntry)})`,
      );
    }
  }
  return differences;
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]): 1 | -1 => (left < right ? -1 : 1))
      .map(([key, entry]): string => `${JSON.stringify(key)}:${stableStringify(entry)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}
