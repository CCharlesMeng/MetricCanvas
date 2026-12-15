import { ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import type { PageSection } from '@metriccanvas/page/internal';
import type { AuthoringDraftSection } from '../src/types';
import { resolveAuthoringSections } from '../src/authoring-layout';

function source(): PageSection[] {
  const parsed = parsePage(
    JSON.parse(readFileSync('packages/page/tests/fixtures/metric-before-legacy.json', 'utf8')),
  );
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  return parsed.page.sections;
}
it('搭建草稿重排时只清理断开的连接，原页面保持原样', (): void => {
  const sections = source();
  const original = structuredClone(sections);
  const drafts = sections.map((section): AuthoringDraftSection => ({
    id: section.id,
    title: section.title,
    container: section.container,
    componentIds:
      section.id === 'equation'
        ? ['total-card', 'service-card', 'product-card', 'other-card']
        : section.components.map((c): string => c.id),
  }));
  const projected = resolveAuthoringSections(sections, drafts).find((s): boolean => s.id === 'equation');
  ok(projected);
  expect(projected.components.every((c): boolean => c.type !== 'metricCard' || !c.layout.before)).toBe(true);
  expect(sections).toEqual(original);
});
it('无顺序变更时前置连接字段保持', (): void => {
  const sections = source();
  const drafts = sections.map((section): AuthoringDraftSection => ({
    id: section.id,
    title: section.title,
    container: section.container,
    componentIds: section.components.map((c): string => c.id),
  }));
  expect(resolveAuthoringSections(sections, drafts)).toEqual(sections);
});

it('同一相邻组件对跨分区后不再保留连接，其他分区复用原组件', (): void => {
  const sections = source();
  const drafts = sections.map((section): AuthoringDraftSection => ({
    id: section.id === 'equation' ? 'copy' : section.id,
    componentIds: section.components.map((component): string => component.id),
  }));
  const resolved = resolveAuthoringSections(sections, drafts);
  const moved = resolved.find((section): boolean => section.id === 'copy');
  ok(moved);
  expect(moved.components.map((component): string => component.id)).toEqual([
    'total-card', 'product-card', 'service-card', 'other-card',
  ]);
  for (const component of moved.components) {
    expect(component.layout).not.toHaveProperty('before');
  }
  const stable = sections.find((section): boolean => section.id === 'word-connection');
  ok(stable);
  const projected = resolved.find((section): boolean => section.id === stable.id);
  ok(projected);
  for (const [index, component] of stable.components.entries()) {
    expect(projected.components[index]).toBe(component);
  }
});
