import type { SortOrders, ValueSets } from '@metriccanvas/data-execution/runtime';
import type { PendingSectionSlot, Presentation } from '../../../runtime/src/internal';
import type { DisplayDictionaries } from '../../../widgets/src/internal';

/** 只读上下文键与读取签名由主页面、详情和导出共用，绑定值留在各自的组件树。 */
export const PRESENTATION_CONTEXT = Symbol('metriccanvas.presentation');
export type PresentationReader = () => Presentation | null;

export const DISPLAY_DICTIONARIES_CONTEXT = Symbol('metriccanvas.displayDictionaries');
export type DisplayDictionariesReader = () => DisplayDictionaries | undefined;

export const SORT_ORDERS_CONTEXT = Symbol('metriccanvas.sortOrders');
export type SortOrdersReader = () => SortOrders | undefined;

export const VALUE_SETS_CONTEXT = Symbol('metriccanvas.valueSets');
export type ValueSetsReader = () => ValueSets | undefined;

export const PENDING_SECTION_SLOTS = Symbol('metriccanvas.pendingSectionSlots');
export type PendingSectionSlotsReader = (
  sectionId: string,
) => readonly PendingSectionSlot[] | undefined;
