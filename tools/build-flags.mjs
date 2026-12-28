// 60초 게임에 쓰는 국기를 그림 한 장에 모은다. 국기마다 요청하면 느리고 무료 한도를 빨리 쓴다. 자리는 나라 번호 순서다.
import { readFileSync } from 'node:fs';
import sharp from 'sharp';

const W = 240, H = 160, COLS = 14, countries = JSON.parse(readFileSync('data/countries.json', 'utf8'));
const cells = await Promise.all(countries.map(async (c) => ({
  input: await sharp(`data/questions/flags/${c.iso3}.webp`).resize(W, H, { fit: 'contain', background: '#0000' }).toBuffer(),
  left: ((c.id - 1) % COLS) * W, top: Math.floor((c.id - 1) / COLS) * H,
})));
const size = { width: W * COLS, height: H * Math.ceil(countries.length / COLS), channels: 4, background: '#0000' };
const { size: bytes } = await sharp({ create: size }).composite(cells).webp({ quality: 60 }).toFile('data/questions/flag-sheet.webp');
console.log(`국기 ${countries.length}개, ${Math.round(bytes / 1024)}KB`);
