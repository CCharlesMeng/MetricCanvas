import type { RelayEvalCase } from './cases';

interface ControlPage extends Record<string, unknown> {
  sections: { components: Record<string, unknown>[] }[];
}
export function efficiencyPage(
  item: { page: unknown; caseDef: RelayEvalCase },
  negative: boolean,
): ControlPage;
export function opportunityPage(seed: unknown, negative?: boolean): ControlPage;
