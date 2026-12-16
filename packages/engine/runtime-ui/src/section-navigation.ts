import type { Page } from '@metriccanvas/page';
import type { PageParamValues } from '../../runtime/src';

export function initialSectionGroup(page: Page, params: PageParamValues): string | undefined {
  const value = page.sectionGroupParam ? params.get(page.sectionGroupParam) : undefined;
  if (value === undefined) {
    return selectedSectionGroup(page);
  }
  if (typeof value !== 'string' || !page.sectionGroups?.some((group): boolean => group.id === value)) {
    throw new Error('页面参数引用了不存在的内容分区组');
  }
  return value;
}

/** Selection belongs to the page instance; it never changes the query graph. */
export function selectedSectionGroup(page: Page, selected?: string): string | undefined {
  const groups = page.sectionGroups ?? [];
  return (
    groups.find((group): boolean => group.id === selected)?.id ??
    groups.find((group): boolean => group.id === page.defaultSectionGroup)?.id ??
    groups[0]?.id
  );
}

export function sectionGroupFor(page: Page, sectionId: string): string | undefined {
  return page.sectionGroups?.find((group): boolean => group.sectionIds.includes(sectionId))?.id;
}

export function visibleSections(page: Page, selected?: string): Page['sections'] {
  const active = selectedSectionGroup(page, selected);
  return page.sections.filter((section): boolean => {
    const group = sectionGroupFor(page, section.id);
    return group === undefined || group === active;
  });
}
