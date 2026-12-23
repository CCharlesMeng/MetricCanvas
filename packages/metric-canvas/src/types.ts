export type AuthoringChildStep =
  | { kind: 'header-control'; id: string }
  | { kind: 'composite-child'; id: string }
  | { kind: 'tab'; tabId: string }
  | { kind: 'tab-child'; tabId: string; id: string };

export interface AuthoringComponentLocator {
  sectionId: string;
  componentId: string;
  childPath?: readonly AuthoringChildStep[];
}

/** 内容分区 12 列自动流中的目标插槽；index 范围为 0..components.length。 */
export interface AuthoringDropTarget {
  sectionId: string;
  index: number;
}

export interface AuthoringComponentPosition {
  sectionId: string;
  index: number;
}

type AuthoringSectionTextReference =
  | { readonly param: string; readonly format?: string }
  | { readonly filter: string; readonly format?: string };

type AuthoringSectionTitlePart = string | AuthoringSectionTextReference;

type AuthoringSectionTitle =
  | string
  | AuthoringSectionTextReference
  | { readonly parts: readonly AuthoringSectionTitlePart[] };

/**
 * 创作态内容分区排布。这里只携带稳定身份和组件顺序；组件实体仍取自
 * 已通过正式 Page Schema 的 Runtime document，避免草稿绕过数据编排校验。
 */
export interface AuthoringDraftSection {
  id: string;
  title?: AuthoringSectionTitle;
  container?: 'plain' | 'panel' | 'card';
  componentIds: readonly string[];
}

export type NormalizedAuthoringDropTarget =
  | { kind: 'invalid' }
  | { kind: 'unchanged' }
  | { kind: 'move'; destination: AuthoringDropTarget };

/** 把拖拽前的插槽换算为移除 source 后唯一的插入位置。 */
export function normalizeAuthoringDropTarget(
  source: AuthoringComponentPosition,
  destination: AuthoringDropTarget,
  destinationComponentCount: number,
): NormalizedAuthoringDropTarget {
  if (
    !Number.isInteger(destination.index) ||
    destination.index < 0 ||
    destination.index > destinationComponentCount
  ) {
    return { kind: 'invalid' };
  }
  if (
    source.sectionId === destination.sectionId &&
    (destination.index === source.index || destination.index === source.index + 1)
  ) {
    return { kind: 'unchanged' };
  }
  return {
    kind: 'move',
    destination: {
      sectionId: destination.sectionId,
      index:
        source.sectionId === destination.sectionId && destination.index > source.index
          ? destination.index - 1
          : destination.index,
    },
  };
}

export type AuthoringIntent =
  | { type: 'select_component'; locator: AuthoringComponentLocator }
  | { type: 'delete_component'; locator: AuthoringComponentLocator }
  | {
      type: 'move_component';
      locator: AuthoringComponentLocator;
      destination: AuthoringDropTarget;
    }
  | {
      type: 'edit_component';
      locator: AuthoringComponentLocator;
      edit: { title?: string; detail?: string; span?: number };
    }
  | {
      type: 'move_child';
      locator: AuthoringComponentLocator;
      toIndex: number;
    }
  | {
      type: 'delete_child';
      locator: AuthoringComponentLocator;
    };

export interface AuthoringOptions {
  selected?: AuthoringComponentLocator;
  /** 允许空内容分区的画布草稿排布；不进入正式页面解析、查询或发布。 */
  draftSections?: readonly AuthoringDraftSection[];
  /**
   * 是否在画布内展示选中组件的行内控件条(标题/宽度)。缺省 true 保持
   * canvas 编辑器既有行为;工作台等把编辑收进外部配置面板的宿主传 false,
   * 选中与拖拽交互不受影响；false 时选中组件旁显示移动及已启用的删除。
   */
  inlineControls?: boolean;
  /** 集成应用接管删除与撤销时显式启用；缺省不展示删除操作。 */
  allowDelete?: boolean;
  onintent: (intent: AuthoringIntent) => void;
}
