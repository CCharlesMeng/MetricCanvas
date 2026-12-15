import type { CompositeCardComponent } from '@metriccanvas/page/internal';

/** Only the explicit toolbar layout consumes the leading fixed controls. */
export function compositeFilterToolbar(component: CompositeCardComponent): {
  left: number[];
  right: number[];
  count: number;
} {
  const left: number[] = [];
  const right: number[] = [];
  if (component.props.filterLayout !== 'toolbar') {
    return { left, right, count: 0 };
  }
  for (const [index, child] of component.props.components.entries()) {
    if (child.type !== 'filterGroup') {
      break;
    }
    (child.props.align === 'right' ? right : left).push(index);
  }
  return { left, right, count: left.length + right.length };
}
