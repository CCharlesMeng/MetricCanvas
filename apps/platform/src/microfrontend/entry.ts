import { mountPlatform } from '../lib/integration/mount';
import { connectPortal } from './portal-config';
import type { PlatformDeploymentAdapter } from '../lib/integration/contract';
import type { AuthoringIntegration } from '../lib/dialogue/authoring-integration';
declare global {
  interface Window {
    MetricCanvasDeploymentAdapter?: PlatformDeploymentAdapter<AuthoringIntegration>;
  }
}
let current: Awaited<ReturnType<typeof mountPlatform>> | undefined;
let queue = Promise.resolve();
function serial(action: () => Promise<void>): Promise<void> {
  const next = queue.then(action);
  queue = next.catch((): void => {});
  return next;
}
export async function bootstrap(): Promise<void> {}
export function mount(props: Record<string, unknown> & { container: HTMLElement }): Promise<void> {
  return serial(async (): Promise<void> => {
    if (current) {
      throw Error('平台只支持一个活动实例。');
    }
    const container = props.container?.querySelector<HTMLElement>('[data-metriccanvas-root]');
    if (!container) {
      throw Error('缺少平台挂载容器。');
    }
    const connection = await connectPortal(props, window.MetricCanvasDeploymentAdapter);
    // qiankun passes its owned wrapper, not the portal's outer container.
    const previousHeight = props.container.style.height;
    props.container.style.height = '100%';
    try {
      const instance = await mountPlatform(container, connection.props);
      current = {
        ...instance,
        destroy: async (): Promise<void> => {
          try {
            await instance.destroy();
          } finally {
            props.container.style.height = previousHeight;
            await connection.disconnect();
          }
        },
      };
    } catch (error) {
      props.container.style.height = previousHeight;
      await connection.disconnect();
      throw error;
    }
  });
}
export function unmount(): Promise<void> {
  return serial(async (): Promise<void> => {
    const instance = current;
    current = undefined;
    await instance?.destroy();
  });
}
// qiankun 2 reads the sandbox's last assigned export. Native globalThis is not
// its proxy in every loader; bind lifecycle discovery explicitly to window.
Object.assign(window, { MetricCanvasPlatform: { bootstrap, mount, unmount } });
