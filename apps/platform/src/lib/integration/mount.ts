import { mount, unmount, tick } from 'svelte';
import PlatformRoot from '../PlatformRoot.svelte';
import { createPlatformSession } from './session';
import { createPlatformNavigation } from './navigation';
import { createPlatformServices, type PlatformServices } from './services';
import { DRAFT_SAVED_EVENT } from '../dialogue/port';
import { APPLY_PAGE_EVENT } from '../workbench/ai-bridge/apply-page';
import type { PlatformPortalProps } from './contract';
import type { AuthoringIntegration } from '../dialogue/authoring-integration';

interface PlatformInstance {
  destroy: () => Promise<void>;
  services: PlatformServices;
  navigation: PlatformServices['navigation'];
  updateRuntime: PlatformServices['updateRuntime'];
  applyPage: (detail: { pageId: string } | { previewJson: unknown }) => void;
  notifySavedDraft: (draftId: string) => void;
}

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
    const services = createPlatformServices(session, navigation, {
      ...props,
      embedded,
      container,
      eventTarget: container,
    });
    releaseGuard = props.registerLeaveGuard?.(navigation.canLeave);
    component = mount(PlatformRoot, { target, props: { services } });
    await tick();
    props.onEvent?.({ code: 'ready', message: '平台已挂载；业务数据按需加载。' });
    const applyPage = (detail: { pageId: string } | { previewJson: unknown }): void => {
      services.eventTarget.dispatchEvent(
        new CustomEvent(APPLY_PAGE_EVENT, { detail, bubbles: false }),
      );
    };
    const notifySavedDraft = (draftId: string): void => {
      services.eventTarget.dispatchEvent(
        new CustomEvent(DRAFT_SAVED_EVENT, { detail: { draftId }, bubbles: false }),
      );
    };
    return {
      destroy,
      services,
      navigation,
      updateRuntime: services.updateRuntime,
      applyPage,
      notifySavedDraft,
    };
  } catch (error) {
    await destroy();
    throw error;
  }
}
