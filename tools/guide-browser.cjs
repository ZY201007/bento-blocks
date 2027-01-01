// Optional end-to-end check for the built offline page. Install Playwright and
// Chromium locally, or set BROWSER_CHANNEL=msedge to use an existing browser.
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');

async function run(browser, width, height) {
  const page = await browser.newPage({viewport:{width,height}});
  const errors = [];
  page.on('pageerror', err => errors.push(String(err)));
  const file = pathToFileURL(path.resolve(__dirname, '../bento-blocks-mobile.html'));
  await page.goto((process.argv[2] || file.href) + '?capture=1');
  await page.waitForFunction(() => window.__bento?.ready);
  await page.click('#btn-start');
  let gestures = 0;
  for (let id = 1; id <= 66; id++) {
    await page.evaluate(id => {
      const b = window.__bento;
      b.load(id);
      document.querySelector('#btn-guide').click();
      b.step(.4,.4);
    }, id);
    for (let turn = 0; turn < 60; turn++) {
      const { action, from, to } = await page.evaluate(() => {
        const action = window.__bento.hint();
        const path = document.querySelector('#guide > path');
        if (!path) return { action };
        const point = n => {
          const p = path.getPointAtLength(n);
          return { x:p.x, y:p.y };
        };
        return { action, from:point(0), to:point(path.getTotalLength()) };
      });
      if (!action) break;
      if (action.type === 'blade' || action.type === 'rotate') {
        await page.locator('#btn-' + action.type).click();
      } else {
        assert(from && to, 'Missing route for level ' + id);
        await page.mouse.move(from.x,from.y);
        await page.mouse.down();
        await page.mouse.move(to.x,to.y);
        await page.mouse.up();
      }
      await page.evaluate(() => window.__bento.step(.4,.4));
      gestures++;
    }
    const state = await page.evaluate(() => [window.__bento.solved(),window.__bento.stars()]);
    assert.deepEqual(state,[true,3],`${width}x${height} level ${id}`);
  }
  await page.waitForSelector('#win:not([hidden])');
  assert.match(await page.innerText('#win-text'),/198/);
  assert.deepEqual(errors, []);
  console.log(`${width}x${height}: 66 levels, ${gestures} gestures, 198 stars`);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL, headless:true});
  try {
    await run(browser,390,844);
    await run(browser,1280,720);
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode=1; });
