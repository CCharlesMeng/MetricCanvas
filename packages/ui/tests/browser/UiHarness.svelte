<script lang="ts">
  import {
    Alert,
    Button,
    Checkbox,
    Collapse,
    CollapseItem,
    Drawer,
    Input,
    Textarea,
    Select,
    Switch,
    Tabs,
    Tag,
    Empty,
    Grid,
    Pagination,
    Dropdown,
    Dialog,
    DatePicker,
    type CollapseValue,
    type DateRangeValue,
    type GridSort,
  } from '../../src';
  let text = $state('');
  let note = $state('');
  let choice = $state('a');
  let tab = $state('a');
  let page = $state(1);
  let sorted = $state<GridSort>();
  let dialog = $state(false);
  let saved = $state('');
  let action = $state('');
  let disabled = $state(false);
  let date = $state<DateRangeValue | null>(null);
  let mode = $state('date');
  let checked = $state(false);
  let switched = $state(false);
  let collapseValue = $state<CollapseValue>(['sec-a']);
  let drawer = $state(false);
  let alertClosed = $state(false);
  const boundary = new URLSearchParams(location.search).get('boundary');
  const options = [
    { value: 'a', label: '选项一' },
    { value: 'b', label: '选项二' },
    { value: 'c', label: '禁用选项', disabled: true },
  ];
  function boundaryRows(): Array<{ id: string; name: string }> {
    if (boundary === 'empty') {
      return [];
    }
    return [
      { id: 'one', name: boundary === 'long' ? '长页面名称与说明'.repeat(40) : '第一行' },
      { id: 'two', name: '第二行' },
    ];
  }
  const rows = boundaryRows();

  const datePrecision = $derived.by((): 'year' | 'quarter' | 'month' | 'date' => {
    if (mode === 'year' || mode === 'quarter') {
      return mode;
    }
    return mode.startsWith('month') ? 'month' : 'date';
  });
  let settings = $state(false);
  let confirmation = $state(false);
  let nextStep: HTMLButtonElement;

  function closeSettings(): void {
    settings = false;
  }

  function cancelConfirmation(): void {
    confirmation = false;
  }

  function redirectFocus(event: MouseEvent): void {
    if (event.currentTarget instanceof Element) {
      event.currentTarget.closest('dialog')?.close();
    }
    nextStep.focus();
    closeSettings();
  }
</script>
<main>
 <h1>MetricCanvas UI</h1><label><input type="checkbox" bind:checked={disabled}/>禁用控件</label>
  <section aria-label="表单">
    <Input
      value={text}
      oninput={(value): string => text = value}
      label="标题"
      {disabled}
    /><Textarea
      value={note}
      oninput={(value): string => note = value}
      label="说明"
      {disabled}
    /><Button
      variant="primary"
      {disabled}
      onclick={(): string => saved = `${text}:${note}`}
    >保存输入</Button><output aria-label="保存结果">{saved}</output><Select
      value={choice}
      {options}
      onchange={(value): string => choice = value}
      label="选择"
      {disabled}
    />
  </section>
 <Tabs {options} value={tab} onchange={(value): string => tab = value}/><p data-choice>{choice}:{tab}</p><Tag type="success">已确认</Tag><Empty/>
  <Grid
    {rows}
    columns={[{key:'name', label:'名称', sortable:true}, {key:'action', label:'操作'}]}
    rowKey={(row): string => row.id}
    sort={sorted}
    onsort={(sort): GridSort => sorted = sort}
  >
    {#snippet cell(row,column)}
      {#if column.key === 'name'}{row.name}
      {:else}
        <Button onclick={(): string => action = row.id}>打开</Button>
      {/if}
    {/snippet}
  </Grid><output aria-label="排序结果">{JSON.stringify(sorted)}</output>
 <Pagination {page} total={100} pageSize={20} onchange={(value): number => page = value}/><output aria-label="当前页">{page}</output>
  <Dropdown
    {options}
    onselect={(value): string => action = value}
  /><output aria-label="菜单结果">{action}</output><Button onclick={(): boolean => dialog = true}>打开对话框</Button><Dialog
    open={dialog}
    title="确认操作"
    onclose={(): boolean => dialog = false}
  >
    <Input label="对话框输入"/>
    {#snippet footer()}
      <Button onclick={(): boolean => dialog = false}>确认</Button>
    {/snippet}
  </Dialog>
  <label>日期形态<select bind:value={mode}>
      <option value="year">年份</option>
      <option value="quarter">季度</option>
      <option value="date">日期</option>
      <option value="month">月份</option>
      <option value="daterange">日期范围</option>
      <option value="monthrange">月份范围</option>
    </select></label><div data-date>
    <DatePicker
      label="日期选择"
      precision={datePrecision}
      range={mode.endsWith('range')}
      value={date}
      onchange={(value): DateRangeValue | null => date = value}
      {disabled}
    />
  </div><output aria-label="日期结果">{JSON.stringify(date)}</output>
 <section aria-label="扩展原语">
  <Alert type="warning" closable testId="harness-alert" description="告警内容" onclose={(): boolean => alertClosed = true}/>
  <output aria-label="告警关闭">{String(alertClosed)}</output>
  <Checkbox value={checked} label="勾选复选" {disabled} data-checkbox-tag="demo" onchange={(value): boolean => checked = value}/>
  <output aria-label="复选结果">{String(checked)}</output>
  <Switch value={switched} label="启用开关" {disabled} onchange={(value): boolean => switched = value}/>
  <output aria-label="开关结果">{String(switched)}</output>
  <Collapse bind:value={collapseValue}>
   <CollapseItem name="sec-a" title="面板一">面板一正文</CollapseItem>
   <CollapseItem name="sec-b" title="面板二">面板二正文</CollapseItem>
  </Collapse>
  <Button onclick={(): boolean => drawer = true}>打开抽屉</Button>
  <Drawer open={drawer} title="抽屉标题" onclose={(): boolean => drawer = false}><p>抽屉正文</p></Drawer>
 </section>
 <section aria-label="对话框焦点">
  <Button onclick={(): void => { settings = true; }}>打开设置</Button>
  <button type="button" bind:this={nextStep}>后续操作</button>
  {#if settings}
   <Dialog open title="设置" onclose={closeSettings}>
    <Button onclick={(): void => { confirmation = true; }}>二次确认</Button>
    <Button onclick={closeSettings}>关闭设置</Button>
    <Button onclick={redirectFocus}>转到后续操作</Button>
    {#if confirmation}
     <Dialog open title="二次确认" onclose={cancelConfirmation}>
      <Button onclick={cancelConfirmation}>取消</Button>
     </Dialog>
    {/if}
   </Dialog>
  {/if}
 </section>
</main>
<style>main{padding:24px;max-width:1000px;margin:auto}section{display:grid;gap:16px;max-width:480px}main>:global(*){margin-bottom:16px}h1{font:600 20px Arial}main{font:14px Arial}@media(max-width:600px){main{padding:16px}}</style>
