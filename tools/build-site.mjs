// Cloudflare Pages에 올릴 파일을 edge/site/dist 에 모은다. 먼저 `npm run build` 를 한다.
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const from = 'web/dist', to = 'edge/site/dist', origin = readFileSync('deploy/origin', 'utf8').trim();
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true, filter: (f) => !f.endsWith('.br') }); // 압축은 Cloudflare가 한다
for (const f of ['_worker.js', '_routes.json', '_headers', '404.html']) cpSync(`edge/site/${f}`, `${to}/${f}`);
writeFileSync(`${to}/index.html`, readFileSync(`${from}/index.html`, 'utf8').replaceAll('%ORIGIN%', origin));
