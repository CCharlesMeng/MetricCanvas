import { mount } from 'svelte';
import ReportDateEditorHarness from './ReportDateEditorHarness.svelte';
import { requireFixtureValue } from '../support/require-fixture-value';
mount(ReportDateEditorHarness, {
  target: requireFixtureValue(document.getElementById('app'), '日期编辑器挂载点'),
});
