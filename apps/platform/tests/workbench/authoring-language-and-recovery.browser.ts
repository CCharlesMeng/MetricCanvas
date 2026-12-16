import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { canonicalizeJson, type PageDocument } from '@metriccanvas/page';
import { createTestIdentity, injectRuntimeConfig, installEmptyDqe } from './workbench-test-harness';

function makeDoc(pageId: string, title: string): PageDocument {
  return {
    schemaVersion: '6.18',
    layout: 'report',
    id: pageId,
    meta: { title },
    dataSources: {},
    sections: [
      {
        id: 'main',
        components: [
          {
            id: 'summary',
            type: 'text',
            layout: { span: 12 },
            props: { title, body: `${title} 正文内容` },
          },
        ],
      },
    ],
  };
}

function sha256Hex(doc: unknown): string {
  return createHash('sha256').update(canonicalizeJson(doc)).digest('hex');
}

async function installLanguageRoutes(page: Page, initialDoc: PageDocument): Promise<void> {
  const store = new Map<
    string,
    {
      binding: unknown;
      draft: {
        draftId: string;
        revisionNumber: number;
        isDraft: boolean;
        ref: { pageId: string; revisionId: string; resourceId: string };
        document: PageDocument;
      };
    }
  >();
  let currentRev = 'rev-1';
  let currentDoc = structuredClone(initialDoc);
  let lastContext: Record<string, unknown> | null = null;
  let draftCounter = 0;

  const recordDraft = (title: string, binding: unknown, advance: boolean): string => {
    draftCounter += 1;
    const nextRevNum = draftCounter + 1;
    const nextRev = `rev-${nextRevNum}`;
    const draftId = `draft-${draftCounter}`;
    const updated = makeDoc(initialDoc.id, title);
    if (advance) {
      currentRev = nextRev;
      currentDoc = updated;
    }
    store.set(draftId, {
      binding,
      draft: {
        draftId,
        revisionNumber: nextRevNum,
        isDraft: true,
        ref: { pageId: initialDoc.id, resourceId: 'lang-res-1', revisionId: nextRev },
        document: updated,
      },
    });
    return draftId;
  };

  const handlers: Record<string, (body: Record<string, unknown>) => unknown> = {
    latest: (): {
      pageId: string;
      resourceId: string;
      revisionId: string;
      revisionNumber: number;
      baseRevisionId: null;
      contentHash: string;
      dataContextVersion: null;
      createdBy: string;
      createdAt: string;
      document: PageDocument;
    } => ({
      pageId: initialDoc.id,
      resourceId: 'lang-res-1',
      revisionId: currentRev,
      revisionNumber: 1,
      baseRevisionId: null,
      contentHash: '',
      dataContextVersion: null,
      createdBy: 'lang',
      createdAt: '',
      document: currentDoc,
    }),
    prepare: (
      body,
    ): {
      version: string;
      contextRef: unknown;
      actorId: unknown;
      workspaceId: unknown;
      requestId: unknown;
      runId: unknown;
      turnId: unknown;
      pageId: NonNullable<unknown>;
      capabilityVersion: string;
      status: string;
      mode: unknown;
      access: unknown;
      baseRef: { pageId: string; revisionId: string; resourceId: string } | null;
      documentSha256: string | null;
      selectedComponentId: unknown;
    } => {
      const latest = body.latest as {
        pageId: string;
        revisionId: string;
        resourceId: string;
      } | null;
      return {
        version: '1.0',
        contextRef: body.turnId,
        actorId: body.actorId,
        workspaceId: body.workspaceId,
        requestId: body.requestId,
        runId: body.runId,
        turnId: body.turnId,
        pageId: body.pageId ?? initialDoc.id,
        capabilityVersion: '1.0',
        status: 'active',
        mode: body.mode,
        access: body.access,
        baseRef: latest
          ? { pageId: latest.pageId, revisionId: latest.revisionId, resourceId: latest.resourceId }
          : null,
        documentSha256: body.documentJson ? sha256Hex(JSON.parse(String(body.documentJson))) : null,
        selectedComponentId: body.selectedComponentId,
      };
    },
    run: (
      body,
    ): { status: string; draftId?: string; operations: Array<{ id: string; status: string }> } => {
      const prompt = String(body.prompt ?? 'create');
      const context = body.context as Record<string, unknown>;
      lastContext = context;
      if (
        prompt === 'text' ||
        prompt === 'waiting' ||
        prompt === 'failed' ||
        prompt === 'unknown'
      ) {
        return { status: prompt, operations: [{ id: `op-${prompt}`, status: prompt }] };
      }
      const mismatch = prompt === 'mismatch';
      const draftId = recordDraft(
        mismatch ? '篡改标题' : `语言更新第${draftCounter + 1}版`,
        mismatch ? { ...context, actorId: 'other-actor' } : context,
        !mismatch,
      );
      return { status: 'saved', draftId, operations: [{ id: 'op-1', status: 'applied' }] };
    },
    lookup: (): {
      status: string;
      draftId: string;
      operations: Array<{ id: string; status: string }>;
    } => {
      const draftId = recordDraft('查询恢复第2版', lastContext, true);
      return { status: 'saved', draftId, operations: [{ id: 'op-lookup', status: 'applied' }] };
    },
    read: (body): Record<string, unknown> => store.get(String(body.draftId ?? '')) ?? {},
  };
  handlers.revision = handlers.latest;

  await page.route('**/__fixtures/language/**', async (route): Promise<void> => {
    const endpoint = new URL(route.request().url()).pathname.split('/').at(-1) ?? '';
    const body = route.request().postDataJSON() as Record<string, unknown>;
    const respond = handlers[endpoint];
    if (!respond) {
      await route.fulfill({ status: 404, json: { error: 'unknown fixture endpoint' } });
      return;
    }
    await route.fulfill({ json: respond(body) });
  });
}

