<svelte:options css="injected" />
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { setCollapse, type CollapseItemName, type CollapseValue } from './collapse-context';

  // Copied from OpenTiny OS Theme 3.32.0 Collapse reference implementation.
  let {
    value = $bindable<CollapseValue>([]),
    accordion = false,
    compact = false,
    onchange,
    children,
  }: {
    value?: CollapseValue;
    accordion?: boolean;
    compact?: boolean;
    onchange?: (value: CollapseValue) => void;
    children?: Snippet;
  } = $props();

  const names = $derived.by((): CollapseItemName[] => {
    if (Array.isArray(value)) {
      return value;
    }
    return value === '' ? [] : [value];
  });

  function isOpen(name: CollapseItemName): boolean {
    return accordion ? names[0] === name : names.includes(name);
  }

  function toggle(name: CollapseItemName): void {
    const opened = isOpen(name);
    let next: CollapseValue;
    if (accordion) {
      next = opened ? '' : name;
    } else {
      next = opened ? names.filter((item): boolean => item !== name) : [...names, name];
    }
    value = next;
    onchange?.(next);
  }

  setCollapse({
    isOpen,
    toggle,
    get compact(): boolean {
      return compact;
    },
  });
</script>

<div class="mc-ui-collapse" class:compact>{@render children?.()}</div>

<style>
  .mc-ui-collapse {
    border-bottom: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .mc-ui-collapse.compact {
    display: flex;
    flex-direction: column;
    gap: 8px;
    border-bottom: 0;
  }
</style>
