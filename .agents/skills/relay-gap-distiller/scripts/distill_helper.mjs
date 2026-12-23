#!/usr/bin/env node
/**
 * Zero-dependency Node 22+ helper for relay-gap-distiller skill.
 * Subcommands:
 *   scan <input-dir> [--out <manifest.json>]
 *   inspect <file-path> [--max-chars 12000]
 *   validate <cards-dir>
 *   aggregate <cards-dir> --out <out-dir> [--top-per-pattern 3]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';

const ENUMS = {
  profile: new Set(['dashboard', 'report', 'unknown']),
  mode: new Set(['create', 'edit', 'query_analysis', 'multi_turn', 'unknown']),
  engineCeiling: new Set(['supported', 'awkward_workaround', 'unsupported', 'unknown']),
  knowledgeTrace: new Set([
    'not_consulted',
    'wrong_or_partial_read',
    'read_but_ignored',
    'missing_or_truncated',
    'unknown',
  ]),
  failureMechanism: new Set([
    'unknown_capability',
    'misread_rule',
    'rule_conflict',
    'misled_by_tool_error',
    'guessed_without_check',
    'lost_context',
    'workaround_fallback',
    'unknown',
  ]),
  toolGuardrail: new Set([
    'false_pass',
    'unhelpful_error_loop',
    'tool_corrupted_or_dropped',
    'tool_not_called',
    'tool_worked_as_expected',
    'unknown',
  ]),
  primaryLayer: new Set([
    'engine_protocol',
    'skill_content',
    'four_pack_routing',
    'four_pack_tools',
    'relay_orchestration',
    'model_or_noise',
    'insufficient_evidence',
  ]),
  secondaryLayer: new Set([
    'engine_protocol',
    'skill_content',
    'four_pack_routing',
    'four_pack_tools',
    'relay_orchestration',
    'model_or_noise',
    'insufficient_evidence',
    'none',
  ]),
  failureTag: new Set([
    'discovery_miss',
    'missed_clarification',
    'over_clarification',
    'dqe_semantic_drift',
    'number_hallucination',
    'component_mismatch',
    'schema_or_assembly_error',
    'edit_scope_leak',
    'context_drift',
    'tool_loop_or_budget',
    'render_or_reopen_defect',
    'security_boundary_breach',
    'other',
  ]),
  redlineRisk: new Set(['none', 'wrong_number', 'edit_out_of_bounds', 'auth_or_leak']),
  confidence: new Set(['high', 'medium', 'low']),
};

const LAYER_LABELS = {
  engine_protocol: '引擎与协议能力 (engine_protocol)',
  skill_content: 'Skill / 知识内容 (skill_content)',
  four_pack_routing: '四件套知识路由与信息架构 (four_pack_routing)',
  four_pack_tools: '四件套工具链与校验闭环 (four_pack_tools)',
  relay_orchestration: 'Relay 宿主编排与上下文 (relay_orchestration)',
  model_or_noise: '基座随机性 / 外部噪声 (model_or_noise)',
  insufficient_evidence: '证据不足待补证 (insufficient_evidence)',
};

const LARGE_KEYS_TO_FOLD = new Set([
  'rows',
  'previewJson',
  'previewRows',
  'data',
  'records',
  'series',
  'sections',
  'components',
  'dataSources',
  'document',
  'page',
  'pageJson',
  'rawDocument',
]);

function readFlag(args, flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

function walkFiles(dir, rootDir = dir, results = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === '_distilled' || entry.name === 'node_modules') {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, rootDir, results);
    } else if (entry.isFile()) {
      const ext = extname(entry.name).toLowerCase();
      if (ext === '.md' || ext === '.json' || ext === '.txt' || ext === '.jsonl') {
        const st = statSync(full);
        results.push({
          relPath: relative(rootDir, full).replaceAll('\\', '/'),
          absPath: full,
          ext,
          bytes: st.size,
        });
      }
    }
  }
  return results;
}

function sanitizeCaseId(raw) {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'case'
  );
}

function groupFilesToCases(files) {
  const groups = new Map();
  for (const f of files) {
    const dirPart = dirname(f.relPath);
    const stem = basename(f.relPath, f.ext);
    const normalizedStem = stem.replace(
      /[._-](trace|log|result|expected|actual|gap|page|doc|output|input|raw)$/i,
      '',
    );
    const key = dirPart === '.' ? normalizedStem : `${dirPart}/${normalizedStem}`;
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(f);
  }
  const cases = [];
  const usedIds = new Set();
  for (const [key, groupFiles] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    let caseId = sanitizeCaseId(key.replaceAll('/', '__'));
    let n = 2;
    while (usedIds.has(caseId)) {
      caseId = `${sanitizeCaseId(key.replaceAll('/', '__'))}-${n++}`;
    }
    usedIds.add(caseId);
    const totalBytes = groupFiles.reduce((s, f) => s + f.bytes, 0);
    cases.push({
      caseId,
      groupKey: key,
      totalBytes,
      needsInspect: groupFiles.some((f) => f.ext === '.json' && f.bytes > 30_000),
      files: groupFiles
        .sort((a, b) => a.relPath.localeCompare(b.relPath))
        .map((f) => ({ relPath: f.relPath, ext: f.ext, bytes: f.bytes })),
    });
  }
  return cases;
}

function cmdScan(args) {
  const inputDir = args[0];
  if (!inputDir || !existsSync(inputDir)) {
    console.error('Usage: distill_helper.mjs scan <input-dir> [--out <manifest.json>]');
    process.exit(1);
  }
  const root = resolve(inputDir);
  const files = walkFiles(root);
  const cases = groupFilesToCases(files);
  const manifest = {
    inputDir: root,
    scannedAt: new Date().toISOString(),
    totalFiles: files.length,
    totalBytes: files.reduce((s, f) => s + f.bytes, 0),
    totalCases: cases.length,
    largeJsonCases: cases.filter((c) => c.needsInspect).length,
    cases,
  };
  const outPath = readFlag(args, '--out');
  if (outPath) {
    mkdirSync(dirname(resolve(outPath)), { recursive: true });
    writeFileSync(resolve(outPath), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  }
  console.log(
    JSON.stringify(
      {
        inputDir: manifest.inputDir,
        totalFiles: manifest.totalFiles,
        totalKB: Number((manifest.totalBytes / 1024).toFixed(1)),
        totalCases: manifest.totalCases,
        largeJsonCases: manifest.largeJsonCases,
        outPath: outPath ? resolve(outPath) : null,
        sampleCases: cases.slice(0, 10).map((c) => ({
          caseId: c.caseId,
          files: c.files.map((f) => f.relPath),
          kb: Number((c.totalBytes / 1024).toFixed(1)),
          needsInspect: c.needsInspect,
        })),
      },
      null,
      2,
    ),
  );
}

function pruneArray(val, depth, keyName) {
  if (LARGE_KEYS_TO_FOLD.has(keyName) && val.length > 3) {
    return [
      ...val.slice(0, 2).map((item) => pruneValue(item, depth + 1)),
      `... [${val.length - 2} more items folded in "${keyName}"]`,
    ];
  }
  if (val.length > 15) {
    return [
      ...val.slice(0, 10).map((item) => pruneValue(item, depth + 1)),
      `... [${val.length - 10} more items folded]`,
    ];
  }
  return val.map((item) => pruneValue(item, depth + 1));
}

function pruneObject(val, depth, keyName) {
  const keys = Object.keys(val);
  if (LARGE_KEYS_TO_FOLD.has(keyName)) {
    const approxChars = JSON.stringify(val).length;
    if (approxChars > 1500) {
      return {
        _folded: keyName,
        _keys: keys.slice(0, 20),
        _approxChars: approxChars,
        ...(typeof val.version === 'string' ? { version: val.version } : {}),
        ...(typeof val.layout === 'string' ? { layout: val.layout } : {}),
        ...(typeof val.title === 'string' ? { title: val.title } : {}),
      };
    }
  }
  const out = {};
  for (const k of keys.slice(0, 40)) {
    out[k] = pruneValue(val[k], depth + 1, k);
  }
  if (keys.length > 40) {
    out._moreKeys = keys.length - 40;
  }
  return out;
}

function pruneValue(val, depth = 0, keyName = '') {
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') {
    return val.length > 600 ? `${val.slice(0, 500)} ... [truncated ${val.length} chars]` : val;
  }
  if (typeof val !== 'object') return val;
  if (depth >= 5) {
    return Array.isArray(val)
      ? `[Array(${val.length})]`
      : `[Object(${Object.keys(val).length} keys)]`;
  }
  return Array.isArray(val) ? pruneArray(val, depth, keyName) : pruneObject(val, depth, keyName);
}

function cmdInspect(args) {
  const filePath = args[0];
  if (!filePath || !existsSync(filePath)) {
    console.error('Usage: distill_helper.mjs inspect <file-path> [--max-chars 12000]');
    process.exit(1);
  }
  const maxChars = Number.parseInt(readFlag(args, '--max-chars') ?? '12000', 10);
  const raw = readFileSync(resolve(filePath), 'utf8');
  const ext = extname(filePath).toLowerCase();
  let output;
  if (ext === '.json') {
    try {
      const parsed = JSON.parse(raw);
      output = JSON.stringify(pruneValue(parsed, 0), null, 2);
    } catch {
      output = raw;
    }
  } else {
    output = raw;
  }
  if (output.length > maxChars) {
    const head = Math.floor(maxChars * 0.65);
    const tail = Math.floor(maxChars * 0.3);
    output = `${output.slice(0, head)}\n\n... [middle ${output.length - head - tail} chars omitted] ...\n\n${output.slice(-tail)}`;
  }
  console.log(output);
}

function validateCard(card, fileName) {
  const errors = [];
  const reqStr = (obj, path, maxLen) => {
    const val = obj?.[path];
    if (typeof val !== 'string' || !val.trim()) {
      errors.push(`${path}: required non-empty string`);
    } else if (maxLen && val.length > maxLen) {
      errors.push(`${path}: too long (${val.length} > ${maxLen} chars)`);
    }
  };
  const reqEnum = (val, path, set) => {
    if (typeof val !== 'string' || !set.has(val)) {
      errors.push(`${path}: invalid enum "${val}"`);
    }
  };

  reqStr(card, 'caseId', 100);
  if (!Array.isArray(card.sourceFiles) || card.sourceFiles.length === 0) {
    errors.push('sourceFiles: required non-empty array');
  }
  reqStr(card, 'packVersion', 100);

  reqEnum(card.q1_scenario?.profile, 'q1_scenario.profile', ENUMS.profile);
  reqEnum(card.q1_scenario?.mode, 'q1_scenario.mode', ENUMS.mode);
  reqStr(card.q1_scenario, 'businessGoal', 120);

  reqStr(card.q2_firstGap, 'expected', 220);
  reqStr(card.q2_firstGap, 'actual', 220);
  reqStr(card.q2_firstGap, 'gapSummary', 160);
  reqStr(card.q2_firstGap, 'patternSlug', 80);
  if (
    typeof card.q2_firstGap?.patternSlug === 'string' &&
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(card.q2_firstGap.patternSlug)
  ) {
    errors.push(
      `q2_firstGap.patternSlug: must be kebab-case ASCII ("${card.q2_firstGap.patternSlug}")`,
    );
  }

  reqEnum(card.q3_engineCeiling?.verdict, 'q3_engineCeiling.verdict', ENUMS.engineCeiling);
  reqStr(card.q3_engineCeiling, 'note', 180);

  reqEnum(card.q4_knowledgeTrace?.verdict, 'q4_knowledgeTrace.verdict', ENUMS.knowledgeTrace);
  if (!Array.isArray(card.q4_knowledgeTrace?.touchedDocs)) {
    errors.push('q4_knowledgeTrace.touchedDocs: must be array');
  }

  reqStr(card.q5_thinkingPivot, 'quoteOrLogic', 400);
  reqEnum(
    card.q5_thinkingPivot?.failureMechanism,
    'q5_thinkingPivot.failureMechanism',
    ENUMS.failureMechanism,
  );

  reqEnum(card.q6_toolAndGuardrail?.verdict, 'q6_toolAndGuardrail.verdict', ENUMS.toolGuardrail);
  reqStr(card.q6_toolAndGuardrail, 'details', 240);

  reqEnum(
    card.q7_attributionAndRisk?.primaryLayer,
    'q7_attributionAndRisk.primaryLayer',
    ENUMS.primaryLayer,
  );
  reqEnum(
    card.q7_attributionAndRisk?.secondaryLayer,
    'q7_attributionAndRisk.secondaryLayer',
    ENUMS.secondaryLayer,
  );
  reqEnum(
    card.q7_attributionAndRisk?.failureTag,
    'q7_attributionAndRisk.failureTag',
    ENUMS.failureTag,
  );
  reqEnum(
    card.q7_attributionAndRisk?.redlineRisk,
    'q7_attributionAndRisk.redlineRisk',
    ENUMS.redlineRisk,
  );
  reqEnum(
    card.q7_attributionAndRisk?.confidence,
    'q7_attributionAndRisk.confidence',
    ENUMS.confidence,
  );
  if (
    card.q7_attributionAndRisk?.confidence !== 'high' &&
    !card.q7_attributionAndRisk?.missingProof?.trim()
  ) {
    errors.push('q7_attributionAndRisk.missingProof: required when confidence is not high');
  }

  const serialized = JSON.stringify(card);
  if (serialized.length > 4000) {
    errors.push(`card total size too large (${serialized.length} chars > 4000); remove raw dumps`);
  }
  return errors.map((e) => `[${fileName}] ${e}`);
}

function loadCards(cardsDir) {
  const root = resolve(cardsDir);
  if (!existsSync(root)) {
    console.error(`Cards directory not found: ${root}`);
    process.exit(1);
  }
  const files = readdirSync(root)
    .filter((f) => f.endsWith('.card.json') || f.endsWith('.json'))
    .sort();
  const cards = [];
  const parseErrors = [];
  for (const f of files) {
    const full = join(root, f);
    try {
      const obj = JSON.parse(readFileSync(full, 'utf8'));
      cards.push({ file: f, card: obj });
    } catch (err) {
      parseErrors.push(`[${f}] Invalid JSON: ${err.message}`);
    }
  }
  return { cards, parseErrors };
}

function cmdValidate(args) {
  const cardsDir = args[0];
  if (!cardsDir) {
    console.error('Usage: distill_helper.mjs validate <cards-dir>');
    process.exit(1);
  }
  const { cards, parseErrors } = loadCards(cardsDir);
  const errors = [...parseErrors];
  for (const { file, card } of cards) {
    errors.push(...validateCard(card, file));
  }
  if (errors.length > 0) {
    console.error(`Validation failed (${errors.length} issues across ${cards.length} cards):`);
    for (const e of errors) console.error(` - ${e}`);
    process.exit(1);
  }
  console.log(`OK: ${cards.length} cards validated with 0 errors.`);
}

function cardEvidenceScore(card) {
  let score = 0;
  if (card.q7_attributionAndRisk.confidence === 'high') score += 30;
  else if (card.q7_attributionAndRisk.confidence === 'medium') score += 15;
  if (card.q7_attributionAndRisk.redlineRisk !== 'none') score += 20;
  if (card.q5_thinkingPivot.quoteOrLogic.toLowerCase() !== 'unknown') score += 15;
  if (card.q4_knowledgeTrace.verdict !== 'unknown') score += 10;
  if (card.q6_toolAndGuardrail.verdict !== 'unknown') score += 10;
  if (card.q3_engineCeiling.verdict !== 'unknown') score += 5;
  return score;
}

function formatCardMarkdown(card) {
  const q1 = card.q1_scenario;
  const q2 = card.q2_firstGap;
  const q3 = card.q3_engineCeiling;
  const q4 = card.q4_knowledgeTrace;
  const q5 = card.q5_thinkingPivot;
  const q6 = card.q6_toolAndGuardrail;
  const q7 = card.q7_attributionAndRisk;
  return [
    `### \`${card.caseId}\` — ${q2.gapSummary}`,
    `- **来源与版本**：\`${card.sourceFiles.join(', ')}\` | pack: \`${card.packVersion}\` | 形态: \`${q1.profile}/${q1.mode}\``,
    `- **业务目标**：${q1.businessGoal}`,
    `- **预期 vs 实际**：预期「${q2.expected}」；实际「${q2.actual}」`,
    `- **引擎上限**：\`${q3.verdict}\` — ${q3.note}`,
    `- **知识轨迹**：\`${q4.verdict}\`（读过：${q4.touchedDocs.length ? q4.touchedDocs.map((d) => `\`${d}\``).join(', ') : '无记录'}）`,
    `- **思考转折**：[\`${q5.failureMechanism}\`] ${q5.quoteOrLogic}`,
    `- **工具与校验**：\`${q6.verdict}\` — ${q6.details}`,
    `- **归因与风险**：主因 \`${q7.primaryLayer}\`${q7.secondaryLayer !== 'none' ? ` / 次因 \`${q7.secondaryLayer}\`` : ''} | 标签 \`${q7.failureTag}\` | 红线 \`${q7.redlineRisk}\` | 置信度 \`${q7.confidence}\`${q7.missingProof ? `（缺证：${q7.missingProof}）` : ''}`,
    '',
  ].join('\n');
}

function countBy(items, selectKey) {
  const counts = new Map();
  for (const item of items) {
    const key = selectKey(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function groupCardClusters(all) {
  const clusters = new Map();
  for (const c of all) {
    const key = `${c.q7_attributionAndRisk.primaryLayer}::${c.q2_firstGap.patternSlug}`;
    if (!clusters.has(key)) {
      clusters.set(key, {
        primaryLayer: c.q7_attributionAndRisk.primaryLayer,
        patternSlug: c.q2_firstGap.patternSlug,
        cards: [],
      });
    }
    clusters.get(key).cards.push(c);
  }
  return [...clusters.values()].sort((a, b) => b.cards.length - a.cards.length);
}

function buildSummaryLines({ total, byLayer, byTag, sortedClusters, redlines, lowConf }) {
  const pct = (n) => `${((n / total) * 100).toFixed(1)}%`;
  const lines = [
    '# Relay 存量 Gap 全局归因矩阵',
    '',
    `- **样本总数**：${total} 条诊断卡（聚类为 ${sortedClusters.length} 个问题模式）`,
    `- **红线风险**：${redlines.length} 条（错数 / 编辑越界 / 权限泄露）`,
    `- **非高置信度（需补证）**：${lowConf.length} 条（${pct(lowConf.length)}）`,
    `- **生成时间**：${new Date().toISOString()}`,
    '',
    '## 一、主归因层分布（引擎 vs Skill vs 四件套 vs Relay）',
    '',
    '| 归因层 | 数量 | 占比 |',
    '| :--- | ---: | ---: |',
    ...[...byLayer.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `| ${LAYER_LABELS[k] ?? k} | ${n} | ${pct(n)} |`),
    '',
    '## 二、高频问题模式聚类（按出现频次排序）',
    '',
    '| 排名 | 模式 (`patternSlug`) | 主归因层 | 频次 | 占比 | 代表性 Gap | 含红线 |',
    '| ---: | :--- | :--- | ---: | ---: | :--- | :---: |',
    ...sortedClusters.map((cl, idx) => {
      const hasRed = cl.cards.some((c) => c.q7_attributionAndRisk.redlineRisk !== 'none');
      const rep = [...cl.cards].sort((a, b) => cardEvidenceScore(b) - cardEvidenceScore(a))[0];
      return `| ${idx + 1} | \`${cl.patternSlug}\` | \`${cl.primaryLayer}\` | ${cl.cards.length} | ${pct(cl.cards.length)} | ${rep.q2_firstGap.gapSummary.replaceAll('|', '\\|')} | ${hasRed ? 'YES' : '-'} |`;
    }),
    '',
    '## 三、标准 Failure Taxonomy 分布',
    '',
    '| Failure Tag | 数量 | 占比 |',
    '| :--- | ---: | ---: |',
    ...[...byTag.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `| \`${k}\` | ${n} | ${pct(n)} |`),
    '',
  ];
  if (redlines.length > 0) {
    lines.push(
      '## 四、红线风险清单（优先止血）',
      '',
      '| Case ID | 红线类型 | 主归因层 | Gap 摘要 |',
      '| :--- | :--- | :--- | :--- |',
      ...redlines.map(
        (c) =>
          `| \`${c.caseId}\` | \`${c.q7_attributionAndRisk.redlineRisk}\` | \`${c.q7_attributionAndRisk.primaryLayer}\` | ${c.q2_firstGap.gapSummary.replaceAll('|', '\\|')} |`,
      ),
      '',
    );
  }
  if (lowConf.length > 0) {
    lines.push(
      '## 五、证据缺口 Top 清单',
      '',
      ...lowConf
        .slice(0, 15)
        .map(
          (c) =>
            `- \`${c.caseId}\` (\`${c.q7_attributionAndRisk.confidence}\`): ${c.q7_attributionAndRisk.missingProof}`,
        ),
      '',
    );
  }
  return lines;
}

function buildBundleOutput({ total, topN, redlines, sortedClusters }) {
  const includedIds = new Set();
  const bundleLines = [
    '# Relay 存量 Gap 精选诊断包（供深度架构定位）',
    '',
    `> 从 ${total} 条存量诊断卡中按模式自动精选：每模式最多取证据最完整的 Top ${topN} 张卡，并附全量红线风险卡。`,
    '',
  ];
  if (redlines.length > 0) {
    bundleLines.push('## 红线风险全量卡', '');
    for (const c of redlines) {
      includedIds.add(c.caseId);
      bundleLines.push(formatCardMarkdown(c));
    }
  }
  bundleLines.push('## 按高频模式精选典型卡', '');
  for (const cl of sortedClusters) {
    const ranked = [...cl.cards].sort((a, b) => cardEvidenceScore(b) - cardEvidenceScore(a));
    const picks = ranked.filter((c) => !includedIds.has(c.caseId)).slice(0, topN);
    if (picks.length === 0) continue;
    bundleLines.push(
      `## 模式：\`${cl.patternSlug}\`（主因 \`${cl.primaryLayer}\`，共 ${cl.cards.length} 条，展示 ${picks.length} 条）`,
      '',
    );
    for (const c of picks) {
      includedIds.add(c.caseId);
      bundleLines.push(formatCardMarkdown(c));
    }
  }
  return { bundleLines, includedIds };
}

function loadValidatedCards(cardsDir) {
  const { cards, parseErrors } = loadCards(cardsDir);
  const errors = [...parseErrors];
  for (const { file, card } of cards) errors.push(...validateCard(card, file));
  if (errors.length > 0) {
    console.error(`Refusing to aggregate: ${errors.length} validation errors found. Run validate first.`);
    for (const e of errors.slice(0, 15)) console.error(` - ${e}`);
    process.exit(1);
  }
  if (cards.length === 0) {
    console.error('No cards found to aggregate.');
    process.exit(1);
  }
  return cards.map((c) => c.card);
}

function cmdAggregate(args) {
  const cardsDir = args[0];
  const outDir = readFlag(args, '--out');
  const topN = Number.parseInt(readFlag(args, '--top-per-pattern') ?? '3', 10);
  if (!cardsDir || !outDir) {
    console.error('Usage: distill_helper.mjs aggregate <cards-dir> --out <out-dir> [--top-per-pattern 3]');
    process.exit(1);
  }
  const all = loadValidatedCards(cardsDir);
  const total = all.length;
  const byLayer = countBy(all, (c) => c.q7_attributionAndRisk.primaryLayer);
  const byTag = countBy(all, (c) => c.q7_attributionAndRisk.failureTag);
  const sortedClusters = groupCardClusters(all);
  const redlines = all.filter((c) => c.q7_attributionAndRisk.redlineRisk !== 'none');
  const lowConf = all.filter((c) => c.q7_attributionAndRisk.confidence !== 'high');

  const summaryLines = buildSummaryLines({ total, byLayer, byTag, sortedClusters, redlines, lowConf });
  const { bundleLines, includedIds } = buildBundleOutput({ total, topN, redlines, sortedClusters });

  const resolvedOut = resolve(outDir);
  mkdirSync(resolvedOut, { recursive: true });
  const summaryPath = join(resolvedOut, 'summary-matrix.md');
  const bundlePath = join(resolvedOut, 'handoff-bundle.md');
  writeFileSync(summaryPath, `${summaryLines.join('\n')}\n`, 'utf8');
  writeFileSync(bundlePath, `${bundleLines.join('\n')}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        totalCards: total,
        totalPatterns: sortedClusters.length,
        redlines: redlines.length,
        includedInBundle: includedIds.size,
        summaryPath,
        bundlePath,
      },
      null,
      2,
    ),
  );
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'scan') cmdScan(rest);
else if (cmd === 'inspect') cmdInspect(rest);
else if (cmd === 'validate') cmdValidate(rest);
else if (cmd === 'aggregate') cmdAggregate(rest);
else {
  console.error('Usage: distill_helper.mjs <scan|inspect|validate|aggregate> ...');
  process.exit(1);
}
