<svelte:options css="injected" />
<script lang="ts">
  // Copied from OpenTiny OS Theme 3.32.0 Switch reference implementation.
  const {
    value = false,
    onchange,
    disabled = false,
    mini = false,
    label,
    id,
  }: {
    value?: boolean;
    onchange?: (value: boolean) => void;
    disabled?: boolean;
    mini?: boolean;
    label: string;
    id?: string;
  } = $props();
</script>

<button
  type="button"
  role="switch"
  aria-checked={value}
  aria-label={label}
  {id}
  {disabled}
  class="mc-switch"
  class:mini
  class:checked={value}
  onclick={(): void => onchange?.(!value)}
>
  <span aria-hidden="true"></span>
</button>

<style>
  .mc-switch {
    box-sizing: border-box;
    display: inline-block;
    position: relative;
    vertical-align: middle;
    font: inherit;
    width: 36px;
    height: 18px;
    padding: 0;
    margin: 0;
    border: 0;
    border-radius: 15px;
    background: var(--tv-color-bg-control-unactive, #c2c2c2);
    cursor: pointer;
    flex: none;
    transition: background-color 0.2s ease-in-out;
  }
  .mc-switch.checked {
    background: var(--tv-color-bg-active-control, #1476ff);
  }
  .mc-switch:disabled {
    background: var(--tv-color-border-disabled, #dbdbdb);
    cursor: not-allowed;
  }
  .mc-switch.checked:disabled {
    background: #b3d6ff;
  }
  .mc-switch span {
    position: absolute;
    left: 2px;
    top: 2px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--tv-color-bg-3, #ffffff);
    transition: left 0.2s ease-in-out;
  }
  .mc-switch.checked span {
    left: calc(100% - 16px);
  }
  .mc-switch.mini {
    width: 30px;
    height: 16px;
  }
  .mini span {
    width: 12px;
    height: 12px;
  }
  .mini.checked span {
    left: calc(100% - 14px);
  }
  .mc-switch:focus-visible {
    outline: 2px solid var(--tv-color-bg-active-control, #1476ff);
    outline-offset: 2px;
  }
</style>
