// Generates public/icon-192.png and public/icon-512.png from the same design
// as public/icon.svg, using only Node built-ins (no image dependencies).
// The PNGs are build artifacts (gitignored) so the repository stays text-only;
// npm runs this automatically via the predev/prebuild hooks.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

// Design in the 48x48 viewBox of icon.svg.
const BG = [250, 248, 244];
const LINES = [
  [12, 14, 19, 20],
  [36, 14, 29, 20],
  [13, 35, 19, 28],
  [36, 34, 29, 28],
];
const LINE_COLOR = [148, 163, 184];
const LINE_HALF_WIDTH = 1.2;
const CIRCLES = [
  [24, 24, 7, [15, 118, 110]],
  [8, 10, 5, [138, 147, 138]],
  [40, 10, 5, [168, 176, 164]],
  [9, 39, 5, [138, 147, 138]],
  [40, 38, 5, [168, 176, 164]],
];

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function colorAt(x, y) {
  for (const [cx, cy, r, color] of CIRCLES) {
    if (Math.hypot(x - cx, y - cy) <= r) return color;
  }
  for (const [x1, y1, x2, y2] of LINES) {
    if (distToSegment(x, y, x1, y1, x2, y2) <= LINE_HALF_WIDTH) return LINE_COLOR;
  }
  return BG;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function renderPng(size) {
  const SS = 2; // supersampling for smooth edges
  const raw = Buffer.alloc(size * (1 + size * 3));
  for (let py = 0; py < size; py++) {
    const rowStart = py * (1 + size * 3);
    raw[rowStart] = 0; // filter: none
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = ((px + (sx + 0.5) / SS) / size) * 48;
          const y = ((py + (sy + 0.5) / SS) / size) * 48;
          const [cr, cg, cb] = colorAt(x, y);
          r += cr; g += cg; b += cb;
        }
      }
      const i = rowStart + 1 + px * 3;
      raw[i] = Math.round(r / (SS * SS));
      raw[i + 1] = Math.round(g / (SS * SS));
      raw[i + 2] = Math.round(b / (SS * SS));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [192, 512]) {
  const path = join(publicDir, `icon-${size}.png`);
  writeFileSync(path, renderPng(size));
  console.log(`generated ${path}`);
}
