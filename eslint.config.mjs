import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const SHARED_RULES = {
  // ---- R10 / 原 Biome 等价复杂度与风格硬门禁 ---------------------------------
  'max-nested-callbacks': ['error', 4],
  'no-nested-ternary': 'error',
  curly: ['error', 'all'],
  'prefer-named-capture-group': 'error',
  'one-var': ['error', 'never'],
  'prefer-template': 'error',
  'no-prototype-builtins': 'error',
  'no-var': 'error',
  'no-with': 'error',
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-debugger': 'error',
  'no-multi-assign': 'error',
  'new-parens': 'error',
  'no-multi-str': 'error',

  // ---- 与原 biome.json correctness/suspicious 保持 1:1 对齐 ------------------
  'no-cond-assign': 'off',
  'no-control-regex': 'off',
  'no-empty': 'off',
  'no-empty-character-class': 'off',
  'no-extra-boolean-cast': 'off',
  'no-irregular-whitespace': [
    'error',
    {
      skipStrings: true,
      skipTemplates: true,
      skipRegExps: true,
      skipComments: true,
    },
  ],
  'no-regex-spaces': 'off',
  'no-shadow-restricted-names': 'off',
  'no-sparse-arrays': 'off',
  'no-template-curly-in-string': 'off',
  'no-unreachable': 'off',
  'no-unsafe-optional-chaining': 'off',
  'no-useless-assignment': 'off',
  'no-useless-escape': 'off',
  'prefer-const': 'off',
  'preserve-caught-error': 'off',
  'require-yield': 'off',
  'getter-return': 'off',
  'no-unused-vars': [
    'warn',
    {
      argsIgnorePattern: '^_',
      varsIgnorePattern: '^_',
      caughtErrorsIgnorePattern: '^_',
    },
  ],
};

const TS_RULES = {
  '@typescript-eslint/no-non-null-assertion': 'error',
  '@typescript-eslint/method-signature-style': ['error', 'property'],
  '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
  '@typescript-eslint/prefer-enum-initializers': 'error',
  '@typescript-eslint/prefer-literal-enum-member': ['error', { allowBitwiseExpressions: true }],
  '@typescript-eslint/no-empty-object-type': 'off',
  '@typescript-eslint/no-explicit-any': 'off',
  '@typescript-eslint/no-this-alias': 'off',
  '@typescript-eslint/no-unused-vars': [
    'warn',
    {
      argsIgnorePattern: '^_',
      varsIgnorePattern: '^_',
      caughtErrorsIgnorePattern: '^_',
    },
  ],
  'no-unused-vars': 'off',
};

const TYPE_AWARE_RULES = {
  // G.AST.02-TS：使用 ?? 进行空值合并（对齐 CodeMars 默认判定，不豁免 Boolean(a || b)）
  '@typescript-eslint/prefer-nullish-coalescing': [
    'error',
    {
      ignoreConditionalTests: true,
      ignoreBooleanCoercion: false,
      ignoreIfStatements: false,
      ignoreTernaryTests: false,
      ignoreMixedLogicalExpressions: false,
    },
  ],
};

const TEST_FILES = [
  '**/*.test.{js,mjs,cjs,ts,mts,cts,svelte}',
  '**/*.spec.{js,mjs,cjs,ts,mts,cts,svelte}',
  '**/*.browser.{js,mjs,cjs,ts,mts,cts,svelte}',
  '**/tests/**/*.{js,mjs,cjs,ts,mts,cts,svelte}',
  '**/__tests__/**/*.{js,mjs,cjs,ts,mts,cts,svelte}',
];

