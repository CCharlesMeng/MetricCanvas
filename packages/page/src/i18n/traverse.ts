import { escapePointer } from '../json-pointer';
import {
  emitTextValue,
  emitUnit,
  isRecord,
  type LocalizableVisitCallbacks,
  visitActions,
  visitBinding,
  visitChartSeriesAndLegend,
  visitIocHeaderProps,
  visitMetricRows,
  visitReportHeaderProps,
  visitTableColumns,
  visitTableToolbar,
} from './traverse-helpers';

export type {
  LocalizableTextEntry,
  LocalizableTextKind,
  LocalizableUnitEntry,
  LocalizableVisitCallbacks,
} from './traverse-helpers';

type ComponentPropsVisitor = (
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
) => void;

function visitMetricCardProps(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  emitTextValue(props, 'secondaryTitle', {
    overridePath: `${overridePath}.secondaryTitle`,
    jsonPath: `${jsonPath}/secondaryTitle`,
    cb,
  });
  emitTextValue(props, 'definition', {
    overridePath: `${overridePath}.definition`,
    jsonPath: `${jsonPath}/definition`,
    cb,
  });
  visitMetricRows(props.rows, `${overridePath}.rows`, `${jsonPath}/rows`, cb);
  visitMetricRows(
    props.secondaryRows,
    `${overridePath}.secondaryRows`,
    `${jsonPath}/secondaryRows`,
    cb,
  );
  if (isRecord(props.progress)) {
    emitTextValue(props.progress, 'label', {
      overridePath: `${overridePath}.progress.label`,
      jsonPath: `${jsonPath}/progress/label`,
      cb,
    });
  }
  if (isRecord(props.before)) {
    emitTextValue(props.before, 'text', {
      overridePath: `${overridePath}.before.text`,
      jsonPath: `${jsonPath}/before/text`,
      cb,
    });
  }
}

function visitNestedTable(
  table: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  emitTextValue(table, 'title', {
    overridePath: `${overridePath}.title`,
    jsonPath: `${jsonPath}/title`,
    cb,
  });
  if (isRecord(table.rowNumber)) {
    emitTextValue(table.rowNumber, 'title', {
      overridePath: `${overridePath}.rowNumber.title`,
      jsonPath: `${jsonPath}/rowNumber/title`,
      cb,
    });
  }
  visitTableToolbar(table.toolbar, overridePath, `${jsonPath}/toolbar`, cb);
  visitTableColumns(table.columns, overridePath, `${jsonPath}/columns`, cb);
}

function visitTableProps(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  visitTableColumns(props.columns, overridePath, `${jsonPath}/columns`, cb);
  visitTableToolbar(props.toolbar, overridePath, `${jsonPath}/toolbar`, cb);
  if (isRecord(props.rowNumber)) {
    emitTextValue(props.rowNumber, 'title', {
      overridePath: `${overridePath}.rowNumber.title`,
      jsonPath: `${jsonPath}/rowNumber/title`,
      cb,
    });
  }
  if (isRecord(props.expand) && isRecord(props.expand.table)) {
    visitNestedTable(props.expand.table, `${overridePath}.expand`, `${jsonPath}/expand/table`, cb);
  }
  if (isRecord(props.rowExpansion) && isRecord(props.rowExpansion.table)) {
    visitNestedTable(
      props.rowExpansion.table,
      `${overridePath}.rowExpansion`,
      `${jsonPath}/rowExpansion/table`,
      cb,
    );
  }
}

function visitTextProps(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  emitTextValue(props, 'body', {
    overridePath: `${overridePath}.body`,
    jsonPath: `${jsonPath}/body`,
    cb,
    allowHtml: true,
  });
  if (Array.isArray(props.parts)) {
    props.parts.forEach((p: unknown, i): void => {
      if (isRecord(p)) {
        const pid = typeof p.id === 'string' ? p.id : String(i);
        emitTextValue(p, 'text', {
          overridePath: `${overridePath}.part:${pid}`,
          jsonPath: `${jsonPath}/parts/${i}/text`,
          cb,
          allowHtml: true,
        });
      }
    });
  }
  if (Array.isArray(props.links)) {
    props.links.forEach((link: unknown, i): void => {
      if (isRecord(link)) {
        emitTextValue(link, 'label', {
          overridePath: `${overridePath}.link:${i}.label`,
          jsonPath: `${jsonPath}/links/${i}/label`,
          cb,
        });
      }
    });
  }
}

function visitAiSummaryProps(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (typeof props.body === 'string') {
    emitTextValue(props, 'body', {
      overridePath: `${overridePath}.body`,
      jsonPath: `${jsonPath}/body`,
      cb,
      allowHtml: true,
    });
    return;
  }
  if (isRecord(props.body)) {
    emitTextValue(props.body, 'body', {
      overridePath: `${overridePath}.body`,
      jsonPath: `${jsonPath}/body/body`,
      cb,
      allowHtml: true,
    });
  }
}

