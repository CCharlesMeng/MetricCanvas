export interface MountableComponent {
  readonly layout?: { readonly connectPrevious?: boolean };
}

export interface MountableSection<C extends MountableComponent = MountableComponent> {
  readonly components: readonly C[];
}

export interface ExportMountStep {
  readonly sectionIndex: number;
  readonly componentCount: number;
}

/**
 * Splits report sections into incremental mount steps so heavy charts/tables
 * never block the main thread in a single synchronous Svelte mount.
 * Components joined via `layout.connectPrevious` stay in the same step to
 * avoid unmounting and remounting a MetricConnectionRow mid-mount.
 */
export function buildExportMountPlan<S extends MountableSection>(
  sections: readonly S[],
): readonly ExportMountStep[] {
  const steps: ExportMountStep[] = [];
  for (let sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    const components = sections[sectionIndex].components;
    if (components.length === 0) {
      steps.push({ sectionIndex, componentCount: 0 });
      continue;
    }
    let index = 0;
    while (index < components.length) {
      let end = index + 1;
      while (end < components.length && components[end].layout?.connectPrevious === true) {
        end++;
      }
      steps.push({ sectionIndex, componentCount: end });
      index = end;
    }
  }
  return steps;
}

/**
 * Returns the prefix of sections visible after `completedSteps` mount steps.
 * Completed sections keep their original object identity; once all steps finish,
 * the original `sections` array is returned unchanged.
 */
export function sliceSectionsForMount<S extends MountableSection>(
  sections: readonly S[],
  plan: readonly ExportMountStep[],
  completedSteps: number,
): readonly S[] {
  if (completedSteps <= 0) {
    return [];
  }
  if (completedSteps >= plan.length) {
    return sections;
  }
  const step = plan[completedSteps - 1];
  const current = sections[step.sectionIndex];
  if (step.componentCount >= current.components.length) {
    return sections.slice(0, step.sectionIndex + 1);
  }
  return [
    ...sections.slice(0, step.sectionIndex),
    { ...current, components: current.components.slice(0, step.componentCount) },
  ];
}
