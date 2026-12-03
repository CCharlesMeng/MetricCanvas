import type { DisplayDictionaries } from '../../widgets/src/internal';

export const DISPLAY_DICTIONARIES_CONTEXT = Symbol('metriccanvas.displayDictionaries');
export type DisplayDictionariesReader = () => DisplayDictionaries | undefined;
