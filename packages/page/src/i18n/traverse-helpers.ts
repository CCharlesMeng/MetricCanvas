import { escapePointer } from '../json-pointer';
import { extractPartsTemplate, isPartsObject, type PartsTemplateInfo } from './parts-template';
import { looksLikeHtml } from './semantic-html-guard';

export type LocalizableTextKind = 'text' | 'parts' | 'semanticHtml';

export interface LocalizableTextEntry {
  /** 稳定业务路径，可用于 i18n.overrides 精确覆盖。 */
  overridePath: string;
  /** JSON Pointer，用于校验报错与诊断定位。 */
  jsonPath: string;
  /** 源文案（动态 parts 归一化为 `{0}` 槽位模板）。 */
  source: string;
  kind: LocalizableTextKind;
  partsInfo?: PartsTemplateInfo;
  /** 就地替换回调（仅在本地化克隆文档时使用）。 */
  replace: (nextValue: unknown) => void;
}

export interface LocalizableUnitEntry {
  overridePath: string;
  jsonPath: string;
  unit: string;
  replace: (nextUnit: string) => void;
}

export interface LocalizableVisitCallbacks {
  onText: (entry: LocalizableTextEntry) => void;
  onUnit?: (entry: LocalizableUnitEntry) => void;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function emitTextValue(
  owner: Record<string, unknown>,
  key: string,
  {
    overridePath,
    jsonPath,
    cb,
    allowHtml = false,
  }: { overridePath: string; jsonPath: string; cb: LocalizableVisitCallbacks; allowHtml?: boolean },
): void {
  const value = owner[key];
  if (typeof value === 'string') {
    if (!value.trim()) {
      return;
    }
    const kind: LocalizableTextKind = allowHtml && looksLikeHtml(value) ? 'semanticHtml' : 'text';
    cb.onText({
      overridePath,
      jsonPath,
      source: value,
      kind,
      replace: (next): void => {
        owner[key] = next;
      },
    });
    return;
  }
  if (isPartsObject(value)) {
    const info = extractPartsTemplate(value);
    if (!info) {
      return;
    }
    cb.onText({
      overridePath,
      jsonPath,
      source: info.template,
      kind: 'parts',
      partsInfo: info,
      replace: (next): void => {
        owner[key] = next;
      },
    });
  }
}

export function emitUnit(
  owner: Record<string, unknown>,
  key: string,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  const value = owner[key];
  if (typeof value !== 'string' || !value.trim() || !cb.onUnit) {
    return;
  }
  cb.onUnit({
    overridePath,
    jsonPath,
    unit: value,
    replace: (next): void => {
      if (next === '') {
        delete owner[key];
      } else {
        owner[key] = next;
      }
    },
  });
}

export function visitBinding(
  value: unknown,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (!isRecord(value)) {
    return;
  }
  if (isRecord(value.byFilter) && isRecord(value.byFilter.cases)) {
    for (const [caseKey, branch] of Object.entries(value.byFilter.cases)) {
      visitBinding(
        branch,
        `${overridePath}.case:${caseKey}`,
        `${jsonPath}/byFilter/cases/${escapePointer(caseKey)}`,
        cb,
      );
    }
    return;
  }
  emitTextValue(value, 'missingText', {
    overridePath: `${overridePath}.missingText`,
    jsonPath: `${jsonPath}/missingText`,
    cb,
  });
}

function actionList(actions: unknown): unknown[] {
  if (Array.isArray(actions)) {
    return actions;
  }
  return isRecord(actions) ? [actions] : [];
}

export function visitActions(
  actions: unknown,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  const list = actionList(actions);
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!isRecord(item) || !isRecord(item.openDetail)) {
      continue;
    }
    const itemJson = Array.isArray(actions)
      ? `${jsonPath}/${i}/openDetail`
      : `${jsonPath}/openDetail`;
    const itemOvr = Array.isArray(actions)
      ? `${overridePath}.action:${i}.openDetail`
      : `${overridePath}.openDetail`;
    emitTextValue(item.openDetail, 'title', {
      overridePath: `${itemOvr}.title`,
      jsonPath: `${itemJson}/title`,
      cb,
    });
    if (Array.isArray(item.openDetail.fields)) {
      item.openDetail.fields.forEach((field: unknown, fi): void => {
        if (isRecord(field)) {
          emitTextValue(field, 'label', {
            overridePath: `${itemOvr}.field:${fi}.label`,
            jsonPath: `${itemJson}/fields/${fi}/label`,
            cb,
          });
        }
      });
    }
  }
}

