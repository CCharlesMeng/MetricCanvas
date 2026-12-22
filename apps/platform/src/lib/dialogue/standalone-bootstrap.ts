import type { InjectedRuntimeConfig } from '../runtime-config';
import type { DialogueAdapter } from './port';

export interface StandaloneDialogueBootstrapResult {
  dialogueAdapter?: DialogueAdapter;
  runtimeConfigOverrides?: Partial<InjectedRuntimeConfig>;
  requestLogin?: () => void;
  teardown?: () => void;
}

/** Default standalone bootstrap seam; downstream deployments may override this module without modifying standalone/main.ts. */
export function bootstrapStandaloneDialogue(): StandaloneDialogueBootstrapResult {
  return {};
}
