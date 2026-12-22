import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  createTestIdentity,
  injectRuntimeConfig,
  installAssetRoutes,
  installEmptyDqe,
  loadPlaygroundPageRecord,
} from './workbench-test-harness';

interface FixtureSaveCommand {
  context: { operationId: string };
  base: Record<string, unknown> | null;
  pageId: string;
  document: Record<string, unknown>;
}

function buildAuthoringFixtureDoc(
  revisionId: string,
  body: string,
): {
  schemaVersion: string;
  layout: string;
  id: string;
  dataSources: Record<string, never>;
  sections: Array<{
    id: string;
    title: string;
    container: string;
    components: Array<{
      id: string;
      type: string;
      layout: { span: number };
      props: { title: string; body: string };
    }>;
  }>;
} {
  return {
    schemaVersion: '6.5',
    layout: 'report',
    id: 'fixture-page',
    dataSources: {},
    sections: [
      {
        id: 'main',
        title: '测试',
        container: 'panel',
        components: [
          { id: 'summary', type: 'text', layout: { span: 12 }, props: { title: revisionId, body } },
        ],
      },
    ],
  };
}

function buildSavedReceipt(cmd: FixtureSaveCommand, revisionNumber: number): Record<string, unknown> {
  const hash = createHash('sha256').update(JSON.stringify(cmd.document)).digest('hex');
  return {
    status: 'saved',
    operationId: cmd.context.operationId,
    ref: {
      pageId: cmd.pageId,
      revisionId: `rev-saved-${revisionNumber}`,
      resourceId: (cmd.base?.resourceId as string | undefined) ?? 'fixture-resource',
    },
    base: cmd.base,
    contentHash: hash,
    canonicalization: 'fixture-json/1',
    revisionNumber,
  };
}

function buildRevisionsPageResponse(cursor: string | null): Record<string, unknown> {
  const snapshot = {
    pageId: 'fixture-page',
    resourceId: 'fixture-resource',
    revisionId: 'draft-a',
  };
  if (cursor === null) {
    return {
      snapshot,
      revisions: [
        { ref: snapshot, revisionNumber: 3, description: '最近草稿', origin: 'relay' },
        {
          ref: { pageId: 'fixture-page', resourceId: 'fixture-resource', revisionId: 'old-1' },
          revisionNumber: 2,
          description: '上一修订',
          origin: 'manual',
        },
      ],
      nextCursor: 'page-2',
    };
  }
  return {
    snapshot,
    revisions: [
      {
        ref: { pageId: 'fixture-page', resourceId: 'fixture-resource', revisionId: 'old-2' },
        revisionNumber: 1,
        description: '更早修订',
        origin: 'manual',
      },
    ],
    nextCursor: null,
  };
}

async function installAuthoringFixtureRoutes(page: Page): Promise<void> {
  let rev = 1;
  const savedByOp = new Map<string, Record<string, unknown>>();

  await page.route('**/__fixtures/authoring/**', async (route): Promise<void> => {
    const endpoint = new URL(route.request().url()).pathname.split('/').at(-1);
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (endpoint === 'save') {
      const cmd = body.command as FixtureSaveCommand;
      const saved = buildSavedReceipt(cmd, ++rev);
      savedByOp.set(cmd.context.operationId, saved);
      if (body.mode === 'lost-ack') {
        await route.fulfill({ status: 500, json: { error: 'lost-ack' } });
        return;
      }
      await route.fulfill({ json: saved });
      return;
    }
    if (endpoint === 'lookup') {
      const ctx = body.context as { operationId: string };
      await route.fulfill({
        json: savedByOp.get(ctx.operationId) ?? {
          status: 'not-applied',
          operationId: ctx.operationId,
          retrySafe: true,
        },
      });
      return;
    }
    if (endpoint === 'list-revisions') {
      await route.fulfill({ json: buildRevisionsPageResponse((body.cursor as string | null) ?? null) });
      return;
    }
    if (endpoint === 'read-revision') {
      const revId = String(body.revisionId ?? 'old-1');
      await route.fulfill({
        json: {
          pageId: 'fixture-page',
          resourceId: 'fixture-resource',
          revisionId: revId,
          revisionNumber: revId === 'old-2' ? 1 : 2,
          isDraft: true,
          document: buildAuthoringFixtureDoc(revId, `历史正文 ${revId}`),
        },
      });
      return;
    }
    await route.fulfill({ status: 404, json: { error: 'unknown authoring fixture' } });
  });
}