export function visitIocHeaderProps(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  emitTextValue(props, 'note', {
    overridePath: `${overridePath}.note`,
    jsonPath: `${jsonPath}/note`,
    cb,
  });
  const identity = props.identity;
  if (isRecord(identity)) {
    emitTextValue(identity, 'title', {
      overridePath: `${overridePath}.identity.title`,
      jsonPath: `${jsonPath}/identity/title`,
      cb,
    });
    if (isRecord(identity.code)) {
      emitTextValue(identity.code, 'label', {
        overridePath: `${overridePath}.identity.code.label`,
        jsonPath: `${jsonPath}/identity/code/label`,
        cb,
      });
      emitTextValue(identity.code, 'value', {
        overridePath: `${overridePath}.identity.code.value`,
        jsonPath: `${jsonPath}/identity/code/value`,
        cb,
      });
    }
    if (isRecord(identity.description)) {
      emitTextValue(identity.description, 'text', {
        overridePath: `${overridePath}.identity.description`,
        jsonPath: `${jsonPath}/identity/description/text`,
        cb,
      });
    }
    if (Array.isArray(identity.tags)) {
      identity.tags.forEach((tag: unknown, i): void => {
        if (isRecord(tag)) {
          const tid = typeof tag.id === 'string' ? tag.id : String(i);
          emitTextValue(tag, 'text', {
            overridePath: `${overridePath}.tag:${tid}`,
            jsonPath: `${jsonPath}/identity/tags/${i}/text`,
            cb,
          });
        }
      });
    }
    if (Array.isArray(identity.facts)) {
      identity.facts.forEach((fact: unknown, i): void => {
        if (isRecord(fact)) {
          const fid = typeof fact.id === 'string' ? fact.id : String(i);
          emitTextValue(fact, 'label', {
            overridePath: `${overridePath}.fact:${fid}.label`,
            jsonPath: `${jsonPath}/identity/facts/${i}/label`,
            cb,
          });
          emitTextValue(fact, 'value', {
            overridePath: `${overridePath}.fact:${fid}.value`,
            jsonPath: `${jsonPath}/identity/facts/${i}/value`,
            cb,
          });
        }
      });
    }
  }
  if (Array.isArray(props.filterRows)) {
    props.filterRows.forEach((row: unknown, i): void => {
      if (isRecord(row)) {
        emitTextValue(row, 'title', {
          overridePath: `${overridePath}.filterRow:${i}.title`,
          jsonPath: `${jsonPath}/filterRows/${i}/title`,
          cb,
        });
      }
    });
  }
  if (Array.isArray(props.components)) {
    props.components.forEach((ctrl: unknown, i): void => {
      if (isRecord(ctrl) && isRecord(ctrl.props)) {
        emitTextValue(ctrl.props, 'title', {
          overridePath: `${overridePath}.control:${i}.title`,
          jsonPath: `${jsonPath}/components/${i}/props/title`,
          cb,
        });
        emitTextValue(ctrl.props, 'label', {
          overridePath: `${overridePath}.control:${i}.label`,
          jsonPath: `${jsonPath}/components/${i}/props/label`,
          cb,
        });
      }
    });
  }
}

function tableColumnKey(col: Record<string, unknown>, index: number): string {
  if (typeof col.id === 'string') {
    return col.id;
  }
  return typeof col.field === 'string' ? col.field : String(index);
}

