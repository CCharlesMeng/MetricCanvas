import { mount } from 'svelte';
import DatePickerHarness from './DatePickerHarness.svelte';
const target = document.getElementById('app');
if (!target) {
  throw new Error('Missing date picker mount target');
}
mount(DatePickerHarness, { target });
