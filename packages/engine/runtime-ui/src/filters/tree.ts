/**
 * 树选筛选器的建树纯逻辑(与渲染分离,可独立测试):
 * 一期按候选值的 '/' 分隔符约定建层级(见 CONTEXT.md「维度」词条),
 * 完整路径即维度值本身;无分隔符的候选值退化为根层平面复选。
 * 层级元数据由数据服务供给后,只需替换建树输入,组件契约不变。
 */
export interface FilterTreeNode {
  /** 当前层级段文案 */
  label: string;
  disabled?: boolean;
  /** 完整路径;仅当它本身是候选值时非空 */
  value: string | null;
  path: string;
  children: FilterTreeNode[];
  /** 本节点与后代中出现在候选项里的完整值(父节点复选批量作用于这些值) */
  leaves: string[];
}

export function buildFilterTree(
  options: ReadonlyArray<string | (DimensionValueCandidate & { disabled?: boolean })>,
  explicitParents = false,
): FilterTreeNode[] {
  const codes = options.map((option): string => (typeof option === 'string' ? option : option.value));
  if (new Set(codes).size !== codes.length) {
    throw new Error('DUPLICATE_CANDIDATE');
  }
  if (
    explicitParents ||
    options.some((option): boolean => typeof option !== 'string' && option.parentValue !== undefined)
  ) {
    return buildExplicitTree(
      options.map((option): DimensionValueCandidate & { disabled?: boolean } =>
        typeof option === 'string' ? { value: option, label: option } : option,
      ),
    );
  }
  const roots: FilterTreeNode[] = [];
  const byPath = new Map<string, FilterTreeNode>();
  for (const rawOption of options) {
    const option =
      typeof rawOption === 'string' ? { value: rawOption, label: rawOption } : rawOption;
    const valueSegments = option.value.split('/');
    const labelSegments = option.label.split('/');
    let path = '';
    let siblings = roots;
    for (const [index, segment] of valueSegments.entries()) {
      path = path ? `${path}/${segment}` : segment;
      let node = byPath.get(path);
      if (!node) {
        let label: string;
        if (labelSegments.length === valueSegments.length) {
          label = labelSegments[index];
        } else {
          label = index === valueSegments.length - 1 ? option.label : segment;
        }
        node = {
          label,
          value: null,
          path,
          children: [],
          leaves: [],
        };
        byPath.set(path, node);
        siblings.push(node);
      }
      if (index === valueSegments.length - 1) {
        node.value = option.value;
        node.disabled = option.disabled;
      }
      node.leaves.push(option.value);
      siblings = node.children;
    }
  }
  return roots;
}

/** 节点勾选态:全部候选值选中 / 部分选中(半选)/ 全未选 */
export function nodeState(
  node: FilterTreeNode,
  selected: ReadonlySet<string>,
): 'all' | 'some' | 'none' {
  const count = node.leaves.filter((leaf): boolean => selected.has(leaf)).length;
  if (count === 0) {
    return 'none';
  }
  return count === node.leaves.length ? 'all' : 'some';
}

/** 节点复选切换后的新选中值:全选态则整棵摘除,否则补齐本节点全部候选值 */
export function toggleNodeValues(
  node: FilterTreeNode,
  value: readonly string[],
  selected: ReadonlySet<string>,
): string[] {
  if (nodeState(node, selected) === 'all') {
    const drop = new Set(node.leaves);
    return value.filter((v): boolean => !drop.has(v));
  }
  return [...new Set([...value, ...node.leaves])];
}
import type { DimensionValueCandidate } from '../../../runtime/src';

/** Explicit parent links never infer business codes from labels. Reject malformed complete batches. */
function buildExplicitTree(
  options: ReadonlyArray<DimensionValueCandidate & { disabled?: boolean }>,
): FilterTreeNode[] {
  const nodes = new Map<string, FilterTreeNode>();
  const parents = new Map<string, string | undefined>();
  for (const option of options) {
    if (nodes.has(option.value)) {
      throw new Error('DUPLICATE_CANDIDATE');
    }
    nodes.set(option.value, {
      value: option.value,
      label: option.label,
      disabled: option.disabled,
      path: option.value,
      children: [],
      leaves: [],
    });
    parents.set(option.value, option.parentValue);
  }
  function parentNode(value: string): FilterTreeNode | undefined {
    const parent = parents.get(value);
    if (parent === undefined) {
      return undefined;
    }
    const owner = nodes.get(parent);
    if (!owner) {
      throw new Error('UNKNOWN_CANDIDATE_PARENT');
    }
    return owner;
  }
  const complete = new Set<string>();
  function check(value: string, visiting: Set<string>): void {
    if (complete.has(value)) {
      return;
    }
    if (visiting.has(value)) {
      throw new Error('CYCLIC_CANDIDATE');
    }
    visiting.add(value);
    const parent = parentNode(value);
    if (parent) {
      check(parent.path, visiting);
    }
    visiting.delete(value);
    complete.add(value);
  }
  for (const value of nodes.keys()) {
    check(value, new Set());
  }
  const roots: FilterTreeNode[] = [];
  for (const [value, node] of nodes) {
    const parent = parentNode(value);
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  function collect(node: FilterTreeNode): string[] {
    node.leaves = [node.path, ...node.children.flatMap(collect)];
    return node.leaves;
  }
  roots.forEach(collect);
  return roots;
}
