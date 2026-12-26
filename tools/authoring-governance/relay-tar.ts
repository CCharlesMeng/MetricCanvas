/**
 * Deterministic, portable, zero-xattr USTAR `.tar.gz` writer and reader using only Node 22+ built-ins.
 * Eliminates macOS `._*` AppleDouble pollution and OS `tar` behavioral differences.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const BLOCK_SIZE = 512;

function writeOctal(buf: Buffer, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, '0');
  buf.write(str, offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

function splitTarPath(relPath: string): { name: string; prefix: string } {
  const bytes = Buffer.byteLength(relPath, 'utf8');
  if (bytes <= 100) {
    return { name: relPath, prefix: '' };
  }
  const slashIdx = relPath.lastIndexOf('/', 155);
  if (slashIdx <= 0) {
    throw new Error(`Tar path segment exceeds USTAR limit: ${relPath}`);
  }
  const prefix = relPath.slice(0, slashIdx);
  const name = relPath.slice(slashIdx + 1);
  if (Buffer.byteLength(prefix, 'utf8') > 155 || Buffer.byteLength(name, 'utf8') > 100) {
    throw new Error(`Tar path exceeds USTAR prefix+name limit: ${relPath}`);
  }
  return { name, prefix };
}

function buildUstarHeader(relPath: string, size: number): Buffer {
  const header = Buffer.alloc(BLOCK_SIZE, 0);
  const { name, prefix } = splitTarPath(relPath);
  header.write(name, 0, 100, 'utf8');
  writeOctal(header, 100, 8, 0o644);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header.write('0', 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  if (prefix) {
    header.write(prefix, 345, 155, 'utf8');
  }

  let checksum = 0;
  for (let i = 0; i < BLOCK_SIZE; i++) {
    checksum += header[i];
  }
  const chkStr = checksum.toString(8).padStart(6, '0');
  header.write(chkStr, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

export function createDeterministicTarGz(
  rootDir: string,
  relativePaths: readonly string[],
): Buffer {
  const chunks: Buffer[] = [];
  // Group files by extension and directory so deflate's 32KB sliding window shares dictionary across JSON/Markdown.
  const ordered = [...relativePaths].sort(
    (a, b): number =>
      extname(a).localeCompare(extname(b)) ||
      dirname(a).localeCompare(dirname(b)) ||
      a.localeCompare(b),
  );
  for (const rel of ordered) {
    const content = readFileSync(join(rootDir, rel));
    chunks.push(buildUstarHeader(rel, content.length));
    chunks.push(content);
    const remainder = content.length % BLOCK_SIZE;
    if (remainder > 0) {
      chunks.push(Buffer.alloc(BLOCK_SIZE - remainder, 0));
    }
  }
  chunks.push(Buffer.alloc(BLOCK_SIZE * 2, 0));
  const tarBytes = Buffer.concat(chunks);
  // Smaller deflate blocks compress the mixed CLI, JSON and Markdown payload better.
  const gz = gzipSync(tarBytes, { level: 9, memLevel: 6 });
  // Normalize gzip header mtime (bytes 4..7) and OS flag (byte 9 = 0xff unknown) for bit-reproducibility
  gz[4] = 0;
  gz[5] = 0;
  gz[6] = 0;
  gz[7] = 0;
  gz[9] = 0xff;
  return gz;
}

function readCString(buf: Buffer, start: number, len: number): string {
  const slice = buf.subarray(start, start + len);
  const nul = slice.indexOf(0);
  return (nul >= 0 ? slice.subarray(0, nul) : slice).toString('utf8');
}

function isUnsafeArchiveRelPath(relPath: string): boolean {
  if (!relPath || relPath.startsWith('/') || relPath.includes('\\')) {
    return true;
  }
  return relPath.split('/').includes('..');
}

function safeTargetPath(destRoot: string, relPath: string): string {
  if (isUnsafeArchiveRelPath(relPath)) {
    throw new Error(`Unsafe archive entry path: ${relPath}`);
  }
  const resolvedRoot = resolve(destRoot);
  const target = resolve(resolvedRoot, normalize(relPath));
  if (!target.startsWith(`${resolvedRoot}${sep}`)) {
    throw new Error(`Archive path escapes destination: ${relPath}`);
  }
  return target;
}

// The two CLI profiles currently ship below 500 KB compressed, 1.7 MB as tar and 100 files.
const MAX_RELAY_ARCHIVE_BYTES = 2_000_000;
const MAX_RELAY_FILES = 1024;

interface ArchiveFile {
  relPath: string;
  target: string;
  content: Buffer;
}

// Validate the entire file list before writing. Content views share the bounded tar buffer.
function readArchiveFiles(tar: Buffer, destDir: string): ArchiveFile[] {
  const files: ArchiveFile[] = [];
  let offset = 0;
  while (offset + BLOCK_SIZE <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK_SIZE);
    offset += BLOCK_SIZE;
    if (header.every((b): b is 0 => b === 0)) {
      break;
    }
    const name = readCString(header, 0, 100);
    const prefix = readCString(header, 345, 155);
    const relPath = prefix ? `${prefix}/${name}` : name;
    const sizeStr = readCString(header, 124, 12).trim();
    const size = sizeStr === '' ? 0 : Number.parseInt(sizeStr, 8);
    if (!Number.isSafeInteger(size) || size < 0 || size > tar.length - offset) {
      throw new Error('Invalid Relay archive file size');
    }
    const typeFlag = String.fromCharCode(header[156]);
    if (typeFlag === '0' || typeFlag === '\0') {
      if (files.length >= MAX_RELAY_FILES) {
        throw new Error('Too many Relay archive files');
      }
      files.push({
        relPath,
        target: safeTargetPath(destDir, relPath),
        content: tar.subarray(offset, offset + size),
      });
    }
    offset += Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;
  }
  return files;
}

export function extractTarGz(archiveBytes: Buffer, destDir: string): string[] {
  if (archiveBytes.byteLength > MAX_RELAY_ARCHIVE_BYTES) {
    throw new Error('Relay archive too large');
  }
  const tar = gunzipSync(archiveBytes, { maxOutputLength: 8_000_000 });
  const files = readArchiveFiles(tar, destDir);
  for (const { target, content } of files) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return files.map((file): string => file.relPath);
}
