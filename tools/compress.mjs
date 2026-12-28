// 글자 파일을 미리 brotli로 압축해 둔다. 서버가 .br 을 그대로 보낸다.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, constants } from 'node:zlib';

for (const f of readdirSync('web/dist', { recursive: true }).map(String).filter((f) => /\.(js|css|json)$/.test(f)))
  writeFileSync(`web/dist/${f}.br`, brotliCompressSync(readFileSync(`web/dist/${f}`), { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }));
