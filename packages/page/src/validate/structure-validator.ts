import { Ajv, type ValidateFunction } from 'ajv';
import { pageSchema } from '../schema';
import { walkDocumentComponents } from '../components/component-walk';

const options = { allErrors: true, strict: false, verbose: true };
// A cold CLI needs only its document's union, not two eager Schema compilations.
let current: ValidateFunction | undefined;
let legacy: ValidateFunction | undefined;

/** Derive the old union from the same Schema, preserving its ordered structural diagnostics. */
function withoutHeaderBranch(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node
      .filter(
        (value: unknown): boolean =>
          !(
            value !== null &&
            typeof value === 'object' &&
            '$ref' in value &&
            value.$ref === '#/definitions/iocHeaderComponent'
          ),
      )
      .map(withoutHeaderBranch);
  }
  if (node === null || typeof node !== 'object') {
    return node;
  }
  return Object.fromEntries(
    Object.entries(node).map(([key, value]): [string, unknown] => [key, withoutHeaderBranch(value)]),
  );
}

export function pageStructureValidator(document: unknown): ValidateFunction {
  let componentHeader = false;
  walkDocumentComponents(document, (component): void => {
    if (component.type === 'iocHeader') {
      componentHeader = true;
    }
  });
  if (componentHeader) {
    return (current ??= new Ajv(options).compile(pageSchema));
  }
  return (legacy ??= new Ajv(options).compile(withoutHeaderBranch(pageSchema) as object));
}
