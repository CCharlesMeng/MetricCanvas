/** Offline presentation audit. Never executes queries or prints result rows. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ValueFormat } from '../../packages/page/src/fields/field';
import { resolveComponentValue } from '../../packages/engine/widgets/src/shared/component-value';
import { parsePage } from '../../packages/page/src/index';
import { walkPageComponents } from '../../packages/page/src/components/component-walk';
import { type MainDataSlots } from '../../packages/engine/widgets/src/shared/component-data';
import { barOption } from '../../packages/engine/widgets/src/components/bar-chart/options';
import { lineOption } from '../../packages/engine/widgets/src/components/line-chart/options';
import {
  chartAxisField,
  numericAxisPresentation,
  type AxisField,
} from '../../packages/engine/widgets/src/shared/charts/chart-axis-presentation';

interface Finding {
  code: string;
  path: string;
  detail?: string;
}
interface Axis {
  type?: string;
  name?: string;
  axisLabel?: { show?: boolean; formatter?: (value: number) => string };
}

/** Accept a page or one unambiguous previewJson inside a delivery envelope. */
export function extractPreview(input: unknown): unknown {
  if (input && typeof input === 'object' && 'schemaVersion' in input) {
    return input;
  }
  const found: unknown[] = [];
  function visit(value: unknown): void {
    if (!value || typeof value !== 'object') {
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === 'previewJson') {
        found.push(typeof child === 'string' ? JSON.parse(child) : child);
      } else {
        visit(child);
      }
    }
  }
  visit(input);
  if (found.length !== 1) {
    throw new Error(`Expected exactly one previewJson, found ${found.length}`);
  }
  return found[0];
}

interface AxisCheck {
  axisIndex: number;
  hidden: boolean;
  format: ValueFormat | null;
  unit: { actual?: string; expected?: string };
  probes: Array<{ value: number; expected: string; actual: string | null }>;
}

function hasAxisFormatMismatch(
  probes: ReadonlyArray<{ expected: string; actual: string | null }>,
  common?: ValueFormat,
): boolean {
  if (common === undefined || common === 'number') {
    return false;
  }
  return probes.some((probe): boolean => probe.actual !== probe.expected);
}

interface ChartAudit {
  path: string;
  componentId: string;
  formats: Array<ValueFormat | undefined>;
  axisChecks: unknown[];
}

type PresentationAudit =
  | {
      valid: boolean;
      errors: ReturnType<typeof parsePage>['errors'];
      findings: never[];
      charts: never[];
    }
  | { valid: boolean; errors: never[]; findings: Finding[]; charts: ChartAudit[] };