test('manual edits persist in IndexedDB across reload, recover from lost-ack via retry and stay isolated per operator', async ({
  page,
  context,
}): Promise<void> => {
  const identityA = createTestIdentity('storage-a');
  const record = await loadPlaygroundPageRecord('golden-dashboard-detail-table', {
    resourceId: 'res-storage-1',
    revisionNumber: 1,
    isDraft: true,
  });

  await injectRuntimeConfig(page, identityA);
  await installEmptyDqe(page);
  await installAssetRoutes(page, { records: [record] });
  await installAuthoringFixtureRoutes(page);

  await page.goto('/dialogue');
  await page.getByLabel('嵌入工作台', { exact: true }).check();
  await page.getByRole('button', { name: 'draft-a', exact: true }).click();
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeVisible();

  await page.getByRole('button', { name: '展开配置栏', exact: true }).click();
  await page.locator('[data-order-component]').first().click();

  const titleInput = page.getByLabel('组件标题');
  await titleInput.fill('离线受保护标题');
  await titleInput.press('Enter');
  await expect(page.getByTestId('workbench-save-status')).toContainText('未保存');
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeEnabled();

  await page.evaluate((): void =>
    history.replaceState(null, '', '/dialogue?page=fixture-page&resource=fixture-resource'),
  );
  await page.reload();
  await page.getByLabel('嵌入工作台', { exact: true }).check();
  await page.getByRole('button', { name: '展开配置栏', exact: true }).click();
  await page.locator('[data-order-component]').first().click();
  await expect(page.getByLabel('组件标题')).toHaveValue('离线受保护标题');
  await expect(page.getByTestId('workbench-save-status')).toContainText('未保存');

  await page.getByLabel('同步替身场景').selectOption('lost-ack');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(page.getByTestId('authoring-save-state')).toContainText('保存结果未确认');

  await page.getByLabel('同步替身场景').selectOption('delay');
  await page.getByRole('button', { name: '检查保存状态', exact: true }).click();
  await expect(page.getByTestId('authoring-save-state')).toContainText('草稿已保存。');

  const peer = await context.newPage();
  const identityB = createTestIdentity('storage-b');
  await injectRuntimeConfig(peer, identityB);
  await installEmptyDqe(peer);
  await installAssetRoutes(peer, { records: [record] });
  await installAuthoringFixtureRoutes(peer);
  await peer.goto('/dialogue');
  await peer.getByLabel('嵌入工作台', { exact: true }).check();
  await peer.getByRole('button', { name: 'draft-a', exact: true }).click();
  await peer.getByRole('button', { name: '展开配置栏', exact: true }).click();
  await peer.locator('[data-order-component]').first().click();
  await expect(peer.getByLabel('组件标题')).not.toHaveValue('离线受保护标题');
  await peer.close();
});

