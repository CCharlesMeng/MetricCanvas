<script lang="ts">
  import { RuntimeView } from '@metriccanvas/engine/ui';
  import {
    MetricCanvas,
    normalizeAuthoringDropTarget,
    type AuthoringComponentLocator,
    type AuthoringDraftSection,
    type AuthoringIntent,
  } from '@metriccanvas/metric-canvas';
  import { document, gateway, validDocument } from './document';
  import metricExample from '../../../../../pages/capabilities/layout/layout-cards-tabs-and-i18n.json';

  const params = new URLSearchParams(location.search);
  const layout = params.get('layout') === 'dashboard' ? 'dashboard' : 'report';
  const { layout: _defaultLayout, ...baseContent } = document;
  const content = {
    ...baseContent,
    sections: baseContent.sections.map((section): (typeof baseContent.sections)[number] => ({
      ...section,
      container: params.get('container') === 'panel' ? 'panel' : section.container,
    })),
  };
  let initial: unknown;
  if (params.get('scenario') === 'metric-before') {
    initial = metricExample;
  } else if (params.get('schemaVersion') === '6.0') {
    initial = { ...content, schemaVersion: '6.5', layoutForm: layout };
  } else {
    initial = { ...content, schemaVersion: '6.5', layout };
  }
  // The edit is validated by validDocument before it can replace the current page.
  interface PendingComponent {
    id: string;
    type: string;
    props?: object;
    layout?: object;
  }
  interface PendingSection {
    id: string;
    components: PendingComponent[];
  }
  let current = $state.raw(validDocument(initial));
  let selected = $state<AuthoringComponentLocator>();
  let enabled = $state(true);
  let inlineControls = $state(params.get('controls') !== 'contextual');
  let mounted = $state(true);
  let draftSections = $state<AuthoringDraftSection[]>();
  const intents = $state<AuthoringIntent[]>([]);
  const calls = $state({ canvas: 0, runtime: 0 });
  const canvasGateway = gateway((): number => (calls.canvas += 1));
  const runtimeGateway = gateway((): number => (calls.runtime += 1));

  function onintent(intent: AuthoringIntent): void {
    intents.push(intent);
    if (intent.type === 'select_component') {
      selected = intent.locator;
    }
    if (intent.type === 'edit_component') {
      current = validDocument({
        ...current,
        sections: current.sections.map((section): PendingSection => ({
          ...section,
          components: section.components.map((component): PendingComponent => {
            if (component.id !== intent.locator.componentId) {
              return component;
            }
            return {
              ...component,
              props: {
                ...component.props,
                ...(intent.edit.title === undefined ? {} : { title: intent.edit.title }),
              },
              layout: {
                ...component.layout,
                ...(intent.edit.span === undefined ? {} : { span: intent.edit.span }),
              },
            };
          }),
        })),
      });
    }
    if (intent.type === 'move_component' && draftSections) {
      const from = draftSections.find((section): boolean => section.id === intent.locator.sectionId);
      const to = draftSections.find((section): boolean => section.id === intent.destination.sectionId);
      if (!from || !to) {
        throw new Error('Expected both draft sections in the drag fixture');
      }
      const index = from.componentIds.indexOf(intent.locator.componentId);
      const target = normalizeAuthoringDropTarget(
        { sectionId: from.id, index },
        intent.destination,
        to.componentIds.length,
      );
      if (target.kind !== 'move') {
        return;
      }
      draftSections = draftSections.map((section): AuthoringDraftSection => {
        const ids = section.componentIds.filter((id): boolean => id !== intent.locator.componentId);
        if (section.id === to.id) {
          ids.splice(target.destination.index, 0, intent.locator.componentId);
        }
        return { ...section, componentIds: ids };
      });
    }
  }
</script>

<nav>
  <button onclick={(): boolean => enabled = !enabled}>切换编辑</button>
  <button onclick={(): boolean => inlineControls = !inlineControls}>切换控件</button>
  <button onclick={(): boolean => mounted = !mounted}>挂载开关</button>
  <button onclick={(): AuthoringDraftSection[] => draftSections = [
    ...current.sections.map((section): AuthoringDraftSection => ({
      id: section.id,
      title: section.title,
      container: section.container,
      componentIds: section.components.map((component): string => component.id),
    })),
    { id: 'empty', title: '草稿空分区', container: 'card', componentIds: [] },
  ]}>添加空分区</button>
  <button onclick={(): AuthoringDraftSection[] => draftSections = [{ id: 'bad', componentIds: ['missing'] }]}>无效草稿</button>
  <button onclick={(): ReturnType<typeof validDocument> => current = validDocument({ ...document, id: 'replacement' })}>替换文档</button>
</nav>
<output data-document hidden>{JSON.stringify(current)}</output>
<output data-calls>{JSON.stringify(calls)}</output>
<output data-intents>{JSON.stringify(intents)}</output>
<div id="canvas">
  {#if mounted}
    <MetricCanvas
      document={current}
      dataGateway={canvasGateway}
      {selected}
      {enabled}
      {inlineControls}
      allowDelete={params.get('delete') === 'true'}
      {draftSections}
      {onintent}
     />
  {/if}
</div>
<div id="runtime"><RuntimeView document={current} dataGateway={runtimeGateway} /></div>

<style>
  nav { display: flex; gap: 10px; margin: 12px 0; }
  #canvas, #runtime { width: 1200px; margin: 20px 0; }
  output { display: block; }
</style>
