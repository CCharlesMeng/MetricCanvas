import { walkPageComponents, conditionSourceIds, type Page } from '@metriccanvas/page/internal';
import type { DataInspection } from './model';

function referencedFields(props: unknown, declared: Set<string>): string[] {
  const found = new Set<string>();
  const stack = [props];
  const visited = new Set<object>();
  while (stack.length) {
    const next = stack.pop();
    if (!next || typeof next !== 'object' || visited.has(next)) {
      continue;
    }
    visited.add(next);
    for (const [key, value] of Object.entries(next)) {
      if (typeof value === 'object' && key !== 'components') {
        stack.push(value);
        continue;
      }
      const isFieldKey = key === 'field' || key.endsWith('Field');
      if (typeof value === 'string' && isFieldKey && declared.has(value)) {
        found.add(value);
      }
    }
  }
  return [...found];
}

export function fieldLabels(page: Page): DataInspection['fieldLabels'] {
  return Object.fromEntries(
    Object.entries(page.dataSources).map(([id, source]) => {
      const labels = Object.entries(source.fields ?? {}).map(([fieldId, field]) => {
        const label = 'label' in field ? field.label : undefined;
        const name = 'queryField' in field ? field.queryField : undefined;
        const display = typeof name === 'string' ? name : label;
        return [fieldId, typeof display === 'string' ? display.slice(0, 96) : fieldId];
      });
      return [id, Object.fromEntries(labels)];
    }),
  );
}

export function components(page: Page): DataInspection['components'] {
  const index: DataInspection['components'] = [];
  const dependencies = new Map<string, Set<string>>();
  walkPageComponents(page, (component, path): void => {
    const slots = Object.entries(component.data ?? {});
    if (component.type === 'aiSummary') {
      for (const [key, value] of Object.entries(component.props.relatedData ?? {})) {
        slots.push([key, value.source]);
      }
    }
    const props = component.props as { title?: unknown; identity?: { title?: unknown } };
    const label = props?.title ?? props?.identity?.title;
    const title = typeof label === 'string' ? label : component.id;
    const [, scope, position] = path.split('/');
    const section = scope === 'sections' ? page.sections[Number(position)]?.id : undefined;
    const declared = new Set(
      slots.flatMap(([, id]): string[] => Object.keys(page.dataSources[id]?.fields ?? {})),
    );
    const upstream = new Set<string>();
    for (const [, id] of slots) {
      const ids = dependencies.get(id) ?? conditionSourceIds(page, id);
      dependencies.set(id, ids);
      for (const key of ids) {
        if (key !== id) {
          upstream.add(key);
        }
      }
    }
    index.push({
      id: component.id,
      title,
      section,
      slots: Object.fromEntries(slots),
      fields: referencedFields(props, declared),
      upstream: [...upstream],
    });
  });
  return index;
}
