import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

type Hook = {
  look(lon: number, lat: number, R: number): void;
  home(): number; moving(): boolean; flying(): boolean; busy(): boolean; drawn(): number; waves(): number;
  at(i: number): [number, number] | null;
  view: { lon: number; lat: number; R: number };
};
declare global { interface Window { wm: Hook } }

const countries: { id: number; iso3: string; name: string; center: [number, number] }[] = JSON.parse(readFileSync('data/countries.json', 'utf8'));
const by = (iso: string) => countries.find((c) => c.iso3 === iso)!;
const globe = '#globe';

/** 찾은 나라를 보는 화면. 누르면 고르고, 작은 나라가 모인 곳은 확대한다 */
async function open(page: Page, still = true) {
  await page.emulateMedia({ reducedMotion: still ? 'reduce' : 'no-preference' });
  await page.goto(`/${process.env.CI ? '?coarse=0.2' : ''}#mine`);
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
  await open(page);
  const failed: string[] = [];
  for (const c of countries.filter((_, i) => i % PARTS === part)) if ((await pick(page, c)) !== String(c.id)) failed.push(c.name);
  expect(failed).toEqual([]);
});

test('돌리다가 답이 골라지지 않고, 멈춘 지구는 다시 그리지 않는다', async ({ page }) => {
  await open(page, false);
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

test('튕긴 지구는 점점 느려져 멈추고, 한 프레임에 한 번만 그린다', async ({ page }) => {
  await open(page, false);
  await idle(page);
  const { width, height } = page.viewportSize()!, y = height * 0.6;
  for (const dir of [-1, 1, -1]) {
    const from = await page.evaluate(() => { const s = { frames: 0, drawn: window.wm.drawn(), on: true }; Object.assign(window, { seen: s }); requestAnimationFrame(function f() { s.frames++; if (s.on) requestAnimationFrame(f); }); return s.drawn; });
    await page.mouse.move(width / 2, y);
    await page.mouse.down();
    for (let k = 1; k <= 8; k++) await page.mouse.move(width / 2 + dir * k * 15, y);
    await page.mouse.up();
    await page.waitForFunction(() => !window.wm.moving() && !window.wm.busy(), null, { timeout: 15_000 });
    const end = await page.evaluate(() => { const s = (window as unknown as { seen: { frames: number; on: boolean } }).seen; s.on = false; return { frames: s.frames, drawn: window.wm.drawn(), view: window.wm.view }; });
    expect(end.drawn - from).toBeLessThanOrEqual(end.frames + 2);
    expect(Number.isFinite(end.view.lon) && Number.isFinite(end.view.lat)).toBe(true);
  }
});

/** 방향키로 나라를 화면 가운데에 놓고, 필요하면 확대해서 고른다 */
async function steer(page: Page, c: (typeof countries)[0]) {
  for (let n = 0; n < 90; n++) {
    const v = await page.evaluate(() => ({ lon: window.wm.view.lon, lat: window.wm.view.lat, R: window.wm.view.R }));
    const dx = ((c.center[0] - v.lon + 540) % 360) - 180, dy = c.center[1] - v.lat;
    const px = (Math.PI / 180) * v.R; // 가장 작은 걸음이 14px이므로 8px 안이면 다 왔다
    const x = dx * Math.cos((v.lat * Math.PI) / 180) * px, y = dy * px, side = Math.abs(x) >= 8;
    if (!side && Math.abs(y) < 8) return;
    await page.keyboard.press((Math.abs(side ? x : y) > 60 ? '' : 'Shift+') + (side ? (x > 0 ? 'ArrowRight' : 'ArrowLeft') : y > 0 ? 'ArrowUp' : 'ArrowDown'));
  }
}
async function choose(page: Page, c: (typeof countries)[0]) {
  for (let n = 0; n < 6; n++) {
    await steer(page, c);
    await page.keyboard.press('Enter');
    if ((await page.locator(globe).getAttribute('data-tap')) !== 'zoom') return;
    await idle(page);
  }
}

test('키보드만으로 지구를 돌려 나라를 고른다', async ({ page }) => {
  await open(page);
  for (const iso of ['CHN', 'EGY', 'KOR']) {
    await choose(page, by(iso));
    await expect(page.locator('#reticle')).toBeVisible();
    expect(await picked(page), iso).toBe(String(by(iso).id));
  }
  await expect(page.locator('#name')).toHaveText('대한민국');
  const lon = await page.evaluate(() => window.wm.view.lon); // 움직임을 줄이면 저절로 돌지 않는다
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.wm.view.lon)).toBe(lon);
});

