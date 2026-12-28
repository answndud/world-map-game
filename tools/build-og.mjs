// 링크를 보냈을 때 보이는 그림: 첫 화면을 찍는다. 먼저 `npm run dev` 를 켠다.
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ channel: 'chrome' });
const page = await (await browser.newContext({ viewport: { width: 1200, height: 630 }, reducedMotion: 'reduce' })).newPage();
await page.goto('http://localhost:5190/');
await page.waitForSelector('.games');
await page.waitForSelector('canvas[data-sharp]');
await page.addStyleTag({ content: '.foot, .game small { display: none !important; } .games { margin-bottom: 26px; } .home .sub { font-size: 28px !important; }' });
await page.waitForTimeout(800);
await page.screenshot({ path: 'data/og.jpg', type: 'jpeg', quality: 86 });
await browser.close();
