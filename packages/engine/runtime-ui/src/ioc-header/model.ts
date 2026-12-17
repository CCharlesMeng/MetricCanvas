import type { IocHeaderDeclaration, NavigationTarget } from '@metriccanvas/page/internal';
export interface ResolvedIocHeader {
  titleNavigate?: NavigationTarget;
  title?: string;
  code?: { label: string; value: string };
  description?: { text: string; presentation?: 'inline' | 'tooltip' };
  tags: Array<{ id: string; text: string; tone: string }>;
  facts: Array<{ id: string; kind: string; label: string; value: string }>;
  density: 'normal' | 'compact';
  collapse: 'none' | 'firstRow' | 'overflow';
  layout: 'stacked' | 'inline';
  back: boolean | 'auto';
  legacyBack?: boolean;
}
/** TextValue references have been materialized before this presentation seam. */
export function resolvedIocHeader(header: IocHeaderDeclaration): ResolvedIocHeader {
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() && value !== '—' ? value : undefined;
  const identity = header.identity;
  const code = text(identity?.code?.value);
  const label = text(identity?.code?.label);
  const description = text(identity?.description?.text);
  return {
    title: text(identity?.title),
    titleNavigate: identity?.titleNavigate,
    ...(code && label ? { code: { label, value: code } } : {}),
    ...(description
      ? { description: { text: description, presentation: identity?.description?.presentation } }
      : {}),
    tags: (identity?.tags ?? []).flatMap((tag): Array<{ id: string; text: string; tone: NonNullable<typeof tag.tone> }> => {
      const value = text(tag.text);
      return value ? [{ id: tag.id, text: value, tone: tag.tone ?? 'neutral' }] : [];
    }),
    facts: (identity?.facts ?? []).flatMap((fact): Array<{ id: string; kind: typeof fact.kind; label: string; value: string }> => {
      const value = text(fact.value);
      const factLabel = text(fact.label);
      return value && factLabel ? [{ id: fact.id, kind: fact.kind, label: factLabel, value }] : [];
    }),
    layout: header.presentation?.layout ?? 'stacked',
    density: header.presentation?.density ?? 'normal',
    collapse: header.presentation?.collapse ?? 'none',
    back: header.back ?? false,
  };
}
