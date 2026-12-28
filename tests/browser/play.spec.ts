import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

type Hook = {
  look(lon: number, lat: number, R: number): void;
  home(): number; moving(): boolean; busy(): boolean; drawn(): number; waves(): number;
  at(i: number): [number, number] | null;
  view: { lon: number; lat: number; R: number };
};
declare global { interface Window { wm: Hook } }

const countries: { id: number; iso3: string; name: string; center: [number, number] }[] = JSON.parse(readFileSync('data/countries.json', 'utf8'));
const by = (iso: string) => countries.find((c) => c.iso3 === iso)!;
const globe = '#globe';

async function open(page: Page, quiz: string, still = true) {
  await page.emulateMedia({ reducedMotion: still ? 'reduce' : 'no-preference' });
  await page.goto(`/?q=${quiz}${process.env.CI ? '&coarse=0.2' : ''}`);
  await page.waitForSelector('canvas.ready');
}
const press = (page: Page, x: number, y: number) => (test.info().project.name === 'mobile' ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
const picked = (page: Page) => page.locator(globe).getAttribute('data-selected');
const idle = (page: Page) => page.waitForFunction(() => !window.wm.busy());

/** 실제 입력으로 누르고, 확대되면 이어서 누른다 */
async function pick(page: Page, c: (typeof countries)[0]) {
  await page.evaluate(([lon, lat]) => window.wm.look(lon + 4, lat * 0.95, window.wm.home()), c.center as [number, number]);
  for (let n = 0; n < 5; n++) {
    const p = await page.evaluate((i) => window.wm.at(i), c.id);
    await press(page, p![0], p![1]);
    if ((await page.locator(globe).getAttribute('data-tap')) !== 'zoom') break;
    await idle(page);
  }
  return picked(page);
}

const PARTS = 4;
for (let part = 0; part < PARTS; part++) test(`194개국을 실제로 눌러 고른다 ${part + 1}/${PARTS}`, async ({ page }) => {
  await open(page, 'KOR');
  const failed: string[] = [];
  for (const c of countries.filter((_, i) => i % PARTS === part)) if ((await pick(page, c)) !== String(c.id)) failed.push(c.name);
  expect(failed).toEqual([]);
});

test('돌리다가 답이 골라지지 않고, 멈춘 지구는 다시 그리지 않는다', async ({ page }) => {
  await open(page, 'KOR', false);
  await idle(page);
  const { width, height } = page.viewportSize()!, x = width / 2, y = height * 0.55;
  const before = await page.evaluate(() => window.wm.view.lon);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 90, y + 10, { steps: 6 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.wm.view.lon)).not.toBe(before);
  expect(await picked(page)).toBeFalsy();
  // 도는 지구를 누르면 멈추기만 한다. 느린 CI에서는 그리는 사이에 관성이 사라지므로 한 번에 이어서 보낸다.
  // 멈춘 뒤에도 넓은 땅 위여야 뜻이 있으므로 러시아를 누른다.
  const spinning = await page.evaluate((russia) => {
    window.wm.look(95, 62, window.wm.home());
    const [x, y] = window.wm.at(russia)!;
    const canvas = document.querySelector('canvas')!;
    canvas.setPointerCapture = () => {};
    const send = (type: string, dx = 0) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: x + dx, clientY: y, bubbles: true }));
    const wait = (ms: number) => { const end = performance.now() + ms; while (performance.now() < end); };
    send('pointerdown');
    for (let n = 1; n <= 4; n++) { wait(8); send('pointermove', -20 * n); }
    send('pointerup', -80);
    const moving = window.wm.moving();
    send('pointerdown'); send('pointerup');
    return moving;
  }, by('RUS').id);
  expect(spinning).toBe(true);
  expect(await picked(page)).toBeFalsy();
  await idle(page);
  if (test.info().project.name === 'desktop') await page.waitForSelector('canvas[data-sharp]');
  const drawn = await page.evaluate(() => window.wm.drawn());
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.wm.drawn())).toBe(drawn);
});

test('틀리면 단서를 주고, 세 번 틀리면 정답을 보여 준 뒤 넘어간다', async ({ page }) => {
  await open(page, 'EGY,KOR');
  const guess = async (iso: string) => { await pick(page, by(iso)); await page.keyboard.press('Escape'); await pick(page, by(iso)); const p = await page.evaluate((i) => window.wm.at(i), by(iso).id); await press(page, p![0], p![1]); };
  await guess('FRA');
  await expect(page.locator('#note')).toContainText('프랑스를 골랐어요. 정답은 남동쪽으로 약 3,500km. 두 번 남았어요.');
  await guess('FRA');
  await expect(page.locator('#note')).toContainText('이미 골랐던');
  await guess('BRA');
  await expect(page.locator('#note')).toContainText('한 번 남았어요');
  await guess('AUS');
  await expect(page.locator('#name')).toHaveText('이집트');
  await expect(page.locator('#progress li').first()).toHaveClass('dark');
  await expect(page.locator('#ask')).toContainText('대한민국', { timeout: 8000 });
});

test('키보드만으로 풀 수 있다', async ({ page }) => {
  await open(page, 'CHN');
  const goal = by('CHN').center;
  for (let n = 0; n < 60; n++) {
    const v = await page.evaluate(() => ({ lon: window.wm.view.lon, lat: window.wm.view.lat }));
    const dx = goal[0] - v.lon, dy = goal[1] - v.lat;
    if (Math.abs(dx) < 4 && Math.abs(dy) < 4) break;
    await page.keyboard.press(Math.abs(dx) >= 4 ? (dx > 0 ? 'Shift+ArrowRight' : 'Shift+ArrowLeft') : dy > 0 ? 'Shift+ArrowUp' : 'Shift+ArrowDown');
  }
  await expect(page.locator('#reticle')).toBeVisible();
  await page.keyboard.press('Enter');
  expect(await picked(page)).toBe(String(by('CHN').id));
  await page.keyboard.press('Enter');
  await expect(page.locator('#progress li').first()).toHaveClass('lit');
  await expect(page.locator('#ask')).toHaveText('다섯 나라를 모두 풀었어요', { timeout: 8000 });
});
