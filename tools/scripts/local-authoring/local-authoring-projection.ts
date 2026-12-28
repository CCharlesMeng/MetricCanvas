import { readdir, readFile, realpath } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { build, type Plugin, type ResolveResult } from 'esbuild';
import {
  outputJson as json,
  requiredOutput,
  sha256 as hash,
} from '../authoring-contracts/output-map';
import { upgradeTableCandidateSearch } from '../../../packages/page/src/table/candidate-search';
import { upgradePageDocument } from '../../../packages/page/src/upgrade/upgrade-document';
import { normalizePageDocument, validate } from '../../../packages/page/src/validate';
import {
  requiredMinorVersion,
  supportedVersions,
  versionPolicy,
} from '../../../packages/page/src/version';
import {
  type LocalBuildCacheOptions,
  type LocalBuildResult,
  observeResolution,
  withLocalBuildCache,
} from './local-authoring-build-cache';
import { validateReferenceLinks } from '../page-reference';

interface LocalModule {
  path: string;
  namespace: string;
  sideEffects: boolean;
}
interface LocalSource {
  contents: string;
  resolveDir: string;
  loader: 'json' | 'ts' | 'js';
}

function projectReferenceIndex(raw: string, includeErrors: boolean): string {
  const index: {
    semanticSourceDigest?: string;
    semanticSources?: unknown;
    modules: Record<string, { sources?: string[] }>;
    exampleCoverage: Array<{ source?: string }>;
    branchCoverage: Array<{ negativeWitness?: { source?: string } }>;
  } = JSON.parse(raw);
  index.semanticSourceDigest = hash(json(index.semanticSources));
  delete index.semanticSources;
  for (const module of Object.values(index.modules)) {
    delete module.sources;
  }
  for (const example of index.exampleCoverage) {
    delete example.source;
  }
  for (const branch of index.branchCoverage) {
    if (!includeErrors) {
      delete branch.negativeWitness;
      continue;
    }
    if (branch.negativeWitness) {
      delete branch.negativeWitness.source;
    }
  }
  return json(index);
}

function projectReferenceMarkdown(file: string, content: string, includeErrors: boolean): string {
  let text = content.replace(/^- 源码\/验证定位：.*\n/gm, '');
  if (!includeErrors) {
    text = text.replace(
      /\[[^\]]+\]\((?:\.\.\/)?errors\/(?<codeId>[a-zA-Z0-9_.-]+)\.json\)/g,
      '`$<codeId>`',
    );
  }
  if (file === 'README.md') {
    text = text.replace(
      /^仓库中的协议总入口.*$/m,
      '本册包含页面字段语义、生成结构表与完整示例。按下表或模块索引读取，不需要其他目录的文档。',
    );
  }
  if (file === 'params-and-text-values.md') {
    text = text.replace(
      '，使用流程由 `docs/page-parameters.md` 维护',
      '；按参数类型、查询绑定和文本取值的生成结构表配置，完整示例见本节',
    );
  }
  if (file === 'components/README.md') {
    text = `${text.split('\n## Schema、确定性装配和运行证据')[0]}\n`;
  }
  if (file === 'actions-and-navigation.md') {
    text = text.replace(/^`t11-evidence\.md`.*\n/m, '');
  }
  if (file === 'page.md') {
    text = text.replace(
      /^作者版本与可读范围.*?(?=5\.x在读取边界)/m,
      '作者版本以本册 [index.json](index.json) 的 schemaVersion 为准，可读版本以 [schema.json](schema.json) 的 schemaVersion 分支为准。能力下限由独立校验脚本检查。历史页面先校验，再按明确需求修改；不得只改版本号假装完成迁移。',
    );
  }
  if (
    /(?:packages\/|tools\/|docs\/|metriccanvas-authoring\/|PAGE-(?:METADATA|PARAMETERS)\.md)/.test(
      text,
    )
  ) {
    throw new Error(`Local Skill reference retains a repository path: ${file}`);
  }
  return `${text.trimEnd()}\n`;
}

