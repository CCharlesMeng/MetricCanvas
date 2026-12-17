import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Feedback } from './feedback';
import { requireValue } from './require-value';
import { analyze } from './triage';

const harness = fileURLToPath(
  new URL(
    '../../../metriccanvas-authoring/test-harness/model-evals/diff_to_case.py',
    import.meta.url,
  ),
);
function fingerprint(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function isConfirmedCorrectionReview(
  review: { reason: string; reviewer: string },
  task: { change?: unknown },
): boolean {
  if (task.change !== 'correction') {
    return false;
  }
  return review.reason === 'correction' && review.reviewer.trim().length > 0;
}

export interface RegressionDraftResult {
  batchId: string;
  taskId: string;
  review: { reason: string; reviewer: string };
  caseId: string;
  workItems: string[];
  before: string;
  after: string;
  result: Record<string, unknown>;
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Caller selects sanitized local documents; attachment names and commands are never taken from feedback.
export function regressionDraft(
  batch: Feedback,
  taskId: string,
  before: string,
  after: string,
  review: { reason: string; reviewer: string },
  python?: string,
): RegressionDraftResult;
export function regressionDraft(
  batch: Feedback,
  taskId: string,
  before: string,
  after: string,
  ...tail: [{ reason: string; reviewer: string }, string?]
): RegressionDraftResult {
  const [review, python = 'python3'] = tail;
  const task = batch.tasks.find((t): boolean => t.taskId === taskId);
  if (!task || !isConfirmedCorrectionReview(review, task)) {
    throw new Error('Requires confirmed correction');
  }
  const items = analyze([batch]).drafts.filter((d): boolean => d.taskId === taskId);
  if (!items.length) {
    throw new Error('Requires traceable issue');
  }
  const firstItem = requireValue('traceable regression draft', items[0]);
  const caseId = `feedback-${firstItem.workItemId.slice(0, 16)}`;
  const args = [
    '-B',
    harness,
    '--before',
    before,
    '--after',
    after,
    '--case-id',
    caseId,
    '--prompt',
    task.goal,
  ];
  const parsedResult: unknown = JSON.parse(
    execFileSync(python, args, {
      encoding: 'utf8',
      timeout: 15000,
      env: { PATH: process.env.PATH },
    }),
  );
  if (
    !isRecordObject(parsedResult) ||
    !Array.isArray(parsedResult.diffSummary) ||
    parsedResult.diffSummary.length === 0
  ) {
    throw new Error('Missing change');
  }
  return {
    batchId: batch.batchId,
    taskId,
    review,
    caseId,
    workItems: items.map((item): string => item.workItemId),
    before: fingerprint(before),
    after: fingerprint(after),
    result: parsedResult,
  };
}
