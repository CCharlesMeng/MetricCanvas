import { mount, unmount, tick } from 'svelte';
import PlatformRoot from '../PlatformRoot.svelte';
import { createPlatformSession } from './session';
import { createPlatformNavigation } from './navigation';
import { createPlatformServices, type PlatformServices } from './services';
import type { PlatformPortalProps } from './contract';
import type { AuthoringIntegration } from '../dialogue/authoring-integration';

type PlatformInstance = {
  destroy: () => Promise<void>;
  services: PlatformServices;
  navigation: PlatformServices['navigation'];
  updateRuntime: PlatformServices['updateRuntime'];
};

type PlatformProps = PlatformPortalProps<AuthoringIntegration>;
export async function mountPlatform(
  container: HTMLElement,
  props: PlatformProps,
  embedded = true,
): Promise<PlatformInstance> {
  const target = document.createElement('div');
  target.style.height = '100%';
  container.append(target);
  let component: ReturnType<typeof mount> | undefined;
  let session: ReturnType<typeof createPlatformSession> | undefined;
  let navigation: ReturnType<typeof createPlatformNavigation> | undefined;
  let releaseGuard: (() => void) | undefined;
  let destroyed: Promise<void> | undefined;
  const destroy = (): Promise<void> =>
    (destroyed ??= (async (): Promise<void> => {
      const failures: unknown[] = [];
      for (const cleanup of [
        (): void => session?.destroy(),
        (): void => releaseGuard?.(),
        (): void => navigation?.destroy(),
      ]) {
        try {
          cleanup();
        } catch (error) {
          failures.push(error);
        }
      }
      try {
        if (component) {
          await unmount(component);
        }
      } catch (error) {
        failures.push(error);
      } finally {
        target.remove();
      }
      if (failures.length) {
        throw new AggregateError(failures, '平台清理失败。');
      }
    })());
  try {
    session = createPlatformSession(props);
    navigation = createPlatformNavigation(target, props.routeBase, {
      mode: props.routingMode,
      initialPath: props.initialPath,
    });
    const services = createPlatformServices(session, navigation, { ...props, embedded });
    releaseGuard = props.registerLeaveGuard?.(navigation.canLeave);
    component = mount(PlatformRoot, { target, props: { services } });
    await tick();
    props.onEvent?.({ code: 'ready', message: '平台已挂载；业务数据按需加载。' });
    return { destroy, services, navigation, updateRuntime: services.updateRuntime };
  } catch (error) {
    await destroy();
    throw error;
  }
}
