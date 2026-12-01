import {test,expect} from '@playwright/test';
const endpoint='/rest/cdi/cdinl2databuilderservice/v1/dsl/execute';
test.beforeEach(async({page})=>{page.on('pageerror',error=>{throw error;});});
test('actual overview/list/detail pass explicit URL inputs and destination changes remain independent',async({page,context})=>{
 const bodies:any[]=[];page.on('request',r=>{if(r.url().includes(endpoint)&&r.method()==='POST')bodies.push(...r.postDataJSON().dsl_list);});
 await page.goto('/compat/ioc-header-navigation-source-demo');const link=page.getByRole('link',{name:'携带已应用条件进入清单',exact:false});await expect(link).toHaveAttribute('href',/origin=.*period=month/);await link.click();await expect(page).toHaveURL(/navigation-list-demo\?/);expect(new URL(page.url()).searchParams.getAll('regions')).toEqual(['north','south']);await expect(page.locator('[data-ioc-header]')).toContainText('概览入口A');
 const detail=page.getByRole('link',{name:'示例项目甲',exact:true});await expect(detail).toHaveAttribute('href',/project-id=P/);const sourceHref=page.url(),href=await detail.getAttribute('href');await detail.click();await expect(page.locator('[data-component="detail/bound-table"]')).toContainText('project_code=P&中文/001');expect(bodies.at(-1).filter.dims.find((d:any)=>d.dim_name==='sales_month').dim_value_list).toEqual(['2026-09']);
 const input=page.getByRole('combobox',{name:'详情单月',exact:true});await input.fill('2026-08');await input.press('Enter');await expect(page.locator('[data-component="detail/bound-table"]')).toContainText('sales_month=2026-08');expect(new URL(sourceHref).searchParams.get('period')).toBe('month:2026-09');await page.reload();await expect(page.locator('[data-component="detail/bound-table"]')).toContainText('sales_month=2026-08');
 const second=await context.newPage();await second.goto(new URL(href!,sourceHref).href);await expect(second.locator('[data-component="detail/bound-table"]')).toContainText('sales_month=2026-09');await second.close();await page.getByRole('link',{name:'使用默认条件重新打开清单',exact:false}).click();await expect(page.getByRole('link',{name:'示例项目甲',exact:true})).toHaveAttribute('href',/month=2026-09/);
});
test('quarter does not truncate to detail month and empty row cannot fall back to a stale href key',async({page})=>{
 await page.goto('/compat/ioc-header-navigation-list-demo?origin=直接入口');await expect(page.getByRole('link',{name:'示例项目甲',exact:true})).toHaveAttribute('href',/month=2026-09/);await page.locator('[data-filter-id="period"]').getByRole('button',{name:'季',exact:true}).click();await page.locator('a.link-cell').filter({hasText:'示例项目甲'}).click();await expect(page.locator('[data-navigation-error]')).toContainText('不能隐式截成详情单月');expect(page.url()).toContain('navigation-list-demo');await page.locator('[data-filter-id="period"]').getByRole('button',{name:'月',exact:true}).click();await page.locator('a.link-cell').filter({hasText:'缺少项目编码'}).click();await expect(page.locator('[data-navigation-error]')).toContainText('project-id');expect(page.url()).toContain('navigation-list-demo');
});
test('missing target capability stays non-navigable',async({page})=>{
 await page.goto('/compat/ioc-header-navigation-source-demo');await page.getByRole('link',{name:'目标能力缺失示例',exact:false}).press('Enter');await expect(page.locator('[data-navigation-error]')).toContainText('目标输入契约');expect(page.url()).toContain('navigation-source-demo');
});
for(const search of ['project-id=P&project-name=X&origin=直接&month=bad','project-id=P&project-name=X&origin=直接&month=2026-09&currency=BAD'])test(`destination invalid input stops query ${search}`,async({page})=>{let calls=0;page.on('request',r=>{if(r.url().includes(endpoint))calls++;});await page.goto('/compat/ioc-header-navigation-detail-demo?'+search);await expect(page.getByText(/页面输入不完整或无效|页面元数据校验失败|页面校验失败|页面文档校验失败|页面文档无效|页面文档未通过校验/)).toBeVisible();expect(calls).toBe(0);});

test('missing destination parameter keeps the page and empty table without querying',async({page})=>{
 let calls=0;page.on('request',request=>{if(request.url().includes(endpoint))calls++;});
 await page.goto('/compat/ioc-header-navigation-detail-demo?project-name=X&origin=直接&month=2026-09');
 await expect(page.locator('[data-component="detail/bound-table"]')).toContainText('暂无数据');
 await expect(page.locator('.error-page')).toHaveCount(0);
 expect(calls).toBe(0);
});
