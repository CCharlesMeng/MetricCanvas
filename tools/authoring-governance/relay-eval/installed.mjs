import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parsePage, versionPolicy } from '../../../packages/page/src/index.ts';

export function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));

function cli(path, args, input) {
  const proc = spawnSync(process.execPath, [path, ...args], {
    input: input && JSON.stringify(input),
    encoding: 'utf8',
    timeout: 15000,
    maxBuffer: 8_000_000,
    env: { PATH: process.env.PATH },
    cwd: resolve(path, '..'),
  });
  if (![0, 2].includes(proc.status)) {
    throw new Error(`Pack command failed: ${args.join(' ')}`);
  }
  return JSON.parse(proc.stdout);
}

// Only trusted local handoff installations are executable. Feedback imports never use this adapter.
export function installed(packDir, installedDir) {
  const manifest = read(join(packDir, 'HANDOFF-MANIFEST.json'));
  const profiles = {};
  for (const profile of ['dashboard', 'report']) {
    const expected = manifest.packs[profile];
    const sha256 = digest(readFileSync(join(packDir, expected.archive)));
    const root = resolve(installedDir, profile);
    const release = read(join(root, 'mc-tools/release.json'));
    const executable = join(root, 'mc-tools/cli.mjs');
    if (
      expected.sha256 !== sha256 ||
      release.releaseId !== expected.releaseId ||
      release.profile !== profile
    ) {
      throw new Error(`Wrong package: ${profile}`);
    }
    const verified = cli(executable, ['check-release']);
    if (!verified.ok || verified.releaseId !== expected.releaseId) {
      throw new Error(`Installation drift: ${profile}`);
    }
    profiles[profile] = {
      root,
      sha256,
      releaseId: verified.releaseId,
      executable,
      interfaceVersion: release.interfaceVersion,
      schema: release.defaultPageSchema,
      target: versionPolicy.current,
      node: process.version,
      compatible: release.pageSchemaVersions.includes(versionPolicy.current),
    };
  }
  const identity = {
    profiles,
    commit: manifest.sourceGitCommit,
    dirty: manifest.sourceWorktreeDirty,
  };
  const invoke = (op, input) => {
    const requestId = `edd-${op}`;
    const response = cli(profiles.dashboard.executable, ['invoke', op], {
      format: 'metriccanvas-mc-request/1',
      requestId,
      input,
    });
    if (
      response.format !== 'metriccanvas-mc-result/1' ||
      response.requestId !== requestId ||
      !Array.isArray(response.diagnostics)
    ) {
      throw new Error(`Envelope mismatch: ${op}`);
    }
    return response;
  };
  return { identity, invoke };
}

function documentKeys(root) {
  const text = `${readFileSync(join(root, 'mc-content.md'), 'utf8')}\n${readFileSync(join(root, 'mc-tools.md'), 'utf8')}`;
  const result = [];
  for (const match of text.matchAll(
    /`(?<topic>schemas|patterns|components|specs|workflows|examples)\/(?<key>[\w/-]+)(?:\.md)?`/g,
  )) {
    result.push([match.groups.topic, match.groups.key]);
  }
  for (const match of text.matchAll(/"topic":\s*"(?<topic>\w+)",\s*"key":\s*"(?<key>[\w/-]+)"/g)) {
    if (match.groups.topic !== 'index') {
      result.push([match.groups.topic, match.groups.key]);
    }
  }
  for (const match of text.split('# MC 纯 JS')[0].matchAll(/`(?<key>[a-z][a-z0-9-]+-[a-z0-9-]+)`/g)) {
    const key = match.groups.key;
    if (key.startsWith('golden-')) {
      result.push(['examples', key]);
      continue;
    }
    if (
      [
        'filters-and-params',
        'formats-and-conditions',
        'data-sources',
        'interactions-and-export',
      ].includes(key)
    ) {
      result.push(['specs', key]);
      continue;
    }
    if (!['check-release', 'self-test'].includes(key)) {
      result.push(['patterns', key]);
    }
  }
  return result;
}

function readEntry(pack, topic, key, path, other) {
  const response = pack.invoke('content.read', { topic, key });
  const field = path?.endsWith('.md') ? 'content' : 'json';
  const value = response.data?.[field];
  const result = {
    topic,
    key,
    path,
    field,
    ok: response.status === 'ok' && Boolean(value),
  };
  if (result.ok && topic === 'examples') {
    result.current = pack.invoke('page.validate', { document: value }).status;
    result.other = other.invoke('page.validate', { document: value }).status;
    result.runtime = parsePage(value).ok;
    result.ok = result.current === 'ok' && result.other === 'ok' && result.runtime;
  }
  return result;
}

export function auditPack(pack, other) {
  const { root, executable } = pack.identity.profiles.dashboard;
  const description = cli(executable, ['describe']);
  const contract = Object.entries(description.operations).map(([op, def]) => ({
    op,
    ok: Boolean(def.inputSchema && def.outputSchema),
  }));
  const index = pack.invoke('content.read', { topic: 'index' }).data.topics;
  const entries = [];
  for (const [topic, paths] of Object.entries(index)) {
    const keys = pack.invoke('content.read', { topic }).data.keys;
    for (const [key, path] of Object.entries(paths)) {
      const row = readEntry(pack, topic, key, path, other);
      entries.push({ ...row, ok: row.ok && keys.includes(key) });
    }
  }
  const docs = documentKeys(root).map(([topic, key]) => ({
    topic,
    key,
    ok: entries.some((r) => r.topic === topic && r.key === key && r.ok),
  }));
  const invalid = pack.invoke('content.read', { topic: 'components', key: 'edd-missing-key' });
  const negative =
    invalid.status === 'error' &&
    invalid.diagnostics.some((d) => d.code === 'CONTENT_KEY_NOT_FOUND');
  const failures = [...contract, ...entries, ...docs].filter((item) => !item.ok);
  return {
    identity: pack.identity,
    entries,
    docs,
    contract,
    negative,
    failures,
    ok: negative && failures.length === 0 && pack.identity.profiles.dashboard.compatible,
  };
}
