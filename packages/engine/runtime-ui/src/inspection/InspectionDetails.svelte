<svelte:options css="injected" />
<script lang="ts">
  import type { inspectionMessages } from '../../../runtime/src/internal';
  import type { Section } from './entries';
  import ResponseStructure from './ResponseStructure.svelte';

  const { section, ui, subtitle }: {
    section: Section;
    ui: ReturnType<typeof inspectionMessages>;
    subtitle: string;
  } = $props();
  let open = $state(false);
</script>
<details bind:open>
  <summary><span>{section.query.length ? ui.check : ui.more}</span>{#if section.shape}<strong>{section.shape.resultIndex === undefined ? ui.snapshot : ui.shape}</strong>{/if}</summary>
  {#if !section.query.length}<small>{section.notes.join(' · ')}</small>{/if}
  {#if section.query.length}
    <dl>
      {#each section.query as [label, value]}<dt>{label}</dt><dd>{value}</dd>{/each}
    </dl>
    <small>{ui.knownOnly}</small>
  {/if}
  {#if open && section.shape}
    <ResponseStructure shape={section.shape} names={section.columnNames} {ui} />
  {:else if open}
    <small>{ui.noShape}</small>
  {/if}
  <details>
    <summary>{ui.technical}</summary>
    <dl>
      <dt>{ui.sources}</dt><dd>{section.id}</dd>
      {#if section.component}<dt>{ui.components}</dt><dd>{[subtitle, section.component, section.slot].filter(Boolean).join(' · ')}</dd>{/if}
      {#each section.details as [label, value]}<dt>{label}</dt><dd>{value}</dd>{/each}
    </dl>
    {#if section.query.length}<small>{section.notes.join(' · ')}</small>{/if}
  </details>
</details>
<style>
  details { font-size:12px; margin-top:9px }
  summary { cursor:pointer; color:#225ca5; padding-block:3px }
  summary strong { margin-left:8px; border-left:1px solid #cbd6e2; padding-left:8px }
  dl { display:grid; grid-template-columns:auto 1fr; gap:5px 12px; margin:8px 0 }
  small, dt { color:#52657c; font-size:12px }
  small { display:block; margin-block:4px }
  dd { margin:0 }
</style>
