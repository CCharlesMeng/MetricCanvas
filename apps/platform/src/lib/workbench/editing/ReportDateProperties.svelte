<script lang="ts">
  import { untrack } from 'svelte';
  import PrimaryAction from '../../PrimaryAction.svelte';
  import ToolAction from '../../ToolAction.svelte';
  import { Input, Select, DatePicker } from '@metriccanvas/ui';
  import { dateBindingsForFilter } from './report-date-bindings';
  import {
    periodPolicyChoice,
    policyFromChoice,
    preservePeriodBinding,
    periodPolicyOptions,
    periodPolicyPreview,
    type PeriodPolicyChoice,
  } from './period-policy-edit';
  import type { DataSource, QueryPeriod, DqeFilterBinding, TimeWindow } from '../../page-bridge';
  import type { CanvasAuthoringDraft, ComponentLocator } from './document-edit';
  import { dateBindingChoices, type ReportDateEdit } from './report-date-edit';
  let {
    draft,
    locator,
    busy = false,
    onEdit,
  }: {
    draft: CanvasAuthoringDraft;
    locator: ComponentLocator | null;
    busy?: boolean;
    onEdit: (edit: ReportDateEdit) => void;
  } = $props();
  const dashboard = $derived(draft.pageDocument.layout === 'dashboard');
  let periodMode = $state<'year' | 'quarter' | 'month' | 'last12Months'>('month');
  let periodPrecision = $state<'month' | 'date'>('date');
  let filterId = $state(
    untrack((): string =>
      draft.pageDocument.layout === 'dashboard' ? 'statistics-period' : 'report-period-filter',
    ),
  );
  let label = $state(
    untrack((): string => (draft.pageDocument.layout === 'dashboard' ? '统计期间' : '报告期间')),
  );
  let form = $state(
    untrack((): string => (draft.pageDocument.layout === 'dashboard' ? 'period' : 'monthRange')),
  );
  let from = $state('');
  let to = $state('');
  let initialParam = $state('');
  let windowKind = $state<'period' | 'yearToDate' | 'lastN'>('period');
  let n = $state(12);
  let loadedBindings: Record<string, DqeFilterBinding> = {};
  let policies = $state<Record<string, PeriodPolicyChoice>>({});
  let policyChanged = $state<Record<string, boolean>>({});
  let supported = $state<Record<string, QueryPeriod[]>>({});
  const previewNow = new Date();
  let windowChanged = $state(false);
  let formatChanged = $state(false);
  let selected = $state<string[]>([]);
  let valueFormat = $state<'iso' | 'compact'>('iso');
  let dirty = $state(false);
  const pageParams = $derived.by((): Array<{ value: string; label: string }> => {
    const raw = (draft.pageDocument as Record<string, unknown>).params;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return [] as Array<{ value: string; label: string }>;
    }
    return Object.entries(raw as Record<string, Record<string, unknown>>).map(
      ([id, def]): { value: string; label: string } => ({
        value: id,
        label: typeof def?.label === 'string' && def.label ? `${def.label}（${id}）` : id,
      }),
    );
  });
  const granularity = $derived.by((): 'date' | 'month' => {
    if (form === 'period') {
      return periodPrecision;
    }
    if (form.startsWith('month')) {
      return 'month' as const;
    }
    return 'date' as const;
  });
  const range = $derived(form === 'period' || form.endsWith('Range'));
  const window = $derived.by((): TimeWindow => {
    if (windowKind === 'period') {
      return {
        kind: 'period' as const,
        unit: granularity === 'month' ? ('month' as const) : ('day' as const),
      };
    }
    if (windowKind === 'lastN') {
      return {
        kind: 'lastN' as const,
        unit: granularity === 'month' ? ('month' as const) : ('day' as const),
        n,
      };
    }
    return { kind: 'yearToDate' as const };
  });
  const choices = $derived(dateBindingChoices(draft, granularity, range, window, form === 'period'));
  const incompletePeriod = $derived(
    form === 'period' &&
      choices.some(
        (choice): boolean => selected.includes(choice.id) && periodChoiceIncomplete(choice),
      ),
  );
  function periodChoiceIncomplete(choice: (typeof choices)[number]): boolean {
    const current = policies[choice.id] ?? periodPolicyChoice(choice.binding, false);
    return !current || (current === 'selection' && !supported[choice.id]?.length);
  }
  const filters = $derived((draft.pageDocument.filters ?? []) as Array<Record<string, unknown>>);
  function loadPeriodFilter(f: Record<string, unknown>): void {
    const def = (f.default && typeof f.default === 'object' ? f.default : undefined) as
      | Record<string, unknown>
      | undefined;
    form = 'period';
    periodMode = (def?.mode ?? f.initialMode ?? 'month') as typeof periodMode;
    periodPrecision = (f.precision ?? 'date') as typeof periodPrecision;
    from = String(def?.value ?? '');
    to = '';
    initialParam = String(f.initialParam ?? '');
  }
  function loadStandardFilter(f: Record<string, unknown>): void {
    const isPoint = f.type === 'timePoint';
    const def = (f.default && typeof f.default === 'object' ? f.default : undefined) as
      | Record<string, unknown>
      | undefined;
    form = `${isPoint ? String(f.granularity) : String(f.precision ?? 'date')}${f.type === 'timeRange' ? 'Range' : ''}`;
    from = isPoint ? String(f.default ?? '') : String(def?.from ?? '');
    to = String(def?.to ?? '');
    initialParam = String(f.initialParam ?? '');
  }
  function load(id: string): void {
    windowChanged = false;
    formatChanged = false;
    dirty = false;
    loadedBindings = {};
    selected = [];
    policies = {};
    supported = {};
    policyChanged = {};
    filterId = id || (dashboard ? 'statistics-period' : 'report-period-filter');
    const f = filters.find((item): boolean => item.id === id);
    if (!f) {
      label = dashboard ? '统计期间' : '报告期间';
      form = dashboard ? 'period' : 'monthRange';
      from = '';
      to = '';
      initialParam = '';
      return;
    }
    label = String(f.label ?? '报告期间');
    if (f.display === 'period') {
      loadPeriodFilter(f);
    } else {
      loadStandardFilter(f);
    }
    loadBindings(id);
  }
  function loadBindings(id: string): void {
    const sources = draft.pageDocument.dataSources as Record<string, DataSource>;
    for (const { key, binding, mixed } of dateBindingsForFilter(sources, id)) {
      if (binding.target === 'time' && binding.window) {
        if (
          binding.window.kind === 'period' ||
          binding.window.kind === 'lastN' ||
          binding.window.kind === 'yearToDate'
        ) {
          windowKind = binding.window.kind;
        }
        n = 'n' in binding.window ? binding.window.n : 12;
      }
      if (binding.valueFormat && binding.valueFormat !== 'datetime') {
        valueFormat = binding.valueFormat;
      }
      loadedBindings[key] = binding;
      selected.push(key);
      policies[key] = mixed ? 'preserve' : periodPolicyChoice(binding, true);
      supported[key] =
        binding.target === 'time' && binding.periodPolicy?.kind === 'selection'
          ? binding.periodPolicy.supportedPeriods
          : [];
    }
  }
  function save(): void {
    const baseDeclaration =
      form === 'period'
        ? {
            id: filterId,
            label,
            required: true,
            type: 'timeRange' as const,
            display: 'period' as const,
            precision: periodPrecision,
            ...(initialParam
              ? {
                  initialParam,
                  initialMode: periodMode === 'last12Months' ? ('month' as const) : periodMode,
                }
              : {
                  default:
                    periodMode === 'last12Months'
                      ? { mode: periodMode }
                      : { mode: periodMode, ...(from ? { value: from } : {}) },
                }),
          }
        : {
            id: filterId,
            label,
            required: true,
            ...(range
              ? {
                  type: 'timeRange' as const,
                  precision: granularity,
                  ...(initialParam ? { initialParam } : { default: { from, to } }),
                }
              : {
                  type: 'timePoint' as const,
                  granularity,
                  ...(initialParam ? { initialParam } : { default: from }),
                }),
          };
    const previous = filters.find((filter): boolean => filter.id === filterId);
    const declaration =
      previous?.display === 'period' && form === 'period'
        ? { ...previous, ...baseDeclaration }
        : baseDeclaration;
    if (form === 'period' && !initialParam) {
      delete (declaration as Record<string, unknown>).initialParam;
      delete (declaration as Record<string, unknown>).initialMode;
    }
    const bindings = choices
      .filter((c): boolean => selected.includes(c.id))
      .map((c): NonNullable<ReportDateEdit['bindings']>[number] => {
        const original = loadedBindings[c.id];
        if (form === 'period') {
          const choice = policies[c.id] ?? periodPolicyChoice(c.binding, false);
          const policy = policyFromChoice(choice, supported[c.id] ?? []);
          return {
            dataSourceId: c.dataSourceId,
            binding: policy
              ? { target: 'time' as const, periodPolicy: policy }
              : (original ?? c.binding),
            preserve: preservePeriodBinding(choice, !!original, !!policyChanged[c.id]),
          };
        }
        const binding =
          original?.target === c.binding.target &&
          !(original.target === 'time' && range && original.window)
            ? original
            : c.binding;
        if (binding.target === 'timePoint') {
          return {
            dataSourceId: c.dataSourceId,
            binding: { ...binding, ...(formatChanged ? { valueFormat } : {}) },
          };
        }
        return { dataSourceId: c.dataSourceId, binding: windowChanged ? c.binding : binding };
      });
    dirty = false;
    onEdit({ filterId, declaration, bindings });
  }
