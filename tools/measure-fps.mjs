// 실제 Chrome 창에서 지구를 5초씩 돌리며 프레임 간격을 잰다. 먼저 `npm run dev` 를 켠다.
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion'] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
await page.goto('http://localhost:5190/?q=KOR');
await page.bringToFront();
await page.waitForSelector('canvas[data-sharp]');
console.log(browser.version(), await page.evaluate(() => {
  const gl = document.createElement('canvas').getContext('webgl2');
  return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
}));
for (const [name, all, zoom] of [['첫 화면', false, 1], ['모든 나라를 켠 지구', true, 1], ['모두 켜고 4배 확대', true, 4]]) {
  await page.evaluate(([all, zoom]) => {
    if (all) window.wm.lit(Array.from({ length: 194 }, (_, i) => i + 1));
    window.wm.look(20, 40, window.wm.home() * zoom);
    const t = (window.times = []); let on = (window.on = { v: true });
    requestAnimationFrame(function f(now) { t.push([now, window.wm.drawn()]); if (on.v) requestAnimationFrame(f); });
  }, [all, zoom]);
  await page.mouse.move(720, 500);
  await page.mouse.down();
  const end = Date.now() + 5000;
  for (let k = 0; Date.now() < end; k++) { void page.mouse.move(720 + Math.sin(k / 80) * 500, 500 + Math.sin(k / 54) * 60).catch(() => {}); await new Promise((r) => setTimeout(r, 8)); }
  await page.mouse.up();
  const r = await page.evaluate(() => {
    window.on.v = false;
    const t = window.times.slice(5), gaps = t.slice(1).map((v, i) => v[0] - t[i][0]).sort((a, b) => a - b), ms = t.at(-1)[0] - t[0][0];
    return { fps: (gaps.length / ms) * 1000, drawn: ((t.at(-1)[1] - t[0][1]) / ms) * 1000, p95: gaps[Math.floor(gaps.length * 0.95)], slow: gaps.filter((g) => g > 25).length, n: gaps.length };
  });
  console.log(`${name}: ${r.fps.toFixed(1)}fps, 새로 그린 횟수 초당 ${r.drawn.toFixed(1)}, 프레임 간격 p95 ${r.p95.toFixed(1)}ms, 25ms 넘은 프레임 ${r.slow}/${r.n}`);
}
await browser.close();
