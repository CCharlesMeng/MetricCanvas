import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Feedback, importFeedback } from './feedback';
import { analyze } from './triage';

const [input, ledger] = process.argv.slice(2);
if (!input || !ledger) {
  throw new Error('Expected a redacted directory or manual JSON file and a local ledger directory');
}
try {
  const { batch, duplicate } = importFeedback(input, ledger);
  const history: Feedback[] = readdirSync(ledger)
    .filter((name): boolean => /^[a-f0-9]{64}\.json$/.test(name))
    .map((name): Feedback => JSON.parse(readFileSync(join(ledger, name), 'utf8')) as Feedback);
  const group = history.filter(
    (b): boolean => b.source === batch.source && b.combinationId === batch.combinationId,
  );
  process.stdout.write(
    `${JSON.stringify({ batchId: batch.batchId, duplicate, ...analyze(group) }, null, 2)}\n`,
  );
} catch (error) {
  process.stderr.write(
    `Import rejected: ${error instanceof Error ? error.message : 'invalid feedback'}\n`,
  );
  process.exitCode = 2;
}
