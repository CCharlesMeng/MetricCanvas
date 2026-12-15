import { transform as esbuildTransform } from 'esbuild';
import { compile, compileModule, type CompileResult } from 'svelte/compiler';
import { defineConfig, type Plugin } from 'vitest/config';

function svelteModulePlugin(): Plugin {
  return {
    name: 'vitest-svelte-module',
    enforce: 'pre',
    async transform(code, id): Promise<CompileResult['js'] | null> {
      const filename = id.split('?', 1)[0];
      // Resolve real component registries in Node without mounting a browser.
      if (filename.endsWith('.svelte')) {
        const compiled = compile(code, { filename, generate: 'server', dev: false });
        return { code: compiled.js.code, map: compiled.js.map };
      }
      if (!filename.endsWith('.svelte.ts')) {
        return null;
      }
      const stripped = await esbuildTransform(code, {
        loader: 'ts',
        sourcefile: filename,
        sourcemap: true,
        target: 'es2022',
      });
      const compiled = compileModule(stripped.code, {
        filename,
        generate: 'client',
        dev: false,
      });
      return { code: compiled.js.code, map: compiled.js.map };
    },
  };
}

export default defineConfig({
  plugins: [svelteModulePlugin()],
  test: {
    include: [
      'tests/**/*.test.ts',
      'apps/*/tests/**/*.test.ts',
      'packages/*/tests/**/*.test.ts',
      'packages/engine/*/tests/**/*.test.ts',
      'tools/*/tests/**/*.test.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: 'coverage',
      include: [
        'packages/*/src/**/*.ts',
        'packages/engine/*/src/**/*.ts',
        'apps/platform/src/**/*.ts',
      ],
      exclude: ['**/*.d.ts', '**/*.svelte.ts', '**/tests/**'],
    },
  },
});
