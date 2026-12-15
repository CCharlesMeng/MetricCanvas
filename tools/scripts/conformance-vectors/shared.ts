import { versionPolicy } from '../../../packages/page/src/version.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Doc = any;

/** 恰好领先当前次版本一位；写死的版本号会在每次次版本递增时失效。 */
export const minorAheadOfCurrent = `${versionPolicy.major}.${versionPolicy.minor + 1}`;

export interface ConformanceCase {
  case: string;
  base: string;
  expect: RegExp;
  mutate(document: Doc): void;
}

export interface InvariantDefinition {
  id: string;
  description: string;
  valid: string[];
  cases: ConformanceCase[];
}

export const ALL_VALID = [
  'inline-report',
  'mixed-page',
  'query-dashboard',
  'filters-page',
  'compute-page',
  'grouped-fields-page',
  'params-page',
  'composite-page',
  'map-page',
  'forecast-page',
  'url-navigation-page',
];

export function firstComponent(document: Doc, section = 0, index = 0): Doc {
  return document.sections[section].components[index];
}

export function longString(length: number): string {
  return 'x'.repeat(length);
}
