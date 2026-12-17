<svelte:options css="injected" />
<script lang="ts">
  import { getContext, type Snippet } from 'svelte';
  import {
    REGION_MAP_CONTEXT,
    resolveRegionMapViewport,
    selectedViewport,
    viewportKey,
    type MapViewport,
    type RegionMapAdapter,
    type RegionMapContext,
    type RegionMapViewportRequest,
  } from './region-map';

  import type { GeographyInput } from '../../../widgets/src/internal';
  const {
    enabled,
    basemap,
    children,
  }: {
    enabled: boolean;
    basemap: RegionMapViewportRequest['basemap'];
    children: Snippet<
      [MapViewport | undefined, GeographyInput, ReturnType<RegionMapContext['selection']>]
    >;
  } = $props();
  // Memoize getter-backed plan props so unrelated ComponentRenderer plan updates do not re-trigger effects.
  const active = $derived(enabled);
  const activeBasemap = $derived(basemap);
  const source = getContext<RegionMapContext | undefined>(REGION_MAP_CONTEXT);
  const adapter = $derived(source?.adapter());
  const geography = $derived({
    host: adapter?.geography,
    page: source?.overrides(),
    displayNames: adapter?.displayNames,
  });
  const selection = $derived(active ? source?.selection() : undefined);
  const level = $derived(selection?.level);
  const value = $derived(selection?.value);
  const key = $derived(viewportKey(activeBasemap, level, value));
  let applied = $state.raw<{ key: string; adapter: RegionMapAdapter; viewport: MapViewport }>();

  $effect((): (() => void) | undefined => {
    applied = undefined;
    if (!adapter?.resolveViewport || !level || !value) {
      return undefined;
    }
    const current = { key, adapter };
    const controller = new AbortController();
    void resolveRegionMapViewport(
      adapter,
      { basemap: activeBasemap, level, value },
      controller.signal,
    ).then(
      (resolvedViewport): void => {
        if (!controller.signal.aborted && resolvedViewport) {
          applied = { ...current, viewport: resolvedViewport };
        }
      },
      (): void => {
        /* A missing host viewport leaves the configured basemap view available. */
      },
    );
    return (): void => controller.abort();
  });
  const dynamic = $derived(
    applied?.key === key && applied.adapter === adapter ? applied.viewport : undefined,
  );
  const viewport = $derived(
    level && value
      ? (source?.frozenViewport?.(key) ??
          selectedViewport(geography, { basemap: activeBasemap, level, value }, dynamic))
      : undefined,
  );
  $effect((): (() => void) | undefined => (active && level && value ? source?.capture?.(key, (): MapViewport | undefined => viewport) : undefined));
</script>

{@render children(viewport, geography, selection)}