export function visitTableColumns(
  columns: unknown,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (!Array.isArray(columns)) {
    return;
  }
  columns.forEach((col: unknown, i): void => {
    if (!isRecord(col)) {
      return;
    }
    const cid = tableColumnKey(col, i);
    const colOvr = `${overridePath}.column:${cid}`;
    const colJson = `${jsonPath}/${i}`;
    emitTextValue(col, 'title', {
      overridePath: `${colOvr}.title`,
      jsonPath: `${colJson}/title`,
      cb,
    });
    emitUnit(col, 'unit', `${colOvr}.unit`, `${colJson}/unit`, cb);
    visitBinding(col.field, `${colOvr}.field`, `${colJson}/field`, cb);
    visitActions(col.action, `${colOvr}.action`, `${colJson}/action`, cb);
    if (isRecord(col.openDetail)) {
      emitTextValue(col.openDetail, 'title', {
        overridePath: `${colOvr}.openDetail.title`,
        jsonPath: `${colJson}/openDetail/title`,
        cb,
      });
      if (Array.isArray(col.openDetail.fields)) {
        col.openDetail.fields.forEach((field: unknown, fi): void => {
          if (isRecord(field)) {
            emitTextValue(field, 'label', {
              overridePath: `${colOvr}.openDetail.field:${fi}.label`,
              jsonPath: `${colJson}/openDetail/fields/${fi}/label`,
              cb,
            });
          }
        });
      }
    }
    if (isRecord(col.pinnedTop)) {
      emitTextValue(col.pinnedTop, 'text', {
        overridePath: `${colOvr}.pinnedTop.text`,
        jsonPath: `${colJson}/pinnedTop/text`,
        cb,
      });
    }
    if (Array.isArray(col.enumValues)) {
      col.enumValues.forEach((ev: unknown, ei): void => {
        if (isRecord(ev)) {
          emitTextValue(ev, 'label', {
            overridePath: `${colOvr}.enum:${String(ev.value ?? ei)}`,
            jsonPath: `${colJson}/enumValues/${ei}/label`,
            cb,
          });
        }
      });
    }
    if (isRecord(col.headerFilter)) {
      emitTextValue(col.headerFilter, 'placeholder', {
        overridePath: `${colOvr}.headerFilter.placeholder`,
        jsonPath: `${colJson}/headerFilter/placeholder`,
        cb,
      });
    }
    if (Array.isArray(col.children)) {
      visitTableColumns(col.children, colOvr, `${colJson}/children`, cb);
    }
  });
}

export function visitTableToolbar(
  toolbar: unknown,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (!isRecord(toolbar)) {
    return;
  }
  if (isRecord(toolbar.search)) {
    emitTextValue(toolbar.search, 'placeholder', {
      overridePath: `${overridePath}.search.placeholder`,
      jsonPath: `${jsonPath}/search/placeholder`,
      cb,
    });
    if (Array.isArray(toolbar.search.fields)) {
      toolbar.search.fields.forEach((f: unknown, i): void => {
        if (!isRecord(f)) {
          return;
        }
        const fid = typeof f.field === 'string' ? f.field : String(i);
        emitTextValue(f, 'label', {
          overridePath: `${overridePath}.search.field:${fid}.label`,
          jsonPath: `${jsonPath}/search/fields/${i}/label`,
          cb,
        });
        emitTextValue(f, 'placeholder', {
          overridePath: `${overridePath}.search.field:${fid}.placeholder`,
          jsonPath: `${jsonPath}/search/fields/${i}/placeholder`,
          cb,
        });
      });
    }
    if (Array.isArray(toolbar.search.options)) {
      toolbar.search.options.forEach((opt: unknown, i): void => {
        if (!isRecord(opt)) {
          return;
        }
        const oid = typeof opt.value === 'string' ? opt.value : String(i);
        emitTextValue(opt, 'label', {
          overridePath: `${overridePath}.search.option:${oid}.label`,
          jsonPath: `${jsonPath}/search/options/${i}/label`,
          cb,
        });
        emitTextValue(opt, 'placeholder', {
          overridePath: `${overridePath}.search.option:${oid}.placeholder`,
          jsonPath: `${jsonPath}/search/options/${i}/placeholder`,
          cb,
        });
      });
    }
  }
  if (isRecord(toolbar.export)) {
    emitTextValue(toolbar.export, 'filename', {
      overridePath: `${overridePath}.export.filename`,
      jsonPath: `${jsonPath}/export/filename`,
      cb,
    });
  }
}

export function visitMetricRows(
  rows: unknown,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (!Array.isArray(rows)) {
    return;
  }
  rows.forEach((row: unknown, i): void => {
    if (!isRecord(row)) {
      return;
    }
    const rOvr = `${overridePath}.row:${i}`;
    const rJson = `${jsonPath}/${i}`;
    emitTextValue(row, 'label', { overridePath: `${rOvr}.label`, jsonPath: `${rJson}/label`, cb });
    emitTextValue(row, 'context', {
      overridePath: `${rOvr}.context`,
      jsonPath: `${rJson}/context`,
      cb,
    });
    emitTextValue(row, 'definition', {
      overridePath: `${rOvr}.definition`,
      jsonPath: `${rJson}/definition`,
      cb,
    });
    emitUnit(row, 'unit', `${rOvr}.unit`, `${rJson}/unit`, cb);
    visitBinding(row.valueField, `${rOvr}.valueField`, `${rJson}/valueField`, cb);
    if (Array.isArray(row.changes)) {
      row.changes.forEach((chg: unknown, ci): void => {
        if (!isRecord(chg)) {
          return;
        }
        emitTextValue(chg, 'label', {
          overridePath: `${rOvr}.change:${ci}.label`,
          jsonPath: `${rJson}/changes/${ci}/label`,
          cb,
        });
        emitUnit(chg, 'unit', `${rOvr}.change:${ci}.unit`, `${rJson}/changes/${ci}/unit`, cb);
        visitBinding(chg.field, `${rOvr}.change:${ci}.field`, `${rJson}/changes/${ci}/field`, cb);
      });
    }
  });
}

