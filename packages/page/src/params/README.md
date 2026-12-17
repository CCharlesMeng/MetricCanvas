# 页面参数与文本取值（`packages/page/src/params`）

管理页面参数的声明类型、原位查询参数绑定、文本取值引用解析、模板参数提取回填以及运行态参数初始化。

| 修改目标 | 权威入口 | 关键不变量 |
| --- | --- | --- |
| 参数声明与类型校验 | `page-param.ts`、`page-param-types.ts`、`param-bindings.ts` | 参数为打开时确定的不可变输入，不与可变筛选状态混用。 |
| 运行态参数实例化与筛选初值回填 | `resolve-page-params.ts`、`initialize-page-params.ts` | 只在深拷贝副本上写入查询目标与筛选初值，原页面模板文档保持不变。 |
| 原位参数引用与对象查询参数 | `inline-query-params.ts`、`object-query-params.ts`、`query-param-references.ts`、`migrate-param-bindings.ts` | 缺失必填参数时失败关闭，不做隐式默认值兜底。 |
| 文本取值整值引用与格式解析 | `text-value.ts` | 文本取值只做整值引用而非字符串拼接；可选参数缺席时所在属性移除。 |
| 创作期参数提取与应用 | `extract-page-params.ts`、`extract-param-candidates.ts`、`apply-param-candidates.ts`、`parameter-program.ts` | 布局形态判定统一走 `documentLayoutForm(document)`，保留原始文档与 `sourceKey`，回填后须与原查询等价。 |
