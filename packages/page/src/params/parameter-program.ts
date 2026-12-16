import { escapePointer } from '../json-pointer';
import type { TemporalEvaluation } from '../period/temporal-evaluation';
import {
  extractPageParams,
  applyPageParamSelection,
  type ExtractionContext,
  type PageParamExtraction,
} from './extract-page-params';
import { resolvePageParams, type ResolvePageParamsResult } from './resolve-page-params';
import type { PageParamValue, TextValue } from './page-param';

export type ParameterProgramRequest =
  | {
      action: 'resolve';
      document: unknown;
      evaluation?: TemporalEvaluation;
      suppliedValues?: Record<string, unknown>;
    }
  | {
      action: 'extract' | 'prepare';
      document: unknown;
      evaluation?: TemporalEvaluation;
      context: ExtractionContext;
      selectedIds?: string[];
      textReplacements?: Record<string, TextValue>;
    };

type TextSlot = { id: string; path: string; candidates: string[] };
type ParameterProgramResult =
  | Extract<ResolvePageParamsResult, { ok: false }>
  | (Omit<Extract<ResolvePageParamsResult, { ok: true }>, 'effectiveInputs'> & {
      effectiveInputs: Record<string, PageParamValue>;
    })
  | (Extract<ReturnType<typeof applyPageParamSelection>, { ok: true }> &
      Pick<PageParamExtraction, 'baseline' | 'sourceKey' | 'candidates' | 'skipped'> & {
        selectedIds: string[];
      })
  | (PageParamExtraction & { textSlots: TextSlot[] });

/** Trusted serializable program interface; no renderer, I/O, storage or model channel. */
export function runPageParameterProgram(request: ParameterProgramRequest): ParameterProgramResult {
  if (request.action === 'resolve') {
    const result = resolvePageParams(request.document, request.suppliedValues, request.evaluation);
    return result.ok
      ? { ...result, effectiveInputs: Object.fromEntries(result.effectiveInputs) }
      : result;
  }
  const extraction = extractPageParams(request.document, request.context, request.evaluation);
  if (!extraction.ok) {
    return extraction;
  }
  if (request.action === 'prepare') {
    const selected =
      request.selectedIds ??
      extraction.candidates.filter((c): boolean => c.defaultSelected).map((c): string => c.id);
    const result = applyPageParamSelection(
      extraction,
      selected,
      request.textReplacements,
      request.evaluation,
    );
    return result.ok
      ? {
          ...result,
          baseline: extraction.baseline,
          sourceKey: extraction.sourceKey,
          candidates: extraction.candidates,
          skipped: extraction.skipped,
          selectedIds: selected,
        }
      : result;
  }
  if (request.action !== 'extract') {
    throw Error('Unknown parameter program action');
  }
  const textSlots: TextSlot[] = [];
  const visit = (value: unknown, path: string): void => {
    if (typeof value === 'string') {
      const candidates = extraction.candidates
        .filter((c): boolean => {
          const original = c.originalValue;
          let terms: string[] = [];
          if (typeof original === 'string') {
            terms = [original];
          } else if (Array.isArray(original)) {
            terms = original;
          } else if (typeof original === 'object') {
            terms = [original.start, original.end];
          }
          return terms.some((term): boolean => value.includes(term));
        })
        .map((c): string => c.id);
      if (candidates.length > 0) {
        textSlots.push({ id: `text-${textSlots.length + 1}`, path, candidates });
      }
    } else if (Array.isArray(value)) {
      value.forEach((v: unknown, i): void => visit(v, `${path}/${i}`));
    } else if (value && typeof value === 'object') {
      for (const [key, v] of Object.entries(value)) {
        if (
          ![
            'id',
            'type',
            'param',
            'filter',
            'format',
            'filterIds',
            'data',
            'layout',
            'actions',
            'links',
            'navigate',
            'writeFilter',
            'hierarchyFilter',
          ].includes(key)
        ) {
          visit(v, `${path}/${escapePointer(key)}`);
        }
      }
    }
  };
  visit(extraction.source.sections, '/sections');
  visit(extraction.source.meta, '/meta');
  return { ...extraction, textSlots };
}