function visitFilterGroupProps(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (!Array.isArray(props.options)) {
    return;
  }
  props.options.forEach((opt: unknown, i): void => {
    if (isRecord(opt)) {
      emitTextValue(opt, 'label', {
        overridePath: `${overridePath}.option:${String(opt.value ?? i)}`,
        jsonPath: `${jsonPath}/options/${i}/label`,
        cb,
      });
    }
  });
}

function visitKeyValuePanelProps(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (!Array.isArray(props.items)) {
    return;
  }
  props.items.forEach((item: unknown, i): void => {
    if (!isRecord(item)) {
      return;
    }
    emitTextValue(item, 'label', {
      overridePath: `${overridePath}.item:${i}.label`,
      jsonPath: `${jsonPath}/items/${i}/label`,
      cb,
    });
    emitUnit(item, 'unit', `${overridePath}.item:${i}.unit`, `${jsonPath}/items/${i}/unit`, cb);
    visitBinding(item.field, `${overridePath}.item:${i}.field`, `${jsonPath}/items/${i}/field`, cb);
  });
}

function visitCategoryBreakdownProps(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (!Array.isArray(props.columns)) {
    return;
  }
  props.columns.forEach((col: unknown, i): void => {
    if (!isRecord(col)) {
      return;
    }
    emitTextValue(col, 'label', {
      overridePath: `${overridePath}.column:${i}.label`,
      jsonPath: `${jsonPath}/columns/${i}/label`,
      cb,
    });
    visitBinding(
      col.field,
      `${overridePath}.column:${i}.field`,
      `${jsonPath}/columns/${i}/field`,
      cb,
    );
  });
}

function visitTabContainerProps(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (!Array.isArray(props.tabs)) {
    return;
  }
  props.tabs.forEach((tab: unknown, i): void => {
    if (!isRecord(tab)) {
      return;
    }
    const tid = typeof tab.id === 'string' ? tab.id : String(i);
    emitTextValue(tab, 'label', {
      overridePath: `${overridePath}.tab:${tid}.label`,
      jsonPath: `${jsonPath}/tabs/${i}/label`,
      cb,
    });
    if (isRecord(tab.component)) {
      visitComponent(
        tab.component,
        `${overridePath}.tab:${tid}`,
        `${jsonPath}/tabs/${i}/component`,
        cb,
      );
    }
    if (Array.isArray(tab.components)) {
      tab.components.forEach((child: unknown, ci): void => {
        visitComponent(
          child,
          `${overridePath}.tab:${tid}`,
          `${jsonPath}/tabs/${i}/components/${ci}`,
          cb,
        );
      });
    }
  });
}

function visitCompositeCardProps(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (!Array.isArray(props.components)) {
    return;
  }
  props.components.forEach((child: unknown, ci): void => {
    visitComponent(child, overridePath, `${jsonPath}/components/${ci}`, cb);
  });
}

const COMPONENT_VISITORS: Readonly<Record<string, ComponentPropsVisitor>> = {
  iocHeader: visitIocHeaderProps,
  reportHeader: visitReportHeaderProps,
  metricCard: visitMetricCardProps,
  table: visitTableProps,
  text: visitTextProps,
  aiSummary: visitAiSummaryProps,
  filterGroup: visitFilterGroupProps,
  keyValuePanel: visitKeyValuePanelProps,
  categoryBreakdown: visitCategoryBreakdownProps,
  tabContainer: visitTabContainerProps,
  compositeCard: visitCompositeCardProps,
};

function visitComponent(
  node: unknown,
  parentOverride: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (!isRecord(node) || typeof node.type !== 'string' || !isRecord(node.props)) {
    return;
  }
  const cid = typeof node.id === 'string' ? node.id : node.type;
  const overridePath = `${parentOverride}.component:${cid}`;
  const propsJson = `${jsonPath}/props`;
  const props = node.props;
  if (isRecord(node.layout) && isRecord(node.layout.before)) {
    emitTextValue(node.layout.before, 'text', {
      overridePath: `${overridePath}.layout.before.text`,
      jsonPath: `${jsonPath}/layout/before/text`,
      cb,
    });
  }
  if (node.type !== 'reportHeader') {
    for (const key of ['title', 'subtitle', 'label', 'categoryLabel', 'metricLabel']) {
      emitTextValue(props, key, {
        overridePath: `${overridePath}.${key}`,
        jsonPath: `${propsJson}/${key}`,
        cb,
      });
    }
    emitUnit(props, 'unit', `${overridePath}.unit`, `${propsJson}/unit`, cb);
  }
  visitBinding(props.valueField, `${overridePath}.valueField`, `${propsJson}/valueField`, cb);
  visitBinding(props.field, `${overridePath}.field`, `${propsJson}/field`, cb);
  visitActions(props.actions, `${overridePath}.actions`, `${propsJson}/actions`, cb);
  visitActions(props.action, `${overridePath}.action`, `${propsJson}/action`, cb);
  const visitor = COMPONENT_VISITORS[node.type] ?? visitChartSeriesAndLegend;
  visitor(props, overridePath, propsJson, cb);
}

