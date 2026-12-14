import { lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decide } from './route.mjs';
import { check, loadCase, manual } from './trace.mjs';

function collect(dir) {
  check(lstatSync(dir).isDirectory(), '输入必须是普通目录');
  const entries = readdirSync(dir, { withFileTypes: true });
  const single = entries.some((e) => ['score.json', 'trace.json'].includes(e.name));
  if (single) {
    check(!entries.some((e) => e.isDirectory()), '输入层级混用，请按单次或批次组织');
    return [dir];
  }
  check(
    entries.length > 0 && entries.every((e) => e.isDirectory() || e.name === '.DS_Store'),
    '批次应仅包含各次运行的子目录',
  );
  const dirs = entries
    .filter((e) => e.isDirectory())
    .map((e) => join(dir, e.name))
    .sort();
  check(dirs.length, '空批次');
  return dirs;
}
function packet({ audit, issues }, owner) {
  const { key, traceAlias, scoreAlias, sessionAlias, configAlias } = audit;
  return {
    format: 'dashboard-handoff/1',
    key,
    traceAlias,
    scoreAlias,
    sessionAlias,
    configAlias,
    owner,
    items: issues.filter((i) => i.owner === owner),
  };
}
function report({ audit, issues, failures, hints, investigations }) {
  const lines = [
    '# Dashboard 运行复核',
    '',
    '运行代号 ' +
      audit.traceAlias +
      '，原评测得分 ' +
      audit.score +
      '。' +
      audit.tools +
      ' 次工具调用，' +
      audit.truncatedTools +
      ' 次可见截断。',
    '',
    '## 处置建议',
    '',
  ];
  if (!audit.embeddedScoreMatches || audit.commentMatches === false)
    lines.push('内嵌评分缺失或不一致，请核对所选评分记录。', '');
  for (const i of issues) {
    lines.push(
      '- ' +
        i.issue +
        ' · ' +
        i.owner +
        ' · ' +
        i.criterion +
        '。' +
        (i.id ? i.action + '。复验要求为' + i.acceptance : '待补' + i.missing.join('、')),
    );
  }
  if (!issues.length)
    lines.push(
      failures.length || hints.length
        ? '待补证。原评分和运行报错均不能单独定位责任。'
        : '没有已定位偏差。未作独立业务重评。',
    );
  if (investigations.length) lines.push('', '## 双方补证动作（尚未归责）', '');
  for (const task of investigations)
    lines.push('- ' + task.side + ' · #' + task.indices.join('、#') + '。' + task.request);
  lines.push('', '## 原判与复核入口', '');
  for (const f of failures)
    lines.push(
      '- ' +
        f.criterion +
        '未通过。' +
        f.request +
        '。' +
        (f.related.length ? '关联建议 ' + f.related.join('、') : '尚无关联建议'),
    );
  if (!failures.length) lines.push('七项原判通过。');
  for (const h of hints) lines.push('- #' + h.idx + ' ' + h.tool + '。' + h.request);
  lines.push(
    '',
    '各项按问题独立复核。一项关联建议不能解释同一判据下的全部偏差。对照依据由复核方提供，脚本未访问线上环境。',
  );
  return lines.join('\n') + '\n';
}
function save(dir, name, data) {
  writeFileSync(
    join(dir, name),
    typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 },
  );
}
function output(dir, result) {
  const { audit, issues, hints, failures } = result;
  save(dir, 'audit.json', result);
  save(dir, 'triage.md', report(result));
  save(dir, 'session.json', manual(audit));
  save(dir, 'review.template.json', { key: audit.key, checks: [] });
  for (const [owner, file] of [
    ['MC', 'mc'],
    ['Relay', 'relay'],
    ['external', 'external'],
  ])
    save(dir, file + '.json', packet(result, owner));
  const owners = issues.map((i) => i.owner);
  return {
    key: audit.key,
    traceAlias: audit.traceAlias,
    sessionAlias: audit.sessionAlias,
    score: audit.score,
    needsReview:
      failures.some((f) => !f.related.length) ||
      hints.length > 0 ||
      owners.includes('pending') ||
      !audit.embeddedScoreMatches ||
      audit.commentMatches === false,
    unresolvedCriteria: failures.filter((f) => !f.related.length).length,
    hints: hints.length,
    owners: Object.fromEntries(
      ['MC', 'Relay', 'external', 'pending'].map((k) => [k, owners.filter((o) => o === k).length]),
    ),
  };
}
export function run(input, dest) {
  check(input && dest, '请在当前脚本命令后依次提供输入目录和新的输出目录');
  const dirs = collect(input);
  const results = dirs.map((dir, index) => {
    try {
      return decide(loadCase(dir));
    } catch (e) {
      throw new Error('第 ' + (index + 1) + ' 组输入无效。' + e.message);
    }
  });
  const keys = results.map(({ audit: a }) => a.traceAlias + '/' + a.scoreAlias);
  check(new Set(keys).size === keys.length, '批次包含重复的 trace 与评分');
  mkdirSync(dest, { mode: 0o700 });
  const summary = results.map((r, i) => {
    const folder = results.length === 1 ? '.' : 'run-' + (i + 1);
    const path = join(dest, folder);
    if (folder !== '.') mkdirSync(path, { mode: 0o700 });
    return { folder, ...output(path, r) };
  });
  save(dest, 'index.json', summary);
  return summary;
}
export function cli() {
  try {
    const results = run(...process.argv.slice(2));
    console.log('已完成 ' + results.length + ' 组复核。请查看 index.json 与各组 triage.md。');
  } catch (e) {
    console.error(e.code === 'EEXIST' ? '输出目录已存在，请换新目录。' : e.message);
    process.exitCode = 2;
  }
}
