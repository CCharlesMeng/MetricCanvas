import type { NgZone } from '@angular/core';
import type { Params, Router } from '@angular/router';
import {
  samePageURLInputs,
  type RuntimeNavigation,
  type RuntimeReplaceSearchContext,
} from '@metriccanvas/embed';

function sameParamValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    const a = Array.isArray(left) ? left.map(String) : [String(left)];
    const b = Array.isArray(right) ? right.map(String) : [String(right)];
    return a.length === b.length && a.every((value, index): boolean => value === b[index]);
  }
  return String(left) === String(right);
}

function sameQueryParams(left: Params, right: Params): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every(
    (key): boolean => Object.hasOwn(right, key) && sameParamValue(left[key], right[key]),
  );
}

/** Install once per host; URL synchronization never calls MetricCanvas mount/update. */
export function createAngularNavigation(router: Router, zone: NgZone): RuntimeNavigation {
  return {
    async replaceSearch(search: string, context?: RuntimeReplaceSearchContext): Promise<void> {
      const target = router.parseUrl(router.url);
      const query = new URLSearchParams(search);
      const params: Params = { ...target.queryParams };
      for (const key of context?.managedKeys ?? []) {
        delete params[key];
      }
      for (const key of new Set(query.keys())) {
        const values = query.getAll(key);
        params[key] = values.length > 1 ? values : values[0];
      }
      if (sameQueryParams(target.queryParams, params)) {
        return;
      }
      target.queryParams = params;
      if (router.serializeUrl(target) === router.url) {
        return;
      }
      const success = await zone.run(
        (): ReturnType<Router['navigateByUrl']> =>
          router.navigateByUrl(target, { replaceUrl: true }),
      );
      if (!success) {
        throw Error('Angular Router cancelled MetricCanvas URL synchronization');
      }
    },
  };
}

/**
 * Filter external host URL changes in Angular `popstate` / `queryParams` listeners:
 * only forward `runtime.update(...)` when page-declared params, filters, or tabs actually changed.
 */
export function shouldReloadForURLChange(
  document: unknown,
  appliedSearch: string,
  incomingSearch: string,
): boolean {
  return !samePageURLInputs(document, appliedSearch, incomingSearch);
}
