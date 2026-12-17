/** Type-check the component and its consumers in the same Program. Keep all virtual files in memory. */
import { readFileSync } from 'node:fs';
import { createRequire, SourceMap } from 'node:module';
import { dirname, resolve } from 'node:path';
import { compile, parse, VERSION } from 'svelte/compiler';
import ts from 'typescript';
import { verifiedDeclaration } from './project-generated.mjs';

// Reuse the workspace packager's exact converter and its matching ambient declarations.
const packager = createRequire(
  createRequire(import.meta.url).resolve('@sveltejs/package/package.json'),
);

function componentLanguage(ast, text) {
  const scripts = [ast.module, ast.instance].filter(Boolean);
  let typed = false;
  for (const script of scripts) {
    const lang = script.attributes.find((a) => a.name === 'lang')?.value[0]?.data;
    if (lang && lang !== 'ts' && lang !== 'js') {
      return 'unsupported-script';
    }
    const body = text.slice(script.content.start, script.content.end);
    const source = ts.createSourceFile('script.ts', body, ts.ScriptTarget.Latest);
    if (source.checkJsDirective?.enabled === false) {
      return 'disabled-file';
    }
    typed ||= lang === 'ts';
  }
  // An empty (e.g. redirect-only) component contains no implicit JS to check.
  if (!scripts.length && ast.fragment.nodes.every((node) => node.type === 'Comment')) {
    return 'empty';
  }
  return typed ? 'ts' : 'js';
}

function componentPart(ast, start) {
  for (const part of ['module', 'instance']) {
    const body = ast[part]?.content;
    if (body && body.start <= start && start < body.end) {
      return part;
    }
  }
  return 'template';
}

function sourceMap(text, map) {
  const trace = new SourceMap(map);
  const lines = ts.computeLineStarts(text);
  return (source, offset) => {
    const at = source.getLineAndCharacterOfPosition(offset);
    const entry = trace.findEntry(at.line, at.character);
    if (entry?.generatedLine !== at.line || entry.generatedColumn !== at.character) {
      return undefined;
    }
    const start = lines[entry.originalLine] + entry.originalColumn;
    if (start >= text.length) {
      return undefined;
    }
    return { line: entry.originalLine + 1, col: entry.originalColumn + 1, start };
  };
}

// svelte2tsx models bind:contentRect with a synthetic null assertion. Keep the native
// rectangle type and the assignment check under strictNullChecks, preserving every offset.
function bindingTypes(code, text) {
  const marker = '/*Ωignore_startΩ*/';
  const placeholder = 'null as DOMRectReadOnly';
  if (text.includes(marker)) {
    return code;
  }
  return code.replaceAll(
    marker + placeholder + '/*Ωignore_endΩ*/',
    marker + 'new DOMRectReadOnly()'.padEnd(placeholder.length) + '/*Ωignore_endΩ*/',
  );
}

function convert(path, options) {
  if (!ts.sys.fileExists(path)) {
    return { code: 'missing-source' };
  }
  const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, ' ');
  const ast = parse(text, { filename: path, modern: true });
  const language = componentLanguage(ast, text);
  if (language === 'js' && !options.checkJs) {
    return { code: 'svelte' };
  }
  if (!['ts', 'js', 'empty'].includes(language)) {
    return { code: language };
  }
  compile(text, { filename: path, generate: false });
  const typed = language !== 'js';
  const output = packager('svelte2tsx').svelte2tsx(text, {
    filename: path,
    isTsFile: typed,
    emitJsDoc: !typed,
    parse,
    version: VERSION,
  });
  const locate = sourceMap(text, output.map);
  return {
    path,
    virtual: path + (typed ? '.ts' : '.js'),
    output: bindingTypes(output.code, text),
    parts: {
      module: Boolean(ast.module),
      instance: Boolean(ast.instance),
      template: ast.fragment.nodes.some((node) => node.type !== 'Comment'),
      language,
    },
    locate,
    // Generated helpers and render wrappers must not become authored findings or functions.
    position(source, node) {
      const offset = node.getStart(source);
      const at = locate(source, offset);
      if (!at) {
        return undefined;
      }
      const first = ts.getTokenAtPosition(source, offset);
      if (text.startsWith(first.getText(source), at.start)) {
        return { line: at.line, col: at.col, part: componentPart(ast, at.start) };
      }
      return undefined;
    },
  };
}

