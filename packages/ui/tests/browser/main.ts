import { mount } from 'svelte';
import UiHarness from './UiHarness.svelte';
import SelectionHarness from './SelectionHarness.svelte';
import PopoverHarness from './PopoverHarness.svelte';
const host = document.getElementById('app')!;
const params = new URLSearchParams(location.search);
let Harness: typeof UiHarness | typeof SelectionHarness | typeof PopoverHarness;
if (params.has('popovers')) {
  Harness = PopoverHarness;
} else if (params.has('selection')) {
  Harness = SelectionHarness;
} else {
  Harness = UiHarness;
}
if (new URLSearchParams(location.search).has('shadow')) {
  const root = host.attachShadow({ mode: 'open' });
  const target = document.createElement('div');
  root.append(target);
  mount(Harness, { target });
} else {
  mount(Harness, { target: host });
}
