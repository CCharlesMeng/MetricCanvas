import { mount } from 'svelte';
import DashboardTimePrototype from './DashboardTimePrototype.svelte';
const target = document.getElementById('app');
if (!target) {
  throw new Error('原型缺少挂载容器');
}
mount(DashboardTimePrototype, { target });
