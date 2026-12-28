// 두 화면 크기에서 대표 장면을 찍어 captures/ 에 둔다. 먼저 `npm run dev` 를 켠다.
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

mkdirSync('captures', { recursive: true });
const countries = JSON.parse(readFileSync('data/countries.json', 'utf8'));
const browser = await chromium.launch({ channel: 'chrome' });
const scenes = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true },
};
const found = countries.filter((c) => c.difficulty < 3).map((c) => c.id); // 어느 정도 해 본 사람
await Promise.all(Object.entries(scenes).map(async ([name, options]) => {
  const context = await browser.newContext({ ...options, reducedMotion: 'reduce' });
  await context.addInitScript((ids) => { localStorage.found ??= ids; }, JSON.stringify(found));
  const page = await context.newPage();
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(name, m.text()));
  page.on('pageerror', (e) => console.log(name, e.message));
  const shot = async (s) => { await page.waitForTimeout(700); await page.screenshot({ path: `captures/${name}-${s}.jpg`, quality: 88, type: 'jpeg' }); };
  const peek = () => page.evaluate(() => window.wm.arcade.peek());
  const ready = () => page.waitForFunction(() => { const s = window.wm.arcade.peek(); return s.playing && !s.locked; });
  await page.goto('http://localhost:5190/');
  await page.waitForSelector('canvas.ready');
  await shot('1-home');
  await page.getByRole('button', { name: '개국 찾음' }).click();
  await shot('2-found');
  await page.goto('http://localhost:5190/#name');
  for (let n = 0; n < 4; n++) {
    await ready();
    const c = countries[(await peek()).answer - 1];
    const [x, y] = await page.evaluate(([center, id]) => { window.wm.look(...center, window.wm.home()); return window.wm.at(id); }, [c.center, c.id]);
    await (name === 'mobile' ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  }
  await shot('3-name');
  for (let n = 0; n < 3; n++) { await ready(); await page.getByRole('button', { name: '패스' }).click(); }
  await page.evaluate(() => window.wm.arcade.hurry(1));
  await page.waitForSelector('.result');
  await shot('4-result');
  await page.locator('.missed button').first().click();
  await shot('5-missed');
  for (const [n, game] of [[6, 'flag'], [7, 'people']]) { await page.goto(`http://localhost:5190/#${game}`); await ready(); await shot(`${n}-${game}`); }
}));
await browser.close();
