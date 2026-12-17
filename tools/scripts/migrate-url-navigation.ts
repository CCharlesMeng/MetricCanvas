/** Offline migration only. Never rewrite persisted immutable revisions in place. */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  filterURLKeys,
  isNavigationHref,
  type FilterDeclaration,
  type NavigationTarget,
} from '../../packages/page/src/internal';

type Json = Record<string, unknown>;
type NavQuery = NonNullable<NavigationTarget['query']>;

function isRecord(value: unknown): value is Json {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readRowBindingField(binding: unknown): string {
  if (typeof binding === 'string') {
    return binding;
  }
  if (!isRecord(binding) || binding.data !== 'main') {
    throw new Error('非 main 行绑定需作者显式迁移');
  }
  return binding.field as string;
}

export function migrateURLNavigation(input: Json, urls: Readonly<Record<string, string>>): Json {
  const document = structuredClone(input);
  if (typeof document.schemaVersion !== 'string' || !/^5\.[0-4]$/.test(document.schemaVersion)) {
    throw new Error('迁移只接受 5.0–5.4 页面');
  }
  const rawFilters = Array.isArray(document.filters)
    ? (document.filters as FilterDeclaration[])
    : [];
  const filters = new Map<string, FilterDeclaration>(
    rawFilters.map((f: FilterDeclaration): [string, FilterDeclaration] => [f.id, f]),
  );
  function target(old: Json): NavigationTarget {
    const page = typeof old.page === 'string' ? old.page : '';
    const href = urls[page];
    if (!href || !isNavigationHref(href)) {
      throw new Error(`缺少有效的部署 URL 映射:${String(old.page)}`);
    }
    const query: NavQuery = {};
    const carryFilters: unknown[] = Array.isArray(old.carryFilters) ? old.carryFilters : [];
    for (const id of carryFilters) {
      const filterId = String(id);
      const filter = filters.get(filterId);
      if (!filter) {
        throw new Error(`缺少来源筛选器:${filterId}`);
      }
      for (const [part, key] of Object.entries(filterURLKeys(filter))) {
        query[key] = {
          source: 'filter',
          id: filterId,
          ...(part !== 'value' ? { part: part as 'from' | 'to' | 'level' | 'mode' } : {}),
        };
      }
    }
    for (const bindings of [old.setFilters, old.setParams]) {
      if (!isRecord(bindings)) {
        continue;
      }
      for (const [key, binding] of Object.entries(bindings)) {
        query[key] = {
          source: 'row',
          field: readRowBindingField(binding),
        };
      }
    }
    return { href, ...(Object.keys(query).length ? { query } : {}) };
  }
  function visit(value: unknown): void {
    if (!value || typeof value !== 'object') {
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    const node = value as Json;
    if (isRecord(node.navigate) && node.navigate.page) {
      node.navigate = target(node.navigate);
    }
    if (node.type === 'text' && isRecord(node.props) && Array.isArray(node.props.links)) {
      node.props.links = node.props.links.map(
        (link: unknown): NavigationTarget & { label: string } => {
          const linkRecord = isRecord(link) ? link : {};
          return {
            label: linkRecord.label as string,
            ...target(linkRecord),
          };
        },
      );
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== 'dataSources') {
        visit(child);
      }
    }
  }
  visit(document);
  document.schemaVersion = '6.0';
  return document;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [inputPath, urlsPath, outputPath] = process.argv.slice(2);
  const usageMessage =
    '用法: tsx tools/scripts/migrate-url-navigation.ts <旧页面.json> <部署URL映射.json> <新页面.json>；输入输出不能相同';
  if (!inputPath || !urlsPath || !outputPath) {
    throw new Error(usageMessage);
  }
  if (resolve(inputPath) === resolve(outputPath)) {
    throw new Error(usageMessage);
  }
  const input = JSON.parse(await readFile(inputPath, 'utf8')) as Json;
  const urls = JSON.parse(await readFile(urlsPath, 'utf8')) as Record<string, string>;
  await writeFile(outputPath, `${JSON.stringify(migrateURLNavigation(input, urls), null, 2)}\n`, {
    flag: 'wx',
  });
}
