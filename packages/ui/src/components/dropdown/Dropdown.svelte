<svelte:options css="injected" />
<script lang="ts">
  import { popoverPosition, observePopover, movePopoverFocus } from '../../shared/popover';
  import Theme from '../../shared/Theme.svelte';
  import Button from '../button/Button.svelte';
  import { useUiMessages } from '../../shared/messages';
  import type { UiOption } from '../../types';
  const readUi = useUiMessages();
  const {
    label,
    options,
    onselect,
    disabled = false,
  }: {
    label?: string;
    options: UiOption[];
    onselect?: (value: string) => void;
    disabled?: boolean;
  } = $props();
  const effectiveLabel = $derived(label ?? readUi().more);
  let anchor: HTMLDivElement;
  let popup: HTMLDivElement;
  let open = $state(false);
  let x = $state(0);
  let y = $state(0);
  function place(): void {
    const rect = popoverPosition(anchor, popup);
    x = rect.left;
    y = rect.top;
    if (!rect.visible) {
      close();
    }
  }
  function show(): void {
    if (disabled) {
      return;
    }
    popup.showPopover();
    open = true;
    place();
    popup.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }
  function close(): void {
    popup.hidePopover();
    open = false;
    anchor.querySelector('button')?.focus({ preventScroll: true });
  }
  function keys(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else {
      movePopoverFocus(e, popup);
    }
  }
  $effect((): (() => void) | undefined => {
    if (open) {
      return observePopover(anchor, place, popup);
    }
    return undefined;
  });
  $effect((): void => {
    if (disabled && open) {
      close();
    }
  });
</script>
<Theme>
  <div bind:this={anchor} class="mc-ui-dropdown">
    <Button {disabled} onclick={show} ariaLabel={effectiveLabel}>{effectiveLabel}</Button>
  </div><div
    bind:this={popup}
    class="mc-ui-dropdown-menu"
    popover="auto"
    ontoggle={(event): boolean => open = event.newState === 'open'}
    role="menu"
    tabindex="-1"
    aria-label={effectiveLabel}
    style:left="{x}px"
    style:top="{y}px"
    onkeydown={keys}
  >
    {#each options as option(option.value)}
      <button
        class="mc-ui-dropdown-item"
        role="menuitem"
        class:is-disabled={option.disabled}
        disabled={option.disabled}
        onclick={(): void => {onselect?.(option.value);close();}}
      >{option.label}</button>
    {/each}
  </div>
</Theme>
<style>.mc-ui-dropdown-menu[popover]{position:fixed;inset:auto;border:0;margin:0;padding:4px 0;max-width:calc(100vw - 16px);max-height:60vh;overflow:auto}button{display:block;width:100%;text-align:left;border:0;background:transparent;font:inherit;padding:0 16px}button:hover,button:focus-visible{background:#f5f5f5}</style>
