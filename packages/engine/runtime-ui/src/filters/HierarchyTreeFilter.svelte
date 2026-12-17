<svelte:options css="injected" />
<script lang="ts">
  import { Selection, type TreeSelection } from '@metriccanvas/ui';
  import type { DimensionValuesSnapshot } from '../../../runtime/src';
  import type { FilterHierarchyLevel } from '@metriccanvas/page/internal';
  import { useRuntimeLocale, useUiMessages } from '../../../widgets/src/internal';
  import {
    hierarchyNodeKey,
    hierarchyTreeOptions,
    hierarchyTreeSelection,
    hierarchyTreeStatus,
  } from './hierarchy-tree';

  const readLocale = useRuntimeLocale();
  const readUi = useUiMessages();
  const ui = $derived(readUi());

  const {
    label,
    emptyLabel,
    levels,
    level,
    values,
    snapshot,
    structural = true,
    treeSelection = 'independent',
    required = false,
    searchable = true,
    disabled = false,
    onretry,
    onchange,
  }: {
    label?: string;
    emptyLabel?: string;
    levels: FilterHierarchyLevel[];
    level: string;
    values: string[];
    snapshot: DimensionValuesSnapshot;
    structural?: boolean;
    treeSelection?: TreeSelection;
    required?: boolean;
    searchable?: boolean;
    disabled?: boolean;
    onretry?: () => void;
    onchange: (next: { level: string; values: string[] }) => void;
  } = $props();

  const effectiveLabel = $derived(label ?? ui.dimensionFilterLabel);
  const effectiveEmptyLabel = $derived(emptyLabel ?? ui.all);
  const options = $derived(
    hierarchyTreeOptions(snapshot, level, values, structural ? undefined : levels),
  );
  const controlValues = $derived(values.map((value): string => hierarchyNodeKey(level, value)));
  function commit(keys: string[]): void {
    if (required && !keys.length) {
      return;
    }
    const next = hierarchyTreeSelection(snapshot, keys, level);
    if (next) {
      onchange(next);
    }
  }
</script>

<div class="dropdown" data-candidates-status={snapshot.status}>
  <Selection loading={snapshot.status === 'idle' || snapshot.status === 'loading'} label={effectiveLabel} {options} value={controlValues} multiple={false} tree {treeSelection}
    {searchable} {required} {disabled} clearable={!required} placeholder={effectiveEmptyLabel}
    statusText={hierarchyTreeStatus(snapshot, readLocale())} statusError={snapshot.status === 'error'} {onretry} onchange={commit}/>
</div>

<style>
  .dropdown{width:var(--mc-filter-select-width,240px);max-width:100%;min-width:0}
</style>
