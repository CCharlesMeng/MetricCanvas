import { createHash } from 'node:crypto';
import { scanPageData } from '../../../metriccanvas-authoring/core/page/data-scan';
export {
  scanPageData,
  projectDataSources,
} from '../../../metriccanvas-authoring/core/page/data-scan';
export type { DataUse } from '../../../metriccanvas-authoring/core/page/data-scan';

export function hashBytes(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}
export function pointerToken(key: string): string {
  return key.replaceAll('~', '~0').replaceAll('/', '~1');
}
import { draftDataAnalysis } from '../../../metriccanvas-authoring/core/page/data-analysis';
import type { DocumentBlock } from '../../../metriccanvas-authoring/core/page/data-analysis';
export { findBlocks, checkAnalysis } from '../../../metriccanvas-authoring/core/page/data-analysis';
export type { DocumentBlock } from '../../../metriccanvas-authoring/core/page/data-analysis';

function shouldStartMarkdownBlock(line: string, lineIndex: number, blockStart: number): boolean {
  const span = lineIndex - blockStart;
  if (/^#{1,6}\s/.test(line) || span >= 40) {
    return true;
  }
  return !line.trim() && span >= 16;
}

/** Index boundaries only: free-form Markdown semantics remain the author's job. */
export function markdownBlocks(content: string): DocumentBlock[] {
  const lines = content.split('\n');
  const starts = [0];
  let fenced = false;
  lines.forEach((line, i): void => {
    const start = starts[starts.length - 1];
    if (/^\s*(?:```|~~~)/.test(line)) {
      fenced = !fenced;
    }
    if (!fenced && i > 0 && shouldStartMarkdownBlock(line, i, start)) {
      starts.push(i);
    }
  });
  let heading = 'document';
  return starts
    .map((from, i): DocumentBlock => {
      const to = starts[i + 1] ?? lines.length;
      if (/^#{1,6}\s/.test(lines[from])) {
        heading = lines[from].replace(/^#+\s*/, '');
      }
      const text = lines.slice(from, to).join('\n');
      return {
        id: hashBytes(`${from + 1}:${to}:${text}`).slice(0, 16),
        heading,
        from: from + 1,
        to,
        text,
      };
    })
    .filter((b): string => b.text.trim());
}

export function draftAnalysis(
  page: Parameters<typeof scanPageData>[0],
  schema: Parameters<typeof scanPageData>[1],
  pageHash: string,
  md: string,
): ReturnType<typeof draftDataAnalysis> {
  return draftDataAnalysis(scanPageData(page, schema), markdownBlocks(md), {
    pageSha256: pageHash,
    mdSha256: hashBytes(md),
    schemaSha256: hashBytes(JSON.stringify(schema)),
  });
}
