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

async function open(page: Page, quiz: string, still = true) {
  await page.emulateMedia({ reducedMotion: still ? 'reduce' : 'no-preference' });
  await page.goto(`/?q=${quiz}${process.env.CI ? '&coarse=0.2' : ''}`);
  await page.waitForSelector('canvas.ready');
  await page.waitForSelector('#progress li');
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

test('튕긴 지구는 점점 느려져 멈추고, 한 프레임에 한 번만 그린다', async ({ page }) => {
  await open(page, 'KOR', false);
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

test('틀리면 단서를 주고, 세 번 틀리면 정답을 보여 준 뒤 넘어간다', async ({ page }) => {
  await open(page, 'EGY,KOR');
  const guess = async (iso: string) => { await pick(page, by(iso)); await page.keyboard.press('Escape'); await pick(page, by(iso)); const p = await page.evaluate((i) => window.wm.at(i), by(iso).id); await press(page, p![0], p![1]); };
  await guess('FRA');
  await expect(page.locator('#note')).toContainText('프랑스를 골랐어요. 정답은 남동쪽으로 약 3,500km. 두 번 남았어요.');
  // 지구에는 표시가 남지 않고, 같은 나라를 다시 고르면 또 한 번 틀린다
  expect(await picked(page)).toBeFalsy();
  await guess('FRA');
  await expect(page.locator('#note')).toContainText('프랑스를 골랐어요. 정답은 남동쪽으로 약 3,500km. 한 번 남았어요.');
  await guess('AUS');
  await expect(page.locator('#name')).toHaveText('이집트');
  await expect(page.locator('#progress li').first()).toHaveClass('dark');
  await expect(page.locator('#ask')).toContainText('대한민국', { timeout: 8000 });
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
const asked = (page: Page, kind: string) => page.waitForFunction((k) => document.body.dataset.kind === k && !window.wm.flying(), kind, { timeout: 15_000 });

for (const still of [false, true]) test(`키보드만으로 다섯 문제를 끝까지 푼다${still ? ' (움직임 줄이기)' : ''}`, async ({ page }) => {
  await open(page, 'CHN,flag:EGY,capital:NPL,light:IND,population:IND-JPN-KOR-MNG', still);
  for (const [kind, iso] of [['name', 'CHN'], ['flag', 'EGY'], ['capital', 'NPL'], ['light', 'IND']] as const) {
    await asked(page, kind);
    if (kind === 'flag' || kind === 'light') await expect.poll(() => page.locator('#picture').evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(480);
    await choose(page, by(iso));
    await expect(page.locator('#reticle')).toBeVisible();
    expect(await picked(page), iso).toBe(String(by(iso).id));
    await page.keyboard.press('Enter');
    await expect(page.locator('#name')).toHaveText(by(iso).name);
  }
  await asked(page, 'population');
  if (still) for (const iso of ['IND', 'JPN', 'KOR', 'MNG']) { await page.locator('#tags button', { hasText: by(iso).name }).focus(); await page.keyboard.press('Enter'); }
  else for (const iso of ['IND', 'JPN', 'KOR', 'MNG']) await choose(page, by(iso));
  await expect(page.locator(globe)).toHaveAttribute('data-order', ['IND', 'JPN', 'KOR', 'MNG'].map((i) => by(i).id).join());
  await page.keyboard.press('Enter');
  await expect(page.locator('#tags')).toContainText('14억 5,094만명');
  await expect(page.locator('#ask')).toHaveText('5문제 전부 정답!', { timeout: 10_000 });
  await expect(page.locator('#progress li.lit')).toHaveCount(5);
  // 단추까지 키보드로 간다
  const mine = page.getByRole('button', { name: '맞힌 나라' });
  await expect(async () => { await page.keyboard.press('Tab'); await expect(mine).toBeFocused({ timeout: 100 }); }).toPass();
  await page.keyboard.press('Enter');
  await expect(page.locator('#ask')).toHaveText('지금까지 194개국 중 7개국');
  if (still) { await idle(page); const lon = await page.evaluate(() => window.wm.view.lon); await page.waitForTimeout(600); expect(await page.evaluate(() => window.wm.view.lon)).toBe(lon); }
});

test('인구 문제: 이름표를 눌러 순서를 매기고, 다시 누르면 그 번호부터 지운다', async ({ page }) => {
  await open(page, 'population:IND-MMR-KHM-MNG,KOR');
  await asked(page, 'population');
  const tag = async (name: string) => { const b = (await page.locator('#tags button', { hasText: name }).boundingBox())!; await press(page, b.x + b.width - 6, b.y + b.height / 2); };
  const order = (...isos: string[]) => expect(page.locator(globe)).toHaveAttribute('data-order', isos.map((i) => by(i).id).join());
  await expect.poll(() => page.locator('#tags img').evaluateAll((all) => all.every((el) => (el as HTMLImageElement).naturalWidth === 480))).toBe(true);
  for (const n of ['인도', '캄보디아', '미얀마', '몽골']) await tag(n);
  await order('IND', 'KHM', 'MMR', 'MNG');
  await tag('캄보디아');
  await order('IND');
  for (const n of ['캄보디아', '미얀마', '몽골', '몽골']) await tag(n);
  await expect(page.locator('#note')).toHaveText('두 나라의 자리가 맞아요. 두 번 남았어요.');
  for (const n of ['인도', '미얀마', '캄보디아', '몽골', '몽골']) await tag(n);
  await expect(page.locator('#progress li').first()).toHaveClass('lit');
});

test('응답이 끊기면 같은 답을 다시 보내고, 시도는 한 번만 쓴다', async ({ page }) => {
  await open(page, 'EGY,KOR');
  const keys: string[] = [];
  await page.route('**/attempts', async (route) => {
    keys.push(route.request().postDataJSON().key);
    const response = await route.fetch(); // 서버에는 닿는다
    if (keys.length <= 2) await route.abort('connectionreset'); else await route.fulfill({ response });
  });
  await pick(page, by('BRA'));
  const at = await page.evaluate((i) => window.wm.at(i), by('BRA').id);
  await press(page, at![0], at![1]);
  await expect(page.locator('#note')).toContainText('브라질을 골랐어요. 정답은 북동쪽으로');
  await expect(page.locator('#note')).toContainText('두 번 남았어요');
  expect(keys.length).toBe(3);
  expect(new Set(keys).size).toBe(1);
});

test('답은 닿고 결과만 끊긴 뒤 다른 나라를 누르면, 앞의 답이 도착했다고 알려 준다', async ({ page }) => {
  await open(page, 'EGY,KOR');
  await page.route('**/attempts', async (route) => { await route.fetch(); await route.abort('connectionreset'); });
  const guess = async (iso: string) => { await pick(page, by(iso)); const at = await page.evaluate((i) => window.wm.at(i), by(iso).id); await press(page, at![0], at![1]); };
  await guess('BRA');
  await expect(page.locator('#note')).toHaveText('연결이 끊겼어요. 잠시 뒤 다시 눌러 주세요.', { timeout: 20_000 });
  await page.unroute('**/attempts');
  await guess('AUS');
  await expect(page.locator('#note')).toHaveText('앞서 보낸 답이 먼저 도착했어요. 여기서 이어서 풀어요.');
});

test('인구 문제: 네 나라로 움직이는 동안 누르거나 끌어도 끝까지 가서 이름표를 모두 보여 준다', async ({ page }) => {
  await open(page, 'BRA,population:IND-MMR-KHM-MNG', false);
  await pick(page, by('BRA'));
  const at = await page.evaluate((i) => window.wm.at(i), by('BRA').id);
  await press(page, at![0], at![1]);
  const { width, height } = page.viewportSize()!;
  // 움직이기 시작한 바로 그때 누르고, 끌고, 방향키를 누른다
  const touched = await page.evaluate(([x, y]) => new Promise<boolean>((done) => {
    const canvas = document.querySelector('canvas')!;
    canvas.setPointerCapture = () => {};
    const send = (type: string, dx = 0) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: x! + dx, clientY: y!, bubbles: true }));
    const look = () => {
      if (document.body.dataset.kind !== 'population') return void requestAnimationFrame(look);
      const flying = window.wm.flying();
      send('pointerdown'); send('pointerup');
      send('pointerdown'); send('pointermove', 40); send('pointermove', 120); send('pointerup', 120);
      dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
      done(flying);
    };
    look();
  }), [width / 2, height / 2]);
  expect(touched).toBe(true);
  await asked(page, 'population');
  await idle(page);
  const boxes = await page.locator('#tags button').evaluateAll((all) => all.map((el) => { const r = el.getBoundingClientRect(); return { seen: (el as HTMLElement).style.visibility !== 'hidden', x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
  expect(boxes.length).toBe(4);
  for (const b of boxes) expect(b.seen && b.x > 0 && b.x < width && b.y > height * 0.1 && b.y < height, JSON.stringify(boxes)).toBe(true);
});

test('인구 문제: 이름표가 다시 그려지기 전에 눌러도 지금 자리로 해석한다', async ({ page }) => {
  await open(page, 'population:IND-JPN-KOR-MNG,BRA');
  await asked(page, 'population');
  await page.evaluate(([lon, lat]) => window.wm.look(lon!, lat!, window.wm.home() * 2), by('KOR').center);
  await idle(page); // 가운데에 대한민국의 이름표가 그려졌다
  await page.evaluate(([lon, lat]) => {
    window.wm.look(lon!, lat!, window.wm.home() * 2); // 그릴 틈 없이 바로 엔터를 누른다
    document.querySelector('canvas')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }, by('JPN').center);
  await expect(page.locator(globe)).toHaveAttribute('data-order', String(by('JPN').id));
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

test('첫 화면: 네 게임과 오늘의 다섯 문제를 고를 수 있고, 나가면 다시 고른다', async ({ page }) => {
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
  await page.getByRole('button', { name: '오늘의 다섯 문제' }).click();
  await expect(page.locator('#progress li')).toHaveCount(5);
  await page.goBack();
  await expect(page.locator('#arcade .game')).toHaveCount(4);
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

test('다른 앱에 다녀오면 시간은 그대로이고 새 문제가 나온다', async ({ page }) => {
  await home(page);
  await page.getByRole('button', { name: '나라 찾기' }).click();
  await ready(page);
  const hide = (hidden: boolean) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await hide(true);
  await page.waitForTimeout(200);
  const before = await peek(page);
  await page.waitForTimeout(1500);
  expect(before.left - (await peek(page)).left).toBeLessThan(100);
  await hide(false);
  const after = await peek(page);
  expect(after.answer).not.toBe(before.answer);
  await expect.poll(async () => (await peek(page)).left).toBeLessThan(before.left - 300);
});

test('정답을 크게 보여 준 뒤 물러나는 동안 눌러도 확대된 채 멈추지 않는다', async ({ page }) => {
  await open(page, 'CHE,KOR', false);
  for (const [n, iso] of ['ESP', 'ITA', 'POL'].entries()) {
    await pick(page, by(iso));
    const at = await page.evaluate((i) => window.wm.at(i), by(iso).id);
    await press(page, at![0], at![1]);
    await expect(page.locator('#note')).toContainText(['두 번 남았어요', '한 번 남았어요', '정답은 여기예요'][n]!);
  }
  const { width, height } = page.viewportSize()!;
  const flying = await page.evaluate(([x, y]) => new Promise<boolean>((done) => {
    const canvas = document.querySelector('canvas')!;
    canvas.setPointerCapture = () => {};
    const look = () => {
      if (!document.querySelector('#ask')!.textContent!.includes('대한민국')) return void requestAnimationFrame(look);
      const now = window.wm.flying();
      for (const type of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: x!, clientY: y!, bubbles: true }));
      done(now);
    };
    look();
  }), [width / 2, height / 2]);
  expect(flying).toBe(true);
  await idle(page);
  expect(await page.evaluate(() => window.wm.view.R / window.wm.home())).toBeLessThan(1.05);
});

test('처음 온 사람이 탭 두 개를 함께 열어도 한 사람이다', async ({ context }) => {
  const tabs = await Promise.all([context.newPage(), context.newPage()]);
  // 쿠키가 늦게 도착하는 동안 다른 탭도 시작하게 한다
  await context.route('**/api/plays', async (route) => { const response = await route.fetch(); await new Promise((r) => setTimeout(r, 400)); await route.fulfill({ response }); });
  await Promise.all(tabs.map((t) => t.goto('/?coarse=0.2#daily')));
  const ids = await Promise.all(tabs.map(async (t) => { await t.waitForSelector('#progress li'); return t.evaluate(() => sessionStorage.getItem('play:daily:')); }));
  expect(ids[0]).toBeTruthy();
  expect(ids[1]).toBe(ids[0]);
});

test('탭 두 개: 늦은 탭은 시도를 잃지 않고 이어서 푼다. 새로 고쳐도 그대로다', async ({ page, context }) => {
  await open(page, 'EGY,KOR');
  // 두 번째 탭은 같은 판을 이어받는다
  const kept = await page.evaluate(() => ({ ...sessionStorage })), late = await context.newPage();
  await late.addInitScript((all) => { for (const [k, v] of Object.entries(all)) sessionStorage.setItem(k, v as string); }, kept);
  await open(late, 'EGY,KOR');
  const guess = async (p: Page, iso: string) => { await pick(p, by(iso)); const at = await p.evaluate((i) => window.wm.at(i), by(iso).id); await press(p, at![0], at![1]); };
  await page.bringToFront();
  await guess(page, 'BRA');
  await expect(page.locator('#note')).toContainText('두 번 남았어요');
  await late.bringToFront();
  await guess(late, 'AUS');
  await expect(late.locator('#note')).toHaveText('다른 창에서 먼저 답했어요. 여기서 이어서 풀어요.');
  await guess(late, 'AUS');
  await expect(late.locator('#note')).toContainText('한 번 남았어요');
  await late.reload();
  await expect(late.locator('#note')).toContainText('호주를 골랐어요');
  await expect(late.locator('#note')).toContainText('한 번 남았어요');
});

test('문제를 푸는 동안 브라우저가 받은 어떤 응답에도 정답이 없고, 공유 결과에도 없다', async ({ page }) => {
  const got: string[] = [];
  page.on('response', async (r) => { if (/\/api\//.test(r.url())) got.push(r.url() + JSON.stringify(r.headers()) + (await r.body().catch(() => '')).toString('latin1') + (await r.text().catch(() => ''))); });
  await open(page, 'flag:EGY,light:BRA');
  await asked(page, 'flag');
  await expect.poll(() => got.length).toBeGreaterThan(1);
  for (const w of ['이집트', '브라질', 'EGY', 'BRA', 'Egypt', 'light', `:${by('EGY').id},`, `[${by('EGY').id}]`]) expect(got.join('\n'), w).not.toContain(w);
  for (const iso of ['EGY', 'BRA']) {
    if (iso === 'BRA') await asked(page, 'light');
    await pick(page, by(iso));
    const at = await page.evaluate((i) => window.wm.at(i), by(iso).id);
    await press(page, at![0], at![1]);
    await expect(page.locator('#name')).toHaveText(by(iso).name);
  }
  await expect(page.getByRole('button', { name: '공유하기' })).toBeVisible({ timeout: 8000 });
  await page.evaluate(() => { Object.assign(navigator, { share: undefined }); Object.defineProperty(navigator, 'share', { value: undefined }); Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { document.title = t; } } }); });
  await page.getByRole('button', { name: '공유하기' }).click();
  await expect(page.locator('#note')).toContainText('결과를 복사했어요');
  const text = await page.title(), url = text.match(/http\S+/)![0];
  expect(text).toContain('🌕🌕');
  await page.goto(url);
  const html = await page.content();
  expect(html).toContain('og:image');
  for (const w of ['이집트', '브라질', 'EGY', 'BRA']) expect(text + html).not.toContain(w);
  expect(await page.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1200);
});
