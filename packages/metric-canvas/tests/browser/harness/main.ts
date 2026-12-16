import { mount } from 'svelte';
import Harness from './Harness.svelte';

const target = document.getElementById('app');
if (!target) {
  throw new Error('Missing #app in canvas test harness');
}
mount(Harness, { target });
