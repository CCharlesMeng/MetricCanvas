import { installLocalDevRuntimeConfig, readPageAssetsRuntimeConfig } from '../lib/runtime-config';
import { mountPlatform } from '../lib/integration/mount';
import { panguDialogueAdapter } from '../lib/dialogue/runtime';
import { readAuthoringIntegration } from '../lib/dialogue/authoring-integration';
if (import.meta.env.DEV) {
  installLocalDevRuntimeConfig();
}
const container = document.getElementById('app');
if (!container) {
  throw Error('平台挂载点 #app 不存在。');
}
const instance = await mountPlatform(
  container,
  {
    routeBase: import.meta.env.BASE_URL.replace(/\/$/, '') || '/',
    readConfig: (): ReturnType<typeof readPageAssetsRuntimeConfig> => readPageAssetsRuntimeConfig(),
    subscribeConfig(changed): () => void {
      window.addEventListener('metriccanvas:config-changed', changed);
      return (): void => window.removeEventListener('metriccanvas:config-changed', changed);
    },
    dialogueAdapter: panguDialogueAdapter,
    authoring: readAuthoringIntegration(),
  },
  false,
);
if (import.meta.hot) {
  import.meta.hot.dispose((): void => {
    void instance.destroy();
  });
}
