/**
 * Subdomain: compatibility & normalization.
 * Groups legacy compatibility, layout normalization, IOC header normalization,
 * document materialization, and document upgrade helpers.
 */

export * from '../ioc/header-binding';
export * from '../ioc/ioc-header-normalization';
export * from './layout-compatibility';
export * from './legacy-compatibility';
export * from './materialize';
export * from '../upgrade/upgrade-chart-filters';
export * from '../upgrade/upgrade-document';
export * from '../upgrade/upgrade-ioc-header';
export * from '../upgrade/upgrade-types';
export * from './compatibility';
