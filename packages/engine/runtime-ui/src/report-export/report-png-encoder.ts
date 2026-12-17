import { Zlib } from 'fflate';

export const PNG_FILE_LIMIT = 128 * 1024 * 1024;
export const PNG_MAX_WIDTH = 8192;
export const PNG_MAX_HEIGHT = 32_767;
export const PNG_MAX_PIXELS = 128 * 1024 * 1024;
const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const crcTable = Uint32Array.from({ length: 256 }, (_, index): number => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) {
    crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return crc >>> 0;
});

function chunk(kind: string, bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const output = new Uint8Array(bytes.length + 12);
  const view = new DataView(output.buffer);
  view.setUint32(0, bytes.length);
  output.set(
    Array.from(kind, (ch): number => ch.charCodeAt(0)),
    4,
  );
  output.set(bytes, 8);
  let crc = 0xffffffff;
  for (let index = 4; index < output.length - 4; index++) {
    crc = crcTable[(crc ^ output[index]) & 255] ^ (crc >>> 8);
  }
  view.setUint32(output.length - 4, (crc ^ 0xffffffff) >>> 0);
  return output;
}

function isValidPngDimensions(width: number, height: number): boolean {
  const validWidth = Number.isSafeInteger(width) && width >= 1 && width <= PNG_MAX_WIDTH;
  const validHeight = Number.isSafeInteger(height) && height >= 1 && height <= PNG_MAX_HEIGHT;
  return validWidth && validHeight && width * height <= PNG_MAX_PIXELS;
}

function isValidPngStrip(
  rowCount: number,
  rows: number,
  height: number,
  width: number,
  byteLength: number,
): boolean {
  if (!Number.isInteger(rowCount) || rowCount < 1) {
    return false;
  }
  return rows + rowCount <= height && byteLength === width * rowCount * 4;
}

export function validatePngSize(width: number, height: number): void {
  if (!isValidPngDimensions(width, height)) {
    throw Error('当前报告尺寸超出图片导出支持范围');
  }
}

export function assertPngByteLimit(bytes: number, byteLimit = PNG_FILE_LIMIT): void {
  if (bytes > byteLimit) {
    throw Error('图片文件超过 128 MiB 导出上限');
  }
}

interface PngEncoder {
  readonly rows: number;
  push: (rgba: Uint8ClampedArray | Uint8Array, rowCount: number) => void;
  finish: () => Blob;
}

/** One PNG, one zlib stream. Only bounded RGBA strips and compressed file chunks are retained.
 * Opaque screenshots use RGB8 + Sub filtering; row filtering never depends on block boundaries.
 */
export function createPngEncoder(width: number, height: number, byteLimit = PNG_FILE_LIMIT): PngEncoder {
  validatePngSize(width, height);
  const parts: Uint8Array<ArrayBuffer>[] = [signature];
  let bytes = signature.length;
  let rows = 0;
  let finished = false;
  let failed = false;
  const append = (part: Uint8Array<ArrayBuffer>): void => {
    bytes += part.length;
    if (bytes > byteLimit) {
      failed = true;
      parts.length = 0;
      assertPngByteLimit(bytes, byteLimit);
    }
    parts.push(part);
  };
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = 2;
  append(chunk('IHDR', header));
  const compressor = new Zlib({ level: 1 }, (data): void => {
    if (data.length) {
      append(chunk('IDAT', data));
    }
  });
  const stride = (width * 3) + 1;
  const stripRows = 16;
  const filtered = new Uint8Array(stride * stripRows);
  return {
    get rows(): number {
      return rows;
    },
    push(rgba: Uint8ClampedArray | Uint8Array, rowCount: number): void {
      if (finished || failed || !isValidPngStrip(rowCount, rows, height, width, rgba.length)) {
        throw Error('图片像素行数或编码顺序无效');
      }
      // Reuse one bounded strip buffer to avoid per-strip allocations and unroll RGB Sub filtering.
      for (let first = 0; first < rowCount; first += stripRows) {
        const count = Math.min(stripRows, rowCount - first);
        for (let row = 0; row < count; row++) {
          let dest = row * stride;
          filtered[dest++] = 1;
          let source = (first + row) * width * 4;
          let prevR = 0;
          let prevG = 0;
          let prevB = 0;
          for (let x = 0; x < width; x++) {
            const r = rgba[source];
            const g = rgba[source + 1];
            const b = rgba[source + 2];
            filtered[dest++] = r - prevR;
            filtered[dest++] = g - prevG;
            filtered[dest++] = b - prevB;
            prevR = r;
            prevG = g;
            prevB = b;
            source += 4;
          }
        }
        compressor.push(
          count === stripRows ? filtered : filtered.subarray(0, stride * count),
          false,
        );
      }
      rows += rowCount;
    },
    finish(): Blob {
      if (finished || failed || rows !== height) {
        throw Error('图片像素尚未全部编码');
      }
      finished = true;
      compressor.push(new Uint8Array(), true);
      append(chunk('IEND', new Uint8Array()));
      const result = new Blob(parts, { type: 'image/png' });
      parts.length = 0;
      return result;
    },
  };
}