function visitFilterUnits(
  units: unknown,
  fOvr: string,
  fJson: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (!isRecord(units) || !isRecord(units.cases)) {
    return;
  }
  for (const [caseKey, unitCase] of Object.entries(units.cases)) {
    if (!isRecord(unitCase)) {
      continue;
    }
    const cOvr = `${fOvr}.unit:${caseKey}`;
    const cJson = `${fJson}/units/cases/${escapePointer(caseKey)}`;
    emitTextValue(unitCase, 'label', {
      overridePath: `${cOvr}.label`,
      jsonPath: `${cJson}/label`,
      cb,
    });
    if (Array.isArray(unitCase.presets)) {
      unitCase.presets.forEach((preset: unknown, pi): void => {
        if (isRecord(preset)) {
          const pid = typeof preset.id === 'string' ? preset.id : String(pi);
          emitTextValue(preset, 'label', {
            overridePath: `${cOvr}.preset:${pid}`,
            jsonPath: `${cJson}/presets/${pi}/label`,
            cb,
          });
        }
      });
    }
  }
}

function visitFilters(filters: unknown, cb: LocalizableVisitCallbacks): void {
  if (!Array.isArray(filters)) {
    return;
  }
  filters.forEach((flt: unknown, i): void => {
    if (!isRecord(flt)) {
      return;
    }
    const fid = typeof flt.id === 'string' ? flt.id : String(i);
    const fOvr = `filter:${fid}`;
    const fJson = `/filters/${i}`;
    for (const key of ['label', 'emptyLabel', 'hint']) {
      emitTextValue(flt, key, { overridePath: `${fOvr}.${key}`, jsonPath: `${fJson}/${key}`, cb });
    }
    if (Array.isArray(flt.options)) {
      flt.options.forEach((opt: unknown, oi): void => {
        if (isRecord(opt)) {
          emitTextValue(opt, 'label', {
            overridePath: `${fOvr}.option:${String(opt.value ?? oi)}`,
            jsonPath: `${fJson}/options/${oi}/label`,
            cb,
          });
        }
      });
    }
    if (Array.isArray(flt.presets)) {
      flt.presets.forEach((preset: unknown, pi): void => {
        if (isRecord(preset)) {
          const pid = typeof preset.id === 'string' ? preset.id : String(pi);
          emitTextValue(preset, 'label', {
            overridePath: `${fOvr}.preset:${pid}`,
            jsonPath: `${fJson}/presets/${pi}/label`,
            cb,
          });
        }
      });
    }
    if (Array.isArray(flt.hierarchy)) {
      flt.hierarchy.forEach((level: unknown, hi): void => {
        if (isRecord(level)) {
          const lid = typeof level.id === 'string' ? level.id : String(hi);
          emitTextValue(level, 'label', {
            overridePath: `${fOvr}.hierarchy:${lid}.label`,
            jsonPath: `${fJson}/hierarchy/${hi}/label`,
            cb,
          });
        }
      });
    }
    visitFilterUnits(flt.units, fOvr, fJson, cb);
  });
}

function visitFieldMap(
  fields: unknown,
  dsOvr: string,
  dsJson: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (!isRecord(fields)) {
    return;
  }
  for (const [fieldId, field] of Object.entries(fields)) {
    if (!isRecord(field)) {
      continue;
    }
    const fOvr = `${dsOvr}.field:${fieldId}`;
    const fJson = `${dsJson}/${escapePointer(fieldId)}`;
    emitTextValue(field, 'label', {
      overridePath: `${fOvr}.label`,
      jsonPath: `${fJson}/label`,
      cb,
    });
    emitUnit(field, 'unit', `${fOvr}.unit`, `${fJson}/unit`, cb);
    if (isRecord(field.items) && isRecord(field.items.fields)) {
      visitFieldMap(field.items.fields, `${fOvr}.items`, `${fJson}/items/fields`, cb);
    }
  }
}

