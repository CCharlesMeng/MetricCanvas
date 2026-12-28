<svelte:options css="injected" />

<script lang="ts">
  import type { inspectionMessages } from '../../../runtime/src/internal';
  import type { Advice } from './advice';

  const {
    shape,
    names,
    ui,
  }: {
    shape: NonNullable<Advice['shape']>;
    names: string[];
    ui: ReturnType<typeof inspectionMessages>;
  } = $props();
  const remote = $derived(shape.resultIndex !== undefined);
  const path = $derived(remote ? `results[${shape.resultIndex}].data` : 'rows');
  const sample = $derived.by((): string => {
    if (shape.kind !== 'array') {
      return `${path} = <${shape.kind}>`;
    }
    if (!shape.rows) {
      return `${path} = []`;
    }
    if (shape.firstRowKind !== 'object') {
      return `${path}[0] = <${shape.firstRowKind}>`;
    }
    const fields = shape.columns.flatMap((column, i): string[] => {
      if (!column.first) {
        return [];
      }
      const key = remote ? names[i] : column.id;
      return [`  ${JSON.stringify(key)}: <${column.first}>`];
    });
    if (shape.extra || shape.omitted) {
      fields.push('  …');
    }
    return `${path}[0] = {\n${fields.join(',\n')}\n}`;
  });
  const valid = $derived(shape.checked - shape.invalidRows);
</script>

<section aria-label={remote ? ui.shape : ui.snapshot}>
  <div class="heading">
    <strong>{shape.rows ? ui.firstShape : ui.structurePath}</strong>
    {#if shape.rows !== undefined}<span>
        {remote ? ui.rawRows : ui.localRows}
        {shape.rows}
        {ui.rows}
      </span>{/if}
    {#if shape.total !== undefined}<span>total_count {shape.total}</span>{/if}
  </div>
  <pre>{sample}</pre>
  {#if shape.extra}<p>{ui.otherKeys} · {shape.extra}</p>{/if}
  {#if shape.invalidRows}<p class="problem">{ui.invalidRows} · {shape.invalidRows}</p>{/if}
  {#if !valid}<p>{ui.noSample}</p>{/if}
  {#if shape.columns.length}
    <div class="heading">
      <strong>{ui.fieldTable}</strong>
      {#if valid}<span>{ui.checked} {shape.checked} / {shape.rows} {ui.rows}</span>{/if}
    </div>
    <table aria-label={ui.fieldTable}>
      <thead>
        <tr>
          <th>{ui.declared}</th><th>{ui.observed}</th><th>{ui.absentCount}</th><th>{ui.blanks}</th>
        </tr>
      </thead>
      <tbody>
        {#each shape.columns as column, i}
          <tr>
            <td><strong>{names[i]}</strong><small>{column.id} · {column.expected}</small></td>
            <td class:problem={valid && !column.types.length}>
              {#if !valid}—
              {:else if column.types.length}{column.types.map((kind) => ui[kind]).join(' / ')}
              {:else}{shape.checked === shape.rows ? ui.absent : ui.missingInSample}{/if}
            </td>
            <td class:problem={column.missing > 0}>{valid ? column.missing : '—'}</td>
            <td>{valid ? column.nulls : '—'}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
  {#if shape.omitted}<p>{ui.sampleLimit} · {shape.omitted}</p>{/if}
  {#if !remote}<p>{ui.redacted}</p>{/if}
</section>

<style>
  section {
    color: #253b53;
    line-height: 1.5;
    margin-top: 12px;
  }
  .heading {
    display: flex;
    gap: 5px 10px;
    align-items: baseline;
    flex-wrap: wrap;
    margin: 10px 0 6px;
  }
  span,
  small,
  p {
    color: #536881;
  }
  pre {
    color: #d5eaff;
    background: #192f47;
    padding: 10px;
    border-radius: 6px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    margin: 0;
    font:
      12px/1.55 ui-monospace,
      monospace;
    text-align: left;
  }
  p {
    margin: 6px 0;
  }
  table {
    background: white;
    font: inherit;
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }
  th,
  td {
    padding: 6px 4px;
    text-align: center;
    vertical-align: middle;
    border-bottom: 1px solid #e2e8ef;
  }
  th:first-child,
  td:first-child {
    text-align: left;
    width: 38%;
    padding-left: 7px;
  }
  th:nth-child(2) {
    width: 24%;
  }
  th {
    background: #e9eff6;
    font-weight: 500;
  }
  small {
    display: block;
    font-size: 11px;
  }
  .problem {
    color: #b42318;
    font-weight: 600;
  }
</style>
