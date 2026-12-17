import { check, hash, present } from './trace.mjs';

// The control must independently reproduce the deviation or restore the expected result.
const probes = {
  'tool-replay': [
    'MC',
    'mc-tools',
    'actual',
    '同包同输入直接调用工具仍复现，排除包装层与在线依赖',
    '修复工具运算或诊断逻辑，检查旧调用方与失败路径',
    '同输入得到正确结果，错误输入仍拒绝',
  ],
  'content-read': [
    'MC',
    'mc-content',
    'actual',
    '受支持的资源键在同一安装包直接读取仍缺失或错误',
    '修复知识真源、示例或索引，重新生成安装包',
    '目录、按键读取和自然语言选型均命中正确资源',
  ],
  'runtime-replay': [
    'MC',
    'engine',
    'actual',
    '冻结正确页面和查询结果，在独立统一运行时也显示错误',
    '从生效绑定追到组件和统一运行时，在共用实现修复',
    '同一数据在原交互、宽窄屏和嵌入态均符合预期',
  ],
  'grader-replay': [
    'MC',
    'grader',
    'actual',
    '已确认属于 MC 的评分器对同一已核准产物重复误判',
    '补等价正确样本与最小反例，修复评分规则并保留历史判定',
    '正确样本通过，反例失败，缺证据保持未测',
  ],
  'context-transfer': [
    'Relay',
    'framework',
    'expected',
    '核对同轮注入前后差异，绕开包装层恢复原条件',
    '检查版本路由、注入、截断、工具可见性与参数转换',
    '重复原轮后条件完整，重试及会话恢复一致',
  ],
  'skill-ab': [
    'Relay',
    'business-skill',
    'expected',
    '相同输入与工具下只修订业务指引即恢复正确结果',
    '修改业务路由、澄清或降级指引，保持其余变量冻结',
    '原错误消失，正常及澄清对照保持正确',
  ],
  'state-replay': [
    'Relay',
    'state',
    'expected',
    '同一合法修订在受控状态对照中成功，定位到会话或保存交接',
    '核对修订、权限、回执及恢复顺序，区分预览与保存',
    '原路径和中断恢复均能读回同一修订',
  ],
  'dependency-check': [
    'external',
    'dependency',
    'actual',
    '相同身份与时点直接访问获准的依赖对照同样失败',
    '核对网关及依赖状态，在获准环境恢复后重试',
    '原操作和独立对照均成功，另验业务结果',
  ],
};
const needs = {
  协议合法: '核对评测时页面、协议版本与实际校验输出',
  真动态查询: '核对筛选定义、绑定、包装前后参数与实际请求',
  指标保真: '逐卡核对字段、指标、口径和同条件结果',
  结构完整与引用自洽: '沿入参、页头、数据源和视图检查引用',
  场景专属必检项: '拆分各项要求，按页签和业务键分别复验',
  视觉底色: '核对原主题、页面配置及实际渲染截图',
  页头规范: '检查页头组件及生效配置',
};
const cleanId = (x) => present(x) && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(x);
const known = (x) =>
  present(x) && !/^(?:unknown|null|none|n\/a|待核|未知|未测|待补)$/i.test(x.trim());