/** Preserve product semantics, remove online-only routing and non-distributed provenance. */
export function localPageReference(
  reference: Map<string, string>,
  options: { includeErrors?: boolean } = {},
): Map<string, string> {
  const includeErrors = options.includeErrors ?? true;
  const outputs = new Map(reference);
  outputs.set(
    'index.json',
    projectReferenceIndex(requiredOutput(outputs, 'index.json'), includeErrors),
  );
  for (const [file, content] of Array.from(outputs)) {
    if (file.startsWith('errors/') && file.endsWith('.json')) {
      if (!includeErrors) {
        outputs.delete(file);
      } else {
        const excerpt: Record<string, unknown> = JSON.parse(content);
        delete excerpt.fullInput;
        excerpt.note = '仅含错误触发片段，不是完整页面；使用独立校验脚本验证实际文档。';
        outputs.set(file, json(excerpt));
      }
      continue;
    }
    if (file.endsWith('.md')) {
      outputs.set(file, projectReferenceMarkdown(file, content, includeErrors));
    }
  }
  validateReferenceLinks(outputs);
  return outputs;
}

/** One self-contained ESM executable, built from the same validator as the product. */
export async function localValidatorOutputs(
  root: string,
  entryPoint = 'tools/scripts/local-authoring/local-authoring-cli.ts',
  outfile = 'scripts/cli.mjs',
  options: LocalBuildCacheOptions = {},
): Promise<Map<string, string>> {
  const buildRoot = await realpath(root);
  const implementation = await Promise.all(
    ['local-authoring-projection.ts', 'local-authoring-build-cache.ts'].map(
      (file): Promise<string> =>
        readFile(path.join(buildRoot, 'tools/scripts/local-authoring', file), 'utf8'),
    ),
  );
  return withLocalBuildCache(
    buildRoot,
    { entryPoint, outfile, parameters: validatorBuildParameters, implementation },
    options,
    (): Promise<LocalBuildResult> => buildLocalValidator(buildRoot, entryPoint, outfile),
  );
}

const validatorBuildParameters = {
  bundle: true,
  platform: 'node' as const,
  format: 'esm' as const,
  write: false as const,
  target: 'node22',
  minify: true,
  metafile: true as const,
  legalComments: 'none' as const,
  banner: {
    js: 'import {createRequire} from "node:module"; const require = createRequire(import.meta.url);',
  },
};

// Stable virtual ids keep checkout locations out of CommonJS names and minifier decisions.
function stableModulePlugin(
  buildRoot: string,
  sourceFiles: Map<string, string>,
  directories: Set<string>,
  inputDigests: Map<string, string>,
): Plugin {
  return {
    name: 'local-skill-module-ids',
    setup(builder): void {
      builder.onResolve(
        { filter: /.*/ },
        async (args): Promise<ResolveResult | LocalModule | undefined> => {
          if (args.pluginData?.physicalResolution) {
            return undefined;
          }
          const resolveDir = args.resolveDir || buildRoot;
          const request =
            args.kind === 'entry-point' && !path.isAbsolute(args.path)
              ? `./${args.path}`
              : args.path;
          observeResolution(buildRoot, resolveDir, request, directories);
          const resolved = await builder.resolve(args.path, {
            resolveDir,
            kind: args.kind,
            pluginData: { physicalResolution: true },
          });
          if (resolved.errors.length > 0 || resolved.external) {
            return resolved;
          }
          const physical = await realpath(resolved.path);
          const dependency = physical.indexOf('/node_modules/');
          const id =
            dependency >= 0
              ? physical.slice(dependency + 1)
              : `source/${path.relative(buildRoot, physical).split(path.sep).join('/')}`;
          if (id.startsWith('source/../')) {
            throw new Error('Local validator source escapes the product checkout');
          }
          sourceFiles.set(id, physical);
          return { path: id, namespace: 'local-skill', sideEffects: resolved.sideEffects };
        },
      );
      builder.onLoad(
        { filter: /.*/, namespace: 'local-skill' },
        async (args): Promise<LocalSource> => {
          const physical = requiredOutput(sourceFiles, args.path);
          const raw = await readFile(physical, 'utf8');
          inputDigests.set(physical, hash(raw));
          const contents = args.path.endsWith('/zod/v4/locales/index.js')
            ? 'export { default as en } from "./en.js";\n'
            : raw;
          const scriptLoader = physical.endsWith('.ts') ? 'ts' : 'js';
          return {
            contents,
            resolveDir: path.dirname(physical),
            loader: physical.endsWith('.json') ? 'json' : scriptLoader,
          };
        },
      );
    },
  };
}

