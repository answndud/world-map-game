// 화면에 나오는 글자만 담은 글꼴을 만든다. 문구를 바꾸면 다시 실행한다.
import { readFileSync, writeFileSync } from 'node:fs';
import subsetFont from 'subset-font';
import { screenText } from './screen-text.mjs';

const font = readFileSync('data/raw/GowunBatang-Regular.ttf');
const out = await subsetFont(font, screenText(), { targetFormat: 'woff2' });
writeFileSync('web/public/fonts/batang.woff2', out);
writeFileSync('tools/glyphs.txt', screenText());
console.log(`글꼴 ${(out.length / 1024).toFixed(0)}KB, 글자 ${[...screenText()].length}개`);
