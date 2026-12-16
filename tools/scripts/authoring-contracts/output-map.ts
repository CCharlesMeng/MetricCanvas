import { createHash } from 'node:crypto';

export type OutputMap = Map<string, string>;

export function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export function outputJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function requiredOutput(
  outputs: ReadonlyMap<string, string>,
  file: string,
  missingMessage = `${file} was not generated`,
): string {
  const content = outputs.get(file);
  if (content === undefined) {
    throw new Error(missingMessage);
  }
  return content;
}
