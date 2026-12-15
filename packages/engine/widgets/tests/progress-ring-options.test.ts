import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  normalizeProgressValue,
  progressRingOption,
} from '../src/components/metric-card/ring-options';

interface TestedProgressRingOption {
  animation: boolean;
  series: Array<{
    id: string;
    type: string;
    startAngle?: number;
    endAngle?: number | 'auto';
    radius: string[];
    data: Array<{ value: number; itemStyle: { color: string; borderRadius?: number } }>;
  }>;
}

describe('progressRingOption', (): void => {
  it('让可见轨道固定占 75%，蓝色进度按完成率填充该轨道', (): void => {
    const option = progressRingOption(98.2, 75) as TestedProgressRingOption;
    const [track, progress] = option.series;

    expect(option.animation).toBe(false);
    expect(track).toMatchObject({
      id: 'progress-ring-track',
      type: 'pie',
      startAngle: 225,
      endAngle: 315,
      radius: ['82%', '100%'],
      data: [{ value: 1, itemStyle: { color: '#e5eaff', borderRadius: 999 } }],
    });
    expect(progress).toMatchObject({
      id: 'progress-ring-value',
      type: 'pie',
      startAngle: 225,
      radius: ['82%', '100%'],
      data: [{ value: 1, itemStyle: { color: '#5b72ea', borderRadius: 999 } }],
    });
    expect(progress.endAngle).toBeCloseTo(319.86, 2);
  });

  it('0% 保留 75% 浅色轨道，100% 刚好填满这条轨道', (): void => {
    const empty = progressRingOption(0, 75) as TestedProgressRingOption;
    const full = progressRingOption(100, 75) as TestedProgressRingOption;

    expect(empty.series[0]).toMatchObject({ startAngle: 225, endAngle: 315 });
    expect(empty.series[1]).toMatchObject({ startAngle: 225, endAngle: 225 });
    expect(full.series[0]).toMatchObject({ startAngle: 225, endAngle: 315 });
    expect(full.series[1]).toMatchObject({ startAngle: 225, endAngle: 315 });
  });

  it('未配置可见轨道比例时默认使用完整圆环', (): void => {
    const option = progressRingOption(100) as TestedProgressRingOption;

    expect(option.series[0]).toMatchObject({ endAngle: 'auto' });
    expect(option.series[1]).toMatchObject({ endAngle: 'auto' });
  });

  it('把异常或越界进度限制在 0 到 100', (): void => {
    expect(normalizeProgressValue(Number.NaN)).toBe(0);
    expect(normalizeProgressValue(-1)).toBe(0);
    expect(normalizeProgressValue(101)).toBe(100);
  });

  it('环图与迷你仪表采用文档流分离结构，杜绝多行标签与中心数字重叠', (): void => {
    const progressRing = readFileSync(
      new URL('../src/components/metric-card/ProgressRing.svelte', import.meta.url),
      'utf8',
    );
    const activityProgress = readFileSync(
      new URL('../src/components/metric-card/MetricCardActivityProgress.svelte', import.meta.url),
      'utf8',
    );
    const summary = readFileSync(
      new URL('../src/components/metric-card/MetricCardSummary.svelte', import.meta.url),
      'utf8',
    );
    const gauge = readFileSync(
      new URL('../src/components/gauge/Gauge.svelte', import.meta.url),
      'utf8',
    );

    expect(progressRing).toContain('<div class="ring-dial">');
    expect(progressRing).toMatch(
      /\.progress-ring\s*\{[^}]*display:\s*inline-flex;[^}]*flex-direction:\s*column;/s,
    );
    expect(progressRing).toMatch(
      /\.ring-dial\s*\{[^}]*display:\s*grid;[^}]*place-items:\s*center;/s,
    );
    expect(progressRing).toMatch(
      /\.label\s*\{[^}]*position:\s*static;[^}]*overflow-wrap:\s*anywhere;/s,
    );
    expect(progressRing).not.toContain('top: var(--progress-ring-number-top');
    expect(progressRing).not.toContain('bottom: var(--progress-ring-label-bottom');

    expect(activityProgress).toMatch(
      /\.activity-progress\s*:global\(\.row-label\)\s*\{[^}]*position:\s*static;/s,
    );
    expect(summary).toMatch(/\.summary\s+\.metric-content\s*\{[^}]*min-height:\s*128px;/s);
    expect(gauge).toMatch(
      /\.mini\s+p\s*\{[^}]*position:\s*static;[^}]*overflow-wrap:\s*anywhere;/s,
    );
    expect(gauge).not.toMatch(/\.mini\s+\.reading\s*\{[^}]*top:\s*48px;/s);
  });
});