function transform(path, options) {
  try {
    const component = convert(path, options);
    if (component.virtual && ts.sys.fileExists(component.virtual)) {
      return { code: 'component-path-conflict' };
    }
    return component;
  } catch (error) {
    const row = { code: 'component-transform', reason: error.code ?? error.name };
    if (error.start?.line) {
      row.line = error.start.line;
      row.col = error.start.column + 1;
    }
    return row;
  }
}

export function componentInputs(parsed, result, display) {
  const components = new Map();
  const roots = [];
  for (const path of parsed.fileNames) {
    if (!path.endsWith('.svelte')) {
      roots.push(path);
      continue;
    }
    const component = transform(path, parsed.options);
    const file = display(path);
    if (!component.virtual) {
      result.unresolved.push({ file, ...component });
      continue;
    }
    components.set(component.virtual, component);
    result.components.push({ file, ...component.parts });
    roots.push(component.virtual);
  }
  parsed.fileNames = roots;
  return components;
}

export function projectHost(options, components, contexts, result, display) {
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile } = host;
  host.fileExists = (path) => {
    if (components.has(path) || fileExists(path)) {
      return true;
    }
    const actual = path.slice(0, -3);
    if (!components.size || !path.endsWith('.svelte.ts')) {
      return false;
    }
    if (!fileExists(actual) || components.has(`${actual}.js`)) {
      return false;
    }
    const component = transform(actual, options);
    if (!component.virtual) {
      result.unresolved.push({
        file: display(actual),
        code: 'component-dependency',
        reason: component.code,
      });
      return false;
    }
    components.set(component.virtual, component);
    return component.virtual === path;
  };
  const declarations = new Map();
  host.readFile = (path) => {
    if (contexts.has(path) && !declarations.has(path)) {
      declarations.set(path, verifiedDeclaration(path, contexts.get(path), result));
    }
    return components.get(path)?.output ?? declarations.get(path) ?? readFile(path);
  };
  return host;
}

// Package staging replaces include with the new input tree. Workspace dependencies still
// import their original assets. Only carry over explicit external asset declaration files.
function assetDeclarations(parsed, result, display) {
  if (
    !parsed.raw.include?.includes('.svelte-kit/package-input/**/*') ||
    parsed.raw.extends !== './tsconfig.json'
  ) {
    return [];
  }
  const directory = dirname(parsed.options.configFilePath);
  const base = ts.readConfigFile(resolve(directory, parsed.raw.extends), ts.sys.readFile);
  const paths = (base.config?.include ?? [])
    .filter((file) => file.startsWith('../') && file.endsWith('/assets.d.ts'))
    .map((file) => resolve(directory, file));
  result.assetDeclarations = paths.map(display);
  return paths;
}

export function componentTypes(components, parsed, result, display) {
  if (!components.size) {
    return [];
  }
  return [
    packager.resolve('svelte2tsx/svelte-shims-v4.d.ts'),
    packager.resolve('svelte2tsx/svelte-jsx-v4.d.ts'),
    ...assetDeclarations(parsed, result, display),
  ];
}

function checkAsset(source, specifier, result, display) {
  if (!/^\.{1,2}\/.*\.svg(?:\?inline)?$/.test(specifier.text)) {
    return;
  }
  const path = resolve(dirname(source.fileName), specifier.text.split('?')[0]);
  if (!ts.sys.fileExists(path)) {
    result.unresolved.push({ file: display(source.fileName), code: 'missing-asset' });
  }
}

export function componentImports(program, components, result, display) {
  for (const source of program.getSourceFiles()) {
    if (source.isDeclarationFile) {
      continue;
    }
    for (const specifier of source.imports) {
      if (!specifier.text.endsWith('.svelte')) {
        if (components.size) {
          checkAsset(source, specifier, result, display);
        }
        continue;
      }
      const resolution = program.getResolvedModuleFromModuleSpecifier(specifier)?.resolvedModule;
      const target = resolution?.resolvedFileName;
      const file = display(source.fileName);
      if (components.has(target) && program.getSourceFile(target)) {
        result.componentImports.push({ file, target: display(target) });
        continue;
      }
      if (components.size && !target) {
        // Wildcard declarations for *.svelte must not hide a missing real module.
        result.unresolved.push({ file, code: 'component-import' });
        continue;
      }
      if (!target || program.getSourceFile(target)?.isDeclarationFile) {
        result.declarationImports.push({ file, specifier: specifier.text });
      }
    }
  }
}
