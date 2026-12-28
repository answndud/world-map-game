// 연결이 나쁘거나 브라우저가 무언가를 막은 때. 모두 고치기 전 코드에서 실패하는 것을 확인했다.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const countries: { id: number; iso3: string; center: [number, number] }[] = JSON.parse(readFileSync('data/countries.json', 'utf8'));
const brazil = countries.find((c) => c.iso3 === 'BRA')!;
const group = 'population:IND-JPN-KOR-MNG';
test.describe.configure({ timeout: 40_000 });

async function open(page: Page, query: string) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/?coarse=0.2${query}`);
  await page.waitForSelector('canvas.ready');
}
/** 브라질을 골라 확정한다 */
async function answerBrazil(page: Page) {
  await page.evaluate(([lon, lat]) => window.wm.look(lon!, lat!, window.wm.home()), brazil.center);
  for (let n = 0; n < 2; n++) await page.locator('#globe').press('Enter');
}
const block = (page: Page) => page.addInitScript(() => {
  for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { get() { throw new DOMException('막힘', 'SecurityError'); } });
});

test('지도 파일을 한 번 못 받아도 다시 받아서 연다', async ({ page }) => {
  const seen = new Set<string>();
  await page.route('**/map/*', (route) => {
    const url = route.request().url();
    if (seen.has(url)) return route.continue();
    seen.add(url);
    return url.endsWith('lights.webp') ? route.fulfill({ status: 503, body: '' }) : route.abort();
  });
  await open(page, '&q=EGY');
  await expect(page.locator('#ask')).toContainText('이집트');
});

test('지도를 끝내 못 받으면 연결 문제라고 알리고 다시 받게 한다', async ({ page }) => {
  await page.route('**/map/land.webp', (route) => route.abort());
  await page.goto('/?coarse=0.2');
  await expect(page.locator('#ask')).toHaveText('지도를 받지 못했어요', { timeout: 25_000 });
  // 뒤에서 보이지 않는 지구를 계속 그리지 않는다
  const drawn = await page.evaluate(() => window.wm.drawn());
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => window.wm.drawn()) - drawn).toBeLessThan(3);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.unroute('**/map/land.webp');
  await page.getByRole('button', { name: '다시 받기' }).click();
  await page.waitForSelector('canvas.ready');
});

test('답이 늦으면 보내는 중이라고 알리고, 도착하면 결과로 바뀐다', async ({ page }) => {
  await open(page, '&q=EGY,KOR');
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/attempts', async (route) => { await held; await route.continue(); });
  await answerBrazil(page);
  await expect(page.locator('#note')).toHaveText('답을 보내고 있어요.');
  release();
  await expect(page.locator('#note')).toContainText('두 번 남았어요');
});

test('인구 문제에서 화면을 돌려도 네 나라가 모두 화면 안에 있다', async ({ page }) => {
  const seen = () => page.locator('#tags button').evaluateAll((all) => all.length === 4 && all.every((el) => {
    const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    return (el as HTMLElement).style.visibility !== 'hidden' && x > 20 && x < innerWidth - 20 && y > innerHeight * 0.1 && y < innerHeight * 0.92;
  }));
  await page.setViewportSize({ width: 844, height: 390 });
  await open(page, `&q=${group}`);
  await expect.poll(seen).toBe(true);
  for (const [width, height] of [[390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction((w) => innerWidth === w && !window.wm.busy(), width);
    await expect.poll(seen, { message: `${width}×${height}` }).toBe(true);
  }
});

test('저장소가 막혀도 열리고, 60초 게임의 결과까지 나온다', async ({ page }) => {
  await block(page);
  await open(page, '&q=EGY');
  await expect(page.locator('#ask')).toContainText('이집트');
  await page.goto('/?coarse=0.2#people');
  await page.waitForSelector('.duel button', { timeout: 20_000 });
  await page.locator('.duel button').first().click();
  await page.evaluate(() => (window.wm as unknown as { arcade: { hurry(ms: number): void } }).arcade.hurry(1));
  await expect(page.locator('.result')).toBeVisible();
});

test('쿠키가 남지 않으면 판을 되풀이하지 않고 이유를 알려 준다', async ({ page }) => {
  // route.fetch 는 받은 쿠키를 브라우저에 넣어 주므로 쓰지 않는다
  await page.route('**/api/plays', async (route) => {
    const r = await fetch(route.request().url(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: route.request().postData() });
    await route.fulfill({ status: r.status, contentType: 'application/json', body: await r.text() });
  });
  await open(page, '&q=EGY,KOR');
  await answerBrazil(page);
  await expect(page.locator('#note')).toContainText('쿠키');
});

test('인구 문제의 국기를 한 번 못 받아도 다시 받는다', async ({ page }) => {
  const seen = new Set<string>();
  await page.route('**/flags/*', (route) => {
    const { pathname } = new URL(route.request().url());
    if (seen.has(pathname)) return route.continue();
    seen.add(pathname);
    return route.abort();
  });
  await open(page, `&q=${group}`);
  await expect.poll(() => page.locator('#tags img').evaluateAll((all) => all.filter((i) => (i as HTMLImageElement).naturalWidth).length)).toBe(4);
});
