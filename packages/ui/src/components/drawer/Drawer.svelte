<svelte:options css="injected" />
<script module lang="ts">
  const locks = new WeakMap<HTMLElement, { count: number; overflow: string }>();
  function resolveScrollTarget(element: HTMLDialogElement): HTMLElement | null {
    // Embedded host containers (such as microfrontend `.platform-app`) lock their own scroll container rather than the host portal's `body`.
    const appRoot = element.closest<HTMLElement>('.platform-app');
    return appRoot ? appRoot.querySelector<HTMLElement>('.shell-main') : element.ownerDocument.body;
  }
  function lockScroll(target: HTMLElement | null): (() => void) | undefined {
    if (!target) {
      return undefined;
    }
    const lock = locks.get(target) ?? { count: 0, overflow: target.style.overflow };
    locks.set(target, lock);
    lock.count++;
    target.style.overflow = 'hidden';
    return (): void => {
      lock.count--;
      if (lock.count === 0) {
        target.style.overflow = lock.overflow;
        locks.delete(target);
      }
    };
  }
</script>
<script lang="ts">
  import type { Snippet } from 'svelte';
  import CloseIcon from '../../shared/CloseIcon.svelte';
  import { useUiMessages } from '../../shared/messages';
  const readUi = useUiMessages();

  const {
    open,
    title,
    onclose,
    children,
    footer,
    width = '560px',
    mask = true,
    maskClosable = true,
    closeOnPressEscape = true,
  }: {
    open: boolean;
    title: string;
    onclose: (reason: 'close' | 'mask' | 'escape') => void;
    children: Snippet;
    footer?: Snippet;
    width?: string;
    mask?: boolean;
    maskClosable?: boolean;
    closeOnPressEscape?: boolean;
  } = $props();

  let panel: HTMLDialogElement;
  let pressedBackdrop = false;

  $effect((): (() => void) | undefined => {
    if (!open || !panel) {
      return undefined;
    }
    const element = panel;
    const root = element.getRootNode() as ShadowRoot | Document;
    const trigger = root.activeElement;
    const unlock = mask ? lockScroll(resolveScrollTarget(element)) : undefined;
    if (mask) {
      element.showModal();
    } else {
      element.show();
    }
    return (): void => {
      element.close();
      unlock?.();
      pressedBackdrop = false;
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    };
  });

  function isBackdrop(event: MouseEvent): boolean {
    if (!mask || event.target !== panel) {
      return false;
    }
    const rect = panel.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX >= rect.right ||
      event.clientY < rect.top ||
      event.clientY >= rect.bottom
    );
  }

  function keydown(event: KeyboardEvent): void {
    if (event.defaultPrevented) {
      return;
    }
    if (!mask && event.key === 'Escape' && closeOnPressEscape) {
      event.preventDefault();
      onclose('escape');
    }
    if (!mask || event.key !== 'Tab') {
      return;
    }
    const controls = [
      ...panel.querySelectorAll<HTMLElement>(
        'button, input, select, textarea, a[href], [tabindex], [contenteditable="true"]',
      ),
    ].filter(
      (el): boolean =>
        el.tabIndex >= 0 &&
        !el.matches(':disabled') &&
        !el.closest('[inert]') &&
        el.checkVisibility({ visibilityProperty: true }),
    );
    const active = (panel.getRootNode() as Document | ShadowRoot).activeElement;
    const from = event.shiftKey ? controls[0] : controls.at(-1);
    const to = event.shiftKey ? controls.at(-1) : controls[0];
    if (active === from && to) {
      event.preventDefault();
      to.focus();
    }
  }
</script>

<dialog
  bind:this={panel}
  class="drawer"
  aria-label={title}
  aria-modal={mask && open ? true : undefined}
  style:--drawer-width={width}
  onkeydown={keydown}
  oncancel={(event): void => {
    event.preventDefault();
    if (closeOnPressEscape) { onclose('escape'); }
  }}
  onpointerdown={(event): void => {
    pressedBackdrop = isBackdrop(event);
  }}
  onclick={(event): void => {
    if (pressedBackdrop && maskClosable && isBackdrop(event)) { onclose('mask'); }
    pressedBackdrop = false;
  }}
>
  <header>
    <div class="title">{title}</div>
    <button class="close" type="button" aria-label={readUi().closeDrawer} onclick={(): void => onclose('close')}>
      <CloseIcon />
    </button>
  </header>
  <div class="body">{@render children()}</div>
  {#if footer}<footer>{@render footer()}</footer>{/if}
</dialog>

<style>
  /* Copied from OpenTiny OS Theme 3.32.0 Drawer reference implementation. */
  dialog.drawer {
    --space: 24px;
    position: fixed;
    inset: 0 0 auto auto;
    z-index: 2000;
    box-sizing: border-box;
    width: var(--drawer-width);
    max-width: 100%;
    height: 100dvh;
    max-height: 100dvh;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    overflow: hidden;
    background: var(--tv-color-bg-3, #ffffff);
    color: var(--tv-color-text, #191919);
    font: inherit;
    box-shadow: var(--tv-shadow-4-left, -8px 0 24px 0 rgba(0, 0, 0, 0.16));
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  dialog::backdrop {
    background: rgba(0, 0, 0, 0.2);
  }
  header {
    flex: none;
    margin: 0 var(--space);
    padding: var(--space) 0 16px;
    border-bottom: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .title {
    max-width: 85%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 18px;
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .close {
    position: absolute;
    right: 20px;
    top: 22px;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border: 0;
    padding: 0;
    background: none;
    color: var(--tv-color-icon, #808080);
    cursor: pointer;
  }
  .close :global(svg) {
    width: 20px;
    height: 20px;
  }
  .close:hover {
    color: var(--tv-color-icon-hover, #191919);
  }
  .close:focus-visible {
    outline: 2px solid var(--tv-color-icon-control-active, #1476ff);
    outline-offset: 2px;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 16px var(--space);
  }
  footer {
    flex: none;
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 16px var(--space);
    border-top: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
</style>
