import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import {
  readSession,
  resolveRepoRoot,
  sanitizeSegment,
  sessionDirFor,
  sleep,
} from './lib.mjs';

const PLAYGROUND_READY_SELECTOR =
  '.page-frame > .error-page, [data-component], [data-section-id], [data-ioc-header], [role="complementary"]';

export function loadPlaywright(repoRoot) {
  const candidates = [
    resolve(repoRoot, 'apps/playground/package.json'),
    resolve(repoRoot, 'packages/embed/package.json'),
  ];
  for (const manifest of candidates) {
    if (!existsSync(manifest)) continue;
    try {
      const require = createRequire(manifest);
      return require('@playwright/test');
    } catch {
      // Try next workspace package manifest.
    }
  }
  throw new Error(
    `Unable to resolve @playwright/test from ${candidates.join(' or ')}. Run pnpm install first.`,
  );
}

export function resolveTargetUrl(appUrl, pageArg) {
  const trimmed = String(pageArg ?? '').trim();
  if (!trimmed) {
    throw new Error('Missing required --page <page-id> argument');
  }
  const base = appUrl.replace(/\/+$/, '');
  if (trimmed.startsWith('/')) {
    return `${base}${trimmed}`;
  }
  return `${base}/pages/${trimmed}`;
}

export function screenshotNameFor(pageArg) {
  const stem = String(pageArg ?? '')
    .replace(/^\/+/, '')
    .replace(/^pages\//, '')
    .split(/[?#]/)[0];
  return `screenshot-${sanitizeSegment(stem || 'page')}.png`;
}

async function launchChromium(chromium) {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    return await chromium.launch({ headless: true, channel: 'chrome' });
  }
}

function attachPageObservers(page) {
  const consoleErrors = [];
  const consoleWarnings = [];
  const pageErrors = [];
  const failedRequests = [];

  page.on('console', (message) => {
    const type = message.type();
    if (type === 'error') consoleErrors.push(message.text());
    else if (type === 'warning') consoleWarnings.push(message.text());
  });
  page.on('pageerror', (error) => {
    pageErrors.push(error instanceof Error ? error.message : String(error));
  });
  page.on('requestfailed', (request) => {
    failedRequests.push({
      url: request.url(),
      method: request.method(),
      failureText: request.failure()?.errorText ?? 'requestfailed',
    });
  });
  page.on('response', (response) => {
    if (response.status() >= 400) {
      failedRequests.push({
        url: response.url(),
        method: response.request().method(),
        status: response.status(),
      });
    }
  });

  return { consoleErrors, consoleWarnings, pageErrors, failedRequests };
}

async function waitForStableRender(page, waitMs) {
  const busy = page.locator('.page-frame [aria-busy="true"]');
  if ((await busy.count()) > 0) {
    await busy.first().waitFor({ state: 'hidden', timeout: 20_000 }).catch(() => {});
  }
  await page.locator(PLAYGROUND_READY_SELECTOR).first().waitFor({ state: 'visible', timeout: 20_000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  if (waitMs > 0) {
    await sleep(waitMs);
  }
}

async function collectDomSummary(page) {
  return page.evaluate(() => ({
    title: document.title,
    hasErrorPage: document.querySelector('.page-frame > .error-page') !== null,
    sectionCount: document.querySelectorAll('[data-section-id]').length,
    componentCount: document.querySelectorAll('[data-component]').length,
    hasIocHeader: document.querySelector('[data-ioc-header]') !== null,
  }));
}

export async function driveSession(options) {
  const repoRoot = resolveRepoRoot(options.repoRoot);
  const session = readSession(repoRoot, options.runId);
  if (session.cleanedAt) {
    throw new Error(`Session ${session.runId} was already cleaned at ${session.cleanedAt}`);
  }
  const waitMs = options.waitMs ?? 500;
  const allowErrors = Boolean(options.allowErrors);
  const targetUrl = resolveTargetUrl(session.appUrl, options.pageId);
  const sessionDir = sessionDirFor(repoRoot, session.runId);
  mkdirSync(sessionDir, { recursive: true });
  const screenshotPath = resolve(sessionDir, screenshotNameFor(options.pageId));
  const evidencePath = resolve(sessionDir, 'evidence.json');

  const { chromium } = loadPlaywright(repoRoot);
  const browser = await launchChromium(chromium);
  try {
    const context = await browser.newContext({
      viewport: { width: options.width ?? 1440, height: options.height ?? 900 },
      timezoneId: 'Asia/Shanghai',
    });
    const page = await context.newPage();
    const observers = attachPageObservers(page);

    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await waitForStableRender(page, waitMs);
    const dom = await collectDomSummary(page);
    await page.screenshot({ path: screenshotPath, fullPage: true });

    const hasRuntimeErrors =
      dom.hasErrorPage || observers.consoleErrors.length > 0 || observers.pageErrors.length > 0;
    const evidence = {
      ok: !hasRuntimeErrors,
      allowedErrors: allowErrors,
      runId: session.runId,
      surface: session.surface,
      pageId: options.pageId,
      url: targetUrl,
      finalUrl: page.url(),
      capturedAt: new Date().toISOString(),
      screenshotPath,
      evidencePath,
      ...dom,
      consoleErrors: observers.consoleErrors,
      consoleWarnings: observers.consoleWarnings,
      pageErrors: observers.pageErrors,
      failedRequests: observers.failedRequests,
    };
    writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    return evidence;
  } finally {
    await browser.close();
  }
}
