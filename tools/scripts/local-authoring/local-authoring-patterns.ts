import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  iocHeaderDeclaration,
  resolveHeaderBinding,
} from '../../../packages/page/src/ioc/header-binding';
import { parsePage } from '../../../packages/page/src/validate';
import { pageFilesById } from '../page-files.mjs';
import type { Component, Page, PageSection } from '../../../packages/page/src/page';

/** Selection is editorial; structure and provenance always come from the actual page. */
export const pagePatternSources = [
  { id: 'dashboard-map', pageId: 'ioc-project-overview', layout: 'dashboard' },
  { id: 'dashboard-analysis', pageId: 'ioc-opportunity-analysis', layout: 'dashboard' },
  { id: 'dashboard-list', pageId: 'ioc-opportunity-list', layout: 'dashboard' },
  { id: 'dashboard-detail', pageId: 'ioc-project-detail', layout: 'dashboard' },
  { id: 'report-monthly', pageId: 'business-sdt-report-monthly', layout: 'report' },
  { id: 'report-briefing', pageId: 'flow-analysis-report', layout: 'report' },
] as const;

type PatternSource = (typeof pagePatternSources)[number];
interface ComponentPattern {
  type: string;
  variant?: string;
  layout?: Component['layout'];
  components?: ComponentPattern[];
  tabs?: Array<{ components: ComponentPattern[] }>;
}

// An allowlist keeps query bodies, business rows, field bindings, URLs and free text out.
function componentPattern(component: Component): ComponentPattern {
  const result: ComponentPattern = { type: component.type, layout: component.layout };
  if ('variant' in component.props) {
    result.variant = component.props.variant;
  }
  if (component.type === 'compositeCard') {
    result.components = component.props.components.map(componentPattern);
  }
  if (component.type === 'tabContainer') {
    result.tabs = component.props.tabs.map((tab): { components: ComponentPattern[] } => ({
      components: ('component' in tab ? [tab.component] : tab.components).map(componentPattern),
    }));
  }
  return result;
}

type HeaderDeclaration = NonNullable<ReturnType<typeof iocHeaderDeclaration>>;

function usesLegacyHeader(page: Page, header?: HeaderDeclaration): boolean {
  if (header) {
    return false;
  }
  return page.dashboardToolbar === 'hidden' || (page.layout === 'dashboard' && !resolveHeaderBinding(page));
}
interface PatternFilter {
  type: NonNullable<Page['filters']>[number]['type'];
}
interface PatternSection {
  container: PageSection['container'];
  columnTracks: PageSection['columnTracks'];
  components: ComponentPattern[];
}
interface PagePattern {
  id: PatternSource['id'];
  kind: string;
  source: { pageId: PatternSource['pageId']; sha256: string };
  layout: PatternSource['layout'];
  iocHeader?: {
    hasIdentity: boolean;
    filterCount: number;
    presentation: HeaderDeclaration['presentation'];
    readOnly: HeaderDeclaration['readOnly'];
  };
  legacyHeader?: string;
  filters: PatternFilter[];
  sections: PatternSection[];
}

export function pagePattern(source: PatternSource, content: string): PagePattern {
  const parsed = parsePage(JSON.parse(content));
  if (!parsed.ok) {
    throw new Error(`Invalid pattern source ${source.pageId}: ${JSON.stringify(parsed.errors)}`);
  }
  const page = parsed.page;
  const header = iocHeaderDeclaration(page);
  const layout = page.layout ?? 'report';
  if (page.id !== source.pageId || layout !== source.layout) {
    throw new Error(`Pattern source identity/layout changed: ${source.pageId}`);
  }
  return {
    id: source.id,
    kind: 'structural-pattern',
    source: { pageId: page.id, sha256: createHash('sha256').update(content).digest('hex') },
    layout,
    iocHeader: header
      ? {
          hasIdentity: !!header.identity,
          filterCount: header.filterIds?.length ?? 0,
          presentation: header.presentation,
          readOnly: header.readOnly,
        }
      : undefined,
    legacyHeader: usesLegacyHeader(page, header) ? 'content' : undefined,
    filters: (page.filters ?? []).map((filter): PatternFilter => ({ type: filter.type })),
    sections: page.sections.map(
      (section): PatternSection => ({
        container: section.container,
        columnTracks: section.columnTracks,
        components: section.components.map(componentPattern),
      }),
    ),
  };
}

export async function localPagePatternOutputs(root: string): Promise<Map<string, string>> {
  const outputs = new Map<string, string>();
  outputs.set(
    'references/page-patterns/report-composition.md',
    await readFile(path.join(root, 'tools/authoring-governance/report/report-composition.md'), 'utf8'),
  );
  const pages = pageFilesById(path.join(root, 'pages'));
  for (const source of pagePatternSources) {
    const file = pages.get(source.pageId);
    if (!file) {
      throw new Error(`Missing pattern source: ${source.pageId}`);
    }
    const content = await readFile(file, 'utf8');
    outputs.set(
      `references/page-patterns/${source.id}.json`,
      `${JSON.stringify(pagePattern(source, content), null, 2)}\n`,
    );
  }
  return outputs;
}
