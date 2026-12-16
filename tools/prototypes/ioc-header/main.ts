import { mount } from 'svelte';
import Prototype from './Prototype.svelte';
const target = document.getElementById('app');
if (!target) {
  throw new Error('原型缺少挂载容器');
}
mount(Prototype, { target });
