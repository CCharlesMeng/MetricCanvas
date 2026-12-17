import { playgroundComponents } from '../../scenarios/components';
import { scenes, pageSearchInputs, type Scene } from '../../scenarios/catalog';
import { dataFeatures } from '../../scenarios/data-features';
import type { PlaygroundPageEntry } from './page-entry';

export type Dimension = 'components' | 'data' | 'layouts';
export const dimensions = [
  { value: 'components', label: '组件' },
  { value: 'data', label: '数据与联动' },
  { value: 'layouts', label: '布局' },
];
export const dataTopics = [
  { id: 'sources', title: '1 定义取数', description: '数据来源、查询定义与结果字段' },
  { id: 'conditions', title: '2 条件驱动查询', description: '时间、维度、候选与查询范围' },
  { id: 'relationships', title: '3 数据关联与组合', description: '共享来源、结果组合与主从关系' },
  { id: 'interactions', title: '4 交互联动与继续查数', description: '记录选择、下钻与按行查明细' },
  { id: 'results', title: '5 查询结果与范围', description: '搜索、排序、分页与完整结果' },
  { id: 'output', title: '6 跨页延续与输出', description: '传值、URL、导出与 AI 总结' },
];
export const layoutTopics = [
  { id: 'dashboard', title: 'Dashboard · 看板', description: '满幅外框与并列主题' },
  { id: 'report', title: 'Report · 报表', description: '定宽外框与章节阅读' },
  { id: 'sections', title: '内容分区与网格', description: '分区容器、标题与排列' },
  { id: 'containers', title: '容器组合与嵌套', description: 'Tab 与组合卡的内容组织' },
];

interface DirectoryTopic {
  id: string;
  title: string;
  description: string;
}

export function directoryTopics(dimension: Dimension): DirectoryTopic[] {
  if (dimension === 'data') {
    return dataTopics;
  }
  if (dimension === 'layouts') {
    return layoutTopics;
  }
  return playgroundComponents.map(
    (item): DirectoryTopic => ({
      id: item.type,
      title: item.label,
      description: item.purpose,
    }),
  );
}

export function directoryLocation(
  dimension?: string,
  topic?: string,
): { dimension: Dimension; topic: DirectoryTopic; invalid: boolean } {
  const kind = dimensions.some((item): boolean => item.value === dimension)
    ? (dimension as Dimension)
    : 'components';
  const topics = directoryTopics(kind);
  const selected = topics.find((item): boolean => item.id === topic) ?? topics[0];
  return { dimension: kind, topic: selected, invalid: Boolean(topic && topic !== selected.id) };
}

export function belongsTo(scene: Scene, dimension: Dimension, topic: string): boolean {
  if (dimension === 'components') {
    return scene.components.some((value): boolean => value === topic);
  }
  if (dimension === 'data') {
    return scene.topics.some((value): boolean => value === topic);
  }
  return scene.layouts?.some((value): boolean => value === topic) ?? false;
}

export function availableScenes(pages: PlaygroundPageEntry[]): Scene[] {
  const ids = new Set(pages.map((page): string => page.id));
  return scenes
    .map((scene): Scene => ({ ...scene, pages: scene.pages.filter((id): boolean => ids.has(id)) }))
    .filter((scene): boolean => scene.pages.length > 0);
}

export function scenesForTopic(
  available: Scene[],
  pages: PlaygroundPageEntry[],
  dimension: Dimension,
  topic: string,
): Scene[] {
  const matching = available.filter((scene): boolean => belongsTo(scene, dimension, topic));
  const byComponent = dimension === 'components';
  const byLayout = dimension === 'layouts' && ['dashboard', 'report'].includes(topic);
  if (!byComponent && !byLayout) {
    return matching;
  }
  const ids = new Set(
    pages
      .filter((page): boolean =>
        byComponent ? page.componentTypes.includes(topic) : page.layoutForm === topic,
      )
      .map((page): string => page.id),
  );
  return matching
    .map((scene): Scene => ({ ...scene, pages: scene.pages.filter((id): boolean => ids.has(id)) }))
    .filter((scene): boolean => scene.pages.length > 0);
}

