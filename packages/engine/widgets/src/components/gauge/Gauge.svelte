<svelte:options css="injected" />
<script lang="ts">
  import { getContext } from 'svelte';
  import { useRuntimeLocale } from '../../shared/contexts/locale-context';
  import { STATIC_EXPORT_CONTEXT } from '../../shared/contexts/widget-contexts';
  import { resolveComponentValue } from '../../shared/component-value';
  import type { GaugeProps } from '@metriccanvas/page/internal';
  import type { NamedDataSlots } from '../../shared/component-data';
  import { fieldValue, resolveField } from '../../shared/component-data';
  import { fieldUnitText } from '../../shared/formatting/field-presentation';
  import { finiteNumber, formatValue, hasDisplayValue } from '../../shared/formatting/value-format';
  import { gaugeArc, gaugeProgress } from './gauge';

  /**
   * 仪表(纯渲染):读第一行的一个度量,画环形进度。
   * 交互由统一运行时挂接,组件本身不上抛。
   */
  interface Props {
    data: NamedDataSlots;
    props: GaugeProps;
    onclick?: () => void;
  }

  const { data, props, onclick }: Props = $props();

  const readLocale = useRuntimeLocale();
  const locale = $derived(readLocale());
  const staticExport = getContext<boolean>(STATIC_EXPORT_CONTEXT) ?? false;
  const loading = $derived(!staticExport && Object.values(data).some((slot): boolean => slot?.sourceStatus === 'loading'));
  const resolved = $derived(resolveComponentValue(props, data, props.emptyBehavior));
  const raw = $derived(resolved.read());
  const numeric = $derived(finiteNumber(raw));
  const min = $derived(props.min ?? 0);
  const max = $derived(props.max ?? 100);
  const progress = $derived(numeric === undefined ? 0 : gaugeProgress(numeric, min, max));
  const display = $derived(formatValue(raw, resolved.format, resolved.missingText, { unit: resolved.unit, displayUnit: props.unit, locale }));
  const unitLabel = $derived(fieldUnitText(props.unit, resolved.format, display, locale));
  const track = gaugeArc(1, 36);
  const valueArc = $derived(gaugeArc(progress, 36));
</script>

<div class:mini={props.variant === 'mini'} class="gauge">
  {#if props.title}<h3 class="mc-data-heading">{props.title}</h3>{/if}
  <div class="gauge-plot" class:loading aria-busy={loading} inert={loading}>
  {#if onclick}
    <button type="button" class="dial" {onclick}>
      <svg viewBox="-48 -48 96 96" aria-hidden="true">
        <path class="track" d={track} />
        <path class="value" d={valueArc} />
      </svg>
      <div class="reading">
        <strong>{display}</strong>
        {#if hasDisplayValue(raw) && unitLabel}<span>{unitLabel}</span>{/if}
      </div>
    </button>
  {:else}
    <div class="dial">
      <svg viewBox="-48 -48 96 96" aria-hidden="true">
        <path class="track" d={track} />
        <path class="value" d={valueArc} />
      </svg>
      <div class="reading">
        <strong>{display}</strong>
        {#if hasDisplayValue(raw) && unitLabel}<span>{unitLabel}</span>{/if}
      </div>
    </div>
  {/if}
  </div>
  {#if props.label}<p>{props.label}</p>{/if}
</div>

<style>
  .gauge-plot { position: relative; }
  .loading .dial { filter: grayscale(1); opacity: 0.4; pointer-events: none; }

  /* 表面经 --mc-gauge-* 可被页面布局形态覆写:报表形态里仪表借用所在
     组件单元格的外观(缺省无表面),看板形态需要它自己就是一张白卡。 */
  .gauge {
    box-sizing: border-box;
    display: flex;
    width: 100%;
    min-width: 0;
    flex: 1;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: var(--mc-gauge-padding, 12px 10px);
    background: var(--mc-gauge-surface, transparent);
    border: var(--mc-gauge-border, 0);
    border-radius: var(--mc-gauge-radius, 0);
  }
  h3 {
    margin: 0 0 calc(var(--mc-card-title-margin-bottom, 8px) - 8px);
    color: var(--mc-card-title-color, #121e3b);
    font-size: var(--mc-card-title-font-size, 16px);
    font-weight: var(--mc-card-title-font-weight, 600);
    line-height: var(--mc-card-title-line-height, 24px);
  }
  .dial {
    position: relative;
    display: grid;
    width: var(--mc-gauge-dial-size, 112px);
    height: var(--mc-gauge-dial-size, 112px);
    place-items: center;
    padding: 0;
    background: transparent;
    border: 0;
  }
  button.dial {
    cursor: pointer;
  }
  svg {
    width: var(--mc-gauge-dial-size, 112px);
    height: var(--mc-gauge-dial-size, 112px);
  }
  .track,
  .value {
    fill: none;
    stroke-linecap: round;
    stroke-width: 8;
  }
  .track {
    stroke: #e4e4e7;
  }
  .value {
    stroke: #2563eb;
  }
  .reading {
    position: absolute;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
  }
  strong {
    color: #18181b;
    font-size: 20px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  span,
  p {
    margin: 0;
    color: #71717a;
    font-size: 12px;
  }
  .mini {
    --mc-gauge-dial-size: 112px;

    box-sizing: border-box;
    width: 100%;
    max-width: 120px;
    height: auto;
    min-height: 128px;
    min-width: 0;
    flex: none;
    justify-content: flex-start;
    gap: 4px;
    padding: 0;
    text-shadow: 0 1px 5px rgb(0 0 0 / 0.05);
  }
  .mini .gauge-plot {
    display: flex;
    width: 100%;
    justify-content: center;
  }
  .mini .dial {
    position: relative;
    width: calc(100% - 8px);
    max-width: 112px;
    height: auto;
    aspect-ratio: 1;
  }
  .mini .dial svg {
    width: 100%;
    height: 100%;
  }
  .mini .reading {
    flex-direction: row;
    align-items: baseline;
    gap: 0;
  }
  .mini strong {
    font-size: 24px;
    font-weight: 400;
    line-height: 24px;
  }
  .mini .reading span {
    margin-left: 1px;
    font-size: 12px;
    line-height: 14px;
  }
  .mini p {
    position: static;
    width: 100%;
    min-height: 28px;
    height: auto;
    margin: 0 auto;
    color: #777;
    font-size: 12px;
    line-height: 14px;
    text-align: center;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
</style>
