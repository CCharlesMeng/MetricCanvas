export interface VerifyStep {
  command: string;
  args: string[];
}

export interface VerifyCheckDef {
  summary: string;
  steps: VerifyStep[];
}

export declare const FAST_CHECKS: readonly string[];
export declare const CHECKS: Record<string, VerifyCheckDef>;
export declare function parseVerifyArgs(argv: string[]): {
  list: boolean;
  names: string[];
  extra: string[];
};
export declare function buildVerifyPlan(input: {
  names: string[];
  extra?: string[];
}): Array<{ name: string; command: string; args: string[] }>;
export declare function runVerify(
  argv: string[],
  options?: {
    cwd?: string;
    runCommand?: (command: string, args: string[], cwd: string) => void;
  },
): { ok: true; listed?: true; checks?: string[] };
