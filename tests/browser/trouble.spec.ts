// 연결이 나쁘거나 브라우저가 무언가를 막은 때. 모두 고치기 전 코드에서 실패하는 것을 확인했다.
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ timeout: 40_000 });

async function open(page: Page, hash = '') {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/?coarse=0.2${hash}`);
  await page.waitForSelector('canvas.ready');
}
const block = (page: Page) => page.addInitScript(() => {
  Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('막힘', 'SecurityError'); } });
});

test('지도 파일을 한 번 못 받아도 다시 받아서 연다', async ({ page }) => {
  const seen = new Set<string>();
  await page.route('**/map/*', (route) => {
    const url = route.request().url();
    if (seen.has(url)) return route.continue();
    seen.add(url);
    return url.endsWith('lights.webp') ? route.fulfill({ status: 503, body: '' }) : route.abort();
  });
  await open(page);
  await expect(page.locator('#arcade .game')).toHaveCount(4);
});

test('지도를 끝내 못 받으면 연결 문제라고 알리고 다시 받게 한다', async ({ page }) => {
  await page.route('**/map/land.webp', (route) => route.abort());
  await page.goto('/?coarse=0.2');
  await expect(page.locator('#ask')).toHaveText('지도를 받지 못했어요', { timeout: 25_000 });
  // 보이지 않는 지구를 그리느라 단추가 늦게 눌리면 안 된다
  expect(await page.evaluate(() => window.wm.drawn())).toBe(0);
  await page.unroute('**/map/land.webp');
  await page.getByRole('button', { name: '다시 받기' }).click();
  await page.waitForSelector('canvas.ready');
});

test('저장소가 막혀도 열리고, 60초 게임의 결과까지 나온다', async ({ page }) => {
  await block(page);
  await open(page, '#people');
  await page.waitForSelector('.duel button', { timeout: 20_000 });
  await page.locator('.duel button').first().click();
  await page.evaluate(() => (window.wm as unknown as { arcade: { hurry(ms: number): void } }).arcade.hurry(1));
  await expect(page.locator('.result')).toBeVisible();
});
