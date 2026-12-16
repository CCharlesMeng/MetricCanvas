import { readFileSync } from 'node:fs';

import type { InlineSource, QuerySource } from '../../src/query/data-source';

// These inputs deliberately violate the page contract before the validators run.
interface FixturePage<T = InlineSource | QuerySource> {
  dataSources: Record<string, { source: T }>;
  sections: Array<{
    components: Array<{
      id: string;
      type?: string;
      data?: unknown;
      layout?: unknown;
      props: unknown;
    }>;
  }>;
  detailViews?: unknown[];
}
interface ChildTableFixture {
  pagination?: { mode: string; pageSize: number };
  columns: Array<{ filterable?: unknown }>;
}
interface MutableParent {
  id: string;
  data: { main: string };
  visibleWhen?: unknown;
  props: {
    rowKey?: string;
    mergeBy?: string[];
    toolbar?: unknown;
    actions?: unknown[];
    rowVisibleWhen?: unknown;
    rowExpansion: {
      data: { source: string; bindings: Record<string, unknown> };
      table: ChildTableFixture;
    };
  };
}
interface InlineParent {
  id: string;
  data: { main: string };
  props: {
    rowKey: string;
    rowExpansion: { data: { field: string }; table: ChildTableFixture };
  };
}

function fixture<T = InlineSource | QuerySource>(name: string): FixturePage<T> {
  return JSON.parse(
    readFileSync(new URL(`../../fixtures/contract-valid/${name}.json`, import.meta.url), 'utf8'),
  );
}
function invalidQueryExpansion(): FixturePage {
  const page = fixture<QuerySource>('table-row-expansion-query');
  const table = page.sections[0].components[0] as MutableParent;
  const expansion = table.props.rowExpansion;
  delete table.props.rowKey;
  table.props.mergeBy = ['customer-id'];
  table.props.toolbar = { export: { format: 'xlsx' } };
  expansion.data.bindings = { unknown: { source: 'filter', id: 'missing' } };
  expansion.table.pagination = { mode: 'local', pageSize: 10 };
  expansion.table.columns[0].filterable = true;
  page.dataSources[expansion.data.source].source.resultScope = 'complete';
  return page;
}
function sharedExpansionInputs(): FixturePage {
  const page = fixture<QuerySource>('table-row-expansion-query');
  const parent = page.sections[0].components[0];
  const duplicate = structuredClone(parent);
  duplicate.id = 'shared-parent';
  page.sections[0].components.push(duplicate);
  page.detailViews = [{ id: 'detail', title: '详情', components: [structuredClone(parent)] }];
  return page;
}
function invalidInlineExpansion(): FixturePage {
  const page = fixture<InlineSource>('table-row-expansion-inline');
  const table = page.sections[0].components[0] as InlineParent;
  table.props.rowExpansion.data.field = 'amount';
  table.props.rowExpansion.table.pagination = { mode: 'query', pageSize: 10 };
  page.dataSources[table.data.main].source.rows[1][table.props.rowKey] =
    page.dataSources[table.data.main].source.rows[0][table.props.rowKey];
  return page;
}
function invalidPolicyPage(): FixturePage {
  const page = fixture<QuerySource>('table-row-expansion-query');
  const table = page.sections[0].components[0] as MutableParent;
  table.visibleWhen = { filter: 'missing', test: 'eq', value: true };
  table.props.rowVisibleWhen = { row: 'amount', test: 'eq', value: 'bad-type' };
  table.props.actions = [
    { id: 'select', label: '选择', writeFilter: 'missing', field: 'customer-id' },
  ];
  delete table.props.rowKey;
  page.sections[0].components.push({
    id: 'text',
    type: 'text',
    layout: { span: 12 },
    props: {
      body: 'conflict',
      parts: [
        { id: 'part', body: 'one' },
        { id: 'part', body: 'two' },
      ],
    },
  });
  page.sections[0].components.push({
    id: 'button',
    type: 'button',
    layout: { span: 12 },
    props: {
      label: '详情',
      action: { openDetail: { view: 'missing' } },
    },
  });
  return page;
}

/** Mutations exercise simultaneous errors through the public validation entry points. */
export function hotspotCases(): {
  query: FixturePage;
  inline: FixturePage;
  hierarchy: FixturePage;
  invalidQuery: FixturePage;
  shared: FixturePage;
  invalidInline: FixturePage;
  policies: FixturePage;
} {
  return {
    query: fixture('table-row-expansion-query'),
    inline: fixture('table-row-expansion-inline'),
    hierarchy: fixture('table-hierarchy-selection'),
    invalidQuery: invalidQueryExpansion(),
    shared: sharedExpansionInputs(),
    invalidInline: invalidInlineExpansion(),
    policies: invalidPolicyPage(),
  };
}
