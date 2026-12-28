// 두 화면 크기에서 대표 장면을 찍어 captures/ 에 둔다. 먼저 `npm run dev` 를 켠다.
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

mkdirSync('captures', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu'] });
const scenes = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true },
};
await Promise.all(Object.entries(scenes).map(async ([name, options]) => {
  const page = await (await browser.newContext(options)).newPage();
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(name, m.text()));
  page.on('pageerror', (e) => console.log(name, e.message));
  const shot = (s) => page.screenshot({ path: `captures/${name}-${s}.jpg`, quality: 88, type: 'jpeg' });
  const tap = async (i) => { const [x, y] = await page.evaluate((k) => window.wm.at(k), i); await (name === 'mobile' ? page.touchscreen.tap(x, y) : page.mouse.click(x, y)); };
  const settle = () => page.waitForFunction(() => !window.wm.busy());
  await page.goto('http://localhost:5190/?q=IND,EGY,VAT');
  await page.waitForSelector('canvas.ready', { timeout: 8000 });
  await page.waitForTimeout(name === 'desktop' ? 5500 : 1500);
  await shot('1-first');
  const id = { IND: 78, FRA: 59 };
  await page.evaluate(() => window.wm.look(75, 24, window.wm.home()));
  await tap(id.IND); await page.waitForTimeout(400);
  await shot('2-picked');
  await tap(id.IND); await page.waitForTimeout(650);
  await shot('3-lighting');
  await page.waitForTimeout(1000);
  await shot('4-lit');
  await page.waitForTimeout(2200); await settle();
  await page.evaluate(() => window.wm.look(12, 38, window.wm.home() * 2));
  await page.waitForTimeout(100);
  await tap(id.FRA); await page.waitForTimeout(250); await tap(id.FRA);
  await page.waitForTimeout(1500);
  await shot('5-wrong');
  await page.evaluate(() => { window.wm.lit(Array.from({ length: 194 }, (_, i) => i + 1)); window.wm.look(20, 35, window.wm.home()); });
  await page.waitForTimeout(400);
  await shot('6-all');
}).concat(Object.entries(scenes).map(async ([name, options]) => {
  // 바티칸: 첫 화면 크기에서 누르면 구분될 만큼 확대된다
  const page = await (await browser.newContext(options)).newPage(), id = 185;
  const shot = (s) => page.screenshot({ path: `captures/${name}-${s}.jpg`, quality: 88, type: 'jpeg' });
  const tap = async () => { const [x, y] = await page.evaluate((k) => window.wm.at(k), id); await (name === 'mobile' ? page.touchscreen.tap(x, y) : page.mouse.click(x, y)); };
  await page.goto('http://localhost:5190/?q=VAT');
  await page.waitForSelector('canvas.ready', { timeout: 8000 });
  await page.evaluate(() => window.wm.look(16, 38, window.wm.home()));
  for (let n = 0; n < 4; n++) {
    await tap(); await page.waitForTimeout(900);
    if (n === 0) await shot('7-zoomed');
    if ((await page.evaluate(() => document.querySelector('canvas').dataset.selected)) === String(id)) break;
  }
  await shot('8-vatican');
  await tap(); await page.waitForTimeout(1500);
  await shot('9-vatican-lit');
})));
await browser.close();
