const SEARCH_DELAY_MS = 300;

interface SearchBinding {
  update: (next: boolean) => void;
  destroy: () => void;
}

interface SearchInput {
  attach: (node: HTMLInputElement, enabled?: boolean) => SearchBinding;
  set: (value: string) => void;
  cancel: () => void;
}

/** Keep the input responsive and apply only the last completed search term. */
export function createSearchInput(
  commit: (value: string) => void,
  draft?: (value: string) => void,
  valueOnClose?: () => string,
): SearchInput {
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel(): void {
    clearTimeout(timer);
    timer = undefined;
  }

  function set(value: string): void {
    draft?.(value);
    cancel();
    timer = setTimeout((): void => {
      timer = undefined;
      commit(value);
    }, SEARCH_DELAY_MS);
  }

  function attach(node: HTMLInputElement, enabled = true): SearchBinding {
    const popup = node.closest('[popover]');
    let composing = false;
    let activeEnabled = enabled;

    function input(event: Event): void {
      if (activeEnabled && !composing && !(event as InputEvent).isComposing) {
        set(node.value);
      }
    }

    function startComposition(): void {
      composing = true;
      cancel();
    }

    function endComposition(event: Event): void {
      composing = false;
      input(event);
    }

    function onToggle(event: Event): void {
      if ((event as ToggleEvent).newState !== 'closed') {
        return;
      }
      composing = false;
      cancel();
      if (valueOnClose) {
        node.value = valueOnClose();
      }
    }

    node.addEventListener('input', input);
    node.addEventListener('compositionstart', startComposition);
    node.addEventListener('compositionend', endComposition);
    popup?.addEventListener('beforetoggle', onToggle);

    return {
      update(next: boolean): void {
        activeEnabled = next;
        if (!activeEnabled) {
          cancel();
        }
      },
      destroy(): void {
        cancel();
        node.removeEventListener('input', input);
        node.removeEventListener('compositionstart', startComposition);
        node.removeEventListener('compositionend', endComposition);
        popup?.removeEventListener('beforetoggle', onToggle);
      },
    };
  }

  return { attach, set, cancel };
}