</script>
<section class="date-properties" aria-label={dashboard ? 'Dashboard 日期筛选配置' : '报告日期筛选配置'}>
  <div class="section-head">
    <h5>{dashboard ? '看板日期筛选' : '报告日期筛选'}</h5>
    {#if dirty}<span class="pending-badge">未应用</span>{/if}
  </div>
  <div class="field">
    <span>选择配置项</span>
    <Select
      label="编辑已有筛选"
      disabled={busy}
      value={filters.some((f): boolean => f.id === filterId) ? filterId : ''}
      options={[
        { value: '', label: '新增日期筛选' },
        ...filters
          .filter((f): boolean => ['timePoint', 'timeRange'].includes(String(f.type)))
          .map((f): { value: string; label: string } => ({ value: String(f.id), label: String(f.label ?? f.id) })),
      ]}
      onchange={load}
    />
  </div>
  <div class="field">
    <span>显示名称</span>
    <Input
      label="标签"
      value={label}
      oninput={(value): void => {
        label = value;
        dirty = true;
      }}
      disabled={busy}
    />
  </div>
  <div class="field">
    <span>选择形态</span>
    <Select
      label="选择形态"
      value={form}
      options={[
        { value: 'month', label: '单个月份' },
        { value: 'monthRange', label: '月份范围' },
        { value: 'date', label: '单个日期' },
        { value: 'dateRange', label: '日期范围' },
        ...(dashboard ? [{ value: 'period', label: '年／季／月／近一年' }] : []),
      ]}
      onchange={(value): void => {
        if ((form === 'period') !== (value === 'period')) {
          from = '';
          to = '';
          initialParam = '';
        }
        form = value;
        windowChanged = true;
        dirty = true;
      }}
      disabled={busy}
    />
  </div>
  {#if form === 'period'}
    <div class="field">
      <span>默认模式</span>
      <Select
        label="初始模式"
        value={periodMode}
        options={[
          { value: 'year', label: '年' },
          { value: 'quarter', label: '季' },
          { value: 'month', label: '月' },
          { value: 'last12Months', label: '近一年' },
        ]}
        onchange={(value): void => {
          periodMode = value as typeof periodMode;
          from = '';
          initialParam = '';
          dirty = true;
        }}
        disabled={busy}
      />
    </div>
  {/if}
  {#if form === 'period' && periodMode === 'last12Months'}
    <p class="hint">自动取当前月之前 12 个完整月份。</p>
  {:else if !initialParam}
    <div class="field">
      <span>默认时间</span>
      <DatePicker
        label="筛选初值"
        precision={form === 'period' && periodMode !== 'last12Months' ? periodMode : granularity}
        range={form === 'period' ? false : range}
        value={from ? { from, to: range ? to : from } : null}
        onchange={(value): void => {
          from = value?.from ?? '';
          to = value?.to ?? '';
          dirty = true;
        }}
        disabled={busy}
      />
    </div>
  {:else}
    <p class="hint">初值已绑定页面参数「{initialParam}」，可在高级设置中调整。</p>
  {/if}
  <fieldset disabled={busy}><legend>关联数据查询</legend>{#each choices as choice}
    <div class="field"><label class="binding"><input
      type="checkbox"
      bind:group={selected}
      value={choice.id}
      onchange={(): void => {
        dirty = true;
      }}
    />{choice.label}</label>
    {#if form === 'period' && selected.includes(choice.id)}
      {@const current=policies[choice.id] ?? periodPolicyChoice(choice.binding, false)}
      <Select
        label={`${choice.dataSourceId} 查询期间策略`}
        value={current}
        options={periodPolicyOptions.filter((option): boolean =>
          option.value === 'legacy'
            ? periodPolicyChoice(loadedBindings[choice.id], !!loadedBindings[choice.id]) === 'legacy'
            : option.value !== 'preserve' || !!loadedBindings[choice.id],
        )}
        onchange={(value): void => {
          policies[choice.id] = value as PeriodPolicyChoice;
          policyChanged[choice.id] = true;
          supported[choice.id] ??= [];
          dirty = true;
        }}
      />
      {#if current === 'selection'}
        <span class="sub-label">此查询支持的粒度</span>
        <div class="granularity-row">
          {#each ['month', 'quarter', 'year'] as period}<label class="binding"><input
            type="checkbox"
            value={period}
            bind:group={supported[choice.id]}
            onchange={(): void => {
              policyChanged[choice.id] = true;
              dirty = true;
            }}
          />{#if period === 'month'}月{:else if period === 'quarter'}季{:else}年{/if}</label>{/each}
        </div>
      {/if}
      <p class="hint">{current === 'preserve'
            ? '各分支保留各自配置；选择新策略后统一转换。'
            : periodPolicyPreview(
                periodMode,
                from,
                policyFromChoice(current, supported[choice.id] ?? []),
                previewNow,
              )}</p>
    {/if}</div>
  {/each}</fieldset>
  <details class="advanced-date">
    <summary>高级设置（标识、参数与窗口）</summary>
    <div class="advanced-body">
      <div class="field">
        <span>筛选器 ID</span>
        <Input
          label="筛选器 ID"
          value={filterId}
          oninput={(value): void => {
            filterId = value;
            dirty = true;
          }}
          disabled={busy}
        />
      </div>
      {#if form === 'period' && Object.values(policies).includes('legacy')}
        <div class="field">
          <span>范围精度格式</span>
          <Select
            label="旧协议范围格式"
            value={periodPrecision}
            options={[
              { value: 'date', label: '日期' },
              { value: 'month', label: '月份' },
            ]}
            onchange={(value): void => {
              periodPrecision = value as typeof periodPrecision;
              dirty = true;
            }}
            disabled={busy}
          />
        </div>
      {/if}
      {#if form !== 'period' || periodMode !== 'last12Months'}
        <div class="field">
          <span>绑定页面参数（可选）</span>
          {#if pageParams.length > 0}
            <Select
              label="参数初值 ID（可选）"
              value={initialParam}
              options={[{ value: '', label: '不绑定（使用固定默认时间）' }, ...pageParams]}
              onchange={(value): void => {
                initialParam = value;
                dirty = true;
              }}
              disabled={busy}
            />
          {:else}
            <Input
              label="参数初值 ID（可选）"
              placeholder="留空使用默认时间"
              value={initialParam}
              oninput={(value): void => {
                initialParam = value;
                dirty = true;
              }}
              disabled={busy}
            />
          {/if}
        </div>
      {/if}
      {#if !range}
        <p class="hint">已有查询保留各自时间窗口；修改下方选项会统一应用到所选查询。</p>
        <div class="field">
          <span>查询时间窗口</span>
          <Select
            label="查询时间窗口"
            value={windowKind}
            options={[
              { value: 'period', label: '当期' },
              { value: 'yearToDate', label: '年初至当前' },
              { value: 'lastN', label: '最近 N 期' },
            ]}
            onchange={(value): void => {
              windowKind = value as typeof windowKind;
              windowChanged = true;
              dirty = true;
            }}
            disabled={busy}
          />
        </div>
        {#if windowKind === 'lastN'}
          <div class="field">
            <span>期数</span>
            <Input
              label="期数"
              type="number"
              value={String(n)}
              oncommit={(value): void => {
                n = Number(value);
                windowChanged = true;
                dirty = true;
              }}
              disabled={busy}
            />
          </div>
        {/if}
        <div class="field">
          <span>分区值格式</span>
          <Select
            label="分区值格式"
            value={valueFormat}
            options={[
              { value: 'iso', label: 'YYYY-MM / YYYY-MM-DD' },
              { value: 'compact', label: 'YYYYMM / YYYYMMDD' },
            ]}
            onchange={(value): void => {
              valueFormat = value as typeof valueFormat;
              formatChanged = true;
              dirty = true;
            }}
            disabled={busy}
          />
        </div>
      {/if}
    </div>
  </details>
  <div class="date-actions">
    <PrimaryAction disabled={busy || !filterId || !selected.length || incompletePeriod} onclick={save}>应用日期配置</PrimaryAction>
    {#if filters.some((f): boolean => f.id === filterId)}<ToolAction
      danger
      disabled={busy}
      onclick={(): void => {
        dirty = false;
        onEdit({ filterId, remove: true });
      }}
    >删除此日期筛选</ToolAction>{/if}
  </div>
</section>
<style>
  .date-properties { display:grid; gap:12px; margin-top:12px; }
  .section-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
  .pending-badge {
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--tv-color-warn-bg-light,#ffebd1);
    color: var(--warn-text,#a64d00);
    font-size: 11px;
    font-weight: 500;
  }
  .hint { margin:0; font-size:12px; color:#808080; line-height:1.5; }
  h5 { margin:0; font-size:13px; font-weight:600; color:#191919; }
  .field { display:grid; gap:6px; font-size:12px; color:#595959; }
  .sub-label { font-size:12px; color:#595959; }
  .binding { display:flex; align-items:center; gap:6px; font-size:13px; color:#191919; cursor:pointer; }
  .granularity-row { display:flex; gap:12px; flex-wrap:wrap; }
  fieldset { display:grid; gap:8px; margin:0; padding:10px; border:1px solid #f0f0f0; border-radius:6px; }
  legend { padding:0 4px; font-size:12px; font-weight:600; color:#595959; }
  .advanced-date { padding:8px 10px; border:1px solid #f0f0f0; border-radius:6px; background:#fafafa; }
  .advanced-date summary { cursor:pointer; font-size:12px; color:#595959; user-select:none; }
  .advanced-body { display:grid; gap:10px; margin-top:10px; }
  .date-actions { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
</style>
