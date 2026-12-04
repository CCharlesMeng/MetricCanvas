import {iocHeaderDeclaration} from '@metriccanvas/page/internal';
import { parsePage } from '@metriccanvas/page';
import { expect, it } from 'vitest';
import fixture from '../../../../packages/page/fixtures/contract-valid/report-date-filters-page.json';
import dashboardFixture from '../../../../packages/page/fixtures/compat/dashboard-period-filter.json';
import { createCanvasAuthoringDraft } from '../../src/lib/workbench/editing/document-edit';
import { editReportDate } from '../../src/lib/workbench/editing/report-date-edit';
function draft() { const result=createCanvasAuthoringDraft(fixture);if(!result.ok)throw Error(result.message);return result.draft; }
const locator={sectionId:'header',componentId:'page-header'};
it('updates date bindings and placement atomically, then removes all owned references',()=>{
  const before=draft();const original=structuredClone(before);
  const edited=editReportDate(before,locator,{filterId:'period-filter',declaration:{id:'period-filter',type:'timePoint',granularity:'month',required:true,default:'2026-04'},bindings:[{dataSourceId:'sales',binding:{target:'time',window:{kind:'yearToDate'}}}]});
  expect(before).toEqual(original);if(!edited.ok)throw Error(edited.message);expect(edited.ok).toBe(true);
  expect(edited.draft.pageDocument.filters).toMatchObject([{type:'timePoint',default:'2026-04'}]);
  const removed=editReportDate(edited.draft,locator,{filterId:'period-filter',remove:true});
  expect(removed.ok).toBe(true);if(!removed.ok)throw Error(removed.message);
  expect(JSON.stringify(removed.draft.pageDocument)).not.toContain('period-filter');
});
it('invalid range configuration preserves the entire canvas draft',()=>{
  const before=draft();const original=structuredClone(before);
  const result=editReportDate(before,locator,{filterId:'period-filter',declaration:{id:'period-filter',type:'timeRange',precision:'month',required:true,default:{from:'2026-09',to:'2026-04'}},bindings:[{dataSourceId:'sales',binding:{target:'time'}}]});
  expect(result.ok).toBe(false);expect(before).toEqual(original);
});
it('Dashboard page-level period editing does not need a report header and preserves query aggregation',()=>{
  const result=createCanvasAuthoringDraft(dashboardFixture);if(!result.ok)throw Error(result.message);
  const edit=editReportDate(result.draft,null,{filterId:'period-filter',declaration:{id:'period-filter',type:'timeRange',display:'period',precision:'date',required:true,default:{mode:'quarter',value:'2026-Q4'}},bindings:[{dataSourceId:'sales',binding:{target:'time'}}]});
  expect(edit.ok).toBe(true);if(!edit.ok)throw Error(edit.message);
  const parsed=parsePage(edit.draft.pageDocument);if(!parsed.ok)throw Error('invalid');const page=parsed.page;
  expect(page.filters?.[0]).toMatchObject({display:'period',default:{mode:'quarter',value:'2026-Q4'}});
  const sales=page.dataSources.sales.source;if(sales.type!=='query')throw Error('query');
  expect(sales.query.body!.dsl_list[0].filter).toMatchObject({time:{period:'day',is_aggregate:false}});
  expect(page.iocHeader?.filterIds).toEqual(['period-filter']);
  expect(page.sections.some(s=>s.components.some(c=>c.type==='reportHeader'))).toBe(false);
  const removed=editReportDate(edit.draft,null,{filterId:'period-filter',remove:true});expect(removed.ok).toBe(true);
  if(removed.ok)expect(removed.draft.pageDocument.iocHeader).not.toHaveProperty('filterIds');
});

it('component IOC date ownership is edited and removed at props without adding a root declaration',()=>{
  const document=structuredClone(dashboardFixture) as any;
  const props=document.iocHeader;delete document.iocHeader;delete document.dashboardToolbar;
  document.schemaVersion='6.81';document.sections[0].components.unshift({id:'component-header',type:'iocHeader',layout:{span:12},props});
  const before=createCanvasAuthoringDraft(document);if(!before.ok)throw Error(before.message);
  const edited=editReportDate(before.draft,null,{filterId:'period-filter',declaration:{id:'period-filter',type:'timeRange',display:'period',precision:'date',required:true,default:{mode:'quarter',value:'2026-Q4'}},bindings:[{dataSourceId:'sales',binding:{target:'time'}}]});
  if(!edited.ok)throw Error(edited.message);
  const parsed=parsePage(edited.draft.pageDocument);if(!parsed.ok)throw Error('invalid');
  expect(iocHeaderDeclaration(parsed.page)?.filterIds).toEqual(['period-filter']);
  expect(edited.draft.pageDocument.iocHeader).toBeUndefined();
  const removed=editReportDate(edited.draft,null,{filterId:'period-filter',remove:true});if(!removed.ok)throw Error(removed.message);
  expect((removed.draft.pageDocument.sections as Array<{components:unknown[]}>)[0].components[0]).toMatchObject({type:'iocHeader',props:expect.not.objectContaining({filterIds:expect.anything()})});
});
