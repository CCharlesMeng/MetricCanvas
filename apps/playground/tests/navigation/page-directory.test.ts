import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { requireFixture } from '../fixture-values';
import { playgroundPageEntries } from '../../../../tools/scripts/page-files.mjs';
import { type PlaygroundPageEntry, pageEntry } from '../../src/lib/page-entry';
import {
  pageFolders,
  filterPageDirectory,
  folderIncludes,
  organizePageDirectory,
} from '../../src/lib/page-directory';
import { indexPagePaths, relativePagePath } from '../../src/lib/page-file-index';

const pages = playgroundPageEntries('.').map(
  (item): PlaygroundPageEntry & { filePath: string } => ({
    ...pageEntry(JSON.parse(readFileSync(item.fullPath, 'utf8')), item.filePath),
    filePath: item.filePath,
  }),
);
const groups = organizePageDirectory(pages);
const ids = (folder: string): string[] =>
  filterPageDirectory(groups, '', { folder })
    .flatMap((group): PlaygroundPageEntry[] => group.pages)
    .map((page): string => page.id)
    .sort();

describe('页面目录：文件与文档是唯一输入', (): void => {
  it('发现全部页面且只出现一次，父目录包含全部后代', (): void => {
    expect(ids('all')).toEqual(pages.map((page): string => page.id).sort());
    expect(ids('business')).toHaveLength(
      pages.filter((page): boolean => page.filePath.startsWith('business/')).length,
    );
    expect(ids('business/dashboard/ioc/project')).toEqual(
      expect.arrayContaining(['ioc-project-detail', 'ioc-project-overview']),
    );
    expect(ids('business/dashboard/ioc/opportunity')).toEqual(
      expect.arrayContaining(['ioc-opportunity-analysis', 'ioc-opportunity-list']),
    );
    expect(folderIncludes('capabilities/table', 'capabilities/tab')).toBe(false);
    for (const layout of ['report', 'dashboard']) {
      expect(
        filterPageDirectory(groups, '', { folder: `business/${layout}` })
          .flatMap((group): PlaygroundPageEntry[] => group.pages)
          .every((page): boolean => page.layoutForm === layout),
      ).toBe(true);
    }
  });

  it('新业务目录直接出现，标题和说明来自文档，空目录和已删除文件不出现', (): void => {
    const source: { id: string; layout: string; meta: { description: string } } = JSON.parse(
      readFileSync('pages/capabilities/layout/layout-cards-tabs-and-i18n.json', 'utf8'),
    );
    source.id = 'supply-overview';
    source.layout = 'dashboard';
    source.meta.description = '供应链测试';
    const entry = {
      ...pageEntry(source, source.id),
      filePath: 'business/dashboard/供应链/supply-overview.json',
    };
    const expanded = organizePageDirectory([...pages, entry]);
    const matches = filterPageDirectory(
      expanded,
      '供应链',
      { layout: 'dashboard', dataKind: 'query', folder: 'business/dashboard/供应链' },
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.title).toBe('business/dashboard/供应链');
    expect(matches[0]?.pages).toEqual([entry]);
    expect(matches[0]?.pages[0]?.description).toBe('供应链测试');
    expect(
      pageFolders([...pages, entry]).find(
        (folder): boolean => folder.path === 'business/dashboard/供应链',
      )?.count,
    ).toBe(1);
    expect(
      pageFolders(pages).some((folder): boolean => folder.path === 'business/dashboard/供应链'),
    ).toBe(false);
  });

  it('组件来自完整嵌套组件树，数据来源来自实际数据源，过滤可组合', (): void => {
    const project = requireFixture(
      pages.find((page): boolean => page.id === 'ioc-project-overview'),
      '场景页面',
    );
    expect(project.dataKind).toBe('query');
    expect(project.componentTypes).toContain('table');
    expect(project.componentTypes).toContain('iocHeader');
    expect(
      filterPageDirectory(groups, 'ioc-header-controls-and-map', {
        layout: 'dashboard',
        component: 'iocHeader',
        dataKind: 'query',
      })
        .flatMap((group): PlaygroundPageEntry[] => group.pages)
        .map((page): string => page.id),
    ).toEqual(['ioc-header-controls-and-map']);
    const matches = filterPageDirectory(
      groups,
      'table-joins-union-and-recovery',
      { layout: 'dashboard', component: 'table', dataKind: 'query', folder: 'capabilities/table' },
    ).flatMap((group): PlaygroundPageEntry[] => group.pages);
    expect(matches.map((page): string => page.id)).toEqual(['table-joins-union-and-recovery']);
    expect(
      filterPageDirectory(groups, 'table-joins-union-and-recovery', {
        layout: 'dashboard',
        component: 'table',
        dataKind: 'inline',
      }),
    ).toEqual([]);
    expect(
      pages.find((page): boolean => page.id === 'navigation-source-capabilities')?.dataKind,
    ).toBe('inline');
  });

  it('无效文档不猜测组件和数据，布局与正式渲染一致', (): void => {
    expect(
      pageEntry({ id: 'broken', layout: 'dashboard', meta: { description: '错误原文' } }, 'broken'),
    ).toMatchObject({
      title: 'broken',
      layoutForm: 'dashboard',
      dataKind: 'unknown',
      componentTypes: [],
      description: '错误原文',
    });
    expect(pageEntry({ layout: 'report', layoutForm: 'dashboard' }, 'legacy').layoutForm).toBe(
      'report',
    );
    expect(pageEntry({}, 'default').layoutForm).toBe('report');
  });

  it('根文件和未知目录可发现，跨目录重名明确失败，Windows 路径保持一致', (): void => {
    const root = { ...pages[0], id: 'root', filePath: 'root.json' };
    expect(organizePageDirectory([root])[0]?.title).toBe('根目录');
    expect(pageFolders([root]).map((folder): string => folder.path)).toEqual(['.']);
    expect(
      (): Map<string, string> => indexPagePaths(['$pages/a/demo.json', '$pages/b/demo.json']),
    ).toThrow(/重复页面 ID demo/);
    expect(relativePagePath('C:\\repo\\pages\\business\\report\\demo.json')).toBe(
      'business/report/demo.json',
    );
    expect(
      relativePagePath('$governed/dashboard/examples/golden-dashboard-detail-table.json'),
    ).toBe('golden/dashboard/golden-dashboard-detail-table.json');
    expect(ids('golden/dashboard')).toHaveLength(14);
    expect(ids('golden/report')).toHaveLength(3);
    expect(indexPagePaths(['/repo/pages/business/report/demo.json']).get('demo')).toBe(
      '/repo/pages/business/report/demo.json',
    );
  });
});
