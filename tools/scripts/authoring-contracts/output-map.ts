export type OutputMap = Map<string, string>;

export function requiredOutput(outputs: OutputMap, file: string): string {
  const content = outputs.get(file);
  if (content === undefined) {
    throw new Error(`${file} was not generated`);
  }
  return content;
}
