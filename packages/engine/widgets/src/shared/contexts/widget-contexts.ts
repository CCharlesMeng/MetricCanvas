import { MediaQuery } from 'svelte/reactivity';

/** Private presentation context; widgets stay independent of runtime and gateway. */
export const EXPORT_SCALE_CONTEXT = Symbol('metriccanvas.exportScale');
export const STATIC_EXPORT_CONTEXT = Symbol('metriccanvas.staticExport');
export const TABLE_EXPORT_ALLOWED = Symbol('metriccanvas.tableExportAllowed');

export const TABLE_EXPAND_CONTEXT = Symbol('table-expand');

export interface TableExpandControl {
  available: (anchor: HTMLElement) => boolean;
  expanded: (anchor: HTMLElement) => boolean;
  toggle: (anchor: HTMLElement) => void;
}

// Device presentation follows the host viewport; SSR and static rendering default to PC.
const mobile = new MediaQuery('(max-width: 760px)', false);
export function mobilePresentation(): boolean {
  return mobile.current;
}
