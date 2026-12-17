<svelte:options css="injected" />
<script lang="ts">
  import { useUiMessages } from '../../shared/messages';
  import type { UiOption } from '../../types';
  import Selection from './Selection.svelte';
  const readUi = useUiMessages();
  const {
    value = '',
    options,
    onchange,
    disabled = false,
    label,
    placeholder,
    searchable = true,
  }: {
    value?: string;
    options: UiOption[];
    onchange?: (value: string) => void;
    disabled?: boolean;
    label: string;
    placeholder?: string;
    searchable?: boolean;
  } = $props();
  const effectivePlaceholder = $derived(placeholder ?? readUi().selectPlaceholder);
</script>
<Selection
  {options}
  value={value ? [value] : []}
  multiple={false}
  {disabled}
  {label}
  placeholder={effectivePlaceholder}
  {searchable}
  onchange={(next): void => onchange?.(next[0] ?? '')}
/>
