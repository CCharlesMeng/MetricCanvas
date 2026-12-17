import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount as render, unmount } from 'svelte';
import {
  downloadReport,
  downloadReportPdf,
  mount,
  type RuntimeEvent,
  type RuntimeHandle,
  type RuntimeInput,
} from '../src/index';

// Keep the public instance registry and forwarding logic real. Only the component
// boundary is replaced so Node can drive synchronous renderer failures.
vi.mock(
  'svelte',
  async (load): Promise<Record<string, unknown>> => ({
    ...(await load<typeof import('svelte')>()),
    mount: vi.fn(),
    unmount: vi.fn(),
  }),
);

type Root = Pick<RuntimeHandle, 'update' | 'downloadReport' | 'downloadReportPdf'>;
interface RenderOptions {
  target: Surface;
  props: { initialInput: RuntimeInput; onEvent: (event: RuntimeEvent) => void };
}
const renderer = vi.mocked(
  render as unknown as (component: unknown, options: RenderOptions) => Root,
);
const handles = new Set<RuntimeHandle>();
const ready: RuntimeEvent = { type: 'ready', pageId: 'example' };
const input = { document: { id: 'example' } };

class Surface {
  readonly children = new Set<Host>();

  querySelectorAll(selector: string): Host[] {
    return [...this.children].filter((child): boolean => child.matches(selector));
  }
}

class Host extends Surface {
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, string> = {};
  readonly ownerDocument = { createElement: (): Host => new Host('div') };
  shadowRoot?: Surface;
  parent?: Surface;

  constructor(readonly selector: string) {
    super();
  }

  get isConnected(): boolean {
    return this.parent !== undefined;
  }

  matches(selector: string): boolean {
    return selector === '*' || selector === this.selector;
  }

  attachShadow({ mode }: ShadowRootInit): Surface {
    expect(mode).toBe('open');
    this.shadowRoot = new Surface();
    return this.shadowRoot;
  }

  append(child: Host): void {
    child.parent = this;
    this.children.add(child);
  }

  remove(): void {
    this.parent?.children.delete(this);
    this.parent = undefined;
  }

  element(): HTMLElement {
    return this as unknown as HTMLElement;
  }
}

function host(parent: Surface, selector: string): Host {
  const child = new Host(selector);
  child.parent = parent;
  parent.children.add(child);
  return child;
}

function root(): Root {
  return {
    update: vi.fn(),
    downloadReport: vi.fn<Root['downloadReport']>().mockResolvedValue(),
    downloadReportPdf: vi.fn<Root['downloadReportPdf']>().mockResolvedValue(),
  };
}

function attach(
  target: string | HTMLElement,
  options: Parameters<typeof mount>[1] = input,
): RuntimeHandle {
  const handle = mount(target, options);
  handles.add(handle);
  return handle;
}

let page: Surface;
beforeEach((): void => {
  page = new Surface();
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', { location: { search: '', hash: '' } });
  vi.stubGlobal('HTMLElement', Host);
  vi.stubGlobal('Node', Host);
  renderer.mockImplementation(root);
});

