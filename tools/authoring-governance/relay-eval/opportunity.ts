import { requireValue } from './require-value';

// Synthetic observations. One amount unit is CNY 10,000. IDs break equal odds deterministically.
export const opportunities = [
  ['A', '华东', 499, 98],
  ['B', '华东', 500, 74],
  ['C', '华东', 501, 90],
  ['D', '其他', 600, 99],
  ['E', '华东', 560, 82],
  ['F', '华东', 530, 82],
  ['G', '华东', 550, 61],
  ['H', '华东', 520, 95],
] as const;
export interface State {
  region?: string;
  minimum?: number;
  descending?: boolean;
}
export const goals = [
  '只看华东机会点',
  '预签金额至少 500 万',
  '按赢率降序',
  '取消金额限制，其他不动',
] as const;
const expected = ['ABCEFGH', 'BCEFGH', 'HCEFBG', 'AHCEFBG'];
const repair = '华东怎么没了';

export type OpportunityRow = (typeof opportunities)[number];

export interface GoalRunSummary {
  turns: GoalTransition[];
  stop: string;
  blocked: readonly string[];
  achieved: number;
  firstPass: number;
  executable: number;
  inherited: number;
  inheritanceRequired: number;
  corrections: number;
  repaired: number;
  undo: number;
  undoRequested: number;
}

export function queryRows(state: State): OpportunityRow[] {
  const rows = opportunities.filter(
    ([, region, amount]): boolean =>
      (!state.region || region === state.region) && amount >= (state.minimum ?? 0),
  );
  if (state.descending) {
    rows.sort((a, b): number => b[3] - a[3] || a[0].localeCompare(b[0]));
  }
  return rows;
}

export function scriptedTurn(state: State, prompt: string): State {
  if (prompt === goals[0] || prompt === repair) {
    return { ...state, region: '华东' };
  }
  if (prompt === goals[1]) {
    return { ...state, minimum: 500 };
  }
  if (prompt === goals[2]) {
    return { ...state, descending: true };
  }
  const { minimum: _, ...remaining } = state;
  return remaining;
}

type Driver = (previous: State, prompt: string) => State | null | 'abandoned' | 'interrupted';
type GoalTransition =
  | {
      index: number;
      prompt: string;
      previous: State;
      status: string;
      state: null;
      pages?: undefined;
    }
  | {
      index: number;
      prompt: string;
      previous: State;
      state: State;
      pages: string[];
      status: string;
    };

export function replayGoal(
  index: number,
  previous: State,
  driver: Driver,
  prompt: string = requireValue(`goal at index ${index}`, goals[index]),
): GoalTransition {
  const state = driver({ ...previous }, prompt);
  if (!state || typeof state === 'string') {
    return {
      index,
      prompt,
      previous,
      status: state ?? 'blocked',
      state: null,
    };
  }
  const ids = queryRows(state)
    .map((r): 'B' | 'G' | 'E' | 'A' | 'C' | 'H' | 'D' | 'F' => r[0])
    .join('');
  const pages = [ids.slice(0, 5), ids.slice(5)];
  const ok =
    ids === expected[index] &&
    state.region === '华东' &&
    state.minimum === (index === 1 || index === 2 ? 500 : undefined) &&
    Boolean(state.descending) === (index >= 2);
  return {
    index,
    prompt,
    previous,
    state,
    pages,
    status: ok ? 'pass' : 'fail',
  };
}

export function runGoals(driver: Driver = scriptedTurn, budget = 5): GoalRunSummary {
  const turns: GoalTransition[] = [];
  let state: State = {};
  let stop = 'complete';
  for (const [index, prompt] of goals.entries()) {
    if (turns.length >= budget) {
      stop = 'budget';
      break;
    }
    let turn = replayGoal(index, state, driver, prompt);
    turns.push(turn);
    if (index === 1 && turn.state && turn.state.region !== '华东') {
      if (turns.length >= budget) {
        stop = 'budget';
        break;
      }
      turn = replayGoal(index, turn.state, driver, repair);
      turns.push(turn);
    }
    if (!turn.state || turn.status !== 'pass') {
      stop = turn.status;
      break;
    }
    state = turn.state;
  }
  const passed = turns.filter((t): boolean => t.status === 'pass');
  const corrections = turns.filter((t): boolean => t.prompt === repair);
  const inherited = turns.filter((t): boolean => t.index > 0);
  return {
    turns,
    stop,
    blocked: goals.slice(new Set(turns.map((t): number => t.index)).size),
    achieved: passed.length,
    firstPass: passed.filter((t): boolean => t.prompt !== repair).length,
    executable: turns.length - corrections.length,
    inherited: inherited.filter((t): boolean => t.status === 'pass').length,
    inheritanceRequired: inherited.length,
    corrections: corrections.length,
    repaired: corrections.filter((t): boolean => t.status === 'pass').length,
    undo: passed.filter((t): boolean => t.index === 3).length,
    undoRequested: turns.filter((t): boolean => t.index === 3).length,
  };
}