type Peek = { answer: number; locked: boolean; playing: boolean; score: number; left: number };
const peek = (page: Page) => page.evaluate(() => (window as unknown as { wm: { arcade: { peek(): Peek } } }).wm.arcade.peek());
const hurry = (page: Page, ms: number) => page.evaluate((n) => (window as unknown as { wm: { arcade: { hurry(ms: number): void } } }).wm.arcade.hurry(n), ms);
const ready = (page: Page) => expect.poll(async () => { const s = await peek(page); return s.playing && !s.locked; }, { timeout: 15_000 }).toBe(true);
async function home(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?coarse=0.2');
  await page.waitForSelector('canvas.ready');
}
/** 나라 하나를 한 번 누른다. 60초 게임에서는 저절로 확대되지 않는다 */
async function touch(page: Page, id: number) {
  await page.evaluate(([lon, lat]) => window.wm.look(lon!, lat!, window.wm.home()), countries[id - 1]!.center);
  const p = await page.evaluate((i) => window.wm.at(i), id);
  await press(page, p![0], p![1]);
}

test('첫 화면: 네 게임을 고를 수 있고, 나가면 다시 고른다', async ({ page }) => {
  await home(page);
  await expect(page.locator('#arcade .game')).toHaveCount(4);
  const { width, height } = page.viewportSize()!;
  for (const b of await page.locator('#arcade button').all()) {
    const r = (await b.boundingBox())!;
    expect(r.x >= 0 && r.x + r.width <= width && r.y >= 0 && r.y + r.height <= height).toBe(true);
  }
  for (const [name, kind] of [['나라 찾기', 'name'], ['국기 찾기', 'flag'], ['수도 찾기', 'capital'], ['인구 대결', 'people']] as const) {
    await page.getByRole('button', { name }).click();
    await expect(page.locator('body')).toHaveAttribute('data-mode', kind);
    await ready(page);
    await page.getByRole('button', { name: '그만' }).click();
    await expect(page.locator('#arcade .game')).toHaveCount(4);
  }
});

test('소리: 어느 화면에서나 끄고 켤 수 있고, 새로 고쳐도 기억한다', async ({ page }) => {
  await page.addInitScript(() => {
    const made: AudioContext[] = [], Real = window.AudioContext;
    window.AudioContext = class extends Real { constructor() { super(); made.push(this); } };
    Object.assign(window, { made });
  });
  const state = () => page.evaluate(() => (window as unknown as { made: AudioContext[] }).made.map((c) => c.state).join());
  await home(page);
  expect(await state()).toBe(''); // 누르기 전에는 아무 소리도 만들지 않는다
  await page.getByRole('button', { name: '인구 대결' }).click();
  await expect.poll(state).toBe('running');
  await ready(page);
  await page.getByRole('button', { name: '소리 끄기' }).click();
  await expect.poll(state).toBe('suspended');
  await page.locator('.side').first().click(); // 꺼 둔 동안에는 효과음도 켜지 않는다
  await page.waitForTimeout(300);
  expect(await state()).toBe('suspended');
  const track = () => page.evaluate(() => localStorage.getItem('track')), first = await track();
  expect(['0', '1', '2']).toContain(first);
  await page.reload();
  await page.waitForSelector('canvas.ready');
  await page.getByRole('button', { name: '소리 켜기' }).click();
  await expect.poll(state).toBe('running');
  expect(await track()).not.toBe(first); // 다시 들어오면 다른 곡이 나온다
  await expect(page.getByRole('button', { name: '소리 끄기' })).toBeVisible();
});

