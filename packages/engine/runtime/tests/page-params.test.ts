import { describe, expect, it } from 'vitest';
import { resolvePageParams, pageParamSearch, parseFilterSearch } from '../src';
const declarations = [{id:'code',type:'string',required:true},{id:'count',type:'number',required:false},{id:'flag',type:'boolean',required:false}] as const;
describe('普通页面参数', () => {
  it('按声明解析数值布尔，特殊字符只解码一次', () => {
    const values = new Map<string,string|number|boolean>([['code','A&?/% +中文'],['count',0],['flag',false]]);
    expect(resolvePageParams(pageParamSearch(values), declarations).values).toEqual(values);
  });
  it('缺值由接收方处理；声明默认值继续有效', () => {
    expect(resolvePageParams('',declarations).missing).toEqual(['code']);
    expect(resolvePageParams('',[{id:'code',type:'string',required:true,default:'demo'}]).values.get('code')).toBe('demo');
    expect(resolvePageParams('count=NaN&flag=yes&code=',declarations).values.size).toBe(0);
  });
  it('p: 不再是编码前缀，普通字符串保持原义', () => {
    expect(resolvePageParams('code=p%3AABC',declarations).values.get('code')).toBe('p:ABC');
    expect(resolvePageParams('code=first&code=second',declarations).values.get('code')).toBe('first');
  });
  it('筛选只消费自身声明，与页面参数隔离', () => {
    expect(parseFilterSearch('code=A001&region=SH',[{id:'region',type:'dimension',dimension:'region'}])).toEqual(new Map([['region',{type:'dimension',dimension:'region',values:['SH']}]]));
  });
});

describe('resolvePageParams 边界行为', () => {
  it('分组路径参数保留已有 value、覆盖合法 URL 且拒绝非法/重复标量', () => {
    const grouped = [
      { id: 'dim', type: 'dimension' as const, multiple: true, required: true, path: '/params/query/dimensions/0', value: ['CN'] },
      { id: 'period', type: 'timeRange' as const, required: true, granularity: 'month' as const, path: '/params/query/times/0', value: { start: '2026-01', end: '2026-03' } },
      { id: 'num', type: 'number' as const, required: false, path: '/params/display/0', value: 10 },
      { id: 'opt', type: 'string' as const, required: false, path: '/params/display/1' },
      { id: 'req', type: 'string' as const, required: true, path: '/params/display/2' },
    ];
    const base = resolvePageParams('', grouped);
    expect(base.values.get('dim')).toEqual(['CN']);
    expect(base.values.get('period')).toEqual({ start: '2026-01', end: '2026-03' });
    expect(base.values.get('num')).toBe(10);
    expect(base.missing).toEqual(['req']);

    const overridden = resolvePageParams('dim=US&dim=EU&period=2026-04..2026-06&num=25&opt=ok&req=v', grouped);
    expect(overridden.missing).toEqual([]);
    expect(overridden.values.get('dim')).toEqual(['US', 'EU']);
    expect(overridden.values.get('period')).toEqual({ start: '2026-04', end: '2026-06' });
    expect(overridden.values.get('num')).toBe(25);

    const invalid = resolvePageParams('period=2026-01..2026-02..2026-03&num=1&num=2&req=', grouped);
    expect(invalid.missing).toEqual(['period', 'num', 'req']);
    expect(resolvePageParams('dim=CN&period=2026-05&num=NaN&req=v', grouped).missing).toEqual(['num']);
  });

  it('无路径的固定值与 timeRange 参数不可被 URL 覆盖且返回克隆值', () => {
    const fixedObj = { start: '2026-01', end: '2026-06' };
    const decls = [
      { id: 'fixedRange', type: 'timeRange' as const, required: true, granularity: 'month' as const, value: fixedObj },
      { id: 'optRange', type: 'timeRange' as const, required: false, granularity: 'month' as const },
      { id: 'reqRange', type: 'timeRange' as const, required: true, granularity: 'month' as const },
      { id: 'badFixed', type: 'number' as const, required: false, value: 'not-num' as unknown as number },
    ];
    const resolved = resolvePageParams('fixedRange=2026-09..2026-10', decls);
    expect(resolved.missing).toEqual(['reqRange', 'badFixed']);
    const got = resolved.values.get('fixedRange') as { start: string; end: string };
    expect(got).toEqual(fixedObj);
    got.start = '2099-01';
    expect(fixedObj.start).toBe('2026-01');
  });

  it('time 参数拒绝重复键与非法输入且不回退默认值', () => {
    const timeDecls = [
      { id: 'm1', type: 'time' as const, required: false, granularity: 'month' as const, default: '2026-01' },
      { id: 'm2', type: 'time' as const, required: false, granularity: 'month' as const },
      { id: 'm3', type: 'time' as const, required: true, granularity: 'month' as const },
    ];
    const defaults = resolvePageParams('', timeDecls);
    expect(defaults.values.get('m1')).toBe('2026-01');
    expect(defaults.missing).toEqual(['m3']);

    const overridden = resolvePageParams('m1=2026-02&m3=2026-03', timeDecls);
    expect(overridden.values.get('m1')).toBe('2026-02');
    expect(overridden.missing).toEqual([]);

    expect(resolvePageParams('m1=2026-02&m1=2026-03&m3=bad', timeDecls).missing).toEqual(['m1', 'm3']);
    expect(resolvePageParams('m1=bad&m3=2026-03', timeDecls).missing).toEqual(['m1']);
  });

  it('strict 与非 strict 模式对维度多值及非法标量的处理区分明确', () => {
    const decls = [
      { id: 'tags', type: 'dimension' as const, multiple: true, required: true },
      { id: 'one', type: 'dimension' as const, multiple: false, required: false, default: ['A'] },
      { id: 'optNum', type: 'number' as const, required: false, default: 5 },
    ];
    const ok = resolvePageParams('tags=x&tags=y&one=B&optNum=9', decls, { strict: true });
    expect(ok.missing).toEqual([]);
    expect(ok.values.get('tags')).toEqual(['x', 'y']);
    expect(ok.values.get('one')).toBe('B');

    const nonStrict = resolvePageParams('tags=x&one=A&one=B&optNum=NaN', decls);
    expect(nonStrict.missing).toEqual([]);
    expect(nonStrict.values.get('one')).toEqual(['A']);
    expect(nonStrict.values.get('optNum')).toBe(5);

    const strict = resolvePageParams('tags=x&one=A&one=B&optNum=NaN', decls, { strict: true });
    expect(strict.missing).toEqual(['one', 'optNum']);
    expect(resolvePageParams('', decls).missing).toEqual(['tags']);
  });
});