export function auditPresentation(input: unknown): PresentationAudit {
  const parsed = parsePage(extractPreview(input));
  if (!parsed.ok) {
    return { valid: false, errors: parsed.errors, findings: [], charts: [] };
  }
  const page = parsed.page;
  const findings: Finding[] = [];
  const charts: ChartAudit[] = [];
  for (const [id, source] of Object.entries(page.dataSources)) {
    if (source.source.type === 'query' && source.source.initial) {
      const initial = source.source.initial;
      if (initial.totalCount === undefined || initial.totalCount !== initial.rows.length) {
        findings.push({
          code: 'INITIAL_NOT_COMPLETE',
          path: `/dataSources/${id}/source/initial`,
          detail: `rows=${initial.rows.length}, totalCount=${initial.totalCount ?? 'unknown'}; requires runtime query, not a full offline preview`,
        });
      }
    }
  }
  walkPageComponents(page, (component, path): void => {
    if (component.type === 'text' && component.id.startsWith('structure-scope-')) {
      findings.push({
        code: 'LEGACY_SCOPE_TEXT',
        path,
        detail: 'May be an old artifact; does not by itself prove deployment version',
      });
    }
    if (component.type !== 'barChart' && component.type !== 'lineChart') {
      return;
    }
    const source = page.dataSources[component.data.main];
    // Axis formatting depends on field contracts, not actual data values. Empty rows
    // deliberately avoid treating partial initial or uncomputed rows as full results.
    const data: MainDataSlots = {
      main: { fields: source.fields, snapshot: { status: 'ready', rows: [] } },
    };
    const fields = component.props.series.map(
      (series): ReturnType<typeof resolveComponentValue> =>
        resolveComponentValue(series, data, component.props.emptyBehavior),
    );
    const formats = fields.map((field): ValueFormat | undefined => field.format);
    fields.forEach((field, index): void => {
      const fieldPath = `${path}/props/series/${index}/${component.props.series[index].field === undefined ? 'value' : 'field'}`;
      if (!field.format || field.format === 'number') {
        findings.push({ code: 'RAW_VALUE_FORMAT', path: fieldPath });
      }
      if (!field.unit) {
        findings.push({ code: 'BUSINESS_UNIT_UNKNOWN', path: fieldPath });
      }
    });
    const option =
      component.type === 'barChart'
        ? barOption(data, component.props)
        : lineOption(data, component.props);
    const axes =
      component.type === 'barChart' && component.props.horizontal ? option.xAxis : option.yAxis;
    const axisList = (Array.isArray(axes) ? axes : [axes]) as Axis[];
    const groups = new Map<number, AxisField[]>();
    component.props.series.forEach((series, index): void => {
      const explicit =
        component.type === 'barChart' &&
        component.props.series.some((s): boolean => s.axis !== undefined || s.kind !== undefined);
      let axisIndex: number;
      if (explicit) {
        if ('axis' in series && series.axis === 'secondary') {
          axisIndex = 1;
        } else {
          axisIndex = 0;
        }
      } else if (component.props.dualAxis && index > 0) {
        axisIndex = 1;
      } else {
        axisIndex = 0;
      }
      groups.set(axisIndex, [
        ...(groups.get(axisIndex) ?? []),
        chartAxisField(fields[index], [], series.unit),
      ]);
    });
    const axisChecks = [...groups].map(([axisIndex, group]): AxisCheck => {
      const axis = axisList[axisIndex];
      const hidden = axis?.axisLabel?.show === false;
      const groupFormats = group.map((field): ValueFormat | undefined => field.format);
      const common = groupFormats.every((format): boolean => format === groupFormats[0])
        ? groupFormats[0]
        : undefined;
      const expected = numericAxisPresentation(group);
      if (new Set(groupFormats).size > 1) {
        findings.push({
          code: 'AXIS_FORMAT_CONFLICT',
          path,
          detail: `axis=${axisIndex}; formats=${JSON.stringify(groupFormats)}`,
        });
      }
      const probes = [0, -10000, 10000, 100000000].map(
        (value): { value: number; expected: string; actual: string | null } => ({
          value,
          expected: expected.axisLabel.formatter(value),
          actual: axis?.axisLabel?.formatter?.(value) ?? null,
        }),
      );
      if (!hidden && hasAxisFormatMismatch(probes, common)) {
        findings.push({ code: 'AXIS_FORMAT_NOT_APPLIED', path, detail: `axis=${axisIndex}` });
      }
      if (!hidden && axis?.name !== expected.name) {
        findings.push({ code: 'AXIS_UNIT_NOT_APPLIED', path, detail: `axis=${axisIndex}` });
      }
      return {
        axisIndex,
        hidden,
        format: common ?? null,
        unit: { actual: axis?.name, expected: expected.name },
        probes,
      };
    });
    charts.push({ path, componentId: component.id, formats, axisChecks });
  });
  return { valid: true, errors: [], findings, charts };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const input = process.argv[2];
    if (!input) {
      throw new Error('Expected a page file path');
    }
    const result = auditPresentation(JSON.parse(readFileSync(resolve(input), 'utf8')));
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exitCode = !result.valid || result.findings.length > 0 ? 1 : 0;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