test('corrupt or incompatible IndexedDB record is skipped cleanly while preserving the original entry', async ({
  page,
}): Promise<void> => {
  const identity = createTestIdentity('recovery');
  const warnings: string[] = [];
  page.on('console', (message): void => {
    if (message.type() === 'warning') {
      warnings.push(message.text());
    }
  });
  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await installAuthoringFixtureRoutes(page);

  await page.goto('/dialogue');
  await page.getByLabel('嵌入工作台', { exact: true }).check();
  await page.getByRole('button', { name: 'draft-a', exact: true }).click();
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '展开配置栏', exact: true }).click();
  await page.locator('[data-order-component]').first().click();
  const titleInput = page.getByLabel('组件标题');
  await titleInput.fill('待损坏本地记录');
  await titleInput.press('Enter');
  await expect(page.getByTestId('workbench-save-status')).toContainText('未保存');

  const poisonedKey = JSON.stringify([identity.operatorId, identity.workspaceId, 'dialogue-draft']);
  await page.evaluate(
    async ({ key, opId, wsId }): Promise<void> => {
      const req = indexedDB.open('metriccanvas-authoring', 1);
      const db = await new Promise<IDBDatabase>((resolve, reject): void => {
        req.onupgradeneeded = (): IDBObjectStore => req.result.createObjectStore('work');
        req.onsuccess = (): void => resolve(req.result);
        req.onerror = (): void => reject(req.error);
      });
      const keys = await new Promise<IDBValidKey[]>((resolve, reject): void => {
        const readTx = db.transaction('work', 'readonly');
        const getAllKeys = readTx.objectStore('work').getAllKeys();
        getAllKeys.onsuccess = (): void => resolve(getAllKeys.result);
        getAllKeys.onerror = (): void => reject(getAllKeys.error);
      });
      const targetKey = keys[0] ?? key;
      const tx = db.transaction('work', 'readwrite');
      tx.objectStore('work').put(
        {
          version: 1,
          value: {
            format: 1,
            scope: { actorId: opId, workspaceId: wsId, pageId: 'corrupted' },
            base: null,
            draft: null,
            queue: [],
          },
        },
        targetKey,
      );
      await new Promise<void>((resolve, reject): void => {
        tx.oncomplete = (): void => resolve();
        tx.onerror = (): void => reject(tx.error);
      });
      db.close();
    },
    { key: poisonedKey, opId: identity.operatorId, wsId: identity.workspaceId },
  );

  await page.reload();
  await page.getByLabel('嵌入工作台', { exact: true }).check();
  await page.getByRole('button', { name: 'draft-a', exact: true }).click();
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '展开配置栏', exact: true }).click();
  await page.locator('[data-order-component]').first().click();
  await expect(page.getByLabel('组件标题')).not.toHaveValue('待损坏本地记录');
  await expect.poll((): boolean => warnings.some((text): boolean => text.includes('本地创作记录已损坏或不兼容'))).toBe(true);

  const preserved = await page.evaluate(async (): Promise<string> => {
    const req = indexedDB.open('metriccanvas-authoring', 1);
    const db = await new Promise<IDBDatabase>((resolve): void => {
      req.onsuccess = (): void => resolve(req.result);
    });
    const keys = await new Promise<IDBValidKey[]>((resolve): void => {
      const getAll = db.transaction('work', 'readonly').objectStore('work').getAll();
      getAll.onsuccess = (): void => resolve(getAll.result as IDBValidKey[]);
    });
    db.close();
    return JSON.stringify(keys);
  });
  expect(preserved).toContain('corrupted');
});

test('dialogue history lists saved revisions and restores an earlier revision as a new draft', async ({
  page,
}): Promise<void> => {
  const identity = createTestIdentity('history');
  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await installAuthoringFixtureRoutes(page);

  await page.goto('/dialogue');
  await page.getByLabel('启用历史替身', { exact: true }).check();
  await page.getByLabel('嵌入工作台', { exact: true }).check();
  await page.getByRole('button', { name: 'draft-a', exact: true }).click();
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeVisible();

  await page.getByRole('button', { name: '更多', exact: true }).click();
  await page.getByRole('button', { name: '页面历史', exact: true }).click();

  const historyRegion = page.getByRole('region', { name: '页面修订历史', exact: true });
  await expect(historyRegion).toBeVisible();
  await historyRegion.getByRole('button', { name: '加载更多历史', exact: true }).click();
  await expect(
    historyRegion.getByRole('button', { name: '恢复 old-2', exact: true }),
  ).toBeVisible();
  await historyRegion.getByRole('button', { name: '恢复 old-1', exact: true }).click();
  await expect(historyRegion).toContainText('已将历史内容作为新操作加入同步队列');
});
