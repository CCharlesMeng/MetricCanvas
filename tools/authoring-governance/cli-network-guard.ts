import dgram from 'node:dgram';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';

function blocked(): never {
  const err = new Error('PRODUCT_NETWORK_FORBIDDEN') as Error & { code?: string };
  err.code = 'PRODUCT_NETWORK_FORBIDDEN';
  throw err;
}

(net as unknown as Record<string, unknown>).connect = blocked;
(net as unknown as Record<string, unknown>).createConnection = blocked;
(net.Socket.prototype as unknown as Record<string, unknown>).connect = blocked;
(tls as unknown as Record<string, unknown>).connect = blocked;
(http as unknown as Record<string, unknown>).request = blocked;
(http as unknown as Record<string, unknown>).get = blocked;
(https as unknown as Record<string, unknown>).request = blocked;
(https as unknown as Record<string, unknown>).get = blocked;
(dgram as unknown as Record<string, unknown>).createSocket = blocked;
(dns as unknown as Record<string, unknown>).lookup = blocked;
(dns as unknown as Record<string, unknown>).resolve = blocked;
(globalThis as unknown as Record<string, unknown>).fetch = blocked;
syncBuiltinESMExports();