test('60초 나라 찾기: 한 번 누르면 바로 판정하고, 끝나면 최고 기록이 남는다', async ({ page }) => {
  await home(page);
  await page.getByRole('button', { name: '나라 찾기' }).click();
  await ready(page);
  for (const want of [100, 200, 400]) { // 세 번 연속이면 두 배
    await touch(page, (await peek(page)).answer);
    await expect(page.locator('.score')).toHaveText(String(want));
  }
  // 두 번 틀리면 정답을 보여 주고 넘어간다. 틀릴 때마다 3초가 준다
  const before = await peek(page), wrong = before.answer === by('CHN').id ? by('BRA').id : by('CHN').id;
  await touch(page, wrong);
  await expect(page.locator('#note')).toContainText('한 번 더!');
  expect((await peek(page)).left).toBeLessThanOrEqual(before.left - 3000);
  await touch(page, wrong);
  await expect(page.locator('#note')).toContainText(`정답은 여기, ${countries[before.answer - 1]!.name}!`);
  await ready(page);
  expect((await peek(page)).answer).not.toBe(before.answer);
  await hurry(page, 100);
  await expect(page.locator('.result')).toContainText('400점');
  await expect(page.locator('.missed')).toContainText(countries[before.answer - 1]!.name);
  await page.getByRole('button', { name: '다시 하기' }).click();
  await ready(page);
  expect((await peek(page)).score).toBe(0);
  await page.getByRole('button', { name: '그만' }).click();
  await expect(page.getByRole('button', { name: '나라 찾기' })).toContainText('최고 400점');
});

test('60초 인구 대결: 더 많은 쪽을 고르면 점수가 오르고, 틀리면 시간이 준다', async ({ page }) => {
  await home(page);
  await page.getByRole('button', { name: '인구 대결' }).click();
  await ready(page);
  const people = JSON.parse(readFileSync('data/countries.json', 'utf8')) as { name: string; population: number }[];
  // 정답은 0.6초만 보인다. 느린 기기에서도 놓치지 않게 누른 바로 그때의 화면을 읽는다
  const choose = (k: number) => page.locator('.side').nth(k).evaluate((el) => {
    (el as HTMLElement).click();
    const said = [...document.querySelectorAll('.points')].at(-1)!.textContent;
    return { said, score: document.querySelector('.score')!.textContent, counts: [...document.querySelectorAll('.side .count')].map((c) => c.textContent) };
  });
  // 연속으로 틀리면 3초, 6초, 9초로 커지고, 맞히면 다시 3초부터다
  for (const [right, said, score] of [[true, '+100', '100'], [true, '+100', '200'], [false, '−3초', '200'], [false, '−6초', '200'], [false, '−9초', '200'], [false, '−9초', '200'], [true, '+100', '300'], [false, '−3초', '300']] as const) {
    await ready(page);
    await hurry(page, 60_000);
    const { answer } = await peek(page), names = await page.locator('.side > b').allTextContents();
    const [a, b] = names.map((name) => people.find((c) => c.name === name)!.population);
    expect(answer).toBe(a! > b! ? 0 : 1); // 자료로 다시 따져도 같은 답이다
    const seen = await choose(right ? answer : 1 - answer);
    expect(seen).toMatchObject({ said, score });
    expect(seen.counts.every((c) => c!.endsWith('명'))).toBe(true);
  }
});

test('순위에 이름을 적고, 다음 판에서는 눌러서 고른다. 이름이 없던 옛 기록도 이어진다', async ({ page }) => {
  await home(page);
  await page.evaluate(() => localStorage.setItem('best:people', '[900,300]'));
  const round = async (hits: number) => {
    for (let n = 0; n < hits; n++) { await ready(page); await page.locator('.side').nth((await peek(page)).answer).click(); }
    await hurry(page, 50);
    await expect(page.locator('.result')).toBeVisible();
  };
  await page.getByRole('button', { name: '인구 대결' }).click();
  await round(3); // 100 + 100 + 200
  await expect(page.locator('.ranks li')).toHaveText(['이름 없음900점', '400점', '이름 없음300점']);
  await page.getByLabel('순위에 적을 이름').fill('민수');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '다시 하기' }).click();
  await round(2);
  await page.locator('.chips').getByRole('button', { name: '민수' }).click();
  await page.getByRole('button', { name: '다시 하기' }).click();
  await round(1);
  await expect(page.locator('.ranks li')).toHaveText(['이름 없음900점', '민수400점', '이름 없음300점', '민수200점', '100점']);
  const { height } = page.viewportSize()!, again = (await page.getByRole('button', { name: '다시 하기' }).boundingBox())!;
  expect(again.y + again.height).toBeLessThanOrEqual(height);
});

