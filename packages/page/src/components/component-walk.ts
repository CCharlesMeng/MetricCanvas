/**
 * 页面组件树遍历:内容分区顶层组件,以及两种容器内的子组件——Tab 容器的
 * `props.tabs[].component/components[]` 与组合卡的 `props.components[]`。校验、能力探测、
 * 编排与导航都走这一处,避免各层各写一遍漏掉嵌套。
 *
 * 页面树深度有界:组合卡内禁止再出现容器(ADR-0053),Tab 可包含普通内容及组合卡，不可再包含 Tab。
 *
 * 只依赖 `type` 与两个容器的 props 形状,不依赖 `./page` 的领域类型,以免成环。
 */

type Json = Record<string, unknown>;

export function walkComponents<T extends { type: string }>(
  components: readonly T[],
  basePath: string,
  visit: (component: T, path: string) => void,
): void {
  components.forEach((component, index): void => {
    visitTree(component, `${basePath}/${index}`, visit);
  });
}

export function walkPageComponents<T extends { type: string }>(
  page: {
    sections: ReadonlyArray<{ components: readonly T[] }>;
    detailViews?: ReadonlyArray<{ components: readonly T[] }>;
  },
  visit: (component: T, path: string) => void,
): void {
  page.sections.forEach((section, sectionIndex): void => {
    walkComponents(section.components, `/sections/${sectionIndex}/components`, visit);
  });
  page.detailViews?.forEach((view, index): void => {
    walkComponents(view.components, `/detailViews/${index}/components`, visit);
  });
}

export function flattenPageComponents<T extends { type: string }>(page: {
  sections: ReadonlyArray<{ components: readonly T[] }>;
  detailViews?: ReadonlyArray<{ components: readonly T[] }>;
}): T[] {
  const components: T[] = [];
  walkPageComponents(page, (component): void => {
    components.push(component);
  });
  return components;
}

function visitTree<T extends { type: string }>(
  component: T,
  path: string,
  visit: (component: T, path: string) => void,
): void {
  visit(component, path);
  if (component.type === 'tabContainer') {
    const tabs =
      (component as { props?: { tabs?: Array<{ component?: T; components?: T[] }> } }).props
        ?.tabs ?? [];
    tabs.forEach((tab, tabIndex): void => {
      if (tab.component) {
        visitTree(tab.component, `${path}/props/tabs/${tabIndex}/component`, visit);
        return;
      }
      (tab.components ?? []).forEach((child, childIndex): void => {
        visitTree(child, `${path}/props/tabs/${tabIndex}/components/${childIndex}`, visit);
      });
    });
    return;
  }
  if (component.type === 'compositeCard') {
    const children = (component as { props?: { components?: T[] } }).props?.components ?? [];
    children.forEach((child, childIndex): void => {
      visitTree(child, `${path}/props/components/${childIndex}`, visit);
    });
  }
}

function record(value: unknown): Json | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

/**
 * 原始文档上的组件树遍历,供能力下限探测使用。
 * 必须读原始文档:解析接缝会把文本取值引用整值替换掉。
 */
export function walkDocumentComponents(
  document: unknown,
  visit: (component: Json, path: string) => void,
): void {
  const sections = record(document)?.sections;
  if (!Array.isArray(sections)) {
    return;
  }
  sections.forEach((sectionCandidate: unknown, sectionIndex): void => {
    const components = record(sectionCandidate)?.components;
    if (!Array.isArray(components)) {
      return;
    }
    components.forEach((child: unknown, componentIndex): void => {
      visitDocumentTree(child, `/sections/${sectionIndex}/components/${componentIndex}`, visit);
    });
  });
  const views = record(document)?.detailViews;
  if (Array.isArray(views)) {
    views.forEach((view: unknown, index): void => {
      const components = record(view)?.components;
      if (Array.isArray(components)) {
        components.forEach((child: unknown, childIndex): void =>
          visitDocumentTree(child, `/detailViews/${index}/components/${childIndex}`, visit),
        );
      }
    });
  }
}

function visitDocumentTree(
  candidate: unknown,
  path: string,
  visit: (component: Json, path: string) => void,
): void {
  const component = record(candidate);
  if (!component) {
    return;
  }
  visit(component, path);
  if (component.type === 'tabContainer') {
    const tabs = record(component.props)?.tabs;
    if (!Array.isArray(tabs)) {
      return;
    }
    tabs.forEach((tabCandidate: unknown, tabIndex): void => {
      const tab = record(tabCandidate);
      if (tab?.component) {
        visitDocumentTree(tab.component, `${path}/props/tabs/${tabIndex}/component`, visit);
        return;
      }
      if (!Array.isArray(tab?.components)) {
        return;
      }
      tab.components.forEach((child: unknown, childIndex): void => {
        visitDocumentTree(child, `${path}/props/tabs/${tabIndex}/components/${childIndex}`, visit);
      });
    });
    return;
  }
  if (component.type === 'compositeCard') {
    const children = record(component.props)?.components;
    if (!Array.isArray(children)) {
      return;
    }
    children.forEach((child: unknown, childIndex): void => {
      visitDocumentTree(child, `${path}/props/components/${childIndex}`, visit);
    });
  }
}
