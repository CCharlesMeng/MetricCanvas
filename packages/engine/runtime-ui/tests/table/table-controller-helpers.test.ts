import type { DataSource } from '@metriccanvas/page/internal';
import { describe, expect, it } from 'vitest';
import {
  isAllSelection,
  normalizeHeaderDraft,
  renderTableHeaders,
  tableFailureNotice,
} from '../../src/table/controller-context';

describe('table controller pure context helpers', (): void => {
  it('normalizes header drafts across select, text, and numberRange modes', (): void => {
    expect(normalizeHeaderDraft({ mode: 'select', values: ['A'], all: true })).toBeUndefined();
    expect(normalizeHeaderDraft({ mode: 'select', values: ['A'] })).toEqual({
      mode: 'select',
      values: ['A'],
    });
    expect(normalizeHeaderDraft({ mode: 'numberRange', from: ' 10 ', to: '' })).toEqual({
      mode: 'numberRange',
      from: 10,
    });
    expect(normalizeHeaderDraft({ mode: 'numberRange', from: '1', to: '9' })).toEqual({
      mode: 'numberRange',
      from: 1,
      to: 9,
    });
  });

  it('renders committed headers back into editable filter values without aliasing arrays', (): void => {
    const committed = {
      region: { mode: 'select' as const, values: ['华东'] },
      amount: { mode: 'numberRange' as const, from: 5 },
    };
    const rendered = renderTableHeaders(committed);
    expect(rendered).toEqual({
      region: { mode: 'select', values: ['华东'] },
      amount: { mode: 'numberRange', from: '5', to: '' },
    });
    expect(rendered.region.mode === 'select' && rendered.region.values).not.toBe(
      committed.region.values,
    );
  });

  it('detects explicit all-selection and formats composite failure notices', (): void => {
    expect(isAllSelection({ mode: 'select', values: ['A'], all: true })).toBe(true);
    expect(isAllSelection({ mode: 'select', values: ['A'] })).toBe(false);

    const pagedUnion: DataSource = {
      fields: {},
      source: {
        type: 'pagedUnion',
        rowKey: 'id',
        sourceField: 'origin',
        members: {
          a: { rowKey: 'id', source: 'a', projection: {} },
          b: { rowKey: 'id', source: 'b', projection: {} },
        },
        ordering: {
          default: [{ field: 'id', direction: 'asc' }],
          sortableFields: ['id'],
          nulls: 'last',
        },
        pagination: { pageSize: 20 },
      },
    };
    expect(tableFailureNotice(pagedUnion)).toBe('多来源数据加载失败，请刷新重试。');
    expect(tableFailureNotice(undefined)).toBeUndefined();
  });
});