for (const [width, height] of [[740, 360], [320, 568]] as const) test(`${width}x${height} 휴대폰에서도 결과가 잘리거나 소리 단추와 겹치지 않는다`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await home(page);
  await page.evaluate(() => { localStorage.setItem('best:name', '[5200,4100,3000,2200]'); localStorage.setItem('names', '["민수","영희","철수","지훈","서연"]'); });
  await page.getByRole('button', { name: '나라 찾기' }).click();
  await ready(page);
  await touch(page, (await peek(page)).answer);
  for (let n = 0; n < 6; n++) { await ready(page); await hurry(page, 60_000); await page.getByRole('button', { name: '패스' }).click(); }
  await hurry(page, 50);
  await expect(page.locator('.missed')).toBeVisible();
  const fit = await page.locator('.result').evaluate((el) => {
    const box = el.getBoundingClientRect(), sound = document.querySelector('#sound')!.getBoundingClientRect();
    return { down: el.scrollHeight - el.clientHeight, side: el.scrollWidth - el.clientWidth, apart: box.right <= sound.left || box.bottom <= sound.top };
  });
  expect(fit).toEqual({ down: 0, side: 0, apart: true });
});

test('빠르게 도는 지구를 누르면 멈추기만 하고, 첫 화면의 지구를 눌러도 엉뚱한 말을 하지 않는다', async ({ page }) => {
  await page.goto('/?coarse=0.2');
  await page.waitForSelector('canvas.ready');
  await touch(page, by('IND').id);
  await expect(page.locator('#note')).toHaveText('');
  await page.getByRole('button', { name: '나라 찾기' }).click();
  await ready(page);
  const flick = (steps: number) => page.evaluate(([russia, steps]) => {
    window.wm.look(95, 62, window.wm.home());
    const [x, y] = window.wm.at(russia!)!, canvas = document.querySelector('canvas')!;
    canvas.setPointerCapture = () => {};
    const send = (type: string, dx = 0) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: x + dx, clientY: y, bubbles: true }));
    const wait = (ms: number) => { const end = performance.now() + ms; while (performance.now() < end); };
    delete canvas.dataset.tap;
    send('pointerdown');
    for (let n = 1; n <= steps!; n++) { wait(8); send('pointermove', -20 * n); }
    send('pointerup', -20 * steps!);
    send('pointerdown'); send('pointerup');
    return canvas.dataset.tap;
  }, [by('RUS').id, steps]);
  expect(await flick(4)).toBeUndefined();
  expect(await flick(0)).toBeTruthy(); // 멈춘 지구를 누르면 답으로 받는다
});

test('60초 게임에서는 틀려도, 작은 나라를 눌러도, 정답을 보여 줄 때도 지구가 저절로 확대되지 않는다', async ({ page }) => {
  await home(page);
  await page.getByRole('button', { name: '나라 찾기' }).click();
  await ready(page);
  await page.evaluate(() => { // 처음부터 끝까지 가장 컸던 크기를 적어 둔다
    const w = window as unknown as { most: number }; w.most = 0;
    const watch = () => { w.most = Math.max(w.most, window.wm.view.R / window.wm.home()); requestAnimationFrame(watch); };
    watch();
  });
  const zoomed = new Set<string | null>();
  for (let n = 0; n < 6; n++) {
    await ready(page);
    await hurry(page, 60_000);
    const { answer } = await peek(page), small = [by('LUX').id, by('LIE').id].find((i) => i !== answer)!; // 이웃과 겹치는 작은 나라를 두 번 틀린다
    for (let k = 0; k < 2 && !(await peek(page)).locked; k++) { await touch(page, small); zoomed.add(await page.locator(globe).getAttribute('data-tap')); }
    if (n % 2) await touch(page, (await peek(page)).answer);
  }
  await ready(page);
  await touch(page, (await peek(page)).answer);
  await page.waitForTimeout(600);
  expect(zoomed).toContain('zoom'); // 예전 규칙이면 확대되었을 곳을 실제로 눌렀다
  expect(await page.evaluate(() => (window as unknown as { most: number }).most)).toBeLessThan(1.02);
});

