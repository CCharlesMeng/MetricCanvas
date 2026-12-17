import { flattenPageComponents } from './component-walk';
import type { Component, Page, TabContainerComponent, TabContentComponent } from '../page';

export type TabSelections = Readonly<Record<string, string>>;
export function tabChildren(
  tab: TabContainerComponent['props']['tabs'][number],
): TabContentComponent[] {
  return 'components' in tab ? tab.components : [tab.component];
}
export function selectedTab(
  component: TabContainerComponent,
  selections: TabSelections = {},
): string {
  return activeTab(component, selections).id;
}
function activeTab(
  component: TabContainerComponent,
  selections: TabSelections,
): TabContainerComponent['props']['tabs'][number] {
  const { tabs, defaultTab } = component.props;
  const selected = selections[component.id];
  return (
    tabs.find((tab): boolean => tab.id === selected) ?? tabs.find((tab): boolean => tab.id === defaultTab) ?? tabs[0]
  );
}
export function initialTabSelections(page: Page, search = ''): Record<string, string> {
  const params = new URLSearchParams(search);
  return Object.fromEntries(
    flattenPageComponents(page).flatMap((component): [] | [[string, string]] => {
      if (component.type !== 'tabContainer') {
        return [];
      }
      const explicit = component.props.initialTabUrlParam
        ? params.getAll(component.props.initialTabUrlParam)
        : [];
      const restored = restoresTab(component) ? params.getAll(`tab.${component.id}`) : [];
      const valid = (values: string[]): string | undefined =>
        values.length === 1 && component.props.tabs.some((tab): boolean => tab.id === values[0])
          ? values[0]
          : undefined;
      return [
        [
          component.id,
          selectedTab(component, { [component.id]: valid(restored) ?? valid(explicit) ?? '' }),
        ],
      ];
    }),
  );
}
function restoresTab(component: TabContainerComponent): boolean {
  return (
    component.props.contentLayout === 'grid' ||
    component.props.tabs.some((tab): boolean =>
      tabChildren(tab).some((child): boolean => child.type !== 'table'),
    )
  );
}
export function tabSearch(search: string, selections: TabSelections, page?: Page): string {
  const params = new URLSearchParams(search);
  const ids = page
    ? new Set(
        flattenPageComponents(page)
          .filter((component): boolean => component.type === 'tabContainer' && restoresTab(component))
          .map((component): string => component.id),
      )
    : undefined;
  for (const [id, value] of Object.entries(selections)) {
    if (!ids || ids.has(id)) {
      params.set(`tab.${id}`, value);
    }
  }
  return params.toString();
}
/** Presentation demand only; full tree traversal remains available for export/validation. */
export function activePageComponents(page: Page, selections: TabSelections = {}): Component[] {
  const result: Component[] = [];
  function visit(component: Component): void {
    result.push(component);
    if (component.type === 'tabContainer') {
      const tab = activeTab(component, selections);
      tabChildren(tab).forEach(visit);
      return;
    }
    if (component.type === 'compositeCard') {
      component.props.components.forEach(visit);
    }
  }
  page.sections.forEach((section): void => section.components.forEach(visit));
  page.detailViews
    ?.filter((view): boolean => view.mode === 'snapshot')
    .forEach((view): void => view.components.forEach(visit));
  return result;
}
