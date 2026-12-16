/** Recheck only roots whose resolved dependency closure excludes all unavailable modules. */
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

function componentImport(row, source, components) {
  const offset = source.getPositionOfLineAndCharacter(row.line - 1, row.col - 1);
  const token = ts.getTokenAtPosition(source, offset);
  if (!ts.isStringLiteralLike(token) || !token.text.startsWith('.')) {
    return false;
  }
  if (!ts.isImportDeclaration(token.parent) && !ts.isExportDeclaration(token.parent)) {
    return false;
  }
  const path = resolve(dirname(source.fileName), token.text);
  return components.has(path) && ts.sys.fileExists(path);
}

// The engine packager preserves the source layout but removes its staging tree on exit.
function registeredGeneratedSource(root, project, file, generated) {
  if (generated?.has(file)) {
    return true;
  }
  const input = 'packages/engine/.svelte-kit/package-input/';
  if (project !== 'packages/engine/tsconfig.build.json' || !file.startsWith(input)) {
    return false;
  }
  const original = `packages/engine/${file.slice(input.length)}`;
  if (!generated?.has(original)) {
    return false;
  }
  const source = resolve(root, original);
  const copy = resolve(root, file);
  return (
    ts.sys.fileExists(source) &&
    ts.sys.fileExists(copy) &&
    realpathSync(source) === source &&
    realpathSync(copy) === copy &&
    readFileSync(source).equals(readFileSync(copy))
  );
}

function knownBlockers(program, result, root, generated) {
  const blocked = new Set();
  const components = new Set(
    result.unresolved.filter((row) => row.code === 'svelte').map((row) => resolve(root, row.file)),
  );
  for (const row of result.unresolved) {
    if (row.code === 'svelte') {
      continue;
    }
    if (!row.file) {
      return undefined;
    }
    const source = program.getSourceFile(resolve(root, row.file));
    if (!source) {
      return undefined;
    }
    if (
      row.code === 'disabled-file' &&
      registeredGeneratedSource(root, result.project, row.file, generated)
    ) {
      row.reason = 'generated-source';
    } else if (row.code === 2307 && componentImport(row, source, components)) {
      row.reason = 'component-import';
    } else {
      return undefined;
    }
    blocked.add(source.fileName);
  }
  return blocked;
}

function dependents(program, blocked) {
  const incoming = new Map();
  for (const source of program.getSourceFiles()) {
    program.forEachResolvedModule((resolution) => {
      const path = resolution.resolvedModule?.resolvedFileName;
      if (!path) {
        return;
      }
      const target = program.getSourceFile(path)?.fileName ?? path;
      if (!incoming.has(target)) {
        incoming.set(target, new Set());
      }
      incoming.get(target).add(source.fileName);
    }, source);
  }
  // Newly discovered dependents must themselves be traversed, including cycles.
  for (const path of blocked) {
    const source = program.getSourceFile(path);
    if (!source || !ts.isExternalModule(source) || source.moduleAugmentations?.length) {
      return false;
    }
    for (const name of incoming.get(path) ?? []) {
      blocked.add(name);
    }
  }
  return true;
}

function isolatedProgram(program, blocked) {
  const rootNames = program.getRootFileNames().filter((path) => !blocked.has(path));
  if (!rootNames.length) {
    return undefined;
  }
  const next = ts.createProgram({ rootNames, options: program.getCompilerOptions() });
  // A triple-slash reference or a compiler redirect may escape the import graph.
  if (next.getSourceFiles().some((s) => blocked.has(s.fileName))) {
    return undefined;
  }
  if (ts.getPreEmitDiagnostics(next).some((d) => d.category === ts.DiagnosticCategory.Error)) {
    return undefined;
  }
  return next;
}

export function availableRoots(program, sources, result, root, generated) {
  const blocked = knownBlockers(program, result, root, generated);
  if (!blocked) {
    return undefined;
  }
  if (!blocked.size) {
    return { program, sources };
  }
  if (!dependents(program, blocked)) {
    return undefined;
  }
  const next = isolatedProgram(program, blocked);
  if (!next) {
    return undefined;
  }
  const usable = [];
  const excluded = [];
  for (const source of sources) {
    if (blocked.has(source.fileName)) {
      excluded.push(relative(root, source.fileName).split(sep).join('/'));
    } else {
      const item = next.getSourceFile(source.fileName);
      if (!item) {
        return undefined;
      }
      usable.push(item);
    }
  }
  if (!usable.length) {
    return undefined;
  }
  result.excludedRoots = excluded;
  return { program: next, sources: usable };
}
