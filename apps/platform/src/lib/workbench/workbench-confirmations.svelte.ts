import { createContext } from 'svelte';

interface Confirmation {
  owner: object;
  kind: 'leave' | 'publish';
  message: string;
  answer: (accepted: boolean) => void;
}

/** A platform can have several mounted tasks, including hidden tasks with unsaved work. */
export class WorkbenchConfirmations {
  pending = $state.raw<Confirmation | null>(null);

  request(owner: object, kind: Confirmation['kind'], message: string): Promise<boolean> {
    if (this.pending !== null) {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve): void => {
      const request: Confirmation = {
        owner,
        kind,
        message,
        answer: (accepted): void => {
          if (this.pending !== request) {
            return;
          }
          this.pending = null;
          resolve(accepted);
        },
      };
      this.pending = request;
    });
  }

  cancel(owner: object): void {
    if (this.pending?.owner === owner) {
      this.pending.answer(false);
    }
  }
}

export const [getWorkbenchConfirmations, setWorkbenchConfirmations] =
  createContext<WorkbenchConfirmations>();
