import { prepareCompositeKeyOfficePreview } from '../../fixtures/l2-preview';
/** Exercises the same copyable integration bridge as the standalone example. */
export async function prepareKeyOfficePreview(document:unknown,kind:string|undefined,state='ready'):Promise<unknown> {
  return prepareCompositeKeyOfficePreview(document, kind, state);
}
