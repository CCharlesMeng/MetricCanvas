export interface Baseline {
  tier: string;
  model: string;
  repeats: number;
  passed: boolean;
  notRun?: string[];
  cases: { id: string; passed: boolean }[];
}
export function canUpdateBaseline(
  report: Baseline | null,
  previous: Baseline | null,
  options: { updateBaseline: boolean; cases: string[]; tier: string },
  status: number | null,
): boolean;
