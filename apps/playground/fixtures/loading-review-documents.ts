// Review-only documents stay with Playground fixtures, outside page-neutral product source.
import dashboardSource from '../../../pages/capabilities/layout/layout-cards-tabs-and-i18n.json';
import reportSource from '../../../pages/capabilities/report/report-ai-summary-and-export.json';

export const dashboard = {
  schemaVersion: dashboardSource.schemaVersion,
  id: 'loading-structure-demo',
  layout: dashboardSource.layout,
  meta: dashboardSource.meta,
  filters: dashboardSource.filters.filter(filter => ['lsd-demo-region', 'loading-round'].includes(filter.id)),
  dataSources: {
    'lsd-gallery': dashboardSource.dataSources['lsd-gallery'],
    'lsd-summary': dashboardSource.dataSources['lsd-summary'],
    'lsd-entries': dashboardSource.dataSources['lsd-entries'],
  },
  sections: dashboardSource.sections.filter(section =>
    ['gallery-intro', 'gallery-values', 'gallery-charts', 'gallery-details', 'gallery-composition', 'lsd-body'].includes(section.id),
  ),
};

export const report = {
  schemaVersion: reportSource.schemaVersion,
  id: 'loading-ai-summary-demo',
  layout: reportSource.layout,
  meta: reportSource.meta,
  filters: reportSource.filters.filter(filter => filter.id === 'demo-region'),
  dataSources: { gallery: reportSource.dataSources.gallery },
  sections: reportSource.sections.filter(section => section.id === 'summary-review'),
};
