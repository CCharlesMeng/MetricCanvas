import { getContext, setContext } from 'svelte';

export type CollapseItemName = string | number;
export type CollapseValue = CollapseItemName | CollapseItemName[];

export interface CollapseContext {
  isOpen: (name: CollapseItemName) => boolean;
  toggle: (name: CollapseItemName) => void;
  readonly compact: boolean;
}

const KEY = Symbol('mc-platform-collapse');

export function setCollapse(ctx: CollapseContext): void {
  setContext(KEY, ctx);
}

export function getCollapse(): CollapseContext {
  return getContext<CollapseContext>(KEY);
}
