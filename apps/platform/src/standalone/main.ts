import { installLocalDevRuntimeConfig, readPageAssetsRuntimeConfig } from '../lib/runtime-config';
import { mountPlatform } from '../lib/integration/mount';
import { bootstrapStandaloneDialogue, createDefaultDialogueAdapter } from '../lib/dialogue';
import { readAuthoringIntegration } from '../lib/dialogue/authoring-integration';

const standaloneBootstrap = bootstrapStandaloneDialogue();
if (import.meta.env.DEV) {
  installLocalDevRuntimeConfig(standaloneBootstrap.runtimeConfigOverrides);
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
    requestLogin: standaloneBootstrap.requestLogin,
    dialogueAdapter:
      standaloneBootstrap.dialogueAdapter ??
      createDefaultDialogueAdapter({ requestLogin: standaloneBootstrap.requestLogin }),
    authoring: readAuthoringIntegration(),
  },
  false,
);
if (import.meta.hot) {
  import.meta.hot.dispose((): void => {
    void instance.destroy();
    standaloneBootstrap.teardown?.();
  });
}
