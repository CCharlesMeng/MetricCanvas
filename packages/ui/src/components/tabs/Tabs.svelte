<svelte:options css="injected" />
<script lang="ts">
  import Theme from '../../shared/Theme.svelte';
  import { useUiMessages } from '../../shared/messages';
  import type { UiOption } from '../../types';
  const readUi = useUiMessages();
  const {
    options,
    value,
    onchange,
    label,
  }: { options: UiOption[]; value: string; onchange?: (value: string) => void; label?: string } =
    $props();
  const effectiveLabel = $derived(label ?? readUi().tabsLabel);
  function nextTabIndex(key: string, current: number, count: number): number {
    if (key === 'Home') {
      return 0;
    }
    if (key === 'End') {
      return count - 1;
    }
    const step = key === 'ArrowRight' ? 1 : -1;
    return (current + step + count) % count;
  }
  function keys(event: KeyboardEvent): void {
    const items = options.filter((o): boolean => !o.disabled);
    let index = items.findIndex((o): boolean => o.value === value);
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      return;
    }
    event.preventDefault();
    index = nextTabIndex(event.key, index, items.length);
    if (items[index]) {
      onchange?.(items[index].value);
      (event.currentTarget as HTMLElement)
        .querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
        [index]?.focus();
    }
  }
</script>
<Theme>
  <div class="mc-ui-tabs">
    <div class="mc-ui-tabs__header is-top">
      <div class="mc-ui-tabs__nav-wrap is-top">
        <div class="mc-ui-tabs__nav-scroll">
          <div
            class="mc-ui-tabs__nav is-top"
            role="tablist"
            tabindex="-1"
            aria-label={effectiveLabel}
            onkeydown={keys}
          >
            {#each options as option(option.value)}
              <button
                class="mc-ui-tabs__item is-top"
                class:is-active={value === option.value}
                role="tab"
                aria-selected={value === option.value}
                tabindex={value === option.value ? 0 : -1}
                class:is-disabled={option.disabled}
                disabled={option.disabled}
                onclick={(): void => onchange?.(option.value)}
              >
                <span class="mc-ui-tabs__item__title">{option.label}</span>
              </button>
            {/each}
          </div>
        </div>
      </div>
    </div>
  </div>
</Theme>
<style>button{border:0;background:none;font:inherit}button:focus-visible{outline:2px solid var(--tv-Tabs-active-text-color,#191919)!important;outline-offset:-2px}button.is-active{box-shadow:inset 0 -2px var(--tv-Tabs-active-text-color,#191919)}</style>