export function visitReportHeaderProps(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  for (const key of ['title', 'subtitle', 'generatedBy', 'badge']) {
    emitTextValue(props, key, {
      overridePath: `${overridePath}.${key}`,
      jsonPath: `${jsonPath}/${key}`,
      cb,
    });
  }
  if (isRecord(props.asOf)) {
    emitTextValue(props.asOf, 'label', {
      overridePath: `${overridePath}.asOf.label`,
      jsonPath: `${jsonPath}/asOf/label`,
      cb,
    });
    emitTextValue(props.asOf, 'value', {
      overridePath: `${overridePath}.asOf.value`,
      jsonPath: `${jsonPath}/asOf/value`,
      cb,
    });
  }
  if (Array.isArray(props.tags)) {
    const tags = props.tags as unknown[];
    tags.forEach((tag, i): void => {
      if (typeof tag === 'string' && tag.trim()) {
        cb.onText({
          overridePath: `${overridePath}.tag:${i}`,
          jsonPath: `${jsonPath}/tags/${i}`,
          source: tag,
          kind: 'text',
          replace: (next): void => {
            tags[i] = next;
          },
        });
      }
    });
  }
  if (Array.isArray(props.metadata)) {
    props.metadata.forEach((item: unknown, i): void => {
      if (isRecord(item)) {
        emitTextValue(item, 'label', {
          overridePath: `${overridePath}.meta:${i}.label`,
          jsonPath: `${jsonPath}/metadata/${i}/label`,
          cb,
        });
      }
    });
  }
  if (Array.isArray(props.exportButtons)) {
    props.exportButtons.forEach((btn: unknown, i): void => {
      if (!isRecord(btn)) {
        return;
      }
      emitTextValue(btn, 'label', {
        overridePath: `${overridePath}.export:${i}.label`,
        jsonPath: `${jsonPath}/exportButtons/${i}/label`,
        cb,
      });
      emitTextValue(btn, 'filename', {
        overridePath: `${overridePath}.export:${i}.filename`,
        jsonPath: `${jsonPath}/exportButtons/${i}/filename`,
        cb,
      });
    });
  }
  for (const expKey of ['pdfExport', 'pngExport']) {
    if (isRecord(props[expKey])) {
      emitTextValue(props[expKey], 'label', {
        overridePath: `${overridePath}.${expKey}.label`,
        jsonPath: `${jsonPath}/${expKey}/label`,
        cb,
      });
      emitTextValue(props[expKey], 'filename', {
        overridePath: `${overridePath}.${expKey}.filename`,
        jsonPath: `${jsonPath}/${expKey}/filename`,
        cb,
      });
    }
  }
}

function visitChartTooltips(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (Array.isArray(props.tooltipFields)) {
    props.tooltipFields.forEach((tf: unknown, i): void => {
      if (!isRecord(tf)) {
        return;
      }
      emitTextValue(tf, 'label', {
        overridePath: `${overridePath}.tooltipField:${i}.label`,
        jsonPath: `${jsonPath}/tooltipFields/${i}/label`,
        cb,
      });
      emitUnit(
        tf,
        'unit',
        `${overridePath}.tooltipField:${i}.unit`,
        `${jsonPath}/tooltipFields/${i}/unit`,
        cb,
      );
      visitBinding(
        tf.field,
        `${overridePath}.tooltipField:${i}.field`,
        `${jsonPath}/tooltipFields/${i}/field`,
        cb,
      );
    });
  }
  if (Array.isArray(props.tooltipRows)) {
    props.tooltipRows.forEach((tr: unknown, i): void => {
      if (!isRecord(tr)) {
        return;
      }
      emitTextValue(tr, 'label', {
        overridePath: `${overridePath}.tooltipRow:${i}.label`,
        jsonPath: `${jsonPath}/tooltipRows/${i}/label`,
        cb,
      });
      visitBinding(
        tr.field,
        `${overridePath}.tooltipRow:${i}.field`,
        `${jsonPath}/tooltipRows/${i}/field`,
        cb,
      );
      if (isRecord(tr.comparison)) {
        emitTextValue(tr.comparison, 'label', {
          overridePath: `${overridePath}.tooltipRow:${i}.comparison.label`,
          jsonPath: `${jsonPath}/tooltipRows/${i}/comparison/label`,
          cb,
        });
        visitBinding(
          tr.comparison.field,
          `${overridePath}.tooltipRow:${i}.comparison.field`,
          `${jsonPath}/tooltipRows/${i}/comparison/field`,
          cb,
        );
      }
    });
  }
  if (isRecord(props.pinnedSummary) && Array.isArray(props.pinnedSummary.fields)) {
    props.pinnedSummary.fields.forEach((pf: unknown, i): void => {
      if (!isRecord(pf)) {
        return;
      }
      emitTextValue(pf, 'label', {
        overridePath: `${overridePath}.pinnedSummary.field:${i}.label`,
        jsonPath: `${jsonPath}/pinnedSummary/fields/${i}/label`,
        cb,
      });
      emitUnit(
        pf,
        'unit',
        `${overridePath}.pinnedSummary.field:${i}.unit`,
        `${jsonPath}/pinnedSummary/fields/${i}/unit`,
        cb,
      );
      visitBinding(
        pf.field,
        `${overridePath}.pinnedSummary.field:${i}.field`,
        `${jsonPath}/pinnedSummary/fields/${i}/field`,
        cb,
      );
    });
  }
}

