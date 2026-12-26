<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { formatUiMessage, type Component, type PageSection } from '@metriccanvas/page/internal';
  import {
    RuntimeSection,
    sectionGridColumnCount,
    useUiMessages,
    type ComponentContent,
  } from '@metriccanvas/engine/ui/composition';
  import CanvasChildActions from './CanvasChildActions.svelte';
  import CanvasHoverDragHandle from './CanvasHoverDragHandle.svelte';
  import CanvasSelectionActions from './CanvasSelectionActions.svelte';
  import {
    authoringComponentDropIndex,
    authoringDropSlots,
    normalizeAuthoringDropTarget,
  } from './authoring-layout';
  import {
    activeChildStep,
    describeSelectedChild,
    findSelectedChildElement,
    resolveChildDropPreview,
    routeAuthoringContainerClick,
    type ChildDropPreview,
  } from './child-targeting';
  import { isAuthoringMovableComponent } from './interaction-routing';
  import type { AuthoringComponentLocator, AuthoringOptions } from './types';

  const {
    section,
    authoring,
    componentContent,
    dragSource,
    onDragSourceChange,
  }: {
    section: PageSection;
    authoring?: AuthoringOptions;
    componentContent: ComponentContent;
    dragSource: AuthoringComponentLocator | null;
    onDragSourceChange: (source: AuthoringComponentLocator | null) => void;
  } = $props();
  const readUi = useUiMessages();
  const ui = $derived(readUi());
  let activeDropIndex = $state<number | null>(null);
  let hoverState = $state<{ cell: HTMLElement; component: Component } | null>(null);
  let hoverCloseTimer: ReturnType<typeof setTimeout> | undefined;
  let hadDragSource = false;
  $effect((): void => {
    if (!dragSource) {
      activeDropIndex = null;
      if (hadDragSource) {
        clearHover();
      }
    }
    hadDragSource = dragSource !== null;
  });
  $effect((): void => {
    if (!authoring || !contextualActions) {
      clearHover();
    }
  });
  onDestroy((): void => cancelHoverClose());
  let selectionRegistration = 0;
  let selectionCell = $state<HTMLElement | null>(null);
  let childDragActive = $state(false);
  let childDropPreview = $state<ChildDropPreview | null>(null);
  const selectedIndex = $derived(section.components.findIndex((component): boolean => selected(component.id)));
  const selectedComponent = $derived(section.components[selectedIndex]);
  const selectedChildStep = $derived(
    selectedComponent ? activeChildStep(authoring?.selected) : null,
  );
  const selectedChildInfo = $derived(
    selectedComponent && selectedChildStep
      ? describeSelectedChild(section.id, selectedComponent, selectedChildStep)
      : null,
  );
  let selectedChildTarget = $state<HTMLElement | null>(null);
  $effect((): (() => void) | undefined => {
    const cell = selectionCell;
    const comp = selectedComponent;
    const step = selectedChildStep;
    if (!cell || !comp || !step) {
      selectedChildTarget = null;
      return undefined;
    }
    const target = findSelectedChildElement(cell, comp, step);
    selectedChildTarget = target;
    target?.classList.add('authoring-child-selected');
    return (): void => {
      target?.classList.remove('authoring-child-selected');
    };
  });
  $effect((): (() => void) | undefined => {
    const preview = childDropPreview;
    if (!preview) {
      return undefined;
    }
    const cls = preview.after ? 'authoring-child-drop-after' : 'authoring-child-drop-before';
    preview.element.classList.add(cls);
    return (): void => {
      preview.element.classList.remove(cls);
    };
  });
  const contextualActions = $derived(authoring !== undefined && authoring.inlineControls === false);
  const showHoverDrag = $derived(
    authoring !== undefined &&
      contextualActions &&
      hoverState !== null &&
      hoverState.component.id !== selectedComponent?.id &&
      isAuthoringMovableComponent(hoverState.component),
  );
  const columnCount = $derived(sectionGridColumnCount(section.columnTracks));
  const dropSlots = $derived(authoringDropSlots(section.components.length));

  function cancelHoverClose(): void {
    if (hoverCloseTimer !== undefined) {
      clearTimeout(hoverCloseTimer);
      hoverCloseTimer = undefined;
    }
  }

  function clearHover(): void {
    cancelHoverClose();
    hoverState = null;
  }

  function enterHover(cell: HTMLElement, component: Component): void {
    cancelHoverClose();
    if (contextualActions && isAuthoringMovableComponent(component)) {
      hoverState = { cell, component };
    }
  }

  function scheduleHoverClose(cell: HTMLElement): void {
    cancelHoverClose();
    if (dragSource?.sectionId === section.id && dragSource.componentId === hoverState?.component.id) {
      return;
    }
    hoverCloseTimer = setTimeout((): void => {
      hoverCloseTimer = undefined;
      if (hoverState?.cell === cell) {
        hoverState = null;
      }
    }, 140);
  }

  function handleCellKeydown(event: KeyboardEvent, node: HTMLElement, component: Component): void {
    if (event.target !== node) {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      authoring?.onintent({ type: 'select_component', locator: locator(component.id) });
    }
    if (event.key === 'Delete' && selected(component.id) && authoring?.allowDelete) {
      event.preventDefault();
      remove(component);
    }
  }

  function attachCell(component: Component, index: number): Attachment<HTMLElement> {
    return (node): (() => void) | undefined => {
      if (!authoring) {
        return undefined;
      }
      const registration = selected(component.id) ? ++selectionRegistration : 0;
      if (registration) {
        selectionCell = node;
      }
      node.classList.add('authoring-cell');
      node.classList.toggle('authoring-selected', selectedSelf(component.id));
      node.classList.toggle('authoring-ancestor', selectedAncestor(component.id));
      node.classList.toggle('authoring-dragging', dragSource?.componentId === component.id);
      const measure = (): boolean => node.classList.toggle('authoring-full-row', isFullRow(node));
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      node.tabIndex = 0;
      node.setAttribute(
        'aria-label',
        formatUiMessage(readUi().authoringComponentAria, componentTitle(component) ?? component.id),
      );
      const listeners = [
        ['click', (event: MouseEvent): void => select(event, node, component), true],
        ['pointerenter', (): void => enterHover(node, component), false],
        ['pointerleave', (): void => scheduleHoverClose(node), false],
        [
          'dragstart',
          (event: DragEvent): void => {
            if (
              !(event.target instanceof Element) ||
              !event.target.closest('.authoring-drag-handle')
            ) {
              event.preventDefault();
            }
          },
          false,
        ],
        ['keydown', (event: KeyboardEvent): void => handleCellKeydown(event, node, component), false],
        ['dragenter', (event: DragEvent): void => dragOverComponent(event, index), false],
        ['dragover', (event: DragEvent): void => dragOverComponent(event, index), false],
        ['dragleave', dragLeaveComponent, false],
        ['drop', (event: DragEvent): void => dropOnComponent(event, index), false],
        ['dragend', clearDragState, false],
      ] as const;
      for (const [name, listener, capture] of listeners) {
        node.addEventListener(name, listener as EventListener, capture);
      }
      return (): void => {
        if (registration && registration === selectionRegistration && selectionCell === node) {
          selectionCell = null;
        }
        if (hoverState?.cell === node) {
          clearHover();
        }
        for (const [name, listener, capture] of listeners) {
          node.removeEventListener(name, listener as EventListener, capture);
        }
        observer.disconnect();
        node.classList.remove(
          'authoring-cell',
          'authoring-selected',
          'authoring-ancestor',
          'authoring-dragging',
          'authoring-full-row',
        );
        node.removeAttribute('tabindex');
        node.removeAttribute('aria-label');
        node.removeAttribute('draggable');
      };
    };
  }

  function isFullRow(node: HTMLElement): boolean {
    const grid = node.parentElement;
    if (!grid) {
      return false;
    }
    const style = getComputedStyle(grid);
    const contentWidth =
      grid.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return node.getBoundingClientRect().width >= contentWidth - 2;
  }

  function locator(componentId: string): AuthoringComponentLocator {
    return { sectionId: section.id, componentId };
  }

  function selected(componentId: string): boolean {
    return (
      authoring?.selected?.sectionId === section.id && authoring.selected.componentId === componentId
    );
  }

  function selectedSelf(componentId: string): boolean {
    return selected(componentId) && !activeChildStep(authoring?.selected);
  }

  function selectedAncestor(componentId: string): boolean {
    return selected(componentId) && Boolean(activeChildStep(authoring?.selected));
  }

  function select(event: MouseEvent, cell: HTMLElement, component: Component): void {
    if (!authoring) {
      return;
    }
    const routed = routeAuthoringContainerClick({
      eventTarget: event.target,
      cell,
      component,
      sectionId: section.id,
      currentSelected: authoring.selected,
      modifierKey: event.metaKey || event.ctrlKey,
    });
    if (routed.action === 'ignore') {
      return;
    }
    if (routed.action === 'passthrough_and_select') {
      if (routed.changed) {
        authoring.onintent({ type: 'select_component', locator: routed.locator });
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    authoring.onintent({ type: 'select_component', locator: routed.locator });
  }

  function beginChildDrag(event: DragEvent): void {
    if (!authoring?.selected || !selectedChildInfo) {
      return;
    }
    event.stopPropagation();
    childDragActive = true;
    event.dataTransfer?.setData(
      'application/x-metriccanvas-child',
      JSON.stringify(authoring.selected),
    );
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
    }
  }

  function clearChildDrag(): void {
    childDragActive = false;
    childDropPreview = null;
  }

  function dragOverChild(event: DragEvent): boolean {
    if (!childDragActive || !selectionCell || !selectedComponent) {
      return false;
    }
    if (!selectedChildInfo || !selectedChildStep) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    childDropPreview = resolveChildDropPreview(
      event,
      selectionCell,
      selectedComponent,
      selectedChildInfo,
      selectedChildStep,
    );
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = childDropPreview ? 'move' : 'none';
    }
    return true;
  }

  function dropChild(event: DragEvent): boolean {
    if (!childDragActive || !authoring?.selected) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    const preview = childDropPreview;
    clearChildDrag();
    if (preview) {
      authoring.onintent({
        type: 'move_child',
        locator: authoring.selected,
        toIndex: preview.toIndex,
      });
    }
    return true;
  }

  function dragStart(event: DragEvent, componentId: string): void {
    if (!authoring) {
      return;
    }
    event.stopPropagation();
    const source = locator(componentId);
    onDragSourceChange(source);
    event.dataTransfer?.setData('application/x-metriccanvas-component', JSON.stringify(source));
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
    }
  }

  function dragOverSlot(event: DragEvent, index: number): void {
    if (!authoring || !dragSource) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const sourceIndex = section.components.findIndex(
      (component): boolean => component.id === dragSource.componentId,
    );
    if (
      normalizeAuthoringDropTarget(
        { sectionId: dragSource.sectionId, index: sourceIndex },
        { sectionId: section.id, index },
        section.components.length,
      ).kind !== 'move'
    ) {
      activeDropIndex = null;
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'none';
      }
      return;
    }
    scrollNearEdge(event);
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    activeDropIndex = index;
  }

  function componentDropIndex(event: DragEvent, componentIndex: number): number {
    const element = event.currentTarget as HTMLElement;
    const bounds = element.getBoundingClientRect();
    const vertical = isFullRow(element);
    return authoringComponentDropIndex(
      componentIndex,
      vertical ? event.clientY : event.clientX,
      vertical ? bounds.top : bounds.left,
      vertical ? bounds.height : bounds.width,
    );
  }

  function dragOverComponent(event: DragEvent, componentIndex: number): void {
    if (dragOverChild(event)) {
      return;
    }
    dragOverSlot(event, componentDropIndex(event, componentIndex));
  }

  function dragLeaveComponent(event: DragEvent): void {
    const current = event.currentTarget;
    if (
      current instanceof HTMLElement &&
      event.relatedTarget instanceof Node &&
      current.contains(event.relatedTarget)
    ) {
      return;
    }
    activeDropIndex = null;
    childDropPreview = null;
  }

  function dropOnComponent(event: DragEvent, componentIndex: number): void {
    if (dropChild(event)) {
      return;
    }
    dropAt(event, componentDropIndex(event, componentIndex));
  }

  function dragLeaveSlot(event: DragEvent, index: number): void {
    const current = event.currentTarget;
    if (
      current instanceof HTMLElement &&
      event.relatedTarget instanceof Node &&
      current.contains(event.relatedTarget)
    ) {
      return;
    }
    if (activeDropIndex === index) {
      activeDropIndex = null;
    }
  }

  function dropAt(event: DragEvent, index: number): void {
    if (!authoring) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const source = dragSource;
    const sourceIndex = section.components.findIndex(
      (component): boolean => component.id === source?.componentId,
    );
    if (
      source &&
      normalizeAuthoringDropTarget(
        { sectionId: source.sectionId, index: sourceIndex },
        { sectionId: section.id, index },
        section.components.length,
      ).kind === 'move'
    ) {
      authoring.onintent({
        type: 'move_component',
        locator: source,
        destination: { sectionId: section.id, index },
      });
    }
    clearDragState();
  }

  function clearDragState(): void {
    onDragSourceChange(null);
    activeDropIndex = null;
    clearChildDrag();
  }

  function moveSelected(delta: number): void {
    if (!authoring || !selectedComponent) {
      return;
    }
    const targetIndex = selectedIndex + delta;
    if (targetIndex < 0 || targetIndex >= section.components.length) {
      return;
    }
    authoring.onintent({
      type: 'move_component',
      locator: locator(selectedComponent.id),
      destination: { sectionId: section.id, index: selectedIndex + (delta > 0 ? 2 : -1) },
    });
  }

  function remove(component: Component): void {
    if (authoring?.allowDelete) {
      authoring.onintent({ type: 'delete_component', locator: locator(component.id) });
    }
  }

  function scrollNearEdge(event: DragEvent): void {
    let node = event.currentTarget instanceof HTMLElement ? event.currentTarget.parentElement : null;
    while (node) {
      if (
        node.scrollHeight > node.clientHeight &&
        /auto|scroll/.test(getComputedStyle(node).overflowY)
      ) {
        const bounds = node.getBoundingClientRect();
        if (event.clientY < bounds.top + 56) {
          node.scrollTop -= 18;
          return;
        }
        if (event.clientY > bounds.bottom - 56) {
          node.scrollTop += 18;
        }
        return;
      }
      node = node.parentElement;
    }
  }

  function componentTitle(component: Component): string | undefined {
    return component.type === 'iocHeader' ? component.props.identity?.title : component.props.title;
  }

  function editTitle(event: Event, component: Component): void {
    if (!authoring) {
      return;
    }
    const title = (event.currentTarget as HTMLInputElement).value;
    if (title === (componentTitle(component) ?? '')) {
      return;
    }
    authoring.onintent({
      type: 'edit_component',
      locator: locator(component.id),
      edit: { title },
    });
  }

  function resize(component: Component, delta: number): void {
    authoring?.onintent({
      type: 'edit_component',
      locator: locator(component.id),
      edit: { span: Math.min(columnCount, Math.max(1, component.layout.span + delta)) },
    });
  }
