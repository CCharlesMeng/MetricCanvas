/** 页面校验入口的原始测试输入，允许用例写入待诊断的字段和值。 */
export interface RawPageFixture<Sources = Record<string, unknown>, Section = unknown>
  extends Record<string, unknown> {
  schemaVersion: string;
  id: string;
  dataSources: Sources;
  sections: Section[];
}

export interface RawSourceFixture<Field = unknown> extends Record<string, unknown> {
  fields: Record<string, Field>;
  source: Record<string, unknown>;
}

/** 仅列出测试直接修改的组件属性，不要求原始输入通过组件校验。 */
export type RawComponentPage<Props, Sources = Record<string, unknown>> = RawPageFixture<
  Sources,
  { components: Array<{ props: Props }> }
>;

export interface RawSectionFixture<Props = Record<string, unknown>> {
  id: string;
  title?: unknown;
  components: Array<{
    id: string;
    type: string;
    layout: { span: number };
    data?: Record<string, string>;
    props: Props;
  }>;
}

/** 按夹具里的组件顺序标注读写路径，未触及的组件不假设其属性。 */
export type RawComponentTuplePage<
  Props extends unknown[],
  Sources = Record<string, unknown>,
> = RawPageFixture<Sources, { components: { [K in keyof Props]: { props: Props[K] } } }>;

export type MoneyFormatPage = RawComponentTuplePage<
  [
    unknown,
    { rows: Array<{ valueField: { byFilter: { cases: Record<string, { format: string }> } } }> },
    { series: Array<{ value: number; format: string; currency: string }> },
    unknown,
    { columns: Array<{ field: { format: string } }> },
    ...unknown[],
  ],
  { cases: RawSourceFixture<{ currency: unknown }> }
>;
