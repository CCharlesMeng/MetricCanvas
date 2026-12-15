export type OutputMap = Map<string, string>;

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
