<svelte:options css="injected" />
<script lang="ts">
  import { flushSync, type Snippet } from 'svelte';

  interface DataAttributes {
    [key: `data-${string}`]: string | undefined;
  }

  const {
    value = false,
    label = '',
    children,
    onchange,
    disabled = false,
    indeterminate = false,
    name,
    id,
    ...rest
  }: {
    value?: boolean;
    label?: string;
    children?: Snippet;
    onchange?: (value: boolean) => void;
    disabled?: boolean;
    indeterminate?: boolean;
    name?: string;
    id?: string;
  } & DataAttributes = $props();

  function toggle(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    if (!disabled) {
      flushSync((): void => {
        onchange?.(!value);
      });
    }
    // Browsers toggle both native properties before dispatching change.
    input.checked = value;
    input.indeterminate = indeterminate;
  }
</script>

<label class="mc-checkbox" class:inactive={disabled} {...rest}>
  <input type="checkbox" checked={value} {indeterminate} {disabled} {id} {name} onchange={toggle} />
  <!-- OpenTiny 3.32.0 Check / Halfselect / CheckedSur icon paths (MIT). -->
  <span class="symbol">
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill-rule="evenodd">
      {#if indeterminate}
        <path class="selected" d="M4 0h8c2.2 0 4 1.79 4 4v8c0 2.2-1.8 4-4 4H4c-2.21 0-4-1.8-4-4V4c0-2.21 1.79-4 4-4Zm6 5H6c-.56 0-1 .44-1 1v4c0 .55.44 1 1 1h4c.55 0 1-.45 1-1V6c0-.56-.45-1-1-1Z" />
        <path class="mark" d="M6 5h4c.55 0 1 .44 1 1v4c0 .55-.45 1-1 1H6c-.56 0-1-.45-1-1V6c0-.56.44-1 1-1Z" />
      {:else if value}
        <path class="selected" d="M4 16h8c2.2 0 4-1.8 4-4V4c0-2.21-1.8-4-4-4H4C1.79 0 0 1.79 0 4v8c0 2.2 1.79 4 4 4Zm3.26-4.38 5.99-6.43a.6.6 0 1 0-.88-.82L6.8 10.35 3.6 7.19a.6.6 0 1 0-.84.86l3.64 3.59c.28.28.57.26.86-.02Z" />
        <path class="mark" d="M13.25 5.17 7.26 11.6c-.29.29-.58.3-.86.02L2.76 8.03a.6.6 0 0 1-.01-.85c.24-.24.61-.24.85 0l3.2 3.15 5.57-5.98a.6.6 0 0 1 .85-.02c.24.22.26.6.03.84Z" />
      {:else}
        <path class="surface" d="M16 4c0-2-2-4-4-4H4C2 0 0 2 0 4v8c0 2 2 4 4 4h8c2 0 4-2 4-4V4Z" />
        <path class="border" d="M16 4c0-2.21-1.8-4-4-4H4C1.79 0 0 1.79 0 4v8c0 2.2 1.79 4 4 4h8c2.2 0 4-1.8 4-4V4Zm-1 0c0-1.66-1.35-3-3-3H4C2.34 1 1 2.34 1 4v8c0 1.65 1.34 3 3 3h8c1.65 0 3-1.35 3-3V4Z" />
      {/if}
    </svg>
  </span>
  <span class="label-text">{#if children}{@render children()}{:else}{label}{/if}</span>
</label>

<style>
  .mc-checkbox {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--tv-color-text, #191919);
    font-size: var(--tv-font-size-default, 14px);
    line-height: 1.4;
    cursor: pointer;
    user-select: none;
  }
  input {
    position: absolute;
    opacity: 0;
    width: 16px;
    height: 16px;
    margin: 0;
    cursor: inherit;
  }
  .symbol {
    font-size: 0;
    line-height: 1;
    pointer-events: none;
    flex: none;
  }
  svg {
    vertical-align: middle;
  }
  .surface {
    fill: transparent;
  }
  .border {
    fill: var(--tv-color-border, #c2c2c2);
  }
  input:hover + .symbol .border {
    fill: var(--tv-color-border-active, #191919);
  }
  .selected {
    fill: var(--tv-color-bg-active-control, #1476ff);
  }
  .mark {
    fill: var(--tv-color-text-inverse, #fff);
  }
  .inactive {
    color: var(--tv-color-text-disabled, #c2c2c2);
    cursor: not-allowed;
  }
  .inactive .surface {
    fill: var(--tv-color-bg-disabled, #f0f0f0);
  }
  .inactive .border,
  .inactive input:hover + .symbol .border,
  .inactive .selected {
    fill: var(--tv-color-border-disabled, #dbdbdb);
  }
  input:focus-visible + .symbol {
    outline: 2px solid var(--tv-color-bg-active-control, #1476ff);
    outline-offset: 2px;
    border-radius: 4px;
  }
</style>
