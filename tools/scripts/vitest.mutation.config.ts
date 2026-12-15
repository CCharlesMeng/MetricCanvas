import { resolve } from 'node:path';
import { defineConfig, type UserConfig } from 'vitest/config';
import baseConfig from '../../vitest.config';

export const PURE_LOGIC_MUTATION_TEST_INCLUDES = [
  'packages/page/tests/**/*.test.ts',
  'packages/data-execution/tests/**/*.test.ts',
  'packages/engine/runtime/tests/**/*.test.ts',
  'packages/engine/data-gateway/tests/**/*.test.ts',
  'packages/application-runtime/tests/**/*.test.ts',
];

const sandboxRoot = resolve(import.meta.dirname, '../..');

// Pin L1 workspace package imports to sandboxRoot so Stryker never resolves symlinks back into unmutated repo sources.
const WORKSPACE_SANDBOX_ALIASES = [
  {
    find: '@metriccanvas/page/internal',
    replacement: resolve(sandboxRoot, 'packages/page/src/internal.ts'),
  },
  { find: '@metriccanvas/page', replacement: resolve(sandboxRoot, 'packages/page/src/index.ts') },
  {
    find: '@metriccanvas/data-execution/runtime',
    replacement: resolve(sandboxRoot, 'packages/data-execution/src/runtime.ts'),
  },
  {
    find: '@metriccanvas/data-execution/dqe',
    replacement: resolve(sandboxRoot, 'packages/data-execution/src/dqe/index.ts'),
  },
  {
    find: '@metriccanvas/data-execution/node',
    replacement: resolve(sandboxRoot, 'packages/data-execution/src/node.ts'),
  },
  {
    find: '@metriccanvas/data-execution',
    replacement: resolve(sandboxRoot, 'packages/data-execution/src/index.ts'),
  },
  {
    find: '@metriccanvas/engine/ui/ai-summary/yunbao-assistant',
    replacement: resolve(
      sandboxRoot,
      'packages/engine/runtime-ui/src/ai-summary/adapters/yunbao-assistant.ts',
    ),
  },
  {
    find: '@metriccanvas/engine/ui/navigation',
    replacement: resolve(sandboxRoot, 'packages/engine/runtime-ui/src/browser-drill-return.ts'),
  },
  {
    find: '@metriccanvas/engine/ui/composition',
    replacement: resolve(sandboxRoot, 'packages/engine/runtime-ui/src/composition.ts'),
  },
  {
    find: '@metriccanvas/engine/ui/types',
    replacement: resolve(sandboxRoot, 'packages/engine/runtime-ui/src/types.ts'),
  },
  {
    find: '@metriccanvas/engine/ui',
    replacement: resolve(sandboxRoot, 'packages/engine/runtime-ui/src/index.ts'),
  },
  {
    find: '@metriccanvas/engine/widgets',
    replacement: resolve(sandboxRoot, 'packages/engine/widgets/src/index.ts'),
  },
  {
    find: '@metriccanvas/engine/dqe',
    replacement: resolve(sandboxRoot, 'packages/engine/data-gateway/src/index.ts'),
  },
  {
    find: '@metriccanvas/engine',
    replacement: resolve(sandboxRoot, 'packages/engine/runtime/src/index.ts'),
  },
  {
    find: '@metriccanvas/application-runtime',
    replacement: resolve(sandboxRoot, 'packages/application-runtime/src/runtime-config.ts'),
  },
];

function mergeResolveAliases(existingAlias: unknown) {
  if (Array.isArray(existingAlias)) {
    return [...WORKSPACE_SANDBOX_ALIASES, ...existingAlias];
  }
  if (existingAlias && typeof existingAlias === 'object') {
    const pairs = Object.entries(existingAlias).map(([find, replacement]) => ({
      find,
      replacement,
    }));
    return [...WORKSPACE_SANDBOX_ALIASES, ...pairs];
  }
  return WORKSPACE_SANDBOX_ALIASES;
}

export default defineConfig(async (env) => {
  const resolved = (
    typeof baseConfig === 'function' ? await baseConfig(env) : await baseConfig
  ) as UserConfig & {
    test?: Record<string, unknown>;
    resolve?: { alias?: unknown };
  };
  return {
    ...resolved,
    root: sandboxRoot,
    resolve: {
      ...resolved.resolve,
      alias: mergeResolveAliases(resolved.resolve?.alias),
    },
    test: {
      ...resolved.test,
      include: PURE_LOGIC_MUTATION_TEST_INCLUDES,
    },
  };
});
