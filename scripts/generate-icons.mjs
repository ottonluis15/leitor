import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = path.join(root, 'src-tauri', 'icons');
mkdirSync(iconsDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makeRoundedBookPng(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const radius = size * 0.22;
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter: None
    for (let x = 0; x < size; x++) {
      // Signed distance to rounded square background
      const qx = Math.abs(x + 0.5 - cx) - (size / 2 - radius);
      const qy = Math.abs(y + 0.5 - cy) - (size / 2 - radius);
      const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;

      const idx = rowStart + 1 + x * 4;
      if (dist > 0.5) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }

      // Background accent terracotta #C2683C
      let r = 0xc2;
      let g = 0x68;
      let b = 0x3c;
      const a = dist > -0.5 ? Math.round((0.5 - dist) * 255) : 255;

      // Cream open-book emblem inside
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;
      const inBookY = ny >= 0.28 && ny <= 0.72;
      const inLeftPage = nx >= 0.22 && nx <= 0.48 && inBookY;
      const inRightPage = nx >= 0.52 && nx <= 0.78 && inBookY;
      const isLine = (ny >= 0.39 && ny <= 0.43) || (ny >= 0.50 && ny <= 0.54) || (ny >= 0.61 && ny <= 0.64);
      const inLeftLine = nx >= 0.27 && nx <= 0.43 && isLine;
      const inRightLine = nx >= 0.57 && nx <= 0.73 && isLine;

      if (inLeftPage || inRightPage) {
        if (inLeftLine || inRightLine) {
          r = 0xc2;
          g = 0x68;
          b = 0x3c;
        } else {
          r = 0xf6;
          g = 0xef;
          b = 0xdf;
        }
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function makeIcoFromPng(pngBuf, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(1, 4); // count

  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size;
  entry[1] = size >= 256 ? 0 : size;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4); // planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(pngBuf.length, 8);
  entry.writeUInt32LE(22, 12); // offset

  return Buffer.concat([header, entry, pngBuf]);
}

const p32 = makeRoundedBookPng(32);
const p128 = makeRoundedBookPng(128);
const p256 = makeRoundedBookPng(256);

writeFileSync(path.join(iconsDir, '32x32.png'), p32);
writeFileSync(path.join(iconsDir, '128x128.png'), p128);
writeFileSync(path.join(iconsDir, '128x128@2x.png'), p256);
writeFileSync(path.join(iconsDir, 'icon.png'), p256);
writeFileSync(path.join(iconsDir, 'icon.ico'), makeIcoFromPng(p256, 256));

console.log(`[generate-icons] Ícones criados em ${iconsDir}`);
