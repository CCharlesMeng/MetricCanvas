import { describe, expect, it } from 'vitest';
import type { DataSource } from '../src/query/data-source';
import type { Component, Page } from '../src/page';
import { componentErrors, componentValidatorRegistry } from '../src/validate/components/registry';
import { computeErrors } from '../src/validate/compute';
import { pageCapabilities, versionPolicy } from '../src/version';
import { chartCapabilities } from '../src/version/chart-capabilities';
import { componentCapabilities } from '../src/version/component-capabilities';
import { filterAndFormatCapabilities } from '../src/version/filter-and-format-capabilities';
import { headerAndLayoutCapabilities } from '../src/version/header-and-layout-capabilities';
import { queryAndComputeCapabilities } from '../src/version/query-and-compute-capabilities';
import { tableCapabilities } from '../src/version/table-capabilities';

describe('validate component registry & version capability aggregation', () => {
  it('mounts every semantic component validator in componentValidatorRegistry', () => {
    expect(Object.keys(componentValidatorRegistry).sort()).toEqual([
      'aiSummary',
      'barChart',
      'categoryBreakdown',
      'fieldText',
      'gauge',
      'keyValuePanel',
      'lineChart',
      'mapChart',
      'metricCard',
      'pieChart',
      'rankingCard',
      'rankingDetailCard',
      'tabContainer',
      'table'
    ]);
  });

  it('reports unknown data slots and delegates category validation through componentErrors', () => {
    const component = {
      id: 'tabs-1',
      type: 'tabContainer',
      layout: { span: 12 },
      data: { extra: 'missingSource' },
      props: {
        defaultTab: 'unknown',
        tabs: [
          { id: 't1', label: 'One', components: [] },
          { id: 't1', label: 'Dup', components: [] }
        ]
      }
    } as unknown as Component;
    const page = {
      schemaVersion: versionPolicy.current,
      id: 'p1',
      layout: 'dashboard',
      dataSources: {},
      sections: []
    } as unknown as Page;

    const errors = componentErrors(page, component, '/sections/0/components/0', new Set());
    expect(errors.map((e) => e.path)).toEqual([
      '/sections/0/components/0/data/extra',
      '/sections/0/components/0/props/tabs/1/id',
      '/sections/0/components/0/props/defaultTab'
    ]);
  });

  it('aggregates all domain capability modules without duplicates or omissions', () => {
    const modules = [
      tableCapabilities,
      chartCapabilities,
      componentCapabilities,
      headerAndLayoutCapabilities,
      filterAndFormatCapabilities,
      queryAndComputeCapabilities
    ];
    const seen = new Set<string>();
    for (const group of modules) {
      for (const id of Object.keys(group)) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
      }
    }
    expect(seen.size).toBe(Object.keys(pageCapabilities).length);
    expect(Object.keys(versionPolicy.capabilities)).toEqual(Object.keys(pageCapabilities));
    for (const [id, definition] of Object.entries(pageCapabilities)) {
      expect(definition).toBeDefined();
      expect(versionPolicy.capabilities[id as keyof typeof pageCapabilities]).toBe(definition.minor);
    }
  });

  it('validates compute operators via the modular compute validator', () => {
    const dataSource = {
      fields: {
        region: { type: 'string', role: 'dimension', nullable: false },
        a: { type: 'number', role: 'measure', nullable: true },
        out: { type: 'number', role: 'measure', nullable: true }
      },
      compute: [
        { op: 'ratio', numerator: 'a', denominator: 'missing', output: 'out' },
        { op: 'delta', minuend: 'a', subtrahend: 'a', output: 'out' }
      ],
      source: {
        type: 'inline',
        rows: [{ region: 'east', a: 10, out: 1 }]
      }
    } as unknown as DataSource;

    const errors = computeErrors(dataSource, '/dataSources/s1');
    expect(errors.map((e) => `${e.type}:${e.path}`)).toEqual([
      'SCHEMA_ERROR:/dataSources/s1/compute/0/denominator',
      'SCHEMA_ERROR:/dataSources/s1/compute/1/output',
      'FIELD_CONTRACT_ERROR:/dataSources/s1/source/rows/0/out'
    ]);
  });
});
