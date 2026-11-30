import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import type { OpenDetailAction } from '@metriccanvas/page/internal';
import { detailViewInput, scopedFilterValues } from '../src/detail-view';
import { orchestrate } from '../src/orchestrator';
import { createFilterState } from '../src/filter-state';

function fixture() {
  const result = parsePage(JSON.parse(readFileSync(new URL('../../../page/fixtures/contract-valid/detail-views.json', import.meta.url), 'utf8')));
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.page;
}
const action: OpenDetailAction = { on: 'click', openDetail: { surface: 'drawer', view: 'trend', bindings: { 'detail-customer': { source: 'row', field: 'name' } } } };
describe('isolated detail query input', () => {
  it('does not eagerly query parameterized views; binding is mandatory and isolated from page filters', () => {
    const page = fixture();
    let calls = 0;
    const stop = orchestrate(page, { async fetchData() { calls++; return { rows: [] }; } }).subscribe(() => {});
    expect(calls).toBe(0);
    const filters = new Map();
    const input = detailViewInput(page, action, { name: 'A' }, filters, new Map());
    expect(input.filters.get('detail-customer')).toMatchObject({ values: ['A'] });
    expect(filters.size).toBe(0);
    expect(input.page.sections[0].components[0].id).toBe('detail-table');
    expect(() => detailViewInput(page, action, {}, filters, new Map())).toThrow('缺失');
    stop();
  });
  it('projects a private currency after row bindings rather than the page default',()=>{const page=fixture();page.filters!.push({id:'currency',type:'dimension',dimension:'currency_code',selection:{mode:'single',required:true},options:[{label:'人民币',value:'RMB'},{label:'美元',value:'USD'}],default:['RMB']});const table=page.detailViews![0].components[0];if(table.type!=='table')throw Error();const column=table.props.columns[0];if(!('field' in column))throw Error();column.field={byFilter:{filterId:'currency',cases:{RMB:'rmb',USD:'usd'}}};page.detailViews![0].filters!.push('currency');const scopedAction:OpenDetailAction={on:'click',openDetail:{surface:'drawer',view:'trend',bindings:{'detail-customer':{source:'row',field:'name'},currency:{source:'row',field:'currency'}}}};const input=detailViewInput(page,scopedAction,{name:'A',currency:'USD'},new Map(),new Map());const selected=input.page.sections[0].components[0];if(selected.type!=='table')throw Error();const selectedColumn=selected.props.columns[0];if(!('field' in selectedColumn))throw Error();expect(selectedColumn.field).toBe('usd');expect(column.field).toHaveProperty('byFilter');});
  it('closing the detail stream aborts its request and late completion cannot publish', async () => {
    const input = detailViewInput(fixture(), action, { name: 'A' }, new Map(), new Map());
    let signal: AbortSignal | undefined;
    let finish: ((result: { rows: Array<{ period: string; value: number }> }) => void) | undefined;
    let ready = 0;
    const stop = orchestrate(input.page, { fetchData(_query, _context, abort) {
      signal = abort; return new Promise(resolve => { finish = resolve; });
    } }, createFilterState(input.filters)).subscribe(snapshots => {
      if (snapshots.get('detail')?.status === 'ready') ready++;
    });
    stop();
    expect(signal?.aborted).toBe(true);
    finish?.({ rows: [{ period: 'late', value: 999 }] });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(ready).toBe(0);
  });
});

