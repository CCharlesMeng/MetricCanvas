import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}
const alias = (id) => hash(id).slice(0, 20);
export function present(x) {
  return typeof x === 'string' && x.trim().length > 0;
}
export function check(ok, message) {
  if (!ok) {
    throw new Error(message);
  }
}
function bytes(path) {
  const stat = lstatSync(path);
  check(stat.isFile() && stat.size <= 64000000, '需要不超过 64 MB 的普通文件');
  return readFileSync(path);
}
function read(path) {
  const input = bytes(path);
  try {
    return JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(input));
  } catch {
    throw new Error('需要 UTF-8 JSON 原始导出，无法解析文件');
  }
}

function match(g, t, scoreId) {
  check(
    present(t.trace_id) && present(t.session_id) && g.trace_id === t.trace_id,
    'trace 或 session 关联失败',
  );
  check(Array.isArray(t.observations) && Array.isArray(g.scores), '缺少 observations 或 scores');
  const matches = g.scores.filter((s) => !scoreId || s.id === scoreId);
  check(matches.length === 1, '多条评分需在 selection.json 指定唯一的 scoreId');
  const s = matches[0];
  const m = s.metadata;
  check(
    present(s.id) && s.traceId === t.trace_id && m?.target_trace_id === t.trace_id,
    '目标 trace 不一致',
  );
  check(present(g.eval_config_id) && g.eval_config_id === m.job_configuration_id, '评测配置不一致');
  check(Number.isFinite(s.value) && s.value === m.output?.['得分'], '分数缺失或不一致');
  return s;
}
function ratings(m) {
  const details = m.output['判定条件明细'];
  const names = [
    '协议合法',
    '真动态查询',
    '页头规范',
    '指标保真',
    '视觉底色',
    '结构完整与引用自洽',
    '场景专属必检项',
  ];
  check(
    details && Object.keys(details).every((k) => names.includes(k.replace(/分析结果$/, ''))),
    '检查项格式变更，请人工复核',
  );
  return names.map((name) => {
    const verdict = details[name];
    check(['通过', '不通过'].includes(verdict), '缺项或判定值未知');
    return { name, verdict, hasExplanation: present(details[`${name}分析结果`]) };
  });
}
const allowed = new Set([
  'skill_play',
  'mc_read_knowledge',
  'mc_load_golden_example',
  'mc_bind_data',
  'mc_patch_and_verify',
  'mc_inspect_page',
  'unified_dsl_execute',
  'read',
  'get_semantic_info_seg',
  'get_semantic_model_list',
  'save_local_page_metadata',
  'list_page_urls',
  'preview_local_page',
]);
function inspect(o) {
  check(Number.isSafeInteger(o.idx) && o.idx > 0, '无效 observation 序号');
  const output = preview(o.output_preview);
  const input = preview(o.input_preview);
  const tool = allowed.has(o.name) ? o.name : 'other';
  const flags = [
    'HTTP_419',
    'SAVE_FAILED',
    'LIST_URLS_FAILED',
    'DSL_ERROR',
    'PATCH_TARGET_MISSING',
    'PATCH_INVALID',
    'no_rule',
  ].filter((x) => output.includes(x));
  const visibleOk = output.match(/"ok"\s*:\s*(?<ok>true|false)/)?.groups?.ok;
  const row = {
    idx: o.idx,
    tool,
    truncated: `${input}${output}`.includes('...[+'),
    flags,
    visibleOk,
  };
  if (tool === 'mc_bind_data') {
    for (const key of ['total', 'okCount', 'failedCount']) {
      const n = output.match(new RegExp(`"${key}"\\s*:\\s*(?<count>\\d+)`))?.groups?.count;
      if (n) {
        row[key] = Number(n);
      }
    }
  }
  if (tool === 'preview_local_page' && visibleOk === 'true') {
    row.sha256 = output.match(/"sha256"\s*:\s*"(?<hash>[a-f0-9]{64})"/)?.groups?.hash;
    row.bytes = Number(output.match(/"bytes"\s*:\s*(?<bytes>\d+)/)?.groups?.bytes) || undefined;
  }
  return row;
}
function summarize(g, t, s) {
  const { metadata: m } = s;
  const verdicts = ratings(m);
  const tools = t.observations.filter((o) => o.type === 'TOOL');
  const timeline = tools.map(inspect).sort((a, b) => a.idx - b.idx);
  check(new Set(timeline.map((o) => o.idx)).size === timeline.length, '重复的工具序号');
  const audit = {
    traceAlias: alias(t.trace_id),
    sessionAlias: alias(t.session_id),
    scoreAlias: alias(s.id),
    configAlias: alias(g.eval_config_id),
    score: s.value,
    embeddedScoreMatches: t.score?.value === s.value,
    commentMatches: present(s.comment) ? t.score?.comment === s.comment : undefined,
    verdicts,
    observations: t.observations.length,
    tools: tools.length,
    truncatedTools: timeline.filter((o) => o.truncated).length,
    timeline,
  };
  return audit;
}
export function manual(audit) {
  const { timeline, verdicts } = audit;
  const events = verdicts.map(({ name, verdict }) => ({
    graderVersion: 'unknown',
    kind: verdict === '通过' ? 'success' : 'unknown',
    proof: 'hint',
    status: verdict === '通过' ? 'pass' : 'fail',
    expected: `${name}通过`,
    actual: `原评分记录为${verdict}`,
    evidence: `评分代号 ${audit.scoreAlias}，判定条件明细中的${name}，未独立重评`,
  }));
  for (const o of timeline.filter((o) => o.flags.includes('HTTP_419'))) {
    events.push({
      kind: 'dependency-error',
      proof: 'hint',
      expected: `${o.tool} 返回成功`,
      actual: 'HTTP_419',
      evidence: `工具观察 #${o.idx}，仅证实本次调用报错，原因待核`,
    });
  }
  return {
    format: 'dashboard-manual/1',
    source: 'manual',
    batchId: `pair-${audit.traceAlias}-${audit.scoreAlias}`,
    taskId: `trace-${audit.traceAlias}`,
    runId: `run-${audit.traceAlias}`,
    sessionId: `session-${audit.sessionAlias}`,
    status: 'unknown',
    outcome: 'unknown',
    releaseId: 'unknown',
    messages: [],
    events,
    actual: `原评测得分 ${audit.score}，尚未复核产物。工具调用 ${audit.tools} 次`,
  };
}
function preview(value) {
  return typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
}

export function loadCase(dir) {
  check(lstatSync(dir).isDirectory(), '需要普通目录');
  const names = readdirSync(dir);
  const load = (name) => read(join(dir, `${name}.json`));
  const g = load('score');
  const t = load('trace');
  const selected = names.includes('selection.json') ? load('selection').scoreId : undefined;
  const s = match(g, t, selected);
  const audit = summarize(g, t, s);
  if (names.includes('page.json')) {
    const digest = hash(bytes(join(dir, 'page.json')));
    const matched = audit.timeline.filter((o) => o.sha256 === digest);
    check(matched.length, '页面与可见预览摘要不一致或缺摘要');
    audit.matchedPreviewIndices = matched.map((o) => o.idx);
    audit.pageDigest = digest;
  }
  audit.key = hash(JSON.stringify([t, s, audit.pageDigest]));
  const review = names.includes('review.json') ? load('review') : { key: audit.key, checks: [] };
  check(
    review.key === audit.key && Array.isArray(review.checks),
    '复核记录与输入不对应，请根据本次模板复核',
  );
  return { audit, review };
}
