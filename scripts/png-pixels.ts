/**
 * Minimal PNG reader — enough to sample pixels out of the screenshots this
 * repository commits as AC1/AC2 evidence.
 *
 * Why hand-rolled: without it, "the 90% bar is yellow" is a claim a human
 * eyeballs. With it, `tests/screenshots.spec.ts` can fail the build when the
 * committed pixels say otherwise, and a mutant colour constant turns the suite
 * red instead of producing a subtly different screenshot nobody notices.
 *
 * Scope: 8-bit, non-interlaced PNG (what headless Chromium/Edge emits), with
 * colour types 2 (RGB) and 6 (RGBA). Deflate is done with node:zlib, so there
 * is no third-party dependency — the ticket forbids adding one.
 *
 * It is `.ts` rather than `.js` on purpose: `scripts/shoot.mjs` and two specs
 * import it, and a hand-written `.d.ts` next to it would be a second thing that
 * can drift from the implementation. Node 22 strips the types when running it
 * directly, and Vite/Vitest compile it for the tests.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

const CHUNK_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface PngImage {
  width: number;
  height: number;
  channels: number;
  pixels: Buffer;
}

export interface PngChunk {
  type: string;
  data: Buffer;
}

// CRC-32 as PNG uses it (ISO 3309 polynomial, reflected). Implemented rather
// than stubbed: a chunk check that always returns true is worse than no check,
// because it reads like validation while disabling it.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(...parts: Buffer[]): number {
  let c = 0xffffffff;
  for (const part of parts) {
    for (const byte of part) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Chunks of a PNG, each one's stored CRC verified against a recomputed one. */
export function pngChunks(buf: Buffer): PngChunk[] {
  if (!buf.subarray(0, 8).equals(CHUNK_SIGNATURE)) throw new Error("not a PNG");
  const chunks: PngChunk[] = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString("ascii");
    const data = buf.subarray(off + 8, off + 8 + len);
    if (off + 8 + len + 4 > buf.length) throw new Error("truncated chunk");
    const storedCrc = buf.readUInt32BE(off + 8 + len);
    const actualCrc = crc32(buf.subarray(off + 4, off + 8), data);
    if (storedCrc !== actualCrc) {
      throw new Error(`CRC mismatch in ${type} chunk (stored ${storedCrc}, computed ${actualCrc})`);
    }
    chunks.push({ type, data });
    off += 8 + len + 4;
  }
  return chunks;
}

/** Paeth predictor from the PNG spec, section 9.2. */
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decodes a PNG held in memory.
 *
 * The byte layer is separate from `readPng` on purpose: the decoder's own
 * self-test (tests/png-pixels.spec.ts) can then feed it buffers directly
 * instead of writing ~20 temp files per run. Writing and recursively deleting
 * that many files turned out to trip the sandbox's bulk-delete guard whenever
 * the suite is started repeatedly (mutcheck runs vitest 30+ times), which made
 * the self-test itself the flaky part of the evidence chain.
 */
export function decodePng(buf: Buffer): PngImage {
  const chunks = pngChunks(buf);
  const ihdr = chunks.find((c) => c.type === "IHDR");
  if (!ihdr) throw new Error("missing IHDR");
  const width = ihdr.data.readUInt32BE(0);
  const height = ihdr.data.readUInt32BE(4);
  const bitDepth = ihdr.data[8];
  const colorType = ihdr.data[9];
  const compression = ihdr.data[10];
  const filter = ihdr.data[11];
  const interlace = ihdr.data[12];
  if (bitDepth !== 8) throw new Error(`unsupported bit depth ${bitDepth}`);
  if (compression !== 0 || filter !== 0) throw new Error("unsupported compression/filter method");
  if (interlace !== 0) throw new Error("interlaced PNG (Adam7) is not supported");
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!channels) throw new Error(`unsupported colour type ${colorType}`);

  const idat = Buffer.concat(chunks.filter((c) => c.type === "IDAT").map((c) => c.data));
  const raw = inflateSync(idat);

  const bpp = channels; // 8-bit channels
  const stride = width * bpp;
  if (raw.length !== (stride + 1) * height) {
    throw new Error(`raw size ${raw.length} does not match ${width}x${height}`);
  }

  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filterType = raw[y * (stride + 1)];
    const lineStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const rawByte = raw[lineStart + x];
      const left = x >= bpp ? out[outStart + x - bpp] : 0;
      const up = y > 0 ? out[outStart - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? out[outStart - stride + x - bpp] : 0;
      let value: number;
      switch (filterType) {
        case 0:
          value = rawByte;
          break;
        case 1:
          value = rawByte + left;
          break;
        case 2:
          value = rawByte + up;
          break;
        case 3:
          value = rawByte + ((left + up) >> 1);
          break;
        case 4:
          value = rawByte + paeth(left, up, upLeft);
          break;
        default:
          throw new Error(`unknown scanline filter ${filterType}`);
      }
      out[outStart + x] = value & 0xff;
    }
  }

  return { width, height, channels, pixels: out };
}

/** Read a PNG file from disk and decode it (thin wrapper over `decodePng`). */
export function readPng(path: string): PngImage {
  return decodePng(readFileSync(path));
}

/** "#rrggbb" -> [r, g, b] */
export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`bad hex ${hex}`);
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

/**
 * How many pixels in the image match `hex` exactly.
 *
 * Exact match, no tolerance: these are flat CSS fills, so the sampled colour is
 * either the declared hex or the browser changed something — which is precisely
 * what needs to be visible.
 */
export function countExactPixels(img: PngImage, hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  let n = 0;
  for (let i = 0; i < img.pixels.length; i += img.channels) {
    if (img.pixels[i] === r && img.pixels[i + 1] === g && img.pixels[i + 2] === b) n += 1;
  }
  return n;
}

/** sha256 of a file, for the evidence manifest. */
export function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/**
 * sha256 of a **text** file after normalizing line endings.
 *
 * 为什么不能用原始字节：交付仓库在客户机器上检出时，git 会把 CRLF 归一成 LF
 * （提交时也一样）。本机 index.html / vite.config.ts 是 CRLF，入仓后变 LF，
 * 原始哈希必然不同——于是「源码指纹」在全新 clone 里对不上，
 * 客户跑测试看到的是红，而这跟「有人偷偷改过源码」完全是两件事。
 * 指纹要证明的是内容没被改过，不是换行风格没被改过。
 * 二进制（PNG）仍用 sha256：字节就是内容。
 */
export function sha256Text(path: string): string {
  const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  return createHash("sha256").update(text, "utf8").digest("hex");
}
