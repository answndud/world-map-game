// 공유 그림의 바탕: 아무 불도 켜지지 않은 지구. 먼저 `npm run dev` 를 켠다.
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ channel: 'chrome' });
const page = await (await browser.newContext({ viewport: { width: 1200, height: 630 }, reducedMotion: 'reduce' })).newPage();
await page.goto('http://localhost:5190/?q=BRA');
await page.waitForSelector('canvas[data-sharp]');
await page.evaluate(() => {
  document.querySelector('canvas').style.transition = 'none';
  for (const el of document.querySelectorAll('header, #progress, #name, #tags')) el.style.display = 'none';
  window.wm.dark(); // 대한민국도 끈다
  window.wm.look(-172, -14, 560); // 점이 나라 위에 놓이지 않게 태평양을 본다
  window.wm.view.cy = 700;
});
await page.waitForTimeout(600);
await page.screenshot({ path: 'data/share.jpg', type: 'jpeg', quality: 92 });
await browser.close();
