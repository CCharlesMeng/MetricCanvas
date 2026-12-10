import type { Component, PageSection } from '@metriccanvas/page/internal';
import type { Snippet } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import type { RuntimeViewProps } from './types';

export type ComponentContent = Snippet<[Component]>;

/**
 * 渲染组合接缝：只交出已校验的内容分区与绑定到当前数据快照的渲染片段。
 * 不改变初始化、页面校验、查询或筛选状态的所有权。
 */
export interface RuntimeSurfaceProps extends RuntimeViewProps {
  sectionsContent?: Snippet<[readonly PageSection[], ComponentContent]>;
}

/**
 * 布局盒组合接缝。调用方只装饰本单元格，不改网格结构或组件内部 DOM。
 * attachment 必须返回清理函数以撤销所安装的行为；布局几何仍归 RuntimeSection。
 */
export interface RuntimeSectionProps {
  /** Internal content grid: no extra section shell or page anchor identity. */
  contentOnly?: boolean;
  section: PageSection;
  /** Reserved grid tracks for pending mutually-exclusive component partitions. */
  pendingSlots?: ReadonlyArray<{
    readonly id: string;
    readonly beforeComponentId?: string;
    readonly span: number;
    readonly chart: boolean;
  }>;
  hidden?: boolean;
  componentContent: ComponentContent;
  cellAttachment?: (component: Component, index: number) => Attachment<HTMLElement>;
  cellOverlay?: Snippet<[Component, number]>;
  emptyContent?: Snippet;
  /** 创作期连接文字选择其所属指标卡；渲染期不提供动作。 */
  onbeforeselect?: (component: Component, index: number) => void;
}