async function dependencyLicense(
  startFolder: string,
  files: Set<string>,
  inputDigests: Map<string, string>,
): Promise<[string, string] | undefined> {
  let folder = startFolder;
  while (folder !== path.dirname(folder)) {
    const metadataFile = path.join(folder, 'package.json');
    const packageText = await readFile(metadataFile, 'utf8').catch((): undefined => undefined);
    const metadata: { name?: string; version?: string; license?: unknown } | undefined = packageText
      ? JSON.parse(packageText)
      : undefined;
    if (packageText && metadata?.name && metadata?.version) {
      files.add(metadataFile);
      inputDigests.set(metadataFile, hash(packageText));
      const names = (await readdir(folder))
        .filter((name): boolean => /^(?:LICENSE|COPYING)(?:\.|$)/i.test(name))
        .sort();
      if (!names.length) {
        throw new Error(`Missing bundled dependency license: ${metadata.name}`);
      }
      const texts = await Promise.all(
        names.map(async (name): Promise<string> => {
          const file = path.join(folder, name);
          files.add(file);
          const contents = await readFile(file, 'utf8');
          inputDigests.set(file, hash(contents));
          return contents;
        }),
      );
      return [
        `${metadata.name} - ${metadata.version} (${metadata.license ?? 'see license'})`,
        texts.join('\n'),
      ];
    }
    folder = path.dirname(folder);
  }
  return undefined;
}

async function bundledLicenses(
  inputs: string[],
  sourceFiles: Map<string, string>,
  files: Set<string>,
  inputDigests: Map<string, string>,
): Promise<string> {
  const licenses = new Map<string, string>();
  for (const input of inputs.filter((file): boolean => file.includes('node_modules/'))) {
    const license = await dependencyLicense(
      path.dirname(requiredOutput(sourceFiles, input.replace(/^local-skill:/, ''))),
      files,
      inputDigests,
    );
    if (license && !licenses.has(license[0])) {
      licenses.set(...license);
    }
  }
  const sections = [...licenses]
    .sort(([a], [b]): number => a.localeCompare(b))
    .map(([name, text]): string => `## ${name}\n\n${text.trim()}\n`)
    .join('\n');
  const body = `# Bundled dependency licenses\n\n${sections}`;
  return `${body.trimEnd()}\n`;
}

async function buildLocalValidator(
  buildRoot: string,
  entryPoint: string,
  outfile: string,
): Promise<LocalBuildResult> {
  const sourceFiles = new Map<string, string>();
  const directories = new Set<string>();
  const inputDigests = new Map<string, string>();
  const useSplitting = outfile === 'scripts/cli.mjs';
  const entryName = path.basename(outfile, '.mjs');
  const result = await build({
    absWorkingDir: buildRoot,
    ...(useSplitting
      ? {
          entryPoints: { [entryName]: entryPoint },
          outdir: path.dirname(outfile),
          splitting: true,
          chunkNames: '[name]-[hash]',
          outExtension: { '.js': '.mjs' },
        }
      : { entryPoints: [entryPoint], outfile }),
    ...validatorBuildParameters,
    plugins: [stableModulePlugin(buildRoot, sourceFiles, directories, inputDigests)],
  });
  const builtins = new Set(builtinModules.flatMap((name): string[] => [name, `node:${name}`]));
  for (const output of Object.values(result.metafile.outputs)) {
    const badExternal = output.imports.some(
      (item): boolean =>
        (Boolean(item.external) && !builtins.has(item.path)) ||
        (!item.external && !useSplitting && !builtins.has(item.path)),
    );
    if (badExternal) {
      throw new Error('Local validator has an external runtime dependency');
    }
  }
  const outputs = new Map<string, string>();
  for (const item of result.outputFiles) {
    outputs.set(
      path.relative(buildRoot, item.path).split(path.sep).join('/'),
      `// Generated product validator; Node.js >=22; do not edit.\n${item.text.replace(/^[ \t]+$/gm, '').trimEnd()}\n`,
    );
  }
  const files = new Set(sourceFiles.values());
  outputs.set(
    'scripts/THIRD-PARTY-LICENSES.md',
    await bundledLicenses(Object.keys(result.metafile.inputs), sourceFiles, files, inputDigests),
  );
  if (!outputs.has(outfile)) {
    throw new Error('Missing standalone validator');
  }
  return { outputs, files, directories, inputDigests };
}

