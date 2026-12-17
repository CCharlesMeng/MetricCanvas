import { beforeAll, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type { Component, ComponentProps } from 'svelte';
import { loadServerModule } from './server-component';
import type TableComponent from '../src/components/table/Table.svelte';
import { placeholderOptionsLast } from '../src/components/table/model/view-state';

let tableWidget: Component<ComponentProps<typeof TableComponent>>;
beforeAll(async (): Promise<void> => {
  const module = await loadServerModule<{ default: typeof tableWidget }>({
    component: '../src/components/table/Table.svelte',
  });
  tableWidget = module.default;
});

function props(): ComponentProps<typeof TableComponent> {
  return {
    data: {
      main: {
        fields: { status: { type: 'string', role: 'dimension' } },
        snapshot: { status: 'ready', rows: [] },
      },
    },
    props: { columns: [{ field: 'status', filterable: { mode: 'select' } }] },
    view: { pageIndex: 0, sort: [], headerFilters: {} },
  };
}

function optionLabels(input: ComponentProps<typeof TableComponent>): string[] {
  return [
    ...render(tableWidget, { props: input }).body.matchAll(/<label\b[^>]*>(?<content>[\s\S]*?)<\/label>/g),
  ].map((match): string => (match.groups?.content ?? '').replace(/<[^>]+>/g, '').trim());
}

it('preserves ordinary option order, typed values and the original input', (): void => {
  const options = Object.freeze([
    { value: 'empty', label: '--' },
    { value: 2, label: 'Z' },
    { value: '2', label: 'A' },
  ]);
  const ordered = placeholderOptionsLast(options, (option): string => option.label);
  expect(ordered.map((option): string | number => option.value)).toEqual([2, '2', 'empty']);
  expect(options[0].value).toBe('empty');
});

it('places displayed -- last for static enums and legacy string options', (): void => {
  const input = props();
  input.props.columns[0].enumValues = [
    { value: 'empty', label: '--' },
    { value: 'z', label: 'Z' },
    { value: 'a', label: 'A' },
  ];
  expect(optionLabels(input)).toEqual(['Z', 'A', '--']);
  delete input.props.columns[0].enumValues;
  input.filterOptions = { status: ['--', 'Z', 'A'] };
  expect(optionLabels(input)).toEqual(['Z', 'A', '--']);
});

it('keeps -- after loaded pages and after ordinary missing selections', (): void => {
  const input = props();
  input.view.headerFilters.status = { mode: 'select', values: ['lost', '--'] };
  input.columnCandidates = {
    status: {
      status: 'ready',
      search: '',
      totalCount: 4,
      candidates: [
        { value: '--', label: '--' },
        { value: 'Z', label: 'Z' },
      ],
    },
  };
  expect(optionLabels(input)).toEqual(['lost 已选', 'Z', '--']);
  input.columnCandidates.status.candidates.push({ value: 'A', label: 'A' });
  expect(optionLabels(input)).toEqual(['lost 已选', 'Z', 'A', '--']);
  input.columnCandidates.status = {
    status: 'ready',
    search: 'A',
    totalCount: 1,
    candidates: [{ value: 'A', label: 'A' }],
  };
  expect(optionLabels(input)).toEqual(['lost 已选', 'A', '-- 已选']);
  input.columnCandidates.status.search = '';
  expect(optionLabels(input)).toEqual([
    'lost 已选，当前条件下无匹配',
    'A',
    '-- 已选，当前条件下无匹配',
  ]);
});
