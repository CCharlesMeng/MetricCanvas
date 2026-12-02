import {test, expect, type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';

test.use({acceptDownloads:true});

async function settleCharts(charts: ReturnType<Page['locator']>) {
  let previous=Buffer.alloc(0);
  await expect.poll(async()=>{
    const items=await charts.all();
    const current=Buffer.concat(await Promise.all(items.map(chart=>chart.screenshot())));
    const stable=current.equals(previous);previous=current;return stable;
  },{intervals:[250,500],timeout:10000}).toBe(true);
}

const REPORT_MONTHLY_METRICS=new Set(['营业收入','订单数','毛利率','完成率','毛利率变化','完成率变化']);
const REPORT_MONTHLY_DIMS=new Set(['月份','区域']);

test('完整月报的月份联动、响应布局与当前月份 PDF',async({page},info)=>{
  test.setTimeout(150000);
  const errors:string[]=[],requests:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{
    if(!request.url().includes('/dsl/execute'))return;
    const items=(request.postDataJSON()?.dsl_list??[]) as Array<{output_metrics?:string[];output_dims?:string[]}>;
    if(items.some(item=>item.output_metrics?.some(m=>REPORT_MONTHLY_METRICS.has(m))||item.output_dims?.some(d=>REPORT_MONTHLY_DIMS.has(d)))){
      requests.push(request.url());
    }
  });
  await page.goto('/pages/report-filters-and-queries#cover');
  const cover=page.locator('[data-section-id="cover"]');
  const cards=page.locator('[data-section-id="rmc-overview"] .metric-card');
  const table=page.locator('[data-component="regional-detail/regional-table"]');
  const charts=page.locator('[data-section-id="performance"] .echart');
  await expect(cover.getByRole('heading',{name:'2026-10 经营分析月报',exact:true})).toBeVisible();
  await expect(page.locator('[data-ioc-header]')).toHaveCount(0);
  await expect(cards).toHaveCount(4);
  for(const [index,value] of ['1,186','4,380','22.1%','95.6%'].entries())await expect(cards.nth(index)).toContainText(value);
  await expect(table.locator('tbody tr')).toHaveCount(4);
  await expect(charts.locator('canvas')).toHaveCount(2);
  await settleCharts(charts);
  const trend=await charts.first().screenshot({animations:'disabled'});

  const month=cover.getByRole('combobox',{name:'报告月份'});
  await month.fill('2026-09');await month.press('Enter');
  await expect(cover.getByRole('heading',{name:'2026-09 经营分析月报',exact:true})).toBeVisible();
  for(const [index,value] of ['1,144.6','4,272','21.9%','94.2%'].entries())await expect(cards.nth(index)).toContainText(value);
  await expect(table.locator('tbody tr').first()).toContainText('370.6');
  await expect(table.locator('tbody tr').last()).toContainText('204.6');
  await settleCharts(charts);
  expect(Buffer.compare(await charts.first().screenshot({animations:'disabled'}),trend)).not.toBe(0);
  await page.reload();
  await expect(cover.getByRole('heading',{name:'2026-09 经营分析月报',exact:true})).toBeVisible();
  await expect(cards.first()).toContainText('1,144.6');

  for(const width of [1440,1024,390]){
    await page.setViewportSize({width,height:1100});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await settleCharts(charts);
    await page.screenshot({path:info.outputPath(`report-${width}.png`),fullPage:true,animations:'disabled'});
  }
  await page.setViewportSize({width:1440,height:1100});
  const downloaded=page.waitForEvent('download',{timeout:90000});
  await cover.getByRole('button',{name:'下载 PDF',exact:true}).click();
  const download=await downloaded,pdf=info.outputPath('report.pdf');
  await download.saveAs(pdf);
  expect(readFileSync(pdf).subarray(0,5).toString()).toBe('%PDF-');
  expect(download.suggestedFilename()).toBe('2026-09 经营分析月报.pdf');
  expect(errors).toEqual([]);expect(requests).toEqual([]);
});