afterEach((): void => {
  for (const handle of handles) {
    handle.destroy();
  }
  handles.clear();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('Embed instance ownership', (): void => {
  it('updates the same host, replaces callbacks and silences detached roots', (): void => {
    const target = host(page, '#first');
    const first = vi.fn();
    const next = vi.fn();
    const back = vi.fn();
    const replacement = vi.fn();
    const component = root();
    renderer.mockReturnValueOnce(component);
    const handle = attach('#first', {
      ...input,
      locale: 'en-US',
      navigation: { back },
      onEvent: first,
    });
    const { props, target: shadow } = renderer.mock.calls[0][1];
    const [wrapper] = target.children;
    expect(wrapper.shadowRoot).toBe(shadow);
    expect(props.initialInput.locale).toBe('en-US');
    props.onEvent(ready);
    expect(first).toHaveBeenCalledWith(ready);

    handle.update({ ...input, navigation: { back: replacement }, onEvent: next });
    props.onEvent(ready);
    props.initialInput.navigation?.back?.();
    expect(first).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(ready);
    expect(back).not.toHaveBeenCalled();
    expect(replacement).toHaveBeenCalledTimes(1);
    const updated = vi.mocked(component.update).mock.calls[0][0];
    expect(updated.navigation).toBe(props.initialInput.navigation);
    expect(updated).not.toHaveProperty('locale');

    expect(attach(target.element(), input)).toBe(handle);
    expect(renderer).toHaveBeenCalledTimes(1);
    expect(target.children.size).toBe(1);
    expect(component.update).toHaveBeenCalledTimes(2);
    props.onEvent(ready);
    expect(next).toHaveBeenCalledTimes(1);
    handle.destroy();
    handle.destroy();
    expect(unmount).toHaveBeenCalledExactlyOnceWith(component);
    expect(target.children.size).toBe(0);
    expect((): void => handle.update(input)).toThrow('实例已销毁');
  });

  it('withdraws retained return callbacks and rejects stale downloads after destroy', async (): Promise<void> => {
    const target = host(page, '#report');
    const onEvent = vi.fn();
    const back = vi.fn();
    const navigation = { returnContext: { entryId: 'report', label: '返回', back } };
    const handle = attach(target.element(), { ...input, navigation, onEvent });
    const { props } = renderer.mock.calls[0][1];
    const context = props.initialInput.navigation?.returnContext;
    expect(context).toMatchObject({ entryId: 'report', label: '返回' });
    context?.back?.();
    handle.update({ ...input, navigation });
    props.onEvent(ready);
    expect(onEvent).toHaveBeenCalledTimes(1);
    handle.destroy();
    context?.back?.();
    props.onEvent(ready);
    expect(back).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledTimes(1);
    await expect(handle.downloadReport()).rejects.toThrow('实例已销毁');
    await expect(handle.downloadReportPdf()).rejects.toThrow('实例已销毁');
    await expect(downloadReportPdf()).rejects.toThrow('找不到');
    await expect(downloadReport(target.element())).rejects.toThrow('找不到');
  });

  it('routes downloads only to an unambiguous live instance and preserves renderer errors', async (): Promise<void> => {
    const a = host(page, '.report');
    const b = host(page, '.report');
    const first = root();
    const second = root();
    renderer.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const left = attach(a.element());
    attach(b.element());
    await expect(downloadReport()).rejects.toThrow('多个 MetricCanvas 实例');
    await expect(downloadReportPdf('.report')).rejects.toThrow('匹配了 2 个元素');
    await downloadReport(a.element(), { format: 'pdf' });
    expect(first.downloadReport).toHaveBeenCalledWith({ format: 'pdf' });
    await downloadReportPdf(b.element());
    expect(second.downloadReportPdf).toHaveBeenCalledTimes(1);
    left.destroy();
    await downloadReport({ format: 'png' });
    await downloadReport('.report');
    expect(second.downloadReport).toHaveBeenNthCalledWith(1, { format: 'png' });
    expect(second.downloadReport).toHaveBeenNthCalledWith(2, undefined);
    const cause = new Error('export failed');
    vi.mocked(second.downloadReportPdf).mockRejectedValueOnce(cause);
    await expect(downloadReportPdf()).rejects.toBe(cause);
  });

  it('resolves nested open roots without mounting into the runtime’s own shadow', (): void => {
    const outer = host(page, 'outer').attachShadow({ mode: 'open' });
    const inner = host(outer, 'inner').attachShadow({ mode: 'open' });
    const target = host(inner, '#nested');
    const handle = attach('#nested');
    expect(attach(target.element())).toBe(handle);
    host(renderer.mock.calls[0][1].target, '#private');
    expect((): RuntimeHandle => attach('#private')).toThrow('找不到挂载目标');
    expect(renderer).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid, missing and ambiguous targets before rendering', (): void => {
    host(page, '.duplicate');
    host(page, '.duplicate');
    expect((): RuntimeHandle => attach('.duplicate')).toThrow('匹配了 2 个元素');
    expect((): RuntimeHandle => attach('#missing')).toThrow('找不到挂载目标');
    expect((): RuntimeHandle => attach({} as HTMLElement)).toThrow('必须是 HTMLElement');
    vi.stubGlobal('document', undefined);
    expect((): RuntimeHandle => attach('#missing')).toThrow('只能在浏览器中挂载');
    expect(renderer).not.toHaveBeenCalled();
  });

  it('removes only its own host after mount and synchronous teardown failures and allows retry', (): void => {
    const target = host(page, '#root');
    const sibling = host(target, 'sibling');
    const cause = new Error('render failed');
    renderer.mockImplementationOnce((): never => {
      throw cause;
    });
    expect((): RuntimeHandle => attach('#root')).toThrow(cause);
    expect([...target.children]).toEqual([sibling]);
    const handle = attach('#root');
    vi.mocked(unmount).mockImplementationOnce((): never => {
      throw cause;
    });
    expect((): void => handle.destroy()).toThrow(cause);
    expect([...target.children]).toEqual([sibling]);
    expect(attach('#root')).not.toBe(handle);
  });
});
