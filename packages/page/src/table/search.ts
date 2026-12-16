import type { TableComponent } from '../page';
import type { TableQueryView } from './query-view';
type Search = NonNullable<TableComponent['props']['toolbar']>['search'];
type OptionsSearch = Extract<Search, { options: unknown }>;
type SearchOption = OptionsSearch['options'][number];

function selectedOption(search: OptionsSearch, value?: string): SearchOption {
  return (
    search.options.find((option): boolean => option.value === (value ?? search.defaultValue)) ??
    search.options[0]
  );
}

/** Static options select the field for the same contains search as a field list. */
export function tableSearchOption(search: Search, value?: string): SearchOption | undefined {
  return search && 'options' in search ? selectedOption(search, value) : undefined;
}
export function tableSearchValue(
  search: Search,
  query: string,
  value?: string,
): TableQueryView['search'] {
  if (!search) {
    return undefined;
  }
  if ('fields' in search) {
    return { fields: [...search.fields], query };
  }
  const option = selectedOption(search, value);
  const target =
    typeof option.field === 'string' ? { data: 'main', field: option.field } : option.field;
  return {
    fields: [target.field],
    query,
    ...(target.data === 'main' ? {} : { data: target.data }),
  };
}
