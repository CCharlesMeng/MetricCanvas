/**
 * `@metriccanvas/page/internal` — 仓内自用的完整内部契约面，聚合渲染/取数期（`./internal-runtime`）与创作期（`./internal-authoring`）两域。
 * 对外集成应用只消费 `@metriccanvas/page`（见 `./index.ts`），`@metriccanvas/engine` 与
 * `@metriccanvas/embed` 的公开入口禁止导入或重导出本入口。
 */

export * from './internal-authoring';
export * from './internal-runtime';
