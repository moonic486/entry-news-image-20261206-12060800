// Writes this repository's front page, entry.png, to the grader's /output/entry.png.
// Node 22, standard library only. Locally: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// The program ships the image it drew, so the only work at grading time is to prove the file is a
// whole PNG within the gate's limits and copy its exact bytes out. Both runs therefore write the
// same bytes; nothing here reads the network, the clock or a random source.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_BYTES = 1_048_576; // 1 MiB
const MAX_SIDE = 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SOURCE = new URL('./entry.png', import.meta.url);

// CRC-32 (ISO 3309), for checking every PNG chunk the way the gate does.
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(bytes: Buffer, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The image's width and height, after proving every chunk and its checksum. Throws on a bad file. */
function readPng(bytes: Buffer): { width: number; height: number } {
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('not a PNG');
  if (bytes.length > MAX_BYTES) throw new Error(`image is ${bytes.length} bytes (max ${MAX_BYTES})`);
  let at = 8;
  let size: { width: number; height: number } | null = null;
  let ended = false;
  while (at + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString('ascii', at + 4, at + 8);
    const dataEnd = at + 8 + length;
    if (dataEnd + 4 > bytes.length) throw new Error(`truncated ${type} chunk`);
    if (bytes.readUInt32BE(dataEnd) !== crc32(bytes, at + 4, dataEnd)) throw new Error(`bad CRC in ${type} chunk`);
    if (type === 'IHDR') {
      const width = bytes.readUInt32BE(at + 8);
      const height = bytes.readUInt32BE(at + 12);
      if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) {
        throw new Error(`image is ${width}x${height} (max ${MAX_SIDE}x${MAX_SIDE})`);
      }
      size = { width, height };
    }
    if (type === 'IEND') {
      ended = true;
      at = dataEnd + 4;
      break;
    }
    at = dataEnd + 4;
  }
  if (!size) throw new Error('no IHDR chunk');
  if (!ended) throw new Error('no IEND chunk');
  if (at !== bytes.length) throw new Error(`${bytes.length - at} bytes after IEND`);
  return size;
}

const png = readFileSync(SOURCE);
const { width, height } = readPng(png);
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const target = join(outputDir, 'entry.png');
const temporary = join(outputDir, `entry.${process.pid}.tmp`);

mkdirSync(outputDir, { recursive: true });
try {
  writeFileSync(temporary, png);
  renameSync(temporary, target);
} catch (error) {
  rmSync(temporary, { force: true });
  throw error;
}

// Read the destination back: a second run must find the same bytes the repository ships.
const written = readFileSync(target);
if (!written.equals(png)) throw new Error('written entry.png differs from the repository image');

const digest = createHash('sha256').update(png).digest('hex');
console.log(`main.ts: ${target} · ${width}x${height} · ${png.length} bytes · sha256 ${digest}`);
