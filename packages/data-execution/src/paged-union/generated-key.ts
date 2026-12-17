/** A UUID belongs to the fetched row/buffer, never to a business record across reads. */
export function createUnionUuid(): string {
  const bytes = globalThis.crypto?.getRandomValues(new Uint8Array(16));
  if (!bytes) {
    throw Object.assign(new Error('当前环境无法生成UUID行标识'), { code: 'DQE_CONFIG_ERROR' });
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (octet): string => octet.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
