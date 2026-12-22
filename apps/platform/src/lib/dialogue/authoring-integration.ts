import type {
  LanguagePort,
  createAuthoringLanguage,
} from '../workbench/ai-bridge/authoring-language';
/** Deployment-owned authenticated Relay adapter. Functions, never model-supplied JSON. */
export interface AuthoringIntegration {
  language: LanguagePort;
  connect?:
    | ((controller: ReturnType<typeof createAuthoringLanguage>) => void)
    | ((controller: ReturnType<typeof createAuthoringLanguage>) => () => void);
}
interface GlobalWithAuthoring {
  __METRICCANVAS_AUTHORING__?: AuthoringIntegration;
}
function hasValidLanguagePort(language?: Partial<LanguagePort> | null): boolean {
  if (!language) {
    return false;
  }
  return (
    typeof language.prepare === 'function' &&
    typeof language.run === 'function' &&
    typeof language.lookup === 'function' &&
    typeof language.read === 'function'
  );
}
export function readAuthoringIntegration(): AuthoringIntegration | undefined {
  const value = (globalThis as GlobalWithAuthoring).__METRICCANVAS_AUTHORING__;
  if (!value) {
    return undefined;
  }
  if (!hasValidLanguagePort(value.language)) {
    throw Error('创作程序 Adapter 配置不完整。');
  }
  return value;
}
