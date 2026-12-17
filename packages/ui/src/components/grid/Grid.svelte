<svelte:options css="injected" />
<script lang="ts" generics="Row">
  import LoadingPlaceholder from '../../shared/LoadingPlaceholder.svelte';
  import { useUiMessages } from '../../shared/messages';
  import type { Snippet } from 'svelte';
  import Theme from '../../shared/Theme.svelte';
  import Empty from '../empty/Empty.svelte';
  import type { GridColumn, GridSort } from '../../types';
  const readUi = useUiMessages();
  const ui = $derived(readUi());
  const {
    rows,
    columns,
    rowKey,
    cell,
    headers,
    sort,
    onsort,
    loading = false,
    error = '',
    emptyText,
    label,
    responsive = 'scroll',
  }: {
    rows: Row[];
    columns: GridColumn[];
    rowKey: (row: Row) => string;
    cell: Snippet<[Row, GridColumn]>;
    headers?: Record<string, Snippet>;
    sort?: GridSort;
    onsort?: (sort: GridSort) => void;
    loading?: boolean;
    error?: string;
    emptyText?: string;
    label?: string;
    responsive?: 'scroll' | 'stack';
  } = $props();
  const effectiveEmptyText = $derived(emptyText ?? ui.emptyData);
  const effectiveLabel = $derived(label ?? ui.dataList);

  function sortLabel(column: GridColumn): 'ascending' | 'descending' | 'none' | undefined {
    if (sort?.key === column.key) {
      return sort.direction === 'asc' ? 'ascending' : 'descending';
    }
    return column.sortable ? 'none' : undefined;
  }
</script>
<Theme>
  <div
    class="mc-ui-grid mc-ui-grid__wrapper ui-grid size__medium"
    class:stacked={responsive === 'stack'}
    class:has-header-controls={!!headers && Object.keys(headers).length > 0}
    aria-busy={loading}
  >
    <div class="scroll">
      <table aria-label={effectiveLabel}>
        <thead>
          <tr>
            {#each columns as column(column.key)}
              {@const customHeader = headers?.[column.key]}
              <th
                class="mc-ui-grid-header__column"
                class:has-custom-header={!!customHeader}
                style:width={column.width}
                aria-sort={sortLabel(column)}
              >
                <div class="mc-ui-grid-cell">
                  {#if customHeader}
                    {@render customHeader()}
                  {:else if column.sortable}
                    <button
                      onclick={(): void =>
                        onsort?.({ key: column.key, direction: sort?.key === column.key && sort.direction === 'asc' ? 'desc' : 'asc' })}
                    >{column.label}</button>
                  {:else}
                    {column.label}
                  {/if}
                </div>
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#if loading}
            {#each Array.from({ length: 10 }) as _row}
              <tr class="mc-ui-grid-body__row" aria-hidden="true">
                {#each columns as column}
                  <td
                    class="mc-ui-grid-body__column"
                    data-column={column.key}
                    data-label={column.label}
                  >
                    <div class="mc-ui-grid-cell">
                      <LoadingPlaceholder lines={1} />
                    </div>
                  </td>
                {/each}
              </tr>
            {/each}
          {:else}
            {#each rows as row(rowKey(row))}
              <tr class="mc-ui-grid-body__row">
                {#each columns as column(column.key)}
                  <td
                    class="mc-ui-grid-body__column"
                    data-column={column.key}
                    data-label={column.label}
                  >
                    <div class="mc-ui-grid-cell">{@render cell(row, column)}</div>
                  </td>
                {/each}
              </tr>
            {/each}
          {/if}
        </tbody>
      </table>
    </div>{#if error}
      <p role="alert">{error}</p>
    {:else if !loading && !rows.length}
      <Empty message={effectiveEmptyText}/>
    {/if}
  </div>
</Theme>
<style>.scroll{overflow:auto}table{width:100%;border-collapse:collapse;table-layout:fixed}.mc-ui-grid.ui-grid table thead{background:#f5f5f5}.mc-ui-grid.ui-grid table thead th{text-align:left;height:40px;padding:4px 16px;background:#f5f5f5;font-weight:600;color:#595959}.mc-ui-grid.ui-grid table tbody td{padding:12px 16px;border-bottom:1px solid #f0f0f0;color:#191919}.mc-ui-grid.ui-grid table thead th .mc-ui-grid-cell{color:#595959;font-weight:400;line-height:21px}button{border:0;background:transparent;color:inherit;font:inherit;padding:0;text-align:left}tr:hover{background:#f5f5f5}@media(max-width:700px){.stacked table,.stacked tbody{display:block}.stacked thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.stacked.has-header-controls thead{display:block;position:static;width:auto;height:auto;overflow:visible;clip-path:none}.stacked.has-header-controls thead tr{display:flex;border-bottom:1px solid #f0f0f0;padding:0}.stacked.has-header-controls thead th:not(.has-custom-header){display:none}.stacked.has-header-controls thead th.has-custom-header{width:auto!important;height:40px;padding:4px 8px}.stacked tr{display:grid;grid-template-columns:1fr 1fr;border-bottom:1px solid #f0f0f0;padding:12px 0}.mc-ui-grid.ui-grid.stacked.size__medium table tbody td.mc-ui-grid-body__column{display:block;height:auto;min-height:0;padding:4px 8px;border:0;width:auto}.stacked td:first-child,.stacked td:last-child{grid-column:1/-1}.stacked td:last-child{margin-top:8px}.mc-ui-grid.ui-grid.stacked table tbody td .mc-ui-grid-cell{height:auto;min-height:0;max-height:none}.stacked td:last-child .mc-ui-grid-cell{overflow:visible}.stacked .scroll{overflow:visible}}
</style>
