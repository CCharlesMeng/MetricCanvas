import { describe, expect, it } from 'vitest';
import {
  buildExportMountPlan,
  sliceSectionsForMount,
  type MountableComponent,
  type MountableSection,
} from '../src/report-export/export-mount-plan';

interface StubComponent extends MountableComponent {
  readonly id: string;
}

interface StubSection extends MountableSection<StubComponent> {
  readonly id: string;
  readonly components: readonly StubComponent[];
}

describe('export-mount-plan', (): void => {
  it('mounts sections and components incrementally in exact declaration order and preserves final identity', (): void => {
    const sections: readonly StubSection[] = [
      { id: 'header', components: [{ id: 'h1' }] },
      { id: 'overview', components: [{ id: 'm1' }, { id: 'c1' }, { id: 'c2' }] },
      { id: 'tables', components: [{ id: 't1' }, { id: 't2' }] },
    ];

    const plan = buildExportMountPlan(sections);
    expect(plan).toEqual([
      { sectionIndex: 0, componentCount: 1 },
      { sectionIndex: 1, componentCount: 1 },
      { sectionIndex: 1, componentCount: 2 },
      { sectionIndex: 1, componentCount: 3 },
      { sectionIndex: 2, componentCount: 1 },
      { sectionIndex: 2, componentCount: 2 },
    ]);

    expect(sliceSectionsForMount(sections, plan, 0)).toEqual([]);

    const step1 = sliceSectionsForMount(sections, plan, 1);
    expect(step1).toHaveLength(1);
    expect(step1[0]).toBe(sections[0]);

    const step2 = sliceSectionsForMount(sections, plan, 2);
    expect(step2.map((s): Array<string | string[]> => [s.id, s.components.map((c): string => c.id)])).toEqual([
      ['header', ['h1']],
      ['overview', ['m1']],
    ]);
    expect(step2[0]).toBe(sections[0]);

    const step4 = sliceSectionsForMount(sections, plan, 4);
    expect(step4).toHaveLength(2);
    expect(step4[0]).toBe(sections[0]);
    expect(step4[1]).toBe(sections[1]);

    const complete = sliceSectionsForMount(sections, plan, plan.length);
    expect(complete).toBe(sections);
    expect(sliceSectionsForMount(sections, plan, plan.length + 5)).toBe(sections);
  });

  it('keeps connectPrevious component runs in a single atomic mount step', (): void => {
    const sections: readonly StubSection[] = [
      {
        id: 'connected',
        components: [
          { id: 'lead' },
          { id: 'joined-1', layout: { connectPrevious: true } },
          { id: 'joined-2', layout: { connectPrevious: true } },
          { id: 'trailing' },
        ],
      },
    ];

    const plan = buildExportMountPlan(sections);
    expect(plan).toEqual([
      { sectionIndex: 0, componentCount: 3 },
      { sectionIndex: 0, componentCount: 4 },
    ]);

    const step1 = sliceSectionsForMount(sections, plan, 1);
    expect(step1[0].components.map((c): string => c.id)).toEqual(['lead', 'joined-1', 'joined-2']);
    expect(sliceSectionsForMount(sections, plan, 2)).toBe(sections);
  });

  it('handles empty section lists and empty sections without dropping later sections', (): void => {
    expect(buildExportMountPlan([])).toEqual([]);
    expect(sliceSectionsForMount([], [], 1)).toEqual([]);

    const sections: readonly StubSection[] = [
      { id: 'empty', components: [] },
      { id: 'content', components: [{ id: 't1' }] },
    ];
    const plan = buildExportMountPlan(sections);
    expect(plan).toEqual([
      { sectionIndex: 0, componentCount: 0 },
      { sectionIndex: 1, componentCount: 1 },
    ]);
    expect(sliceSectionsForMount(sections, plan, 1)).toEqual([sections[0]]);
    expect(sliceSectionsForMount(sections, plan, 2)).toBe(sections);
  });
});