function visitDataSources(dataSources: unknown, cb: LocalizableVisitCallbacks): void {
  if (!isRecord(dataSources)) {
    return;
  }
  for (const [dsId, ds] of Object.entries(dataSources)) {
    if (!isRecord(ds) || !isRecord(ds.fields)) {
      continue;
    }
    const dsOvr = `dataSource:${dsId}`;
    const dsJson = `/dataSources/${escapePointer(dsId)}/fields`;
    if (isRecord(ds.fields.dimensions) || isRecord(ds.fields.measures)) {
      visitFieldMap(ds.fields.dimensions, dsOvr, `${dsJson}/dimensions`, cb);
      visitFieldMap(ds.fields.measures, dsOvr, `${dsJson}/measures`, cb);
    } else {
      visitFieldMap(ds.fields, dsOvr, dsJson, cb);
    }
  }
}

function visitParamList(list: unknown, jsonPrefix: string, cb: LocalizableVisitCallbacks): void {
  if (!Array.isArray(list)) {
    return;
  }
  list.forEach((param: unknown, i): void => {
    if (!isRecord(param)) {
      return;
    }
    const pid = typeof param.id === 'string' ? param.id : String(i);
    emitTextValue(param, 'label', {
      overridePath: `param:${pid}.label`,
      jsonPath: `${jsonPrefix}/${i}/label`,
      cb,
    });
  });
}

function visitParams(params: unknown, cb: LocalizableVisitCallbacks): void {
  if (Array.isArray(params)) {
    visitParamList(params, '/params', cb);
    return;
  }
  if (!isRecord(params)) {
    return;
  }
  if (isRecord(params.query)) {
    visitParamList(params.query.dimensions, '/params/query/dimensions', cb);
    visitParamList(params.query.times, '/params/query/times', cb);
  }
  visitParamList(params.display, '/params/display', cb);
}

function visitRootExtras(root: Record<string, unknown>, cb: LocalizableVisitCallbacks): void {
  if (isRecord(root.meta)) {
    emitTextValue(root.meta, 'title', { overridePath: 'meta.title', jsonPath: '/meta/title', cb });
    emitTextValue(root.meta, 'description', {
      overridePath: 'meta.description',
      jsonPath: '/meta/description',
      cb,
    });
  }
  visitParams(root.params, cb);
  if (isRecord(root.dashboardToolbar)) {
    emitTextValue(root.dashboardToolbar, 'note', {
      overridePath: 'dashboardToolbar.note',
      jsonPath: '/dashboardToolbar/note',
      cb,
    });
  }
  if (isRecord(root.iocHeader)) {
    visitIocHeaderProps(root.iocHeader, 'iocHeader', '/iocHeader', cb);
  }
  if (Array.isArray(root.sectionGroups)) {
    root.sectionGroups.forEach((group: unknown, i): void => {
      if (isRecord(group)) {
        const gid = typeof group.id === 'string' ? group.id : String(i);
        emitTextValue(group, 'label', {
          overridePath: `sectionGroup:${gid}.label`,
          jsonPath: `/sectionGroups/${i}/label`,
          cb,
        });
      }
    });
  }
  if (Array.isArray(root.sectionAnchors)) {
    root.sectionAnchors.forEach((anchor: unknown, i): void => {
      if (isRecord(anchor)) {
        const sid = typeof anchor.sectionId === 'string' ? anchor.sectionId : String(i);
        emitTextValue(anchor, 'label', {
          overridePath: `sectionAnchor:${sid}.label`,
          jsonPath: `/sectionAnchors/${i}/label`,
          cb,
        });
      }
    });
  }
}

/**
 * 沿产品 Schema 定义遍历页面文档内全部用户可见展示文本与单位位置，
 * 绝不触碰 id、queryField、dimension、value、where、metricCode 等执行键。
 */
export function walkLocalizableTexts(document: unknown, cb: LocalizableVisitCallbacks): void {
  if (!isRecord(document)) {
    return;
  }
  visitRootExtras(document, cb);
  visitFilters(document.filters, cb);
  visitDataSources(document.dataSources, cb);
  if (Array.isArray(document.sections)) {
    document.sections.forEach((section: unknown, si): void => {
      if (!isRecord(section)) {
        return;
      }
      const sid = typeof section.id === 'string' ? section.id : String(si);
      emitTextValue(section, 'title', {
        overridePath: `section:${sid}.title`,
        jsonPath: `/sections/${si}/title`,
        cb,
      });
      if (Array.isArray(section.components)) {
        section.components.forEach((comp: unknown, ci): void => {
          visitComponent(comp, `section:${sid}`, `/sections/${si}/components/${ci}`, cb);
        });
      }
    });
  }
  if (Array.isArray(document.detailViews)) {
    document.detailViews.forEach((view: unknown, vi): void => {
      if (!isRecord(view)) {
        return;
      }
      const vid = typeof view.id === 'string' ? view.id : String(vi);
      if (Array.isArray(view.components)) {
        view.components.forEach((comp: unknown, ci): void => {
          visitComponent(comp, `detailView:${vid}`, `/detailViews/${vi}/components/${ci}`, cb);
        });
      }
    });
  }
}
