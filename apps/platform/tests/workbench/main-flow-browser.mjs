import { createServer } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { chromium, expect } from '../../../../packages/embed/node_modules/@playwright/test/index.mjs';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const repoRoot=resolve(appRoot,'../..');
const artifact=resolve(process.argv[2]);
const output=resolve(process.argv[3]);
const saved=JSON.parse(await readFile(artifact,'utf8'));
const pageId=saved.ref.pageId;
const resourceId=saved.ref.resourceId;
const header=saved.document.sections.flatMap(section=>section.components).find(component=>component.type==='reportHeader');
if(!header?.props?.title)throw new Error('Saved document has no report header');
const python=process.env.METRICCANVAS_AUTHORING_PYTHON || resolve(repoRoot,'metriccanvas-authoring/tool/.venv/bin/python');
const fixture=process.argv[4] ? resolve(process.argv[4]) : resolve(repoRoot,'metriccanvas-authoring/test-harness/fixtures/platform-main-flow.json');
const fixtureData=JSON.parse(await readFile(fixture,'utf8'));
const firstRegion=fixtureData.rows[0]['区域'];
const httpServer=resolve(repoRoot,'metriccanvas-authoring/test-harness/model-evals/main_flow_http.py');
await mkdir(output,{recursive:true});
const ready=resolve(output,'http-ready.json');
const httpLog=resolve(output,'browser-http.jsonl');
let child;
let vite;
let browser;
try {
child=spawn(python,[httpServer,'--fixture',fixture,'--log',httpLog,'--seed',artifact,'--ready',ready],{
  cwd:repoRoot,stdio:['ignore','pipe','pipe'],env:{...process.env,NO_PROXY:'127.0.0.1,localhost',no_proxy:'127.0.0.1,localhost'}
});
let childError='';child.stderr.on('data',chunk=>childError+=String(chunk));
const deadline = Date.now() + 5000;
while (!existsSync(ready) && Date.now() < deadline) await new Promise((resolve) => setImmediate(resolve));
if(!existsSync(ready))throw new Error(`Main-flow HTTP server did not start: ${childError}`);
const {baseUrl}=JSON.parse(await readFile(ready,'utf8'));
// Exercise the current standalone Vite/Svelte entry on loopback HTTP.
process.chdir(appRoot);
vite=await createServer({root:appRoot,configFile:false,plugins:[svelte()],
  resolve:{alias:{$lib:resolve(appRoot,'src/lib'),$pages:resolve(repoRoot,'pages'),$fixtures:resolve(repoRoot,'docs/examples')}},
  server:{host:'127.0.0.1',port:0,strictPort:false}});
await vite.listen();
const platformUrl=vite.resolvedUrls?.local?.[0];
if(!platformUrl)throw new Error('Platform Vite URL unavailable');
browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const errors=[];page.on('pageerror',error=>errors.push(error.message));
await page.addInitScript(({baseUrl})=>{window.__METRICCANVAS__={
  dqeEndpoint:`${baseUrl}/dsl/execute`,pageMetadataBaseUrl:baseUrl,
  authToken:'test-only',operatorId:'alice',workspaceId:'w'
};},{baseUrl});
const measurements=[];
  for(const width of [1440,640]){
    await page.setViewportSize({width,height:1000});
    await page.goto(`${platformUrl}?page=${encodeURIComponent(pageId)}&resource=${encodeURIComponent(resourceId)}`);
    await expect(page.getByText(header.props.title,{exact:true}).first()).toBeVisible();
    if (fixtureData.paginationExpectation) {await page.getByRole('button', { name: '预览当前页面', exact: true }).click();await page.getByRole('button', { name: '预览内容', exact: true }).click();await page.getByRole('option', { name: '已保存内容', exact: true }).click();}
    await expect(page.getByText(firstRegion,{exact:true}).first()).toBeVisible();
    if(pageId==='main-flow-complex-report'){
      await expect(page.getByText('通用',{exact:true}).first()).toBeVisible();
      await expect(page.getByText(/1,?200/).first()).toBeVisible();
    }else{
      await expect(page.getByText(fixtureData.rows[1]['区域'],{exact:true}).first()).toBeVisible();
      const displayValues = fixtureData.displayExpectations ?? fixtureData.rows.slice(0,2).map(row => String(row['Tokens请求量']));
      for(const value of displayValues) await expect(page.getByText(value,{exact:true}).first()).toBeVisible();
    }
    await expect(page.locator('.bar-chart canvas, .pie-chart canvas').first()).toBeVisible();
    if (fixtureData.paginationExpectation) {
      const expected = fixtureData.paginationExpectation;
      const pager = page.locator('.pager').first();
      await expect(pager).toBeVisible();
      await expect(pager.locator('.total')).toContainText(String(expected.totalCount));
      await pager.getByRole('button', { name: '下一页', exact: true }).click();
      await expect(page.getByText(fixtureData.rows[expected.pageSize]['区域'], { exact: true }).first()).toBeVisible();
      const lastPage = Math.ceil(expected.totalCount / expected.pageSize);
      await pager.getByRole('button', { name: String(lastPage), exact: true }).click();
      await expect(page.getByText(expected.lastCategory, { exact: true }).first()).toBeVisible();
      await expect(pager.getByRole('button', { name: '下一页', exact: true })).toBeDisabled();
      await page.screenshot({path:resolve(output, `last-page-${width}.png`), fullPage:true});
      await pager.getByRole('button', { name: '1', exact: true }).click();
      const chart = page.locator('.bar-chart .echart').first();
      await chart.scrollIntoViewIfNeeded();
      const bounds = await chart.boundingBox();
      if (!bounds) throw new Error('Chart viewport unavailable');
      const halfWindow = bounds.width * 0.8 * expected.pageSize / expected.totalCount / 2;
      await page.mouse.move(bounds.x + bounds.width * 0.1 + halfWindow, bounds.y + bounds.height - 9);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width + 100, bounds.y + bounds.height - 9, { steps: 20 });
      await page.mouse.up();
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({path:resolve(output, `chart-last-window-${width}.png`), fullPage:true});

    }

    const content=page.locator('.page-content').first();
    await expect(content).toBeVisible();
    await page.screenshot({path:resolve(output,`main-flow-${width}.png`),fullPage:true});
    const scroll=page.locator('.page-scroll').first();
    for(const section of saved.document.sections.filter(section=>section.title)){
      await page.getByRole('heading',{name:section.title,exact:true}).first().scrollIntoViewIfNeeded();
      await page.screenshot({path:resolve(output,`main-flow-${width}-${section.id}.png`),fullPage:true});
    }
    await scroll.evaluate(element=>{element.scrollTop=element.scrollHeight;});
    const lastSectionTitle=[...saved.document.sections].reverse().find(section=>section.title)?.title;
    if(lastSectionTitle)await expect(page.getByText(lastSectionTitle,{exact:true}).first()).toBeVisible();
    await page.screenshot({path:resolve(output,`main-flow-${width}-bottom.png`),fullPage:true});
    const geometry=await content.evaluate(element=>{
      const parent=element.getBoundingClientRect();
      return {left:parent.left,right:parent.right,scrollWidth:element.scrollWidth,clientWidth:element.clientWidth,
        cells:[...element.querySelectorAll('.section-grid > .cell')].map(cell=>{const rect=cell.getBoundingClientRect();return {left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,height:rect.height};})};
    });
    if(geometry.scrollWidth>geometry.clientWidth+1)throw new Error(`Page content overflows at ${width}px: ${JSON.stringify(geometry)}`);
    for(const cell of geometry.cells){if(cell.left<geometry.left-1||cell.right>geometry.right+1||cell.height<=0)throw new Error(`Invalid cell geometry at ${width}px`);}
    for(let i=0;i<geometry.cells.length;i++)for(let j=i+1;j<geometry.cells.length;j++){
      const a=geometry.cells[i],b=geometry.cells[j];
      if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)throw new Error(`Overlapping cells at ${width}px`);
    }
    measurements.push({width,geometry});
  }
  if(errors.length)throw new Error(`Browser page errors: ${errors.join('; ')}`);
  const exchanges=(await readFile(httpLog,'utf8')).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
  if(!exchanges.some(exchange=>exchange.path.endsWith('/dsl/execute')))throw new Error('Saved document did not execute DQE after reopen');
  const result={ok:true,pageId,baseUrl:'local-http-fixture',viewports:measurements.map(item=>item.width),
    dqeCalls:exchanges.filter(exchange=>exchange.path.endsWith('/dsl/execute')).length,measurements,errors};
  await writeFile(resolve(output,'browser-report.json'),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify({ok:true,viewports:result.viewports,dqeCalls:result.dqeCalls}));
} finally {
  if(browser)await browser.close();
  if(vite)await vite.close();
  if(child){
    child.kill('SIGTERM');
    const killTimer=setTimeout(()=>child.kill('SIGKILL'),2000);
    await new Promise(resolve=>child.once('exit',resolve));
    clearTimeout(killTimer);
  }
}
