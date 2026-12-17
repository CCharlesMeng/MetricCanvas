<script lang="ts">
  // PROTOTYPE ONLY: local state and sample data. No Page/engine protocol is introduced here.
  import { onMount, tick } from 'svelte';
  import DatePicker from '../../../packages/ui/src/components/date-picker/DatePicker.svelte';
  import Select from './SelectPrototype.svelte';
  import Button from '../../../packages/ui/src/components/button/Button.svelte';
  import MultiSelect from './MultiSelect.svelte';
  import TreeSelect from './TreeSelectPrototype.svelte';
  import PeriodPrototype from './PeriodPrototype.svelte';
  import TimeControl from './TimeControlPrototype.svelte';
  import {
    resolvePeriodSelection,
    periodRangeLabel,
    type PeriodRange,
  } from '../../../packages/page/src/period/period-filter';
  import {
    regionNodes,
    industryNodes,
    stateChoices,
    stateText,
    actionChoices,
    entityAt,
    tagTone,
    type Entity,
  } from './demo-data';
  import { coverageFor } from './coverage';
  import features from './features.json';
  const scenes = [
    ['overview', '项目概览'],
    ['dense', '密集列表'],
    ['detail', '项目详情'],
    ['contract', '精简合同'],
    ['time', '复杂时间'],
    ['money', '金额与币种'],
    ['flow', '跨页流程'],
    ['edge', '异常与布局'],
  ];
  const layouts = [
    ['A', '标准上下排'],
    ['B', '身份筛选并排'],
    ['C', '筛选优先'],
  ];
  const params = new URLSearchParams(location.search);
  let scene = $state(
    scenes.some((x): boolean => x[0] === params.get('scene'))
      ? (params.get('scene') ?? 'overview')
      : 'overview',
  );
  let variant = $state(
    ['A', 'B', 'C'].includes(params.get('variant') ?? '') ? (params.get('variant') ?? 'A') : 'A',
  );
  let width = $state('auto');
  let dark = $state(false);
  let inspect = $state(false);
  let coverage = $state(false);
  let settingsOpen = $state(['edge', 'time'].includes(params.get('scene') ?? ''));
  let showActions = $state(false);
  let longTitle = $state(false);
  let expanded = $state(false);
  let overflow = $state(false);
  let firstCount = $state(99);
  let firstRowHeight = $state(36);
  let filterRow: HTMLDivElement;
  let canvas: HTMLElement;
  let moneyPanel: HTMLDialogElement;
  const latest = '2026-09';
  const anchor = '2026-10-19';
  interface Applied {
    region: string[];
    month: string;
    periodAnchor: string;
    period: PeriodRange;
    currency: string;
    amount: { min: number | null; max: number | null } | null;
    months: string[];
    mode: string;
    from: string;
    to: string;
    dims: Record<string, string[]>;
    flags: Record<string, boolean>;
  }
  const defaults = (): Applied => ({
    region: [],
    month: latest,
    periodAnchor: latest,
    period: resolvePeriodSelection({ mode: 'month', value: latest }, new Date()),
    currency: 'RMB',
    amount: null,
    months: ['2026-01', '2026-03'],
    mode: 'day',
    from: '2026-10-13',
    to: anchor,
    dims: {},
    flags: {},
  });
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
  let applied = $state<Applied>(defaults());
  let pendingPatch = $state<Partial<Applied>>({});
  let deferredApply = $state(false);
  const shown = $derived({ ...applied, ...pendingPatch });
  let queries = $state(0);
  let events = $state<string[]>(['原型已就绪 · 本地样例']);
  let amountOpen = $state(false);
  let minDraft = $state('');
  let maxDraft = $state('');
  let amountError = $state('');
  let candidate = $state('ready');
  let modelState = $state('ready');
  let collabState = $state('ready');
  let candidateTarget = $state('region');
  let modelLoading = $state(false);
  let generation = $state(0);
  let modelResponse = $state('ready');
  let allowSmb = $state(true);
  let pageReadOnly = $state(false);
  let contextReady = $state(true);
  let queryPending = $state(false);
  let page = $state(1);
  let tab = $state(params.get('scene') === 'detail' ? '项目概况' : '机会点');
  let sort = $state('金额降序');
  let search = $state('');
  let columnStage = $state('');
  let scrollNote = $state('');
  let flowPage = $state('overview');
  let revision = $state(1);
  let identityState = $state('normal');
  let dynamicTitle = $state(false);
  let entity = $state<Entity>(entityAt(0));
  let latestPolicy = $state('latest');
  let periodKind = $state('period');
  let windowMode = $state('current');
  let timeMemory = $state<Record<string, { from: string; to: string }>>({
    day: { from: '2026-10-13', to: anchor },
    month: { from: '2026-08-01', to: '2026-09-30' },
    singleDay: { from: anchor, to: anchor },
    singleMonth: { from: '2026-09-01', to: '2026-09-30' },
    week: { from: '2026-10-12', to: '2026-10-18' },
    year: { from: '2026-01-01', to: '2026-12-31' },
    quarter: { from: '2026-07-01', to: '2026-09-30' },
  });
  interface Snapshot {
    applied: Applied;
    page: number;
    tab: string;
    sort: string;
    search: string;
    columnStage: string;
    scroll: number;
    flowPage: string;
    revision: number;
    expanded: boolean;
    entity: Entity;
    instance: number;
    settings: { periodKind: string; latestPolicy: string; windowMode: string };
  }
  let stack = $state<Snapshot[]>([]);
  let instance = 0;
  let restored = $state('');
  let notice = $state('');
  let chosenActions = $state(['theme', 'fullscreen', 'xlsx', 'pdf']);
  let actionOutcome = $state('success');
  let actionState = $state('');
  let actionError = $state('');
  let actionToken = 0;
  let lastAction = '';
  let lastExport = $state<unknown>(null);
  const current = $derived(scene === 'flow' ? flowPage : scene);
  const dense = $derived(current === 'dense' || current === 'list' || scene === 'edge');
  const detail = $derived(current === 'detail');
  const regionLabels = $derived(
    applied.region
      .map(
        (id): string =>
          regionNodes
            .flatMap((n): Array<typeof n> => [n, ...n.children])
            .find((n): boolean => n.id === id)?.label ?? id,
      )
      .join('、'),
  );
  const modelOptions = $derived.by((): string[] => {
    if (applied.mode === 'month' || applied.mode === 'singleMonth') {
      return ['通用模型', '月度模型'];
    }
    if (applied.mode === 'week') {
      return ['通用模型', '周度模型'];
    }
    return ['通用模型', '日度模型'];
  });
  const businessOptions = $derived(
    (shown.dims['产业'] ?? []).flatMap((x): string[] => {
      if (x === '计算') {
        return ['基础设施 / 服务器', '基础设施 / 网络'];
      }
      if (x === '云') {
        return ['云服务 / 运维'];
      }
      if (x === '存储') {
        return ['基础设施 / 存储'];
      }
      return ['网络 / 交换机'];
    }),
  );
  function groups(region: string[], business: string[]): string[] {
    const allowed = region.some((x): boolean => ['region:AP', 'office:TH', 'office:SG'].includes(x))
      ? ['授权小组 B']
      : ['授权小组 A', '授权小组 B'];
    return business.length
      ? allowed.filter((x): boolean =>
          business.some((v): boolean => v.includes('服务器'))
            ? x === '授权小组 A'
            : x === '授权小组 B',
        )
      : allowed;
  }
  const collabOptions = $derived(groups(shown.region, shown.dims['业务类型'] ?? []));
  const rows = $derived.by((): number[] => {
    const start = (page - 1) * 6;
    const term = search;
    const stage = columnStage;
    const ascending = sort === '金额升序';
    return Array.from({ length: 6 }, (_, i): number => i + start)
      .filter(
        (i): boolean =>
          (!term || entityAt(i).name.includes(term)) &&
          (!stage || (i % 2 ? '方案' : '验证') === stage),
      )
      .sort(ascending ? (a, b): number => b - a : (a, b): number => a - b);
  });
  const amounts = $derived.by((): string => {
    if (!applied.amount) {
      return '全部金额';
    }
    const unit = applied.currency === 'RMB' ? '元' : '美元';
    return `${applied.amount.min ?? '不限'} ～ ${applied.amount.max ?? '不限'} ${unit}`;
  });
  const periodLabel = $derived.by((): string => {
    if (applied.period.selection.mode === 'last12Months') {
      return periodRangeLabel(applied.period);
    }
    if (applied.period.selection.mode === 'year') {
      return `${applied.period.selection.value} 年`;
    }
    if (applied.period.selection.mode === 'quarter') {
      return applied.period.selection.value.replace('-Q', ' 年 Q');
    }
    return applied.period.selection.value;
  });
  const title = $derived.by((): string => {
    if (!contextReady) {
      return '正在初始化页面';
    }
    if (identityState === 'missing') {
      return '项目名称暂缺';
    }
    if (detail) {
      return entity.name + (longTitle ? '——多区域协同建设与智能运维年度重点项目' : '');
    }
    if (dense) {
      return '机会点清单';
    }
    if (scene === 'time') {
      return '时间与模型联动';
    }
    if (scene === 'money') {
      return '预签金额分析';
    }
    return `项目地图${dynamicTitle ? ` · ${periodLabel}` : ''}`;
  });
  const period = $derived.by((): string => {
    if (scene === 'contract') {
      return applied.months.join('、') || '未选月份';
    }
    if (scene === 'time' || (!detail && periodKind !== 'period')) {
      return `${applied.from} ～ ${applied.to}`;
    }
    if (detail) {
      return `${applied.month}-01 ～ ${monthEnd(applied.month)}`;
    }
    return `${applied.period.from} ～ ${applied.period.to}`;
  });
  const effectiveDimensions = $derived(
    Object.fromEntries(
      Object.entries(applied.dims).filter(
        ([key, v]): boolean | 0 =>
          v.length && !(['是否突破', '是否上量'].includes(key) && v.length === 2),
      ),
    ),
  );
  const effectiveRange = $derived.by((): PeriodRange | { from: string; to: string } => {
    if (scene === 'time') {
      return { from: applied.from, to: applied.to };
    }
    return detail ? { from: `${applied.month}-01`, to: monthEnd(applied.month) } : applied.period;
  });
  const requestWindow = $derived.by((): { kind: string; from?: string; to?: string } => {
    if (windowMode !== 'ytd') {
      return { kind: 'selectedPeriod' };
    }
    const range = scene === 'time' ? applied : applied.period;
    return { from: `${range.from.slice(0, 4)}-01-01`, to: range.to, kind: 'yearToDate' };
  });
  const effectiveRequest = $derived({
    region: applied.region,
    dimensions: effectiveDimensions,
    currency: applied.currency,
    field: applied.currency === 'RMB' ? 'amount_rmb' : 'amount_usd',
    unit: applied.currency === 'RMB' ? '元' : '美元',
    amount: applied.amount,
    months: scene === 'contract' ? applied.months : undefined,
    range: effectiveRange,
    window: requestWindow,
    aggregation: scene === 'time' ? applied.mode : applied.period.selection.mode,
    scope: 'local-prototype-only',
  });
  const paused = $derived(
    !contextReady ||
      ![candidate, modelState, collabState].every((x): boolean => x === 'ready' || x === 'readonly'),
  );
  const dims = [
    { id: 'F05', label: '产业', options: ['计算', '云', '存储', '网络'] },
    { id: 'F07', label: '客户分类', options: ['NA', 'KC', '商业客户', 'SMB'] },
    { id: 'F08', label: '行业', options: [] },
    { id: 'F09', label: '父子客户', options: ['父客户', '子客户'] },
    { id: 'F10', label: '活动类型', options: ['拜访', '研讨会', '方案交流'] },
    { id: 'F11', label: '业务类型', options: [] },
    { id: 'F12', label: '跨 BG 协同', options: ['计算 BG', '云 BG', '网络 BG'] },
    { id: 'F13', label: '项目级别', options: ['重点项目', '一般项目', '未立项'] },
    { id: 'F14', label: '超期状态', options: ['未超期', '超期（演示档位）'] },
    { id: 'F15', label: '机会点阶段', options: ['识别', '验证', '方案', '商务'] },
    {
      id: 'F16',
      label: '无接触天数',
      options: ['30天（演示档位）', '60天（演示档位）', '90天（演示档位）'],
    },
    { id: 'F17', label: '客户排序', options: ['内部客户', '外部客户'] },
    { id: 'F18', label: '是否突破', options: [] },
    { id: 'F19', label: '是否上量', options: [] },
    { id: 'F21', label: '框架执行率', options: ['低档（边界待绑定）', '高档（边界待绑定）'] },
    { id: 'F22', label: '销毛率偏差', options: ['负偏差', '零偏差', '正偏差'] },
    { id: 'F23', label: '激励策略', options: ['策略 A', '策略 B'] },
    { id: 'F24', label: '协同小组', options: [] },
  ];
  const monthOptions = Array.from({ length: 12 }, (_, i): string => {
    const d = new Date(2026, 8 - i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const flags = [
    ['F01', '仅看 Top100'],
    ['F02', '仅看重点国代'],
    ['F03', '含 YW 客户'],
    ['F04', '仅看中资出海'],
  ];
  function monthEnd(month: string): string {
    return `${month}-${new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()}`;
  }
  function log(text: string): void {
    events = [text, ...events].slice(0, 40);
  }
  function query(reason: string): void {
    if (paused) {
      queryPending = true;
      log(`${reason}；依赖候选/可信上下文未就绪，查询暂停`);
      return;
    }
    queryPending = false;
    queries++;
    log(`#${queries} ${reason}`);
  }
  function commit(patch: Partial<Applied>, reason: string, run = true): void {
    if (pageReadOnly) {
      notice = '本页只读：来自上级已锁定的业务视图';
      return;
    }
    if (deferredApply) {
      pendingPatch = { ...pendingPatch, ...patch };
      log(`${reason} · 保留草稿，尚未应用`);
      return;
    }
    applied = { ...applied, ...patch };
    page = 1;
    if (run) {
      query(`${reason} · 一次提交`);
    } else {
      log(`${reason} · 等待候选`);
    }
  }
  function applyDraft(): void {
    if (!Object.keys(pendingPatch).length || pageReadOnly) {
      return;
    }
    const needsModels =
      ('from' in pendingPatch || 'mode' in pendingPatch) && (scene === 'time' || scene === 'edge');
    applied = { ...applied, ...pendingPatch };
    pendingPatch = {};
    page = 1;
    if (needsModels) {
      models();
    } else {
      query('应用全部筛选草稿 · 一次提交');
    }
  }
  function applyPeriod(next: PeriodRange, periodAnchor: string): void {
    if (
      next.selection.mode === 'month' &&
      next.selection.value > latest &&
      latestPolicy !== 'allow'
    ) {
      notice = `所选月超过数据域最新期 ${latest}，已应用期间保持`;
      return;
    }
    commit(
      { period: next, periodAnchor, month: next.to.slice(0, 7) },
      `统计期间 ${next.selection.mode}`,
    );
  }
  function changeRegion(values: string[]): void {
    const next = { ...shown.dims };
    const valid = groups(values, next['业务类型'] ?? []);
    next['协同小组'] = (next['协同小组'] ?? []).filter((v): boolean => valid.includes(v));
    commit({ region: values, dims: next }, '区域更新；只校验依赖的协同小组，保留产业/行业等无关条件');
  }
  function displayDimension(label: string, values: string[]): string {
    if (label === '行业') {
      return values
        .map(
          (id): string =>
            industryNodes
              .flatMap((n): Array<typeof n> => [n, ...n.children])
              .find((n): boolean => n.id === id)?.label ?? id,
        )
        .join('、');
    }
    if (['是否突破', '是否上量'].includes(label)) {
      return values.map((v): '否（0）' | '是（1）' => (v === '0' ? '否（0）' : '是（1）')).join('、');
    }
    return values.join('、');
  }
  function dimension(label: string, value: string[]): void {
    const next = { ...shown.dims, [label]: value };
    if (label === '产业') {
      const valid = value.flatMap((x): string[] => {
        if (x === '计算') {
          return ['基础设施 / 服务器', '基础设施 / 网络'];
        }
        if (x === '云') {
          return ['云服务 / 运维'];
        }
        if (x === '存储') {
          return ['基础设施 / 存储'];
        }
        return ['网络 / 交换机'];
      });
      const old = next['业务类型'] ?? [];
      next['业务类型'] = old.filter((v): boolean => valid.includes(v));
      if (next['业务类型'].length !== old.length || !value.length) {
        next['协同小组'] = [];
      }
    }
    if (label === '业务类型') {
      const valid = groups(shown.region, value);
      next['协同小组'] = (next['协同小组'] ?? []).filter((v): boolean => valid.includes(v));
    }
    commit({ dims: next }, `${label}更新；只清理失效后代`);
  }
  function constrainSmb(allowed: boolean): void {
    allowSmb = allowed;
    commit(
      {
        dims: {
          ...shown.dims,
          客户分类: (shown.dims['客户分类'] ?? []).filter((x): boolean => allowed || x !== 'SMB'),
        },
      },
      '客户上下文约束改变，校验 SMB 选值',
    );
  }
  function syncUrl(): void {
    history.replaceState(null, '', `?${new URLSearchParams({ scene, variant })}`);
  }
  function invalidateTasks(): void {
    generation++;
    modelLoading = false;
    actionToken++;
    if (actionState) {
      log(`${actionState}：页面离开，任务已作废`);
    }
    actionState = '';
    actionError = '';
    if (amountOpen) {
      closeMoney();
    }
  }
  function chooseScene(v: string): void {
    invalidateTasks();
    notice = '';
    settingsOpen = ['edge', 'time'].includes(v);
    scene = v;
    flowPage = 'overview';
    applied = defaults();
    pendingPatch = {};
    page = 1;
    tab = v === 'detail' ? '项目概况' : '机会点';
    sort = '金额降序';
    search = '';
    columnStage = '';
    expanded = false;
    queries = 0;
    stack = [];
    restored = '';
    collabState = 'ready';
    modelState = 'ready';
    candidate = 'ready';
    pageReadOnly = false;
    contextReady = true;
    queryPending = false;
    identityState = 'normal';
    entity = entityAt(0);
    longTitle = v === 'edge';
    syncUrl();
    log(`切换场景：${scenes.find((x): boolean => x[0] === v)?.[1]}`);
  }
  function cycle(delta: number): void {
    variant = layouts[(layouts.findIndex((x): boolean => x[0] === variant) + delta + 3) % 3][0];
    syncUrl();
    log(`布局切换 ${variant}；已应用值不变`);
  }
  function measure(): void {
    if (!filterRow) {
      return;
    }
    const children = Array.from(filterRow.children) as HTMLElement[];
    if (!children.length) {
      return;
    }
    const top = children[0].offsetTop;
    firstCount = children.filter((c): boolean => c.offsetTop === top).length;
    overflow = firstCount < children.length;
    firstRowHeight = Math.max(
      ...children.filter((c): boolean => c.offsetTop === top).map((c): number => c.offsetHeight),
    );
    children.forEach((c): boolean => (c.inert = dense && !expanded && c.offsetTop !== top));
  }
  onMount((): (() => void) => {
    const ro = new ResizeObserver(measure);
    ro.observe(filterRow);
    return (): void => ro.disconnect();
  });
  $effect((): void => {
    scene;
    variant;
    dense;
    detail;
    width;
    expanded;
    identityState;
    applied;
    pendingPatch;
    pageReadOnly;
    modelState;
    tick().then(measure);
  });
  function money(): void {
    minDraft = shown.amount?.min?.toString() ?? '';
    maxDraft = shown.amount?.max?.toString() ?? '';
    amountError = '';
    moneyPanel.showModal();
    amountOpen = true;
  }
  function closeMoney(): void {
    moneyPanel.close();
    amountOpen = false;
    amountError = '';
  }
  function isValidMoneyEndpoint(value: number | null): boolean {
    return value === null || (Number.isFinite(value) && value >= 0);
  }
  function isInvalidMoneyBounds(min: number | null, max: number | null): boolean {
    if (!isValidMoneyEndpoint(min) || !isValidMoneyEndpoint(max)) {
      return true;
    }
    return min !== null && max !== null && min >= max;
  }
  function applyMoney(): void {
    const min = minDraft.trim() === '' ? null : Number(minDraft);
    const max = maxDraft.trim() === '' ? null : Number(maxDraft);
    if (isInvalidMoneyBounds(min, max)) {
      amountError = '请输入有限非负数；双边区间的下限须小于上限。';
      return;
    }
    commit({ amount: min === null && max === null ? null : { min, max } }, '应用金额范围');
    closeMoney();
  }
  function currency(v: string): void {
    if (v !== shown.currency) {
      commit({ currency: v, amount: null }, '切换币种并清空金额');
    }
  }
  async function models(response = modelResponse, delay = 700): Promise<void> {
    const id = ++generation;
    modelLoading = true;
    modelState = 'loading';
    log(`模型候选请求代次 ${id}，范围 ${applied.from}～${applied.to}`);
    await new Promise((r): ReturnType<typeof setTimeout> => setTimeout(r, delay));
    if (id !== generation) {
      log(`拒绝迟到${response === 'failed' ? '失败' : '成功'}：代次 ${id}`);
      return;
    }
    modelLoading = false;
    modelState = response;
    if (response === 'ready') {
      applied = {
        ...applied,
        dims: {
          ...applied.dims,
          模型: (applied.dims['模型'] ?? []).filter((x): boolean => modelOptions.includes(x)),
        },
      };
      query('模型候选就绪，保留合法交集');
    } else {
      queryPending = true;
      log(`模型候选 ${stateText[response]}；保留原合法选值，查询暂停`);
    }
  }
  function dates(from: string, to: string, nextMode = applied.mode): void {
    notice = '';
    const latestValue = ['month', 'singleMonth'].includes(nextMode) ? monthEnd(latest) : anchor;
    if (latestPolicy === 'latest' && to > latestValue) {
      notice = `超出该数据域最新期 ${latestValue}；保留上次已应用期间`;
      log('拒绝超出最新期');
      return;
    }
    if (
      latestPolicy === 'complete' &&
      to > (['month', 'singleMonth'].includes(nextMode) ? monthEnd(latest) : '2026-10-18')
    ) {
      notice = '所选期间尚未完成；当前仅允许完整期';
      return;
    }
    timeMemory = {
      ...timeMemory,
      [applied.mode]: { from: applied.from, to: applied.to },
      [nextMode]: { from, to },
    };
    const patch: Partial<Applied> = { from, to, mode: nextMode };
    if (nextMode === 'singleMonth') {
      patch.month = from.slice(0, 7);
      patch.periodAnchor = patch.month;
      patch.period = resolvePeriodSelection({ mode: 'month', value: patch.month }, new Date());
    }
    commit(patch, '时间模式/区间更新', false);
    if (!deferredApply) {
      if (scene === 'time' || scene === 'edge') {
        models();
      } else {
        query('时间范围应用');
      }
    }
  }
  function mode(v: string): void {
    if (v === 'legacy') {
      notice = '旧系统周编号未知；保留上次合法时间，不发查询。';
      log('拒绝未知周编码');
      return;
    }
    if (v === 'rolling') {
      dates('2025-10-01', '2026-09-30', v);
      return;
    }
    const remembered = timeMemory[v];
    if (remembered) {
      dates(remembered.from, remembered.to, v);
    }
  }
  function recentMonths(n: number): void {
    const d = new Date(2026, 9 - n, 1);
    dates(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`,
      monthEnd(latest),
      'month',
    );
  }
  function recent(n: number): void {
    const d = new Date(`${anchor}T12:00:00`);
    d.setDate(d.getDate() - n + 1);
    dates(d.toISOString().slice(0, 10), anchor, 'day');
  }
  function singleMonth(value: string): void {
    if (value > latest && latestPolicy !== 'allow') {
      notice = `单月上限为最新期 ${latest}；未应用超限选择`;
      return;
    }
    commit(
      {
        month: value,
        periodAnchor: value,
        period: resolvePeriodSelection({ mode: 'month', value }, new Date()),
      },
      '详情单月更新',
    );
  }
  function go(target: string, row?: number, missing = false): void {
    if (target === 'detail' && missing) {
      notice = '缺少必需项目键，已阻止导航';
      log('导航输入校验失败：projectId 缺失');
      return;
    }
    if (
      target === 'detail' &&
      (periodKind === 'period'
        ? applied.period.selection.mode !== 'month'
        : periodKind !== 'singleMonth')
    ) {
      notice = `目标详情只接受单月；来源为 ${applied.period.selection.mode}，请切回月后进入。未强转期间。`;
      log('拒绝不兼容时间粒度');
      return;
    }
    if (target === 'detail' && applied.month > latest) {
      notice = `目标详情的最新月为 ${latest}，来源月份超限；未导航`;
      return;
    }
    notice = '';
    const source: Snapshot = {
      applied: clone(applied),
      page,
      tab,
      sort,
      search,
      columnStage,
      scroll: window.scrollY,
      flowPage,
      revision,
      expanded,
      entity: clone(entity),
      instance: ++instance,
      settings: { periodKind, latestPolicy, windowMode },
    };
    stack = [...stack, source];
    invalidateTasks();
    applied = {
      ...defaults(),
      region: [...applied.region],
      month: applied.month,
      periodAnchor: applied.periodAnchor,
      period: clone(applied.period),
      currency: applied.currency,
    };
    flowPage = target;
    windowMode = 'current';
    entity = entityAt(row ?? 0);
    page = 1;
    tab = target === 'detail' ? '项目概况' : '机会点';
    sort = '金额降序';
    search = '';
    columnStage = '';
    expanded = false;
    restored = '';
    pendingPatch = {};
    query(`显式继承区域/期间/币种${target === 'detail' ? `及实体 ${entity.id}` : ''}`);
    window.scrollTo(0, 0);
  }
  async function back(): Promise<void> {
    const s = stack.at(-1);
    if (!s) {
      return;
    }
    notice = '';
    invalidateTasks();
    stack = stack.slice(0, -1);
    flowPage = s.flowPage;
    entity = clone(s.entity);
    periodKind = s.settings.periodKind;
    latestPolicy = s.settings.latestPolicy;
    windowMode = s.settings.windowMode;
    pendingPatch = {};
    if (s.revision !== revision) {
      applied = defaults();
      page = 1;
      tab = '机会点';
      sort = '金额降序';
      search = '';
      columnStage = '';
      expanded = false;
      restored = '修订变化：不兼容快照已丢弃，恢复合法默认视图';
    } else {
      applied = clone(s.applied);
      page = s.page;
      tab = s.tab;
      sort = s.sort;
      search = s.search;
      columnStage = s.columnStage;
      expanded = s.expanded;
      restored = `已恢复来源 #${s.instance}：筛选、分页（${page}）、排序（${sort}）、Tab（${tab}）、表内搜索、表头条件（${columnStage || '不限'}）、展开、滚动（${s.scroll}px）`;
    }
    query('返回来源重新模拟查询');
    await tick();
    window.scrollTo(0, s.revision === revision ? s.scroll : 0);
  }
  function candidateState(v: string): void {
    if (candidateTarget === 'region') {
      candidate = v;
    } else if (candidateTarget === 'model') {
      generation++;
      modelLoading = false;
      modelState = v;
    } else {
      collabState = v;
    }
    log(`${candidateTarget}候选状态：${stateText[v]}；合法选值保持`);
    if (!paused && queryPending) {
      query('候选恢复就绪，执行待处理查询');
    }
  }
  function invalidateContext(): void {
    invalidateTasks();
    contextReady = false;
    candidate = 'loading';
    stack = [];
    pendingPatch = {};
    applied = defaults();
    lastExport = null;
    log('身份修订：旧筛选/返回/导出/异步任务失效');
    notice = '可信上下文变化，正文暂停；重新初始化前不展示旧业务数据';
  }
  async function initialize(): Promise<void> {
    invalidateTasks();
    const id = generation;
    contextReady = false;
    candidate = 'loading';
    log('初始化：默认 → 参数(2026-08) → 导航覆盖(2026-09) → 校验 → 等候授权候选');
    await new Promise((r): ReturnType<typeof setTimeout> => setTimeout(r, 600));
    if (id !== generation) {
      return;
    }
    applied = defaults();
    entity = entityAt(0);
    contextReady = true;
    collabState = 'ready';
    modelState = 'ready';
    candidate = 'ready';
    notice = '已使用新可信上下文初始化；导航输入覆盖参数，仅模拟一次查询';
    query('初始化候选就绪');
  }
  async function full(): Promise<void> {
    if (actionOutcome === 'unavailable') {
      notice = '全屏能力不可用，界面保留';
      return;
    }
    try {
      if (actionOutcome === 'failed') {
        throw new Error('演示拒绝');
      }
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await canvas.requestFullscreen();
      }
      log('全屏状态切换，可按 Esc 退出');
    } catch {
      lastAction = '全屏';
      actionError = '全屏请求被拒绝，可以重试';
    }
  }
  function action(name: string): void {
    if (actionState) {
      return;
    }
    lastAction = name;
    if (actionOutcome === 'unavailable') {
      actionError = `${name}：能力不可用`;
      return;
    }
    const token = ++actionToken;
    const outcome = actionOutcome;
    actionError = '';
    actionState = name;
    lastExport = {
      target: name.startsWith('XLSX') ? 'opportunity-table' : '整页',
      applied: clone(applied),
      request: clone(effectiveRequest),
      dimensions: clone(effectiveDimensions),
    };
    log(`${name}：捕获已应用快照并开始模拟任务`);
    setTimeout((): void => {
      if (token !== actionToken) {
        log(`${name}：拒绝旧页面迟到回执`);
        return;
      }
      actionState = '';
      if (outcome === 'failed') {
        actionError = `${name}：演示失败，可重试`;
        log(actionError);
      } else {
        notice = `${name}演示完成（未生成文件）`;
        log(`${name}：完成`);
      }
    }, 900);
  }
  function retryAction(): void {
    if (lastAction === '全屏') {
      full();
    } else {
      action(lastAction);
    }
  }
  function keyboard(e: KeyboardEvent): void {
    if (
      (e.target as HTMLElement).closest(
        'input,textarea,select,button,[contenteditable],dialog,[popover]',
      )
    ) {
      return;
    }
    if (e.key === 'ArrowLeft') {
      cycle(-1);
    }
    if (e.key === 'ArrowRight') {
      cycle(1);
    }
  }

  function dimensionOptions(
    d: (typeof dims)[number],
  ): string[] | Array<{ value: string; label: string }> {
    if (d.id === 'F11') {
      return businessOptions;
    }
    if (d.id === 'F24') {
      return collabOptions;
    }
    if (d.id === 'F07') {
      return d.options.filter((v): boolean => allowSmb || v !== 'SMB');
    }
    if (d.id === 'F18' || d.id === 'F19') {
      return [
        { value: '1', label: '是（1）' },
        { value: '0', label: '否（0）' },
      ];
    }
    return d.options;
  }

  function dimensionReason(id: string): string {
    if (pageReadOnly) {
      return '上级锁定，只读';
    }
    if (id === 'F11') {
      return '请先选择产业';
    }
    if (id !== 'F24') {
      return '';
    }
    return collabOptions.length ? stateText[collabState] : '当前区域与业务类型没有可用候选';
  }

  function retryTarget(label: string): 'region' | 'model' | 'collab' {
    if (label === '区域') {
      return 'region';
    }
    return label === '模型' ? 'model' : 'collab';
  }
</script>

<svelte:window onkeydown={keyboard} onscroll={(): string => (scrollNote = `${window.scrollY}px`)} />
<div class="lab">
  <div class="labtop"
    ><div><b>IOC 公共页头</b><span class="prototype">交互原型 · 第一阶段</span></div><button
      onclick={(): boolean => (inspect = !inspect)}>{inspect ? '收起' : '观察'}状态</button
    ><button onclick={(): boolean => (coverage = !coverage)}>88 项规划</button></div
  >
  <div class="labtools"
    ><div class="scenes"
      >{#each scenes as s}<button class:active={scene === s[0]} onclick={(): void => chooseScene(s[0])}>{s[1]}</button
        >{/each}</div
    ><div class="widths"
      ><span>容器</span>{#each ['auto', '1024', '390'] as w}<button
          class:active={width === w}
          onclick={(): string => (width = w)}>{w === 'auto' ? '自适应' : w}</button
        >{/each}</div
    ></div
  >
  <div class="laboptions"
    ><label><input type="checkbox" bind:checked={showActions} />可选操作区</label><label
      ><input type="checkbox" bind:checked={longTitle} />长标题 / 多标签</label
    ><span>本地演示 · 未接真实 DQE / 权限 / 后端 · 新协议均为草案</span></div
  >
  <details class="labsettings" bind:open={settingsOpen}
    ><summary>演示设置：时间形态、候选异常、身份信息、可选动作</summary>
    <div class="settingrow"
      ><b>时间</b><label
        >普通页头形态<select
          aria-label="普通时间形态"
          value={periodKind}
          onchange={(e): void => {
            periodKind = e.currentTarget.value;
            if (periodKind !== 'period') {
              mode(periodKind);
            }
          }}
          ><option value="period">年/季/月/近一年</option><option value="singleMonth">独立单月</option><option
            value="singleDay">独立单日</option
          ><option value="day">日范围</option><option value="month">月范围</option></select
        ></label
      ><label
        >数据期策略<select aria-label="数据期策略" bind:value={latestPolicy}
          ><option value="latest">限制最新期</option><option value="complete">仅完整期</option><option
            value="allow">允许未完成期（草案）</option
          ><option value="missing">所选期间缺数</option></select
        ></label
      ><label
        >查询窗口（草案）<select
          aria-label="查询窗口"
          value={windowMode}
          onchange={(e): void => {
            windowMode = e.currentTarget.value;
            query('显式查询窗口变化');
          }}><option value="current">所选当期</option><option value="ytd">年初累计</option></select
        ></label
      ><button
        onclick={(): void => {
          notice = '超出最新期的演示选择已被拒绝；已应用状态和查询数保持';
          log('日期约束：拒绝未来/超限期');
        }}>模拟超限输入</button
      ></div
    >
    <div class="settingrow"
      ><b>候选</b><select aria-label="候选目标" bind:value={candidateTarget}
        ><option value="region">区域</option><option value="model">模型</option><option value="collab"
          >协同小组</option
        ></select
      >{#each stateChoices as c}<button onclick={(): void => candidateState(c[0])}>{c[1]}</button>{/each}<label
        ><input type="checkbox" checked={allowSmb} onchange={(e): void => constrainSmb(e.currentTarget.checked)} />允许 SMB 客户</label
      ><label><input type="checkbox" bind:checked={pageReadOnly} />整页只读</label></div
    >
    <div class="settingrow"
      ><b>模型响应</b><select aria-label="下一次模型响应" bind:value={modelResponse}
        ><option value="ready">成功</option><option value="empty">空结果</option><option value="failed"
          >失败</option
        ><option value="denied">无权限</option></select
      ><button
        onclick={(): void => {
          models('failed', 1000);
          models('ready', 150);
        }}>旧失败晚返回</button
      ><button
        onclick={(): void => {
          models('ready', 1000);
          models('empty', 150);
        }}>旧成功晚返回</button
      ><button onclick={invalidateContext}>模拟身份失效</button><button onclick={initialize}
        >重新初始化（参数→导航→候选）</button
      ></div
    >
    <div class="settingrow"
      ><b>身份</b><select aria-label="身份信息状态" bind:value={identityState}
        ><option value="normal">完整</option><option value="missing">字段缺失</option><option value="loading"
          >加载中</option
        ><option value="failed">加载失败</option></select
      ><label><input type="checkbox" bind:checked={dynamicTitle} />标题引用已应用期间</label><label
        >项目名称<input
          aria-label="演示项目名称"
          value={entity.name}
          oninput={(e): Entity => (entity = { ...entity, name: e.currentTarget.value })}
        /></label
      ></div
    >
    <div class="settingrow"
      ><b>操作</b>{#each actionChoices as a}<label
          ><input
            type="checkbox"
            checked={chosenActions.includes(a[0])}
            onchange={(e): string[] =>
              (chosenActions = e.currentTarget.checked
                ? [...chosenActions, a[0]]
                : chosenActions.filter((x): boolean => x !== a[0]))}
          />{a[1]}</label
        >{/each}<select aria-label="操作响应" bind:value={actionOutcome}
        ><option value="success">成功</option><option value="failed">失败</option><option value="unavailable"
          >能力不可用</option
        ></select
      ><label
        ><input
          type="checkbox"
          checked={deferredApply}
          onchange={(e): void => {
            deferredApply = e.currentTarget.checked;
            pendingPatch = {};
            log(`切换${deferredApply ? '草稿应用' : '即时应用'}模式；不触发查询`);
          }}
        />草稿应用模式</label
      ></div
    >
  </details>
</div>
<main bind:this={canvas} class:dark class="canvas" style:max-width={width === 'auto' ? 'none' : `${width}px`}>
  <div class="breadcrumb"
    >经营分析 <span>/</span> 项目地图 <span>/</span>
    {scene === 'flow'
      ? { overview: '项目概览', list: '机会点清单', detail: '项目详情' }[flowPage]
      : scenes.find((x): boolean => x[0] === scene)?.[1]}<small>演示数据最新月 2026-09 · 日锚点 2026-10-19</small></div
  >
  <section class="ioc-header layout-{variant}" aria-label="IOC 公共页头">
    {#if scene !== 'contract'}<div class="identity"
        ><div class="titleline"
          >{#if stack.length}<button class="back" aria-label="返回来源" onclick={back}>←</button>{/if}<h1
            >{title}{#if longTitle && !detail}——全球商业客户跨区域协同建设与重点项目经营分析专题看板{/if}</h1
          ></div
        >
        {#if detail && contextReady && identityState !== 'missing'}<div class="tags"
            ><span class="code">项目编码：{entity.id}</span
            >{#each [...entity.tags, ...(longTitle ? ['海外', '跨 BG 协同', '年度跟踪'] : [])] as t}<span
                class="tag tag-{tagTone[t] ?? 'neutral'}">{t}</span
              >{/each}</div
          >{/if}
        <p class="description"
          >{#if identityState === 'loading'}
            正在加载身份信息，当前合法筛选保持
          {:else if identityState === 'failed'}
            身份信息加载失败，可在演示设置重试，已知身份保持
          {:else if identityState === 'missing'}
            业务信息暂缺
          {:else if detail}
            项目身份来自显式导航实体键 · 详情仅接受单月
          {:else if scene === 'time'}
            独立单日、月、范围及模式联动；周协议为草案
          {:else}
            按区域、期间查看项目与机会点进展
          {/if}{#if identityState !== 'missing'}<span
              class="refresh">数据刷新：2026-10-18 08:30</span
            >{/if}</p
        >
      </div>{/if}
    <div class="filterarea"
      ><div
        bind:this={filterRow}
        class="filters"
        class:collapsed={dense && !expanded && overflow}
        style:max-height={dense && !expanded && overflow ? `${firstRowHeight}px` : undefined}
      >
        <div class="field"
          ><span>区域</span><TreeSelect
            label="区域"
            nodes={regionNodes}
            value={shown.region}
            disabled={pageReadOnly || candidate !== 'ready'}
            reason={pageReadOnly ? '整页只读' : stateText[candidate]}
            onchange={changeRegion}
          /></div
        >
        {#if scene === 'contract'}<div class="field"
            ><span>月份</span><MultiSelect
              label="离散月份"
              options={monthOptions}
              value={shown.months}
              disabled={pageReadOnly}
              onchange={(v): void => commit({ months: v }, '离散月份集合应用，不填补间隔')}
            /></div
          >
        {:else if detail}<div class="field"
            ><DatePicker
              label="详情单月"
              precision="month"
              required
              disabled={pageReadOnly}
              value={{ from: shown.month, to: shown.month }}
              onchange={(v): void => {
                if (v) {
                  singleMonth(v.from);
                }
              }}
            /></div
          >
        {:else if scene !== 'time'}<div class="field period-field"
            >{#if periodKind === 'period'}<PeriodPrototype
                value={shown.period}
                anchor={shown.periodAnchor}
                readOnly={pageReadOnly}
                onchange={applyPeriod}
              />{:else}<TimeControl
                mode={periodKind}
                from={periodKind === 'singleMonth' ? `${shown.month}-01` : shown.from}
                to={shown.to}
                disabled={pageReadOnly}
                onchange={(from, to): void => dates(from, to, periodKind)}
              />{/if}</div
          >{/if}
        {#if scene !== 'contract'}<div class="field"
            ><span>币种</span><div class="segmented"
              >{#each ['RMB', 'USD'] as c}<button
                  class:chosen={shown.currency === c}
                  disabled={pageReadOnly}
                  onclick={(): void => currency(c)}>{c}</button
                >{/each}</div
            ></div
          >{/if}
        {#if dense || scene === 'money'}<div class="field"
            ><span>预签金额</span><button class="amount" disabled={pageReadOnly} onclick={money}
              >{amounts} ⌄</button
            ></div
          >{/if}
        {#if dense}{#each dims as d}<div class="field"
              ><span>{d.label}</span>
              {#if d.id === 'F08'}<TreeSelect
                  label="行业"
                  nodes={industryNodes}
                  value={shown.dims['行业'] ?? []}
                  disabled={pageReadOnly}
                  onchange={(v): void => dimension('行业', v)}
                />
              {:else}<MultiSelect
                  label={d.label}
                  options={dimensionOptions(d)}
                  value={shown.dims[d.label] ?? []}
                  allMeansUnlimited={['F18', 'F19'].includes(d.id)}
                  disabled={pageReadOnly ||
                    (d.id === 'F11' && !businessOptions.length) ||
                    (d.id === 'F24' && (collabState !== 'ready' || !collabOptions.length))}
                  reason={dimensionReason(d.id)}
                  onchange={(v): void => dimension(d.label, v)}
                />{#if d.id === 'F11' && !businessOptions.length}<small class="dependent">需先选产业</small
                  >{/if}{/if}
            </div>{/each}{#each flags as f}<label
              class="flag"
              title={f[0] === 'F03' ? '只影响显式绑定的客户指标' : ''}
              ><input
                type="checkbox"
                disabled={pageReadOnly}
                checked={!!shown.flags[f[0]]}
                onchange={(e): void => commit({ flags: { ...shown.flags, [f[0]]: e.currentTarget.checked } }, f[1])}
              />{f[1]}</label
            >{/each}{/if}
        {#if scene === 'time'}<div class="field"
            ><Select
              label="时间形态"
              value={shown.mode}
              disabled={pageReadOnly}
              options={[
                { value: 'singleDay', label: '独立单日' },
                { value: 'singleMonth', label: '独立单月' },
                { value: 'day', label: '日范围' },
                { value: 'month', label: '月范围' },
                { value: 'week', label: '周（ISO 草案）' },
                { value: 'year', label: '年' },
                { value: 'quarter', label: '季' },
                { value: 'rolling', label: '近一年' },
                { value: 'legacy', label: '旧系统周（不可用）' },
              ]}
              onchange={mode}
            /></div
          ><div class="field"
            ><TimeControl
              mode={shown.mode}
              from={shown.from}
              to={shown.to}
              disabled={pageReadOnly}
              onchange={(from, to): void => dates(from, to)}
            /></div
          >{/if}
        {#if scene === 'time' || scene === 'edge'}<div class="field"
            ><span>模型</span><MultiSelect
              label="模型"
              options={modelOptions}
              value={shown.dims['模型'] ?? []}
              disabled={pageReadOnly || modelState !== 'ready'}
              reason={stateText[modelState]}
              onchange={(v): void => dimension('模型', v)}
            /><small>{stateText[modelState]}</small></div
          >{/if}
      </div>{#if dense && overflow}<button
          class="expand"
          aria-expanded={expanded}
          onclick={(): void => {
            expanded = !expanded;
            log(`${expanded ? '展开' : '收起'}筛选；不提交、不查询`);
          }}>{expanded ? '收起筛选 ⌃' : '展开全部筛选 ⌄'}</button
        >{/if}</div
    >
    {#if showActions}<div class="actions">
        {#if chosenActions.includes('theme')}<button onclick={(): boolean => (dark = !dark)}
            >{dark ? '浅色' : '深色'}</button
          >{/if}{#if chosenActions.includes('fullscreen')}<button onclick={full}>全屏 / 退出</button>{/if}
        {#if chosenActions.includes('xlsx')}<button
            disabled={!!actionState || paused}
            onclick={(): void => action('XLSX · opportunity-table')}>{actionState || '导出表格（模拟）'}</button
          >{/if}
        {#if chosenActions.includes('apply')}<button
            disabled={!Object.keys(pendingPatch).length || pageReadOnly}
            onclick={applyDraft}>应用筛选</button
          >{/if}
        {#if chosenActions.includes('search')}<button disabled title="未配置服务端目标源及搜索范围，保持不可用"
            >全页搜索 · 不可用</button
          >{/if}
        {#if chosenActions.some((a): boolean => ['pdf', 'refresh', 'reset'].includes(a))}<details
            ><summary>更多</summary><div class="menu"
              >{#if chosenActions.includes('pdf')}<button
                  disabled={!!actionState || paused}
                  onclick={(): void => action('PDF 整页下载')}>PDF 下载（模拟）</button
                >{/if}{#if chosenActions.includes('refresh')}<button
                  onclick={(): void => query('刷新已应用条件，忽略未应用草稿')}>刷新数据</button
                >{/if}{#if chosenActions.includes('reset')}<button
                  disabled={pageReadOnly}
                  onclick={(): void => commit(defaults(), '按明确默认基线重置')}>重置筛选</button
                >{/if}</div
            ></details
          >{/if}
      </div>{/if}
    {#if dense}<div class="summary"
        >已应用：{regionLabels || '授权范围内不限'} · {periodLabel} · {applied.currency} · {amounts}{#each Object.entries(effectiveDimensions) as [key, v]}<span
            class="summarytag">{key}：{displayDimension(key, v)}</span
          >{/each}{#each flags.filter((flagEntry): boolean => applied.flags[flagEntry[0]]) as f}<span class="summarytag">{f[1]}</span
          >{/each}</div
      >{/if}
  </section>
  {#if scene === 'time'}<section class="time-options"
      ><span>含锚点日的近 N 天</span>{#each [1, 7, 30, 90] as n}<button
          disabled={pageReadOnly || !['day', 'singleDay'].includes(applied.mode)}
          onclick={(): void => recent(n)}>近{n}天</button
        >{/each}{#if ['month', 'singleMonth'].includes(applied.mode)}{#each [1, 3, 12] as n}<button
            onclick={(): void => recentMonths(n)}>近{n}完整月</button
          >{/each}{/if}<span>最新月 {latest}；最新日 {anchor}；完整日截止 10-18</span></section
    >{/if}
  {#if pageReadOnly}<div class="status">本页只读：来自上级锁定视图；保留已应用值，控件不提交。</div>{/if}
  {#each [['区域', candidate], ['模型', modelState], ['协同小组', collabState]].filter(([, itemState]): boolean => itemState !== 'ready') as [label, s]}<div
      class="status"
      >{label}：{stateText[s]}。{s === 'readonly'
        ? '来自上级，只读；与无权限不同。'
        : '保留合法已选值；不可信候选不会回退全部，依赖查询暂停。'}{#if s === 'failed'}<button
          onclick={(): void => {
            candidateTarget = retryTarget(label);
            if (label === '模型') {
              models();
            } else {
              candidateState('ready');
            }
          }}>重试{label}候选</button
        >{/if}</div
    >{/each}
  {#if Object.keys(pendingPatch).length}<div class="draftbanner"
      >待应用草稿：{JSON.stringify(pendingPatch)}<button onclick={applyDraft}>应用全部草稿</button><button
        onclick={(): void => {
          pendingPatch = {};
          log('取消全部草稿；已应用状态保持');
        }}>取消全部草稿</button
      ></div
    >{/if}
  {#if actionError}<div class="notice" role="alert"
      >{actionError}<button onclick={retryAction}>重试操作</button></div
    >{/if}
  {#if restored}<div class="restored">✓ {restored}</div>{/if}{#if notice}<div class="notice" role="status"
      >{notice}<button aria-label="关闭提示" onclick={(): string => (notice = '')}>×</button></div
    >{/if}
  <div class="scope"
    ><span>查询期间：<b>{period}</b></span><span>币种 / 金额：{applied.currency} · {amounts}</span><span
      class="querycount">模拟查询提交 {queries} 次{paused ? ' · 暂停' : ''}</span
    ></div
  >
  <div class="period-info"
    >查询窗口：{windowMode === 'ytd' ? '年初累计' : '所选当期'} · 数据最新期：{scene === 'time' ? anchor : latest} · 完成状态：{#if latestPolicy === 'allow'}
      允许未完成期（演示声明）
    {:else if latestPolicy === 'missing'}
      本期缺数
    {:else}
      按所选数据期策略
    {/if}</div
  >
  {#if scene === 'contract'}<div class="contract-note"
      >按月份集合匹配：<b>{applied.months.join('、') || '未选择'}</b>。选 1 月和 3 月不包含 2 月。</div
    >{/if}
  {#if scene === 'flow'}<div class="flowbar"
      ><span
        >业务链路：<b>{{ overview: '① 概览', list: '② 列表', detail: '③ 详情' }[flowPage]}</b> · 来源实例 {stack
          .map((s): number => s.instance)
          .join(' → ') || '无'}</span
      >{#if flowPage === 'overview'}<Button variant="primary" onclick={(): void => go('list')}>进入机会点清单 →</Button
        >{:else if flowPage === 'list'}<Button variant="primary" onclick={(): void => go('detail', 0)}
          >打开首条项目详情 →</Button
        ><button onclick={(): void => go('detail', undefined, true)}>模拟缺少实体键</button
        >{/if}{#if stack.length}<button
          onclick={(): void => {
            revision++;
            notice = '已模拟文档修订变化，返回时验证快照兼容性。';
          }}>模拟修订变化</button
        >{/if}</div
    >{/if}
  {#if !contextReady}<section class="emptybody"
      >可信上下文尚未就绪，旧数据与详情已失效。<button onclick={initialize}>初始化新上下文</button></section
    >
  {:else if latestPolicy === 'missing'}<section class="emptybody"
      >所选期间没有数据，保留页头和已应用条件；不将缺数显示为 0。</section
    >
  {:else}
    {#if !dense && !detail}<div class="metrics"
        >{#each [
          ['机会点数', '128', '个'],
          ['已立项数', '46', '个'],
          ['预签金额', applied.currency === 'RMB' ? '82,600,000' : '11,400,000', applied.currency === 'RMB' ? '元' : '美元'],
          ['重点项目', '18', '个'],
        ] as m}<div
            ><span>{m[0]}</span><strong>{m[1]}<small>{m[2]}</small></strong><em
              >本地样例 · {applied.currency === 'USD' ? '独立 USD 字段，未换算' : '静态数值'}</em
            ></div
          >{/each}</div
      >{/if}
    <section class="bodypanel"
      ><div class="bodytop"
        ><div class="tabs"
          >{#each detail ? ['项目概况', '跟进记录'] : ['机会点', '已立项'] as t}<button
              class:active={tab === t}
              onclick={(): void => {
                tab = t;
                log(`正文 Tab：${t}`);
              }}>{t}</button
            >{/each}</div
        ><span>正文示意 · 表内搜索与表头条件留在正文</span></div
      >
      {#if detail}<div class="detailbody"
          ><div><small>项目键</small><b>{entity.id}</b></div><div><small>客户名称</small><b>全球商业客户 A</b></div
          ><div><small>所属区域</small><b>{regionLabels || '演示授权范围'}</b></div><div
            ><small>数据性质</small><b>本地模拟，业务数据未接通</b></div
          ></div
        >
      {:else}<div class="tabletools"
          ><span>机会点清单 <b>128</b><small>（演示总数）</small></span><div
            ><input
              aria-label="表内搜索"
              placeholder="表内搜索项目名称"
              value={search}
              oninput={(e): void => {
                search = e.currentTarget.value;
                page = 1;
              }}
            /><select
              aria-label="阶段表头条件"
              value={columnStage}
              onchange={(e): void => {
                columnStage = e.currentTarget.value;
                page = 1;
                query('阶段表头条件变化');
              }}
              ><option value="">阶段不限</option><option value="验证">验证</option><option value="方案"
                >方案</option
              ></select
            ><button
              onclick={(): void => {
                sort = sort === '金额降序' ? '金额升序' : '金额降序';
                page = 1;
                query('正文排序');
              }}>{sort} ↕</button
            ><button disabled={!!actionState || paused} onclick={(): void => action('XLSX · opportunity-table')}
              >导出 XLSX（模拟）</button
            ></div
          ></div
        >
        <div class="tablewrap"
          ><table
            ><thead
              ><tr
                ><th>项目 / 机会点名称</th><th>区域</th><th>阶段</th><th
                  >预签金额（{applied.currency === 'RMB' ? '元' : '美元'}）</th
                ><th>项目级别</th></tr
              ></thead
            ><tbody
              >{#each rows as i (i)}<tr
                  ><td
                    ><button
                      class="link"
                      onclick={(): string | void =>
                        scene === 'flow'
                          ? go('detail', i)
                          : (notice = `完整行导航在“跨页流程”中演示；实体键为 ${entityAt(i).id}`)}
                      >{entityAt(i).name}</button
                    ><small>{entityAt(i).id}</small></td
                  ><td>{regionLabels || ['欧洲地区部', '亚太地区部'][i % 2]}</td><td
                    ><span class="tag tag-blue">{i % 2 ? '方案' : '验证'}</span></td
                  ><td class="number"
                    >{(applied.currency === 'RMB'
                      ? 8600000 - (i * 120000)
                      : 1200000 - (i * 17000)
                    ).toLocaleString()}</td
                  ><td>{i % 2 ? '一般项目' : '重点项目'}</td></tr
                >{/each}</tbody
            ></table
          ></div
        ><div class="pagination"
          ><span>第 {page} 页 · 每页 6 条 · 演示总数 128</span>{#each [1, 2, 3] as p}<button
              class:active={page === p}
              onclick={(): void => {
                page = p;
                query(`表格翻页 ${p}`);
              }}>{p}</button
            >{/each}</div
        >{/if}
    </section>{/if}
  <footer class="footnote"
    >PROTOTYPE · 验证布局与交互；数据、候选、身份与任务均为本地模拟。周、搜索及跨窗口/刷新恢复的真实集成边界见88项清单。</footer
  >
</main>
<dialog
  bind:this={moneyPanel}
  aria-labelledby="money-title"
  class="moneydialog"
  onclose={(): boolean => (amountOpen = false)}
  oncancel={(): void => {
    amountOpen = false;
    amountError = '';
  }}
  ><div class="dialogtitle"
    ><h2 id="money-title">预签金额</h2><button aria-label="关闭金额面板" onclick={closeMoney}>×</button></div
  ><p>单位：{shown.currency === 'RMB' ? '人民币元' : '美元'} · 闭区间，可填单边</p><div class="presets"
    >{#each shown.currency === 'RMB'
      ? [
          ['全部', '', ''],
          ['≤ 200 万', '', '2000000'],
          ['200 万—1000 万', '2000000', '10000000'],
        ]
      : [
          ['全部', '', ''],
          ['≤ 1M', '', '1000000'],
          ['1M—5M', '1000000', '5000000'],
        ] as preset}<button
        onclick={(): void => {
          minDraft = preset[1];
          maxDraft = preset[2];
          amountError = '';
        }}>{preset[0]}</button
      >{/each}</div
  ><label
    >最小金额<input
      aria-label="最小金额"
      aria-describedby="amount-error"
      inputmode="decimal"
      bind:value={minDraft}
      placeholder="不限"
    /></label
  ><label
    >最大金额<input
      aria-label="最大金额"
      aria-describedby="amount-error"
      inputmode="decimal"
      bind:value={maxDraft}
      placeholder="不限"
    /></label
  ><div id="amount-error" class="error" role="alert">{amountError}</div><p class="draftnote"
    >面板草稿：{minDraft || '不限'} ～ {maxDraft || '不限'}；已应用：{amounts}</p
  ><div class="dialogfoot"
    ><Button
      onclick={(): void => {
        closeMoney();
        log('取消金额面板草稿；已应用与查询数保持');
      }}>取消</Button
    ><Button variant="primary" onclick={applyMoney}>确定</Button></div
  ></dialog
>
{#if inspect}<aside class="inspector"
    ><div><b>状态观察</b><button onclick={(): boolean => (inspect = false)}>关闭</button></div><p
      >模拟提交：{queries} · 滚动：{scrollNote || '0px'}</p
    ><details open><summary>已应用值</summary><pre>{JSON.stringify(applied, null, 2)}</pre></details><details
      ><summary>模拟有效请求（非真实 DQE）</summary><pre>{JSON.stringify(effectiveRequest, null, 2)}</pre></details
    ><details open
      ><summary>有效维度条件（双选是/否不加条件）</summary><pre>{JSON.stringify(effectiveDimensions, null, 2)}</pre
      ></details
    ><details
      ><summary>草稿与候选</summary><pre
        >{JSON.stringify(
          {
            pendingPatch,
            amountOpen,
            minDraft,
            maxDraft,
            amountError,
            candidate,
            modelState,
            collabState,
            generation,
            contextReady,
            queryPending,
          },
          null,
          2,
        )}</pre
      ></details
    ><details
      ><summary>当前视图与来源快照</summary><pre
        >{JSON.stringify(
          {
            page,
            sort,
            tab,
            search,
            columnStage,
            entity,
            expanded,
            revision,
            stack,
          },
          null,
          2,
        )}</pre
      ></details
    ><details><summary>任务捕获的已应用快照</summary><pre>{JSON.stringify(lastExport, null, 2)}</pre></details><h3
      >事件记录</h3
    >{#each events as e}<p class="event">{e}</p>{/each}</aside
  >{/if}
{#if coverage}<aside class="coverage"
    ><div><b>88项原型覆盖与边界</b><button onclick={(): boolean => (coverage = false)}>关闭</button></div><p
      >每项明确列出场景、操作步骤和集成边界；“交互样例”仅指本地演示，不表示生产实现。没有默认的“已完成”标签。</p
    >{#each features as f}{@const c = coverageFor(f.id)}<div class="coverageitem"
        ><div class="feature"><code>{f.id}</code><span>{f.label}</span><small>{c.status}</small></div><p
          >{c.note}</p
        ><button
          onclick={(): void => {
            chooseScene(c.scene);
            coverage = false;
            if (c.scene === 'dense') {
              expanded = true;
            }
          }}>查看场景：{scenes.find((s): boolean => s[0] === c.scene)?.[1]}</button
        ><small>{c.steps}</small></div
      >{/each}</aside
  >{/if}
{#if import.meta.env.DEV}<nav class="switcher" aria-label="原型布局比较"
    ><button aria-label="上一布局" onclick={(): void => cycle(-1)}>←</button><div
      ><small>布局比较 · 内部视觉 A</small><b>{variant} · {layouts.find((x): boolean => x[0] === variant)?.[1]}</b></div
    ><button aria-label="下一布局" onclick={(): void => cycle(1)}>→</button></nav
  >{/if}

<style>
 :global(*){box-sizing:border-box} :global(body){margin:0;background:#eaeef3;color:#252b35;font:13px/1.5 'PingFang SC','Microsoft YaHei',sans-serif} :global(button),:global(input){font:inherit} :global(button){cursor:pointer} :global(button:disabled){cursor:not-allowed} :global(button:focus-visible),:global(input:focus-visible),:global(summary:focus-visible){outline:2px solid #1476ff;outline-offset:3px} :global(button){color:inherit}
 .lab{background:#172b48;color:#fff;padding:16px 28px 14px}.labtop{display:flex;align-items:center;gap:10px}.labtop>div{flex:1}.labtop b{font-size:17px}.prototype{margin-left:12px;color:#b4c9e6;font-size:12px}.lab button{background:#ffffff0b;border:1px solid #ffffff24;color:#d3deed;border-radius:5px;padding:5px 10px}.lab button.active{background:#fff;color:#1758a5;border-color:#fff}.labtools{display:flex;gap:20px;justify-content:space-between;margin:14px 0 10px;flex-wrap:wrap}.scenes{display:flex;gap:5px;flex-wrap:wrap}.widths{display:flex;gap:5px;align-items:center;font-size:12px}.laboptions{display:flex;gap:18px;align-items:center;flex-wrap:wrap;color:#c5d1e0;font-size:12px}.laboptions label{display:flex;align-items:center;gap:5px}.laboptions>span{margin-left:auto;color:#a7b9ce}
 .canvas{margin:0 auto;padding:0 24px 100px;background:#f7f7f8;min-height:calc(100vh - 150px);--surface:#fff;--text:#252b35;--border:#e5e8ed;container-type:inline-size;color:var(--text)}.breadcrumb{height:46px;display:flex;gap:8px;align-items:center;color:#6c7380;font-size:12px}.breadcrumb>small{margin-left:auto;color:#939aa5;font-size:11px}.ioc-header{padding:22px 32px;background:var(--surface);display:flex;flex-direction:column;gap:16px;position:relative;border-bottom:1px solid var(--border)}.identity{min-width:0}.titleline{display:flex;align-items:flex-start;gap:12px}h1{font-size:24px;line-height:36px;margin:0 40px 0 0;font-weight:700;overflow-wrap:anywhere}.back{border:0;background:transparent;font-size:25px;padding:0;line-height:36px;flex:none}.description{margin:7px 0 0;font-size:12px;color:#858b95}.refresh{display:inline-block;margin-left:16px}.tags{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px}.code{color:#6d7582;margin-right:8px}.tag{display:inline-block;padding:2px 8px;white-space:nowrap;font-size:11px;background:#eef1f6;color:#627189;border-radius:3px}.tone-0{background:#eaf3ff;color:#176cce}.tone-1{background:#edf8f0;color:#32915b}.tone-2{background:#fff2e3;color:#b97829}
 .filterarea{min-width:0}.filters{display:flex;gap:12px 16px;align-items:flex-start;flex-wrap:wrap;position:relative}.filters.collapsed{max-height:36px;overflow:hidden}.field{display:flex;gap:8px;align-items:center;min-height:32px;max-width:100%;position:relative;flex-shrink:0}.field>span{color:#666e7b;white-space:nowrap}.field :global(.mc-ui-date-picker){max-width:230px}.period-field{flex-shrink:1;min-width:0}.field :global(.mc-ui-select){width:135px}.field input{border:1px solid #c9cdd4;border-radius:5px;padding:5px;background:var(--surface);color:inherit}.dependent{font-size:10px;position:absolute;bottom:-10px;right:2px;color:#aaa}.segmented{display:flex}.segmented button{height:30px;width:43px;border:1px solid #c9cdd4;background:var(--surface);font-size:11px}.segmented button:first-child{border-radius:4px 0 0 4px}.segmented button:last-child{border-radius:0 4px 4px 0}.segmented .chosen{color:#1476ff;border-color:#1476ff;background:#eef5ff}.amount{height:32px;padding:0 10px;background:var(--surface);border:1px solid #c9cdd4;border-radius:5px;min-width:174px;text-align:left;max-width:100%}.flag{height:32px;display:flex;align-items:center;gap:5px}.expand{display:block;margin:12px auto -10px;background:none;border:0;color:#1476ff;font-size:12px}.summary{border-top:1px solid var(--border);padding-top:12px;font-size:11px;color:#7e8795;display:flex;gap:6px;align-items:center;flex-wrap:wrap}.summarytag{background:#f1f5fa;border-radius:3px;padding:3px 7px;color:#5c7490}
 .actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.actions>button,.actions summary{border:1px solid #d9dee5;border-radius:4px;padding:5px 9px;background:var(--surface);font-size:12px}.actions details{position:relative}.menu{position:absolute;right:0;top:34px;z-index:3;width:200px;background:var(--surface);padding:8px;border:1px solid var(--border);box-shadow:0 4px 18px #0002}.menu button{display:block;text-align:left;border:0;background:none;padding:8px;width:100%}.layout-B{display:grid;grid-template-columns:minmax(240px,1fr) minmax(0,2fr)}.layout-B .identity{grid-column:1;grid-row:1 / span 2;border-right:1px solid var(--border);padding-right:24px}.layout-B .filterarea{grid-column:2}.layout-B .actions{grid-column:2}.layout-B .summary{grid-column:1 / -1}.layout-C .identity{order:2;border-top:1px solid var(--border);padding-top:16px}.layout-C .filterarea{order:1}.layout-C .actions{order:3}.layout-C .summary{order:4}.layout-C h1{font-size:21px}
 .scope{display:flex;gap:18px;flex-wrap:wrap;align-items:center;padding:15px 0;color:#7c8593;font-size:11px}.scope b{font-weight:500;color:#546171}.querycount{margin-left:auto;background:#eaf1fa;color:#507399;padding:3px 8px;border-radius:3px}.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin-bottom:18px}.metrics>div{background:var(--surface);padding:22px 24px;border:1px solid var(--border);border-radius:6px}.metrics span{font-size:12px;color:#727d8e}.metrics strong{display:block;font-size:28px;font-weight:600;margin:10px 0}.metrics strong small{font-size:11px;font-weight:400;margin-left:8px;color:#8a94a3}.metrics em{font-style:normal;font-size:10px;color:#9aa3b1}.bodypanel{background:var(--surface);border:1px solid var(--border);border-radius:6px;overflow:hidden}.bodytop{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:0 24px;border-bottom:1px solid var(--border)}.bodytop>span{font-size:10px;color:#a0a7b2}.tabs{display:flex;gap:24px}.tabs button{border:0;background:none;padding:16px 0;border-bottom:2px solid transparent;color:#838b97}.tabs .active{color:#1476ff;border-color:#1476ff}.tabletools{padding:18px 24px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.tabletools>div{display:flex;gap:8px;flex-wrap:wrap}.tabletools input{height:30px;padding:0 10px;border:1px solid #d5dae2;border-radius:4px;background:var(--surface);color:inherit;max-width:100%}.tabletools button,.pagination button,.flowbar>button{border:1px solid #d7dde5;border-radius:4px;padding:5px 10px;background:var(--surface);font-size:12px}.tabletools small{color:#999}.tabletools b{font-weight:500;color:#1476ff;margin-left:8px}.tablewrap{overflow:auto}table{width:100%;border-collapse:collapse;text-align:left;white-space:nowrap;font-size:12px}th{background:#f5f7fa;padding:12px 24px;color:#747e8f;font-weight:500}td{padding:13px 24px;border-top:1px solid var(--border)}td small{display:block;font-size:10px;color:#a2a9b4;margin-top:3px}.link{background:none;border:0;color:#256ab7;padding:0;font-size:12px}.number{font-variant-numeric:tabular-nums}.pagination{display:flex;align-items:center;gap:8px;padding:18px 24px;font-size:11px;color:#8a93a1}.pagination>span{margin-right:auto}.pagination .active{background:#1476ff;color:#fff;border-color:#1476ff}.detailbody{padding:32px;display:grid;grid-template-columns:1fr 1fr;gap:40px}.detailbody small{display:block;color:#8791a0;margin-bottom:10px}.detailbody b{font-weight:500}.footnote{font-size:10px;color:#9ba4b1;margin-top:20px}.flowbar{display:flex;gap:12px;padding:16px 20px;margin-bottom:16px;background:#ecf3ff;align-items:center;flex-wrap:wrap}.flowbar>span{margin-right:auto;color:#4f76a5;font-size:12px}.contract-note{padding:16px;background:#edf5ff;color:#517ba6;margin-bottom:18px;font-size:12px}.time-options,.edge-options{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:14px 20px;background:var(--surface);border-top:1px solid var(--border)}.time-options button,.edge-options button{background:var(--surface);border:1px solid #d4dbe5;border-radius:4px;padding:5px 10px}.edge-options .active{color:#1476ff;background:#edf5ff}.draft{font-size:10px;color:#9a8c77;margin-left:auto}.restored,.notice,.status{margin-top:12px;padding:12px 16px;font-size:12px;background:#eaf6ef;color:#3a8253}.notice,.status{background:#fff5df;color:#9a752a}.notice button{float:right;border:0;background:none}.status button{margin-left:16px;border:0;background:none;color:#1476ff}
 .moneydialog{border:0;border-radius:10px;padding:24px;width:420px;max-width:calc(100vw - 24px);color:#303949;box-shadow:0 20px 80px #0004}.moneydialog::backdrop{background:#0f233e55}.dialogtitle{display:flex;align-items:center;justify-content:space-between}.dialogtitle h2{margin:0;font-size:18px}.dialogtitle button{border:0;background:none;font-size:23px}.moneydialog p{font-size:12px;color:#7d8796}.presets{display:flex;gap:8px;margin:18px 0;flex-wrap:wrap}.presets button{background:#f5f8fd;border:1px solid #d6e0ef;padding:6px 10px;border-radius:4px;color:#587dab;font-size:12px}.moneydialog>label{display:flex;gap:16px;align-items:center;margin:12px 0}.moneydialog input{padding:8px;border:1px solid #cdd5e0;border-radius:4px;min-width:0;flex:1}.error{color:#c63b3b;font-size:12px;min-height:20px}.draftnote{background:#f4f6f9;padding:10px}.dialogfoot{display:flex;justify-content:flex-end;gap:12px;margin-top:20px}.switcher{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);display:flex;gap:18px;align-items:center;padding:9px 15px;border-radius:50px;background:#162d4d;color:#fff;box-shadow:0 5px 24px #0b254a38;z-index:10;white-space:nowrap}.switcher button{background:none;border:1px solid #ffffff35;border-radius:50%;color:#fff;width:32px;height:32px}.switcher small{display:block;color:#a7bedc;font-size:9px}.switcher b{font-size:12px;font-weight:500}
 .inspector,.coverage{position:fixed;right:0;top:0;height:100vh;width:370px;max-width:100vw;background:#fff;color:#344158;box-shadow:-10px 0 40px #17325b24;z-index:20;overflow:auto;padding:20px;font-size:12px}.inspector>div,.coverage>div:first-child{display:flex;justify-content:space-between;align-items:center}.inspector button,.coverage button{border:0;background:#edf3fc;padding:5px 10px;color:#4271a8;border-radius:4px}.inspector pre{padding:10px;background:#f5f7fa;overflow:auto;font-size:11px}.event{padding:9px 0;border-bottom:1px solid #edf0f5;font-size:11px}.coverage p{font-size:12px;color:#7b8595}.feature{display:flex;gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid #eee}.feature code{color:#1476ff;font-size:11px}.feature small{margin-left:auto;color:#9aa3b1;font-size:10px}.dark{--surface:#1e2b3e;--text:#e0e6ee;--border:#354359;background:#162235}.dark th{background:#25354c;color:#bac6d6}.dark .scope,.dark .description,.dark .field>span{color:#a8b6c9}.dark .tag{opacity:.9}.dark :global(.mc-ui-theme){--tv-base-color-bg-1:#1e2b3e}.dark .summarytag{background:#263c59;color:#bed4f0}
 @container (max-width:900px){.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.layout-B{display:flex}.layout-B .identity{border-right:0;padding-right:0}.breadcrumb>small{display:none}.bodytop>span{display:none}}
 @container (max-width:500px){.ioc-header{padding:20px 16px}.field{flex-wrap:wrap;flex-basis:100%;width:100%;gap:8px}.field>span{width:60px}.field :global(.select){flex:1;width:150px}.field :global(.mc-ui-date-picker){max-width:210px}.metrics{gap:10px}.metrics>div{padding:16px 12px}.metrics strong{font-size:20px}.metrics strong small{display:block}.scope{gap:8px}.querycount{margin-left:0}.tabletools{padding:16px}.bodytop{padding:0 16px}.titleline h1{margin-right:0;font-size:22px}.refresh{margin:5px 0 0}.detailbody{grid-template-columns:1fr;padding:24px}.draft{margin-left:0}}
 @media(max-width:600px){.lab{padding:14px 16px}.labtop{flex-wrap:wrap}.labtop>div{flex-basis:100%}.laboptions>span{margin-left:0}.canvas{padding:0 12px 100px}.prototype{font-size:10px}.widths{flex-wrap:wrap}.labtools{gap:10px}.scenes button{font-size:11px}}

 .labsettings{margin-top:12px;border-top:1px solid #ffffff25;padding-top:10px;font-size:12px}.labsettings summary{cursor:pointer;color:#c5d7ef}.settingrow{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;margin:12px 0}.settingrow>b{width:58px;color:#a9bfdc}.settingrow label{display:flex;gap:5px;align-items:center}.settingrow select,.settingrow input:not([type=checkbox]){font:inherit;max-width:220px;padding:4px 6px;background:#fff;border:1px solid #59728f;border-radius:4px;color:#283c58}.draftbanner{padding:12px;background:#e9f1ff;color:#426d9f;overflow-wrap:anywhere}.draftbanner button{margin-left:10px}.emptybody{padding:60px 24px;text-align:center;background:var(--surface);border:1px solid var(--border);color:#8793a3;margin:16px 0}.period-info{font-size:11px;color:#8a94a3;margin-bottom:14px}.tag-blue{background:#eaf3ff;color:#176cce}.tag-green{background:#edf8f0;color:#32915b}.tag-amber{background:#fff2e3;color:#b97829}.tag-neutral{background:#eef1f6;color:#627189}.coverageitem{padding-bottom:16px;border-bottom:1px solid #e5eaf1}.coverageitem>small{display:block;color:#778496;margin-top:6px}.coverageitem p{margin:5px 0}.tabletools select{max-width:130px;font:inherit;border:1px solid #d5dae2;border-radius:4px;background:var(--surface);color:inherit}.dark :global(.period-filter){color:var(--text)}.dark :global(.period-filter .segments),.dark :global(.period-filter .segments button){background:var(--surface);color:var(--text)}
</style>
