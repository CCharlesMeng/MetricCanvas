import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { requireFixture } from '../fixture-values';
import { playgroundPageEntries } from '../../../../tools/scripts/page-files.mjs';
import { scenes } from '../../scenarios/catalog';
import { dataFeatures } from '../../scenarios/data-features';
import { type PlaygroundPageEntry, pageEntry } from '../../src/lib/page-entry';
import { availableScenes, sceneRelations } from '../../src/lib/scenario-directory';
import {
  type FeatureExample,
  dataLayout,
  featureExamples,
  featuresForLayout,
  resolveFeature,
  featureHref,
  featureSearch,
} from '../../src/lib/data-directory';

const pages = playgroundPageEntries('.').map(
  (item): PlaygroundPageEntry & { filePath: string } => ({
    ...pageEntry(JSON.parse(readFileSync(item.fullPath, 'utf8')), item.filePath),
    filePath: item.filePath,
  }),
);
const available = availableScenes(pages);
const dashboard = featuresForLayout(available, pages, 'dashboard');
const report = featuresForLayout(available, pages, 'report');

describe('按功能与实际布局形态查找数据能力', (): void => {
  it('功能标识唯一，所有演示引用存在于原场景中，查询环境不复制', (): void => {
    expect(new Set(dataFeatures.map((feature): string => feature.id)).size).toBe(
      dataFeatures.length,
    );
    for (const feature of dataFeatures) {
      const entries = featureExamples(feature, available, pages);
      expect(entries.length, feature.id).toBe(
        feature.examples.reduce((count, reference): number => count + reference.pages.length, 0),
      );
      expect(new Set(entries.map((example): string => example.entry.id)).size, feature.id).toBe(
        entries.length,
      );
      for (const example of entries) {
        expect(scenes.find((scene): boolean => scene.id === example.scene.id)?.pages).toContain(
          example.entry.id,
        );
      }
    }
  });

  it('按实际页面布局筛选，混合场景不会把另一种布局带进功能演示', (): void => {
    for (const [layout, features] of [
      ['dashboard', dashboard],
      ['report', report],
    ] as const) {
      expect(
        features.every((feature): boolean =>
          feature.entries.every((example): boolean => example.entry.layoutForm === layout),
        ),
      ).toBe(true);
      expect(features.some((feature): boolean => feature.topic === 'conditions')).toBe(true);
    }
    expect(
      dashboard
        .find((feature): boolean => feature.id === 'time-range')
        ?.entries.map((example): string => example.entry.id),
    ).toContain('filters-period-and-finalization');
    expect(
      report
        .find((feature): boolean => feature.id === 'time-range')
        ?.entries.map((example): string => example.entry.id),
    ).toContain('report-filters-and-queries');
    expect(
      report
        .find((feature): boolean => feature.id === 'excel')
        ?.entries.map((example): string => example.entry.id),
    ).toEqual(['report-filters-and-queries']);
    expect(dashboard.some((feature): boolean => feature.id === 'pdf')).toBe(false);
  });

  it('功能只推荐直接相关的演示，不整组挂载场景变体', (): void => {
    expect(
      dashboard
        .find((feature): boolean => feature.id === 'keyed-join')
        ?.entries.map((example): string => example.entry.id),
    ).toEqual(['table-joins-union-and-recovery', 'golden-multi-metric-paged-join']);
    expect(
      dashboard
        .find((feature): boolean => feature.id === 'ordered-merge')
        ?.entries.map((example): string => example.entry.id),
    ).toEqual(['table-joins-union-and-recovery', 'golden-multi-object-paged-union']);
    expect(
      dashboard
        .find((feature): boolean => feature.id === 'available-period')
        ?.entries.map((example): string => example.entry.id),
    ).not.toContain('filters-period-and-finalization');
    const reduced = featuresForLayout(
      availableScenes(
        pages.filter(
          (page): boolean =>
            !['table-joins-union-and-recovery', 'golden-multi-metric-paged-join'].includes(page.id),
        ),
      ),
      pages,
      'dashboard',
    );
    expect(reduced.some((feature): boolean => feature.id === 'keyed-join')).toBe(false);
  });

  it('原场景深链接按真实布局和演示定位，显式形态优先，不可用功能有回退信号', (): void => {
    const legacy = new URLSearchParams('scene=export&example=report-filters-and-queries');
    expect(dataLayout(available, pages, legacy)).toBe('report');
    expect(
      resolveFeature(
        report.filter((feature): boolean => feature.topic === 'output'),
        legacy,
      ).example?.entry.id,
    ).toBe('report-filters-and-queries');
    expect(dataLayout(available, pages, new URLSearchParams('scene=export'))).toBe('report');
    expect(
      dataLayout(
        available,
        pages,
        new URLSearchParams('layout=dashboard&example=report-filters-and-queries'),
      ),
    ).toBe('dashboard');
    expect(
      resolveFeature(
        dashboard.filter((feature): boolean => feature.topic === 'output'),
        new URLSearchParams('feature=pdf'),
      ),
    ).toMatchObject({ unavailable: true });
    expect(resolveFeature([], new URLSearchParams('feature=gone'))).toMatchObject({
      feature: undefined,
      example: undefined,
      unavailable: true,
    });
    expect(
      resolveFeature(
        report,
        new URLSearchParams('feature=time-range&example=ioc-header-controls-and-map'),
      ),
    ).toMatchObject({ staleExample: true });
  });

  it('功能链接封装运行参数，跨目录精确指向功能；功能搜索不混入其他布局或临时页', (): void => {
    const feature = requireFixture(
      report.find((feature): boolean => feature.id === 'cross-page'),
      '跨页面数据功能',
    );
    const example = requireFixture(
      feature.entries.find((example): boolean => example.entry.id === 'report-filters-and-queries'),
      '报告联动示例',
    );
    const search = 'project-id=P%26中文%2F001&month=2026-09';
    const url = new URL(featureHref(feature, 'report', example, search), 'http://test.local');
    expect(url.searchParams.get('exampleSearch')).toBe(search);
    expect(url.searchParams.get('feature')).toBe('cross-page');
    expect(url.searchParams.get('layout')).toBe('report');
    expect(
      sceneRelations(example.scene, example.entry.id, search).find(
        (link): boolean => link.title === '跨页传值',
      )?.href,
    ).toContain('feature=cross-page');
    expect(featureSearch(dashboard, '补列').map((feature): string => feature.id)).toEqual([
      'keyed-join',
    ]);
    expect(featureSearch(report, 'PDF').map((feature): string => feature.id)).toContain('pdf');
    expect(featureSearch(dashboard, 'PDF')).toEqual([]);
    expect(
      [...dashboard, ...report]
        .flatMap((feature): FeatureExample[] => feature.entries)
        .some((example): boolean | undefined => example.entry.filePath?.startsWith('temporary/')),
    ).toBe(false);
  });
});