test('찾은 나라는 새로 고쳐도 모이고, 결과를 보내고, 놓친 나라를 다시 본다', async ({ page }) => {
  await home(page);
  await expect(page.locator('.foot button')).toHaveCount(0);
  await page.getByRole('button', { name: '나라 찾기' }).click();
  await ready(page);
  const first = (await peek(page)).answer, name = countries[first - 1]!.name;
  await touch(page, first);
  await ready(page);
  const lost = countries[(await peek(page)).answer - 1]!.name;
  await page.getByRole('button', { name: '패스' }).click();
  await ready(page);
  await hurry(page, 50);
  const mine = first === by('KOR').id ? 1 : 2; // 대한민국은 처음부터 켜져 있다
  await expect(page.locator('.summary')).toContainText(mine > 1 ? '새 나라 1개' : '1개 정답');
  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined }); Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { document.title = t; } } }); });
  await page.getByRole('button', { name: '친구한테 덤비기' }).click();
  await expect(page.getByRole('button', { name: '복사했어!' })).toBeVisible();
  expect(await page.title()).toMatch(/나라 찾기 100점! .+ 나 이겨 봐! http/);
  await page.locator('.missed').getByRole('button', { name: lost, exact: true }).click();
  await expect(page.locator('.result')).toBeHidden();
  await expect(page.locator('#name')).toHaveText(lost);
  await page.getByRole('button', { name: '결과로 돌아가기' }).click();
  await expect(page.locator('.result')).toBeVisible();
  if (mine === 1) return;
  await page.getByRole('button', { name: '다른 게임' }).click();
  await page.reload();
  await page.waitForSelector('canvas.ready');
  await page.setViewportSize({ width: 320, height: 568 });
  const [foot, speaker] = await Promise.all(['.foot button', '#sound'].map((q) => page.locator(q).boundingBox()));
  expect(foot!.x + foot!.width).toBeLessThanOrEqual(speaker!.x);
  await page.getByRole('button', { name: '194개국 중 2개국 찾음' }).click();
  await expect(page.locator('#ask')).toHaveText('194개국 중 2개국 찾음');
  expect(await pick(page, countries[first - 1]!)).toBe(String(first)); // 작은 나라면 확대된 뒤 이어서 누른다
  await expect(page.locator('#name')).toHaveText(name);
});

test('틀리거나 넘기기만 하면 문제가 어려워지지 않는다', async ({ page }) => {
  await home(page);
  await page.getByRole('button', { name: '나라 찾기' }).click();
  const level = JSON.parse(readFileSync('data/countries.json', 'utf8')) as { difficulty: number }[], seen: number[] = [];
  for (let n = 0; n < 7; n++) {
    await ready(page);
    await hurry(page, 60_000);
    seen.push(level[(await peek(page)).answer - 1]!.difficulty);
    await page.getByRole('button', { name: '패스' }).click();
  }
  expect(seen).toEqual(Array(7).fill(1));
});

test('다른 앱에 다녀오면 시간은 그대로이고 새 문제가 나오지만 연속은 끊긴다', async ({ page }) => {
  await home(page);
  await page.getByRole('button', { name: '나라 찾기' }).click();
  await ready(page);
  for (let n = 0; n < 2; n++) await touch(page, (await peek(page)).answer);
  await expect(page.locator('.combo')).toHaveText('2연속');
  const hide = (hidden: boolean) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await hide(true);
  await page.waitForTimeout(200);
  const before = await peek(page);
  await page.waitForTimeout(1500);
  expect(before.left - (await peek(page)).left).toBeLessThan(100);
  await hide(false);
  const after = await peek(page);
  expect(after.answer).not.toBe(before.answer);
  await expect(page.locator('.combo')).toHaveText('');
  await expect(page.locator('#note')).toContainText('연속은 끊겼어!');
  await expect.poll(async () => (await peek(page)).left).toBeLessThan(before.left - 300);
});