</script>



<RuntimeSection {section} {componentContent} cellAttachment={attachCell}
  onbeforeselect={authoring ? (component): void => authoring?.onintent({ type: 'select_component', locator: locator(component.id) }) : undefined}>
  {#snippet emptyContent()}
    {#if authoring}
      <div
        role="presentation"
        class:authoring-drop-active={activeDropIndex === dropSlots[0]}
        class="authoring-empty-drop-slot"
        data-drop-slot
        data-drop-index={dropSlots[0]}
        data-drop-active={activeDropIndex === dropSlots[0]}
        ondragenter={(event): void => dragOverSlot(event, dropSlots[0] ?? 0)}
        ondragover={(event): void => dragOverSlot(event, dropSlots[0] ?? 0)}
        ondragleave={(event): void => dragLeaveSlot(event, dropSlots[0] ?? 0)}
        ondrop={(event): void => dropAt(event, dropSlots[0] ?? 0)}
      >{ui.authoringDropHint}</div>
    {/if}
  {/snippet}
  {#snippet cellOverlay(component: Component, componentIndex: number)}
        {#if authoring}
          {#if !contextualActions && !selected(component.id) && (isAuthoringMovableComponent(component) || authoring.allowDelete)}
            <div class="authoring-toolbar">
              {#if isAuthoringMovableComponent(component)}
                <button
                  type="button"
                  class="authoring-drag-handle"
                  draggable="true"
                  aria-label={formatUiMessage(ui.authoringDragAria, component.id)}
                  title={ui.authoringDragTitle}
                  ondragstart={(event): void => dragStart(event, component.id)}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 16 16"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <circle cx="5" cy="3" r="1.3"/>
                    <circle cx="11" cy="3" r="1.3"/>
                    <circle cx="5" cy="8" r="1.3"/>
                    <circle cx="11" cy="8" r="1.3"/>
                    <circle cx="5" cy="13" r="1.3"/>
                    <circle cx="11" cy="13" r="1.3"/>
                  </svg>
                </button>
              {/if}
              {#if authoring.allowDelete}
                <button
                  type="button"
                  class="authoring-delete"
                  aria-label={formatUiMessage(ui.authoringDeleteAria, component.id)}
                  title={ui.authoringDeleteTitle}
                  onclick={(): void => remove(component)}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.4"
                    aria-hidden="true"
                  ><path
                    d="M2 4h12M6 4V2h4v2M4 4l.7 10h6.6L12 4M6.5 6v5M9.5 6v5"
                  /></svg>
                </button>
              {/if}
            </div>
          {/if}
          <div
            role="presentation"
            class:authoring-drop-active={activeDropIndex === componentIndex}
            class="authoring-drop-slot authoring-drop-slot-before"
            data-drop-slot
            data-drop-index={componentIndex}
            data-drop-active={activeDropIndex === componentIndex}
            ondragenter={(event): void => dragOverSlot(event, componentIndex)}
            ondragover={(event): void => dragOverSlot(event, componentIndex)}
            ondragleave={(event): void => dragLeaveSlot(event, componentIndex)}
            ondrop={(event): void => dropAt(event, componentIndex)}
          ></div>
          {#if componentIndex === section.components.length - 1}
            <div
              role="presentation"
              class:authoring-drop-active={activeDropIndex === dropSlots.at(-1)}
              class="authoring-drop-slot authoring-drop-slot-after"
              data-drop-slot
              data-drop-index={dropSlots.at(-1)}
              data-drop-active={activeDropIndex === dropSlots.at(-1)}
              ondragenter={(event): void => dragOverSlot(event, dropSlots.at(-1) ?? 0)}
              ondragover={(event): void => dragOverSlot(event, dropSlots.at(-1) ?? 0)}
              ondragleave={(event): void => dragLeaveSlot(event, dropSlots.at(-1) ?? 0)}
              ondrop={(event): void => dropAt(event, dropSlots.at(-1) ?? 0)}
            ></div>
          {/if}
        {/if}
        {#if authoring && (authoring.inlineControls ?? true) && selected(component.id)}
          <div class="authoring-controls">
            {#if isAuthoringMovableComponent(component)}
              <button
                type="button"
                class="authoring-drag-handle"
                draggable="true"
                aria-label={formatUiMessage(ui.authoringDragAria, component.id)}
                title={ui.authoringDragTitle}
                ondragstart={(event): void => dragStart(event, component.id)}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <circle cx="5" cy="3" r="1.3"/>
                  <circle cx="11" cy="3" r="1.3"/>
                  <circle cx="5" cy="8" r="1.3"/>
                  <circle cx="11" cy="8" r="1.3"/>
                  <circle cx="5" cy="13" r="1.3"/>
                  <circle cx="11" cy="13" r="1.3"/>
                </svg>
              </button>
            {/if}
            <label>
              <span>{ui.authoringCanvasTitle}</span>
              <input
                aria-label={formatUiMessage(ui.authoringCanvasTitleAria, component.id)}
                value={componentTitle(component) ?? ''}
                onchange={(event): void => editTitle(event, component)}
              />
            </label>
            <span class="authoring-span">{component.layout.span}/{columnCount}</span>
            <button
              type="button"
              aria-label={ui.authoringShrink}
              disabled={component.type === 'iocHeader'}
              onclick={(): void => resize(component, -1)}
            >−</button>
            <button type="button" aria-label={ui.authoringWiden} disabled={component.type === 'iocHeader'} onclick={(): void => resize(component, 1)}>＋</button>
            {#if authoring.allowDelete}
              <button
                type="button"
                class="authoring-delete"
                aria-label={formatUiMessage(ui.authoringDeleteAria, component.id)}
                title={ui.authoringDeleteTitle}
                onclick={(): void => remove(component)}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                  aria-hidden="true"
                ><path
                  d="M2 4h12M6 4V2h4v2M4 4l.7 10h6.6L12 4M6.5 6v5M9.5 6v5"
                /></svg>
              </button>
            {/if}
          </div>
        {/if}
  {/snippet}
</RuntimeSection>

{#if authoring && contextualActions && selectedComponent && !selectedChildStep}
  <CanvasSelectionActions target={selectionCell}
    title={componentTitle(selectedComponent) ?? selectedComponent.id}
    componentId={selectedComponent.id} index={selectedIndex} count={section.components.length}
    span={selectedComponent.layout.span} {columnCount}
    movable={isAuthoringMovableComponent(selectedComponent)}
    resizable={selectedComponent.type !== 'iocHeader'}
    allowDelete={authoring.allowDelete} onmove={moveSelected}
    onresize={(delta): void => resize(selectedComponent, delta)}
    ondelete={(): void => remove(selectedComponent)}
    ondragstart={(event): void => dragStart(event, selectedComponent.id)} />
{/if}

{#if authoring && authoring.selected && selectedChildInfo && selectedChildTarget}
  {@const activeChildLocator = authoring.selected}
  <CanvasChildActions
    target={selectedChildTarget}
    info={selectedChildInfo}
    allowDelete={authoring.allowDelete}
    onBackToParent={(): void =>
      authoring.onintent({ type: 'select_component', locator: selectedChildInfo.parentLocator })}
    onMove={(toIndex): void =>
      authoring.onintent({ type: 'move_child', locator: activeChildLocator, toIndex })}
    onResize={selectedChildInfo.resizable && selectedChildInfo.span !== undefined
      ? (delta): void => {
          const nextSpan = Math.min(
            selectedChildInfo.columnCount ?? 12,
            Math.max(1, (selectedChildInfo.span ?? 12) + delta),
          );
          authoring.onintent({
            type: 'edit_component',
            locator: activeChildLocator,
            edit: { span: nextSpan },
          });
        }
      : undefined}
    onDelete={(): void => authoring.onintent({ type: 'delete_child', locator: activeChildLocator })}
    onDragStart={beginChildDrag}
  />
{/if}

{#if showHoverDrag && hoverState}
  {@const componentId = hoverState.component.id}
  <CanvasHoverDragHandle
    target={hoverState.cell}
    {componentId}
    ondragstart={(event): void => dragStart(event, componentId)}
    onpointerenter={cancelHoverClose}
    onpointerleave={(): ReturnType<typeof scheduleHoverClose> | null => hoverState && scheduleHoverClose(hoverState.cell)}
  />
{/if}
