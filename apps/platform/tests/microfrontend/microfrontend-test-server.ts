import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import type { AddressInfo } from 'node:net';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

export interface StaticTestServer {
  origin: string;
  close: () => Promise<void>;
}

export async function startStaticTestServer(
  rootDir: string,
  extraHandler?: (req: IncomingMessage, res: ServerResponse) => Promise<boolean> | boolean,
): Promise<StaticTestServer> {
  const normalizedRoot = resolve(rootDir);
  const server = createServer(async (req, res): Promise<void> => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (extraHandler && (await extraHandler(req, res))) {
      return;
    }
    const reqPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    const relative = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    const resolved = resolve(normalizedRoot, relative);
    if (resolved !== normalizedRoot && !resolved.startsWith(`${normalizedRoot}${sep}`)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const info = await stat(resolved);
      const file = info.isDirectory() ? resolve(resolved, 'index.html') : resolved;
      const body = await readFile(file);
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[extname(file)] ?? 'application/octet-stream',
      });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolveReady): typeof server =>
    server.listen(0, '127.0.0.1', resolveReady),
  );
  const address = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: (): Promise<void> =>
      new Promise<void>((resolveClose, rejectClose): typeof server =>
        server.close((err): void => (err ? rejectClose(err) : resolveClose())),
      ),
  };
}

export async function composeTestDeployment(options: {
  platform: string;
  adapter: string;
  output: string;
}): Promise<void> {
  const scriptUrl = new URL('../../scripts/compose-deployment.mjs', import.meta.url).href;
  const mod = (await import(scriptUrl)) as {
    composeDeployment: (opts: { platform: string; adapter: string; output: string }) => unknown;
  };
  mod.composeDeployment(options);
}
