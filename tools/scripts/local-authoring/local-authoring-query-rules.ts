import type { KnowledgeSchema } from './local-authoring-knowledge-core';
import type {
  KnowledgeQuery,
  KnowledgeRule,
  QueryKnowledge,
  QueryResult,
} from './local-authoring-query-types';

export function rulesForOwners(model: QueryKnowledge, owners: string[]): QueryResult[] {
  return (model.ruleBindings ?? [])
    .filter((rule): boolean => rule.owners.some((owner): boolean => owners.includes(owner)))
    .map((rule): { id: string; description: string } => ({ id: `rule:${rule.id}`, description: rule.description }));
}

function isDefinedString(owner?: string): owner is string {
  return Boolean(owner);
}

export function componentSchemaOwner(model: QueryKnowledge, type: string): string | undefined {
  // Resolve through the component slot. Unrelated definitions can use the same
  // discriminator (for example a pie legend also has type:"table").
  const definitions: Record<string, KnowledgeSchema> = model.schema.definitions ?? {};
  const slot = definitions.section?.properties?.components?.items;
  const branches = Array.isArray(slot) ? [] : slot?.oneOf ?? [];
  return branches
    .map((branch: { $ref?: string }): string | undefined => branch.$ref?.replace(/^#\/definitions\//, ''))
    .filter(isDefinedString)
    .find(
      (owner: string): boolean => definitions[owner]?.properties?.type?.const === type,
    );
}

export function findRules(model: QueryKnowledge, options: KnowledgeQuery): QueryResult {
  const terms = (options.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const items = (model.ruleBindings ?? [])
    .filter((rule): boolean => !options.owner || rule.owners.includes(options.owner))
    .filter((rule): boolean =>
      terms.every((term): boolean => `${rule.id} ${rule.description}`.toLowerCase().includes(term)),
    )
    .map((rule): { id: string; description: string; owners: string[] } => ({ id: `rule:${rule.id}`, description: rule.description, owners: rule.owners }));
  return { kind: 'rule', items };
}

export function showRule(model: QueryKnowledge, options: KnowledgeQuery): QueryResult {
  const rule = (model.ruleBindings ?? []).find((candidate): boolean => `rule:${candidate.id}` === options.id);
  if (!rule) {
    throw new TypeError(`Unknown rule: ${options.id}`);
  }
  if (options.at || options.branch || options.owner) {
    throw new TypeError('Rule show accepts id, select, limit and cursor');
  }
  const base = { id: options.id, kind: 'rule', description: rule.description, owners: rule.owners };
  if (!options.select || options.select === 'card') {
    return { ...base, complete: true, available: ['example', 'counterexample'] };
  }
  if (options.select === 'example') {
    return {
      ...base,
      items: rule.valid
        .filter((id): boolean => (model.examples ?? []).some((entry): boolean => entry.id === `example:${id}`))
        .map((id): { id: string } => ({ id: `example:${id}` })),
    };
  }
  if (options.select === 'counterexample') {
    return {
      ...base,
      items: rule.invalid.map((id): { id: string; purpose: string } => ({
        id,
        purpose:
          'invalid contract witness; not distributed in local Skill, validate with scripts/cli.mjs validate',
      })),
    };
  }
  throw new TypeError(`Unknown rule selection: ${options.select}`);
}

/** Only owner associations are authored; rule wording and witnesses stay in the product registry. */
export function buildRuleBindings(
  model: QueryKnowledge,
  bindings: Record<string, { owners: string[] }> = {},
): KnowledgeRule[] {
  const rules = Object.values(model.modules).flatMap((module): unknown[] => module.rules) as Array<{
    id: string;
    description: string;
    valid?: string[];
    invalid?: string[];
  }>;
  return Object.entries(bindings).map(([id, binding]): { id: string; description: string; owners: string[]; valid: string[]; invalid: string[] } => {
    const source = rules.find((rule): boolean => rule.id === id);
    if (!source) {
      throw new Error(`Unknown authoring rule binding: ${id}`);
    }
    if (
      !binding.owners.length ||
      binding.owners.some(
        (owner): boolean => owner !== 'page' && !Object.hasOwn(model.schema.definitions ?? {}, owner),
      )
    ) {
      throw new Error(`Unknown owner for rule: ${id}`);
    }
    return {
      id,
      description: source.description,
      owners: [...binding.owners],
      valid: source.valid ?? [],
      invalid: source.invalid ?? [],
    };
  });
}