function sceneSearchText(scene: Scene, pages: PlaygroundPageEntry[]): string {
  const components = playgroundComponents.filter((item): boolean =>
    scene.components.includes(item.type),
  );
  const documents = pages.filter((page): boolean => scene.pages.includes(page.id));
  return [
    scene.title,
    scene.question,
    ...scene.topics.map(
      (id): string | undefined => dataTopics.find((topic): boolean => topic.id === id)?.title,
    ),
    ...components.flatMap((item): string[] => [item.type, item.label, ...item.aliases]),
    ...documents.flatMap(
      (page): Array<string | undefined> => [page.id, page.title, page.description],
    ),
  ]
    .join(' ')
    .toLocaleLowerCase();
}

export function searchScenes(
  available: Scene[],
  pages: PlaygroundPageEntry[],
  query: string,
): Scene[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return available.filter((scene): boolean =>
    words.every((word): boolean => sceneSearchText(scene, pages).includes(word)),
  );
}

export interface CatalogHrefOptions {
  scene?: string;
  pageId?: string;
  exampleSearch?: string;
  feature?: string;
}

export function catalogHref(
  dimension: Dimension,
  topic: string,
  options?: CatalogHrefOptions,
): string {
  const params = new URLSearchParams();
  if (options?.scene) {
    params.set('scene', options.scene);
  }
  if (options?.pageId) {
    params.set('example', options.pageId);
  }
  if (options?.exampleSearch !== undefined) {
    params.set('exampleSearch', options.exampleSearch);
  }
  if (options?.feature) {
    params.set('feature', options.feature);
  }
  return `/catalog/${dimension}/${encodeURIComponent(topic)}${params.size ? `?${params}` : ''}`;
}

export function exampleHref(pageId: string): string {
  const search = pageSearchInputs[pageId];
  return `/pages/${encodeURIComponent(pageId)}${search ? `?${search}` : ''}`;
}

export function sceneHomeHref(scene: Scene): string {
  const [dimension, topic] = scene.owner.split('/') as [Dimension, string];
  return catalogHref(dimension, topic, { scene: scene.id });
}

export function sceneBreadcrumb(scene: Scene): string {
  const [dimension, topic] = scene.owner.split('/') as [Dimension, string];
  const category = dimensions.find((item): boolean => item.value === dimension);
  const entry = directoryTopics(dimension).find((item): boolean => item.id === topic);
  if (!category || !entry) {
    throw new Error(`场景所属目录不存在 ${scene.owner}`);
  }
  return `${category.label} › ${entry.title} › ${scene.title}`;
}

export function resolveScene(
  available: Scene[],
  sceneId: string | null,
  pageId: string | null,
): { scene: Scene; example: string } {
  const scene = available.find((item): boolean => item.id === sceneId) ?? available[0];
  const example = scene?.pages.find((id): boolean => id === pageId) ?? scene?.pages[0];
  return { scene, example };
}

export function sceneRelations(
  scene: Scene,
  pageId?: string,
  exampleSearch?: string,
): Array<{ title: string; href: string }> {
  return [
    ...scene.components.map((id): { title: string; href: string } => {
      const component = playgroundComponents.find((item): boolean => item.type === id);
      if (!component) {
        throw new Error(`场景引用了未登记的组件 ${id}`);
      }
      return {
        title: component.label,
        href: catalogHref('components', id, { scene: scene.id, pageId, exampleSearch }),
      };
    }),
    ...dataFeatures
      .filter((feature): boolean =>
        feature.examples.some(
          (reference): boolean =>
            reference.scene === scene.id && (!pageId || reference.pages.includes(pageId)),
        ),
      )
      .map((feature): { title: string; href: string } => ({
        title: feature.title,
        href: catalogHref('data', feature.topic, {
          scene: scene.id,
          pageId,
          exampleSearch,
          feature: feature.id,
        }),
      })),
  ];
}
