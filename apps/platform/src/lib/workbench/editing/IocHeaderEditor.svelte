<script lang="ts">
  import { Input } from '@metriccanvas/ui';
  import { Checkbox } from '../../ui';
  import type { CanvasAuthoringDraft, ComponentLocator, DocumentEditResult } from './document-edit';
  import { editIocHeader } from './schema-editor';

  let {
    draft,
    locator,
    busy = false,
    onApplyDraft,
  }: {
    draft: CanvasAuthoringDraft;
    locator: ComponentLocator;
    busy?: boolean;
    onApplyDraft: (result: DocumentEditResult) => void;
  } = $props();

  const asObj = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

  const headerProps = $derived.by(() => {
    const sections = Array.isArray(draft.canvasDocument.sections) ? draft.canvasDocument.sections : [];
    const section = sections.map(asObj).find((s) => s?.id === locator.sectionId);
    const comps = Array.isArray(section?.components) ? section.components : [];
    const comp = comps.map(asObj).find((c) => c?.id === locator.componentId);
    return asObj(comp?.props);
  });

  const headerTitle = $derived.by(() => {
    const identity = asObj(headerProps?.identity);
    return typeof identity?.title === 'string' ? identity.title : '';
  });

  const activeFilterIds = $derived.by(() => {
    const comps = Array.isArray(headerProps?.components) ? headerProps.components : [];
    return comps
      .map(asObj)
      .filter((c) => c?.type === 'filterControl')
      .map((c) => String(asObj(c?.props)?.filterId ?? ''))
      .filter(Boolean);
  });

  const pageFilters = $derived.by(() => {
    const raw = (draft.canvasDocument as Record<string, unknown>).filters;
    return (Array.isArray(raw) ? raw : [])
      .map(asObj)
      .filter((f): f is Record<string, unknown> => f !== null && typeof f.id === 'string')
      .map((f) => ({ id: String(f.id), label: typeof f.label === 'string' && f.label ? f.label : String(f.id) }));
  });

  function toggleFilter(id: string, checked: boolean) {
    const next = checked
      ? [...activeFilterIds, id]
      : activeFilterIds.filter((item) => item !== id);
    onApplyDraft(editIocHeader(draft, locator, { filterIds: next }));
  }
</script>

<div class="ioc-header-editor">
  <div class="field">
    <span>页头标题</span>
    <Input
      label="页头标题"
      value={headerTitle}
      disabled={busy}
      oncommit={(title) => onApplyDraft(editIocHeader(draft, locator, { title }))}
    />
  </div>

  {#if pageFilters.length > 0}
    <div class="field">
      <span>顶栏筛选项</span>
      <div class="filter-checks">
        {#each pageFilters as filter (filter.id)}
          <Checkbox
            value={activeFilterIds.includes(filter.id)}
            label={filter.label}
            disabled={busy}
            onchange={(checked) => toggleFilter(filter.id, checked)}
          />
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .ioc-header-editor {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .filter-checks {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
</style>