function summary(value) {
  if (value === undefined) {
    return '';
  }
  check(typeof value === 'string' && value.length <= 300, '摘要必须是 300 字以内的文本');
  check(
    !/[\r\n\x00]|https?:|[\w.-]+@|\b1[3-9]\d{9}\b|bearer\s|(?:token|cookie|secret|password|api[_-]?key)\s*[:=]/i.test(
      value.normalize('NFKC'),
    ),
    '请先脱敏复核摘要',
  );
  return value.trim();
}
function facts(row) {
  const { issue, probe, criterion, idx, refs = [], version } = row;
  check(idx === undefined || Number.isSafeInteger(idx), '观察序号需为整数');
  check(
    cleanId(issue) && cleanId(probe) && Object.hasOwn(probes, probe),
    '问题代号或验证方式不受支持',
  );
  check(
    (present(criterion) && Object.hasOwn(needs, criterion)) || criterion === '独立观察',
    '检查项无效',
  );
  check(Array.isArray(refs) && refs.every(cleanId), '仅使用证据代号');
  check(version === undefined || cleanId(version), '版本请使用代号');
  return {
    issue,
    criterion,
    probe,
    idx,
    version,
    refs: [...new Set(refs)],
    expected: summary(row.expected),
    actual: summary(row.actual),
    control: summary(row.control),
  };
}
function compatible(probe, tool) {
  if (probe === 'tool-replay') {
    return tool.startsWith('mc_');
  }
  if (probe === 'content-read') {
    return ['mc_load_golden_example', 'mc_read_knowledge'].includes(tool);
  }
  return true;
}
function gaps(r, audit, compare) {
  const missing = [];
  if (!known(r.version)) {
    missing.push('实际复验版本');
  }
  const observation = audit.timeline.find((o) => o.idx === r.idx);
  if (!observation) {
    missing.push('有效工具序号');
  }
  if (observation && !compatible(r.probe, observation.tool)) {
    missing.push('与验证方式对应的工具记录');
  }
  if (r.refs.filter(known).length < 2) {
    missing.push('至少两份独立依据的代号');
  }
  if (!known(r.expected) || !known(r.actual) || r.actual === r.expected) {
    missing.push('可区分的预期和实际');
  }
  if (!known(r.control) || r.control !== r[compare]) {
    missing.push('符合该验证方式的独立对照');
  }
  return missing;
}
function assess(row, audit) {
  const f = facts(row);
  const [owner, asset, compare, experiment, action, acceptance] = probes[f.probe];
  const missing = gaps(f, audit, compare);
  if (missing.length) {
    return { ...f, owner: 'pending', missing, experiment };
  }
  const id = hash(JSON.stringify([audit.traceAlias, audit.scoreAlias, f.issue, asset])).slice(
    0,
    20,
  );
  return {
    ...f,
    id,
    owner,
    asset,
    experiment,
    action,
    acceptance,
  };
}
function observations(audit) {
  const hints = [];
  for (const row of audit.timeline) {
    if (row.flags.includes('HTTP_419')) {
      hints.push({
        idx: row.idx,
        tool: row.tool,
        request: 'HTTP_419，核查同权限独立请求和网关回执，不能推断限流或责任',
      });
    }
    if (row.failedCount > 0) {
      hints.push({
        idx: row.idx,
        tool: row.tool,
        request: '绑定失败，取逐项诊断和送入工具的实际参数',
      });
    }
    if (row.flags.includes('no_rule')) {
      hints.push({
        idx: row.idx,
        tool: row.tool,
        request: '读取被拒，核实该资源是否必要且已获授权',
      });
    }
  }
  return hints;
}
function nextChecks(audit, failures) {
  const tasks = [];
  const suggest = (side, when, request) => {
    const indices = audit.timeline.filter(when).map((o) => o.idx);
    if (indices.length) {
      tasks.push({ side, indices, request });
    }
  };
  suggest(
    'Relay',
    (o) => o.flags.includes('HTTP_419'),
    '复核同权限请求、会话身份与网关回执，分别确认查数和保存。预览成功不能替代保存。',
  );
  suggest(
    'Relay',
    (o) => o.flags.includes('no_rule'),
    '对照业务指引与可见资源，确认被拒的读取是否必要、后续是否恢复。',
  );
  if (failures.some((f) => !f.related.length)) {
    suggest(
      'Relay',
      (o) => ['mc_bind_data', 'mc_patch_and_verify'].includes(o.tool),
      '按原轮核对有效要求、注入、重试及参数变化，查明条件在哪次调用前消失。',
    );
    suggest(
      'MC',
      (o) => ['mc_bind_data', 'mc_patch_and_verify'].includes(o.tool),
      '拿同版包和完整合法入参离线重放，对比工具输入输出与最终字段，分开处理依赖报错。',
    );
    suggest(
      'MC',
      (o) => o.tool === 'preview_local_page' && o.sha256,
      '先核对预览摘要与评分修订，再复核静态引用和同条件显示。',
    );
  }
  return tasks;
}
export function decide({ audit, review }) {
  const seen = new Set();
  const issues = review.checks.map((row) => {
    const item = assess(row, audit);
    const key = item.issue;
    check(!seen.has(key), '问题代号重复，请合并证据或给独立原因分别编号');
    seen.add(key);
    return item;
  });
  const failures = audit.verdicts
    .filter((v) => v.verdict === '不通过')
    .map((v) => ({
      criterion: v.name,
      request: needs[v.name],
      related: issues.filter((i) => i.criterion === v.name && i.id).map((i) => i.id),
    }));
  return {
    audit,
    issues,
    failures,
    hints: observations(audit),
    investigations: nextChecks(audit, failures),
  };
}
