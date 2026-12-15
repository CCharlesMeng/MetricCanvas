import { describe, expect, it } from 'vitest';
import scenario from './fixtures/platform-canvas-experience.json';
import { componentListMove } from '../../src/lib/workbench/editing/component-list-order';
import {
  type CanvasAuthoringDraft,
  createCanvasAuthoringDraft,
  moveComponent,
} from '../../src/lib/workbench/editing/document-edit';

function draft(): CanvasAuthoringDraft {
  const result = createCanvasAuthoringDraft(structuredClone(scenario));
  if (!result.ok) {
    throw Error(result.message);
  }
  return result.draft;
}

describe('检查器列表复用画布移动语义', (): void => {
  it.each([
    ['second', 'first', false, [['second', 'first'], ['third']]],
    ['first', 'second', true, [['second', 'first'], ['third']]],
    ['first', 'third', true, [['second'], ['third', 'first']]],
    ['third', 'first', false, [['third', 'first', 'second'], []]],
  ] as const)('将 %s 拖到 %s 的相邻插槽', (source, target, after, expected): void => {
    const current = draft();
    const before = structuredClone(current);
    const intent = componentListMove(current.authoringSections, source, target, after);
    expect(intent).not.toBeNull();
    if (!intent) {
      return;
    }
    const moved = moveComponent(current, intent.locator, intent.destination);
    expect(moved.ok).toBe(true);
    if (!moved.ok) {
      return;
    }
    expect(
      moved.draft.authoringSections.map((section): readonly string[] => section.componentIds),
    ).toEqual(expected);
    expect(current).toEqual(before);
  });

  it.each([
    ['first', 'first', false],
    ['first', 'first', true],
    ['first', 'second', false],
    ['second', 'first', true],
    ['removed', 'first', false],
    ['first', 'removed', true],
  ] as const)('不提交无变化或过期的移动 %s -> %s', (source, target, after): void => {
    expect(componentListMove(draft().authoringSections, source, target, after)).toBeNull();
  });
});