export default [
  {
    ignores: [
      '**/dist/**',
      '**/build/**',
      '**/.svelte-kit/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/.scratch/**',
      'artifacts/**',
      'test-results/**',
      '.worktrees/**',
      '.agents/**',
      'contracts/**',
      'docs/**',
      'pages/**',
      'tools/fixtures/**',
      'metriccanvas-authoring/contracts/exported/**',
      'metriccanvas-authoring/contracts/manifest.json',
      'metriccanvas-authoring/skill/**',
      'metriccanvas-authoring/contract-snapshot/**',
      'metriccanvas-authoring/mc-content/**',
      'metriccanvas-authoring/test-harness/**',
      'metriccanvas-authoring/*.json',
      'packages/engine/runtime-ui/src/report-export/report-pdf-worker-source.ts',
      'packages/engine/runtime-ui/src/report-export/report-png-worker-source.ts',
      'packages/engine/runtime-ui/src/report-export/report-pdf-capture.ts',
      '**/*.d.ts',
      '**/*.d.mts',
      '**/*.d.cts',
      '参考/**',
      '调查报告/**',
      'output/**',
    ],
  },

  js.configs.recommended,

  {
    files: ['**/*.{js,mjs,cjs,ts,mts,cts}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.es2024,
      },
    },
    rules: SHARED_RULES,
  },

  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: ['**/*.{ts,mts,cts}'],
  })),

  {
    files: ['**/*.{ts,mts,cts}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: ['./tools/tsconfig.eslint.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      ...SHARED_RULES,
      ...TS_RULES,
      ...TYPE_AWARE_RULES,
    },
  },

  ...svelte.configs['flat/base'],

  {
    files: ['**/*.svelte'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.es2024,
      },
      parserOptions: {
        parser: tseslint.parser,
        extraFileExtensions: ['.svelte'],
      },
    },
    plugins: {
      '@typescript-eslint': tseslint.plugin,
    },
    rules: {
      ...SHARED_RULES,
      ...TS_RULES,
      // Svelte 5 runes ($state/$derived/$effect/$props/$bindable/$inspect/$host) 为编译器宏
      'no-undef': 'off',
      // Svelte 模板文本允许中文全角空格等排版字符
      'no-irregular-whitespace': 'off',
      // Svelte 组件顶层渲染函数与模板回调由 check-coding-standard.mjs 做增量函数行数守卫
      'max-lines-per-function': 'off',
    },
  },

  {
    files: ['**/*.svelte.ts'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.es2024,
      },
      parserOptions: {
        parser: tseslint.parser,
        project: ['./tools/tsconfig.eslint.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'no-undef': 'off',
    },
  },

  {
    // 产品源码全量强制单函数 ≤ 100 行（含签名）；测试、夹具与存量工程脚本由 check-coding-standard.mjs 做增量硬阻断
    files: [
      'apps/*/src/**/*.{js,mjs,cjs,ts,mts,cts}',
      'packages/*/src/**/*.{js,mjs,cjs,ts,mts,cts}',
      'packages/engine/*/src/**/*.{js,mjs,cjs,ts,mts,cts}',
      'metriccanvas-authoring/core/**/*.{js,mjs,cjs,ts,mts,cts}',
      'metriccanvas-authoring/contracts/authored/**/*.{js,mjs,cjs,ts,mts,cts}',
    ],
    ignores: TEST_FILES,
    rules: {
      'max-lines-per-function': ['error', { max: 100, skipBlankLines: false, skipComments: false }],
    },
  },

  {
    files: ['packages/embed/examples/**/*.mjs'],
    languageOptions: {
      globals: {
        MetricCanvas: 'readonly',
      },
    },
  },

  {
    files: TEST_FILES,
    rules: {
      'max-lines-per-function': 'off',
    },
  },

  {
    files: ['tests/**/*.svelte', '**/tests/**/*.svelte'],
    rules: {
      'no-debugger': 'off',
    },
  },

  prettierConfig,
  ...svelte.configs['flat/prettier'],

  // eslint-config-prettier 会默认关闭 curly / new-parens / no-mixed-operators；按 R10 硬门禁显式恢复与 Prettier 兼容的子集
  {
    files: ['**/*.{js,mjs,cjs,ts,mts,cts,svelte}'],
    rules: {
      curly: ['error', 'all'],
      'new-parens': 'error',
      // G.EXP.04：禁止易误读的运算符混用（放行常规 + - * /，避免与 Prettier 剥算术括号冲突；** 混四则须拆局部变量）
      'no-mixed-operators': [
        'error',
        {
          groups: [
            ['**', '+'],
            ['**', '-'],
            ['**', '*'],
            ['**', '/'],
            ['**', '%'],
            ['&', '|', '^', '~', '<<', '>>', '>>>'],
            ['&', '|', '^', '~', '<<', '>>', '>>>', '+'],
            ['&', '|', '^', '~', '<<', '>>', '>>>', '-'],
            ['&', '|', '^', '~', '<<', '>>', '>>>', '*'],
            ['&', '|', '^', '~', '<<', '>>', '>>>', '/'],
            ['&', '|', '^', '~', '<<', '>>', '>>>', '%'],
            ['&', '|', '^', '~', '<<', '>>', '>>>', '**'],
            ['&', '|', '^', '~', '<<', '>>', '>>>', '==', '!=', '===', '!==', '>', '>=', '<', '<='],
            ['&&', '||'],
            ['in', 'instanceof'],
          ],
          allowSamePrecedence: true,
        },
      ],
    },
  },
];