export function localKnowledgeManifest(
  outputs: Map<string, string>,
  schemaVersion: string,
  productVersion: string,
): string {
  const authoringSchema = outputs.get('references/page-metadata/schema.authoring.json');
  return json({
    skill: 'metriccanvas-local-authoring',
    schemaVersion,
    productContractVersion: productVersion,
    node: '>=22',
    schemaSha256: hash(requiredOutput(outputs, 'references/page-metadata/schema.json')),
    ...(authoringSchema !== undefined ? { authoringSchemaSha256: hash(authoringSchema) } : {}),
    files: [...outputs]
      .map(([file, content]): { file: string; sha256: string } => ({ file, sha256: hash(content) }))
      .sort((a, b): number => a.file.localeCompare(b.file)),
  });
}

function stableExampleVersion(document: unknown, originalVersion: unknown): string {
  const declared =
    typeof originalVersion === 'string' && /^6\.(?:0|[1-9]\d*)$/.test(originalVersion)
      ? Number(originalVersion.split('.')[1])
      : 0;
  const floor = Math.max(declared, requiredMinorVersion(document));
  const version = supportedVersions().find(
    (supported): boolean => supported.startsWith('6.') && Number(supported.split('.')[1]) >= floor,
  );
  if (!version) {
    throw new Error(`No supported example version for required minor ${floor}`);
  }
  return version;
}

function isValidCurrentExample(parsed: Record<string, unknown>): boolean {
  if (
    !String(parsed.schemaVersion).startsWith('6.') ||
    parsed.iocHeader ||
    parsed.dashboardToolbar
  ) {
    return false;
  }
  return validate(parsed).length === 0;
}

export function referenceProjection(outputs: Map<string, string>): Map<string, string> {
  return new Map(
    [...outputs]
      .filter(([file]): boolean => file.startsWith('page/reference/'))
      .map(([file, content]): [string, string] => {
        const relative = file.slice('page/reference/'.length);
        // Valid recommended examples retain their declared capability floor. Only
        // legacy authoring shapes or an actual validation failure need rewriting.
        if (relative.startsWith('examples/') && relative.endsWith('.json')) {
          const parsed: Record<string, unknown> = JSON.parse(content);
          if (isValidCurrentExample(parsed)) {
            return [relative, content];
          }
          const needsUpgrade =
            Boolean(parsed.iocHeader) || String(parsed.schemaVersion).startsWith('5.');
          const upgraded = needsUpgrade ? upgradePageDocument(parsed) : undefined;
          if (upgraded && !upgraded.ok) {
            throw new Error(`Invalid IOC Skill example: ${relative}`);
          }
          const { dashboardToolbar: _legacyToolbar, ...candidate } = upgraded?.ok
            ? upgraded.document
            : parsed;
          upgradeTableCandidateSearch(candidate, []);
          const normalized = normalizePageDocument({
            ...candidate,
            schemaVersion: versionPolicy.current,
          });
          if (!normalized.ok) {
            throw new Error(`Invalid current Skill example: ${relative}`);
          }
          const document = {
            ...normalized.document,
            schemaVersion: stableExampleVersion(normalized.document, parsed.schemaVersion),
          };
          const errors = validate(document);
          if (errors.length > 0) {
            throw new Error(`Invalid current Skill example ${relative}: ${JSON.stringify(errors)}`);
          }
          return [relative, `${JSON.stringify(document, null, 2)}\n`];
        }
        return [relative, content];
      }),
  );
}
