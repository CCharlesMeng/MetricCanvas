import { expect, it } from 'vitest';
import vectors from '../metriccanvas-authoring/contracts/authored/source-format.conformance.json';
import { formatValue } from '../packages/engine/widgets/src/shared/formatting/value-format';
import { isValueFormatPreset } from '../packages/page/src/fields/field';

for (const entry of vectors.cases.filter((value): boolean => value.accepted)) {
  it(`renders accepted normalized source scale: ${entry.name}`, (): void => {
    if (!isValueFormatPreset(entry.format)) {
      throw Error('Unknown format in shared source vector');
    }
    expect(formatValue(entry.value, entry.format)).toBe(entry.expected);
  });
}