export function visitChartSeriesAndLegend(
  props: Record<string, unknown>,
  overridePath: string,
  jsonPath: string,
  cb: LocalizableVisitCallbacks,
): void {
  if (Array.isArray(props.series)) {
    props.series.forEach((s: unknown, i): void => {
      if (!isRecord(s)) {
        return;
      }
      emitTextValue(s, 'label', {
        overridePath: `${overridePath}.series:${i}.label`,
        jsonPath: `${jsonPath}/series/${i}/label`,
        cb,
      });
      emitUnit(s, 'unit', `${overridePath}.series:${i}.unit`, `${jsonPath}/series/${i}/unit`, cb);
      visitBinding(
        s.field,
        `${overridePath}.series:${i}.field`,
        `${jsonPath}/series/${i}/field`,
        cb,
      );
    });
  }
  if (Array.isArray(props.legendColumns)) {
    props.legendColumns.forEach((col: unknown, i): void => {
      if (!isRecord(col)) {
        return;
      }
      emitTextValue(col, 'label', {
        overridePath: `${overridePath}.legendCol:${i}.label`,
        jsonPath: `${jsonPath}/legendColumns/${i}/label`,
        cb,
      });
      emitUnit(
        col,
        'unit',
        `${overridePath}.legendCol:${i}.unit`,
        `${jsonPath}/legendColumns/${i}/unit`,
        cb,
      );
      visitBinding(
        col.field,
        `${overridePath}.legendCol:${i}.field`,
        `${jsonPath}/legendColumns/${i}/field`,
        cb,
      );
    });
  }
  visitChartTooltips(props, overridePath, jsonPath, cb);
  if (isRecord(props.legend)) {
    emitTextValue(props.legend, 'title', {
      overridePath: `${overridePath}.legend.title`,
      jsonPath: `${jsonPath}/legend/title`,
      cb,
    });
    emitTextValue(props.legend, 'categoryLabel', {
      overridePath: `${overridePath}.legend.categoryLabel`,
      jsonPath: `${jsonPath}/legend/categoryLabel`,
      cb,
    });
    if (Array.isArray(props.legend.columns)) {
      props.legend.columns.forEach((col: unknown, i): void => {
        if (!isRecord(col)) {
          return;
        }
        emitTextValue(col, 'label', {
          overridePath: `${overridePath}.legend.col:${i}.label`,
          jsonPath: `${jsonPath}/legend/columns/${i}/label`,
          cb,
        });
        emitUnit(
          col,
          'unit',
          `${overridePath}.legend.col:${i}.unit`,
          `${jsonPath}/legend/columns/${i}/unit`,
          cb,
        );
        visitBinding(
          col.field,
          `${overridePath}.legend.col:${i}.field`,
          `${jsonPath}/legend/columns/${i}/field`,
          cb,
        );
      });
    }
    if (Array.isArray(props.legend.bands)) {
      props.legend.bands.forEach((b: unknown, i): void => {
        if (isRecord(b)) {
          emitTextValue(b, 'label', {
            overridePath: `${overridePath}.legend.band:${i}.label`,
            jsonPath: `${jsonPath}/legend/bands/${i}/label`,
            cb,
          });
        }
      });
    }
  }
}