describe('scopedFilterValues 边界行为', () => {
  it('缺少 binding 或筛选声明时抛出 详情参数不完整', () => {
    const page = fixture();
    expect(() => scopedFilterValues(page, ['detail-customer'], {}, { name: 'A' }, new Map(), new Map())).toThrow('详情参数不完整');
    expect(() => scopedFilterValues(page, ['missing-filter'], { 'missing-filter': { source: 'row', field: 'x' } }, { x: '1' }, new Map(), new Map())).toThrow('详情参数不完整');
  });

  it('从 param 解包标量时间点与时间区间', () => {
    const page = fixture();
    page.filters!.push(
      { id: 'tp', type: 'timePoint', granularity: 'month', disableFuture: false },
      { id: 'tr', type: 'timeRange', disableFuture: false },
    );
    const singlePoint = scopedFilterValues(
      page,
      ['tp', 'tr'],
      { tp: { source: 'param', id: 'pSingle' }, tr: { source: 'param', id: 'pRange' } },
      {},
      new Map(),
      new Map([
        ['pSingle', { start: '2026-03', end: '2026-03' }],
        ['pRange', { start: '2026-01', end: '2026-06' }],
      ]),
    );
    expect(singlePoint.get('tp')).toEqual({ type: 'timePoint', granularity: 'month', value: '2026-03' });
    expect(singlePoint.get('tr')).toEqual({ type: 'timeRange', from: '2026-01', to: '2026-06' });

    expect(() =>
      scopedFilterValues(
        page,
        ['tp'],
        { tp: { source: 'param', id: 'pRange' } },
        {},
        new Map(),
        new Map([['pRange', { start: '2026-01', end: '2026-06' }]]),
      ),
    ).toThrow('详情日期参数无效');
  });

  it('从 filter 按 part 读取时间区间、维度值/层级和标量值', () => {
    const page = fixture();
    page.filters!.push(
      { id: 'tp', type: 'timePoint', granularity: 'month', disableFuture: false },
      { id: 'tr', type: 'timeRange', disableFuture: false },
      { id: 'lvl', type: 'dimension', dimension: 'geo' },
      { id: 'tpCopy', type: 'timePoint', granularity: 'month', disableFuture: false },
    );
    const filters = new Map<string, any>([
      ['srcRange', { type: 'timeRange', from: '2026-01', to: '2026-03' }],
      ['srcDim', { type: 'dimension', dimension: 'geo', level: 'province', values: ['GD'] }],
      ['srcPoint', { type: 'timePoint', granularity: 'month', value: '2026-02' }],
    ]);
    const scoped = scopedFilterValues(
      page,
      ['tp', 'tr', 'lvl', 'detail-customer', 'tpCopy'],
      {
        tp: { source: 'filter', id: 'srcRange', part: 'from' },
        tr: { source: 'filter', id: 'srcRange' },
        lvl: { source: 'filter', id: 'srcDim', part: 'level' },
        'detail-customer': { source: 'filter', id: 'srcDim' },
        tpCopy: { source: 'filter', id: 'srcPoint' },
      },
      {},
      filters,
      new Map(),
    );
    expect(scoped.get('tp')).toEqual({ type: 'timePoint', granularity: 'month', value: '2026-01' });
    expect(scoped.get('tr')).toEqual({ type: 'timeRange', from: '2026-01', to: '2026-03' });
    expect(scoped.get('lvl')).toEqual({ type: 'dimension', dimension: 'geo', values: ['province'] });
    expect(scoped.get('detail-customer')).toEqual({ type: 'dimension', dimension: 'customer', values: ['GD'] });
    expect(scoped.get('tpCopy')).toEqual({ type: 'timePoint', granularity: 'month', value: '2026-02' });
  });

  it('拒绝合法性失败的维度、日期、时间范围及不支持的筛选类型', () => {
    const page = fixture();
    page.filters!.push(
      { id: 'dNum', type: 'dimension', dimension: 'code' },
      { id: 'dSingle', type: 'dimension', dimension: 'reg', selection: { mode: 'single' } },
      { id: 'tr', type: 'timeRange', disableFuture: false },
      { id: 'qSearch', type: 'search' },
    );
    const numOk = scopedFilterValues(
      page,
      ['dNum'],
      { dNum: { source: 'row', field: 'codes' } },
      { codes: [101, 202] } as never,
      new Map(),
      new Map(),
    );
    expect(numOk.get('dNum')).toEqual({ type: 'dimension', dimension: 'code', values: ['101', '202'] });

    expect(() =>
      scopedFilterValues(page, ['dNum'], { dNum: { source: 'row', field: 'codes' } }, { codes: [] }, new Map(), new Map()),
    ).toThrow('详情维度参数缺失');
    expect(() =>
      scopedFilterValues(page, ['dNum'], { dNum: { source: 'row', field: 'codes' } }, { codes: Number.NaN }, new Map(), new Map()),
    ).toThrow('详情维度参数缺失');
    expect(() =>
      scopedFilterValues(page, ['dSingle'], { dSingle: { source: 'row', field: 'regs' } }, { regs: ['CN', 'US'] } as never, new Map(), new Map()),
    ).toThrow('详情维度参数不符合选择规则');
    expect(() =>
      scopedFilterValues(page, ['tr'], { tr: { source: 'param', id: 'badRange' } }, {}, new Map(), new Map([['badRange', { start: '2026-06', end: '2026-01' }]])),
    ).toThrow('详情时间范围无效');
    expect(() =>
      scopedFilterValues(page, ['qSearch'], { qSearch: { source: 'row', field: 'kw' } }, { kw: 'abc' }, new Map(), new Map()),
    ).toThrow('详情参数类型不支持');
  });
});