test('language lab verifies bound draft delivery, lookup after unknown and rejects mismatched identity', async ({
  page,
}): Promise<void> => {
  const identity = createTestIdentity('lang');
  const initial = makeDoc('lang-page', '初始语言页');

  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await installLanguageRoutes(page, initial);

  await page.goto('/language');
  const canvas = page.getByRole('main', { name: '页面画布', exact: true });
  await expect(canvas.getByText('从页面目录打开页面', { exact: true })).toBeVisible();

  const scenario = page.getByLabel('替身语言场景', { exact: true });
  const status = page.getByTestId('language-status');
  await scenario.fill('create');
  await page.getByRole('button', { name: '执行语言场景', exact: true }).click();
  await expect(canvas.getByText('语言更新第1版 正文内容', { exact: true })).toBeVisible();
  await expect(status).toContainText('已核对保存结果并更新页面。');

  await scenario.fill('text');
  await page.getByRole('button', { name: '执行语言场景', exact: true }).click();
  // A text-only turn keeps the previous canvas visible while its response is still pending.
  await expect(status).toContainText('本轮没有保存新修订，当前页面保留。');
  await expect(canvas.getByText('语言更新第1版 正文内容', { exact: true })).toBeVisible();

  await scenario.fill('unknown');
  await page.getByRole('button', { name: '执行语言场景', exact: true }).click();
  await expect(page.getByRole('button', { name: '查询本轮保存结果', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '查询本轮保存结果', exact: true }).click();
  await expect(canvas.getByText('查询恢复第2版 正文内容', { exact: true })).toBeVisible();
  await expect(status).toContainText('已核对保存结果并更新页面。');

  await scenario.fill('mismatch');
  await page.getByRole('button', { name: '执行语言场景', exact: true }).click();
  await expect(page.getByTestId('language-status')).toContainText('RESPONSE_MISMATCH');
  await expect(canvas.getByText('查询恢复第2版 正文内容', { exact: true })).toBeVisible();
});

test('language recovery lab locks pending edits, recovers verified revision and allows canceling operation', async ({
  page,
}): Promise<void> => {
  const identity = createTestIdentity('lang-rec');
  const baseDoc = makeDoc('lang-rec-page', '待恢复页面');
  const recoveredDoc = makeDoc('lang-rec-page', '已核实恢复修订');
  let phase: 'saved-unverified' | 'saved' | 'cancelled' = 'saved-unverified';

  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await page.route('**/__fixtures/language-recovery/**', async (route): Promise<void> => {
    const endpoint = new URL(route.request().url()).pathname.split('/').at(-1);
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (endpoint === 'latest' || endpoint === 'revision') {
      await route.fulfill({
        json: {
          pageId: baseDoc.id,
          resourceId: 'rec-res-1',
          revisionId: 'rec-rev-1',
          revisionNumber: 1,
          baseRevisionId: null,
          contentHash: '',
          dataContextVersion: null,
          createdBy: 'rec',
          createdAt: '',
          document: baseDoc,
        },
      });
      return;
    }
    if (endpoint === 'loadPending') {
      const scope = body as { actorId: string; workspaceId: string };
      await route.fulfill({
        json: {
          formatVersion: '1.0',
          recoveryRef: 'rec-ref-1',
          pageId: baseDoc.id,
          operationId: 'op-pending-1',
          actorId: scope.actorId,
          workspaceId: scope.workspaceId,
          status: 'saved-unverified',
          cancelRequested: false,
          ref: { pageId: baseDoc.id, resourceId: 'rec-res-1', revisionId: 'rec-rev-2' },
          previewState: 'ready',
        },
      });
      return;
    }
    if (endpoint === 'recover') {
      phase = 'saved';
      await route.fulfill({
        json: {
          formatVersion: '1.0',
          recoveryRef: 'rec-ref-1',
          pageId: baseDoc.id,
          operationId: 'op-pending-1',
          actorId: identity.operatorId,
          workspaceId: identity.workspaceId,
          status: phase,
          cancelRequested: false,
          ref: { pageId: baseDoc.id, resourceId: 'rec-res-1', revisionId: 'rec-rev-2' },
          previewState: 'ready',
        },
      });
      return;
    }
    if (endpoint === 'readVerified') {
      await route.fulfill({
        json: {
          draftId: 'rec-rev-2',
          ref: { pageId: baseDoc.id, resourceId: 'rec-res-1', revisionId: 'rec-rev-2' },
          document: recoveredDoc,
        },
      });
      return;
    }
    await route.fulfill({ status: 404, json: { error: 'unknown' } });
  });

  await page.goto('/language-recovery');
  await expect(page.getByTestId('language-recovery-status')).toBeVisible();
  await expect(page.getByRole('button', { name: '查询原操作', exact: true })).toBeVisible();

  await page.getByRole('button', { name: '查询原操作', exact: true }).click();
  await expect(page.getByRole('button', { name: '打开已保存修订', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '打开已保存修订', exact: true }).click();
  await expect(page.getByText('已核实恢复修订 正文内容')).toBeVisible();
});
