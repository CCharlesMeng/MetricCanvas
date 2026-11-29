import type { Page } from '@metriccanvas/page';
import {
  derivePageCapabilities,
  type DimensionFilterDeclaration,
  IOC_REGION_FILTER_ID,
  IOC_REGION_LEVELS,
  type NavigationTarget,
} from '@metriccanvas/page/internal';
import { describe, expect, it, vi } from 'vitest';
import type { OfficeNavigationInput } from '../src/ioc-header/office-navigation';
import { IocNavigationController } from '../src/surface/ioc-navigation-controller';
import type { IocNavigationSnapshot, PageState, SessionInput } from '../src/surface/types';
import type { RuntimeViewEvent } from '../src/types';

function makeIocPage(): Page {
  return {
    schemaVersion: '6.113',
    id: 'ioc-overview',
    layout: 'dashboard',
    meta: { title: 'IOC 驾驶舱' },
    dataSources: {},
    filters: [
      {
        id: IOC_REGION_FILTER_ID,
        type: 'dimension',
        dimension: 'region_code',
        label: '区域',
        treeSelection: 'level',
        hierarchy: [
          { id: IOC_REGION_LEVELS.regionDept, label: '地区部', dimension: 'region_code' },
          { id: IOC_REGION_LEVELS.office, label: '代表处', dimension: 'office_code' },
        ],
      },
    ],
    sections: [
      {
        id: 'hdr',
        components: [
          {
            id: 'ioc-h',
            type: 'iocHeader',
            layout: { span: 12 },
            props: {
              components: [
                {
                  id: 'region-ctrl',
                  type: 'regionFilter',
                  props: {
                    officeNavigate: {
                      href: '/office-detail',
                      query: {},
                    },
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  } as Page;
}

function createHarness(options: {
  locationHref?: string;
  targetHref?: string;
} = {}) {
  const page = makeIocPage();
  const declarations = page.filters ?? [];
  const events: RuntimeViewEvent[] = [];
  const messages: string[] = [];
  const writeDimension = vi.fn();
  const navigateCalls: Array<{
    href: string;
    office?: OfficeNavigationInput;
    entry?: { replace?: true; sourcePageId?: string };
  }> = [];
  let snapshot: IocNavigationSnapshot = { regionURLIssue: '' };
  const pageState: PageState = {
    phase: 'ready',
    page,
    capabilities: derivePageCapabilities(page),
  };
  const controller = new IocNavigationController({
    getPageState: () => pageState,
    getInitializing: () => false,
    getDeclarations: () => declarations,
    getFilterValues: () => new Map(),
    getFilterEditingReadOnly: () => false,
    getRegionMap: () => undefined,
    getPresentation: () => null,
    getEmit: () => (event) => events.push(event),
    sourceFilterCandidates: () => ({ status: 'empty' }),
    writeDimension,
    targetResult: (target) => ({ ok: true, href: options.targetHref ?? target.href }),
    navigate: (href, _event, entry, office) => navigateCalls.push({ href, entry, office }),
    textLink: (link) => ({ label: link.label, href: link.href, onclick: () => {} }),
    setNavigationMessage: (message) => messages.push(message),
    getCurrentLocation: () => ({
      href: options.locationHref ?? 'https://app.test/ioc-overview',
      baseURI: 'https://app.test/',
    }),
    onChange: (next) => {
      snapshot = next;
    },
  });
  return {
    page,
    declarations,
    controller,
    events,
    messages,
    writeDimension,
    navigateCalls,
    getSnapshot: () => snapshot,
  };
}

describe('surface/ioc-navigation-controller', () => {
  it('routes office-level header region selection to navigateOffice and region-level to writeDimension', () => {
    const h = createHarness({ targetHref: '/office-detail?office=O101' });
    const regionDecl = h.declarations[0] as DimensionFilterDeclaration;

    h.controller.selectHeaderDimension(regionDecl, ['R01'], IOC_REGION_LEVELS.regionDept);
    expect(h.writeDimension).toHaveBeenCalledWith(regionDecl, ['R01'], IOC_REGION_LEVELS.regionDept);
    expect(h.navigateCalls).toHaveLength(0);

    h.controller.selectHeaderDimension(regionDecl, ['O101'], IOC_REGION_LEVELS.office);
    expect(h.navigateCalls).toHaveLength(1);
    expect(h.navigateCalls[0]).toMatchObject({
      href: '/office-detail?office=O101',
      office: expect.objectContaining({ value: 'O101' }),
    });
  });

  it('rejects same-address office navigation with NAVIGATION_INPUT_INVALID', () => {
    const h = createHarness({
      locationHref: 'https://app.test/ioc-overview?office=O101',
      targetHref: '/ioc-overview?office=O101',
    });
    const target: NavigationTarget = { href: '/ioc-overview', query: {} };
    h.controller.navigateOffice(
      target,
      new Map([
        [
          IOC_REGION_FILTER_ID,
          { type: 'dimension', dimension: 'office_code', level: IOC_REGION_LEVELS.office, values: ['O101'] },
        ],
      ]),
    );
    expect(h.navigateCalls).toHaveLength(0);
    expect(h.messages.at(-1)).toBe('代表处下钻地址必须指向另一个页面');
    expect(h.events.at(-1)).toMatchObject({
      type: 'navigation-error',
      code: 'NAVIGATION_INPUT_INVALID',
    });
  });

  it('suppresses redundant URL feedback while pendingOffice is active for same document', () => {
    const h = createHarness();
    h.controller.setPendingOffice({ value: 'O101', forwardedKeys: ['office'] });
    const doc = { id: 'ioc-overview' };
    const applied: SessionInput = {
      document: doc,
      dataGateway: undefined,
      initialSearch: '',
      pageRevisionId: 'rev-1',
      execution: undefined,
    };
    const feedback: SessionInput = {
      ...applied,
      initialSearch: 'office=O101',
    };
    expect(h.controller.shouldIgnoreSessionFeedback(applied, feedback)).toBe(true);

    // Different document or cleared pendingOffice must not be ignored.
    expect(
      h.controller.shouldIgnoreSessionFeedback(applied, { ...feedback, document: { id: 'other' } }),
    ).toBe(false);
    h.controller.clearPendingOffice();
    expect(h.controller.shouldIgnoreSessionFeedback(applied, feedback)).toBe(false);
  });

  it('tracks regionURLIssue state updates cleanly', () => {
    const h = createHarness();
    h.controller.setRegionURLIssue('URL 指定的区域不在当前授权候选中');
    expect(h.getSnapshot().regionURLIssue).toBe('URL 指定的区域不在当前授权候选中');
    h.controller.setRegionURLIssue('');
    expect(h.getSnapshot().regionURLIssue).toBe('');
  });
});
