import type { ValueSets } from '@metriccanvas/data-execution/runtime';

export const VALUE_SETS_CONTEXT = Symbol('metriccanvas.valueSets');
export type ValueSetsReader = () => ValueSets | undefined;
