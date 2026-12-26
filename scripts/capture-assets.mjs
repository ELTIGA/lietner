/**
 * Regenerates launch assets from a running dev server (it needs the dev-only window.__leitner):
 *   npm run dev            # in another terminal
 *   node scripts/capture-assets.mjs [http://localhost:5173]
 *   python3 scripts/frames-to-gif.py
 * Writes public/og.jpg (1200×630), docs/screenshots and frames for docs/demo.gif. Animations are stepped frame by
 * frame, so the result is smooth even though headless WebGL renders slowly.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';

import { chromium } from '@playwright/test';

const url = process.argv[2] ?? 'http://localhost:5173';
const framesDir = 'test-results/demo-frames';

const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-gpu', '--ignore-gpu-blocklist'] });

async function openWithSample(options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto(url);
  await page.locator('#loader').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /Spanish sample deck/ }).click();
  await page.locator('.home-status').filter({ hasText: 'due today' }).waitFor();
  await page.evaluate(() => window.__leitner.app.setSpeed(1));
  return page;
}

const settle = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const idle = (page) => page.waitForFunction(() => !window.__leitner.actor.busy);

// ---- Open Graph image: the headline on the wall beside a desk in use ----
{
  const context = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(url);
  await page.locator('#loader').waitFor({ state: 'detached' });
  await page.addStyleTag({
    content: `
      .topbar > :not(.brand), .home-panel > :not(h1), footer { display: none !important; }
      .home-panel h1 { font-size: 68px; line-height: 1.04; }`,
  });
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    const counts = { 1: 12, 2: 9, 3: 14, 4: 6, 5: 3, 6: 7 };
    const fronts = { 1: 'mañana', 2: 'el libro', 3: 'gracias', 4: 'la casa', 5: 'el sol', 6: 'hola' };
    const cards = Object.entries(counts).flatMap(([box, count]) =>
      Array.from({ length: count }, (_, i) => ({ id: `${box}-${i}`, front: fronts[box], back: '', box: Number(box), updatedAt: i })),
    );
    window.__leitner.desk.setCards(cards);
  });
  await settle(page);
  await page.screenshot({ path: 'public/og.jpg', type: 'jpeg', quality: 88 });
  await context.close();
}

// ---- README screenshots ----
{
  const devices = {
    desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
    phone: { viewport: { width: 393, height: 659 }, deviceScaleFactor: 600 / 393, isMobile: true, hasTouch: true },
  };
  for (const [name, options] of Object.entries(devices)) {
    const page = await openWithSample(options);
    const shoot = (view) => page.screenshot({ path: `docs/screenshots/${name}-${view}.jpg`, type: 'jpeg', quality: 86 });
    await page.getByRole('button', { name: /Start review/ }).click();
    await idle(page);
    await page.waitForTimeout(1500);
    await shoot('question');
    await page.getByRole('button', { name: /Show answer/ }).click();
    await idle(page);
    await page.waitForTimeout(600);
    await shoot('answer');
    await page.context().close();
  }
  const context = await browser.newContext(devices.desktop);
  const page = await context.newPage();
  await page.goto(url);
  await page.locator('#loader').waitFor({ state: 'detached' });
  await page.getByRole('textbox', { name: 'Deck name' }).fill('Cell Biology');
  await page.getByRole('button', { name: 'Create deck' }).click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'docs/screenshots/desktop-ai-import.jpg', type: 'jpeg', quality: 86 });
  await context.close();
}

// ---- Demo GIF frames ----
{
  await rm(framesDir, { recursive: true, force: true });
  await mkdir(framesDir, { recursive: true });
  const page = await openWithSample({ viewport: { width: 1080, height: 675 }, deviceScaleFactor: 640 / 1080 });
  // The undo toast would cover the boxes the cards fly into.
  await page.addStyleTag({ content: '.toasts { display: none; }' });
  const durations = [];
  let index = 0;

  async function frame(ms = 40) {
    await settle(page);
    await writeFile(`${framesDir}/${String(index++).padStart(4, '0')}.png`, await page.screenshot());
    durations.push(ms);
  }

  /**
   * Runs an input, then steps the next animation through `steps` frames. "Next" means any
   * timeline other than the last one stepped, so chained animations (file, then draw) work too.
   */
  async function animate(trigger, steps) {
    await trigger();
    await page.waitForFunction(() => !!window.__leitner.actor.timeline && window.__leitner.actor.timeline !== window.__lastStepped);
    await page.evaluate(() => {
      window.__lastStepped = window.__leitner.actor.timeline;
      window.__lastStepped.pause();
    });
    for (let step = 1; step <= steps; step++) {
      await page.evaluate((progress) => {
        window.__leitner.actor.timeline.progress(progress).pause();
        window.__leitner.stage.requestRender();
      }, step / steps);
      await frame();
    }
  }

  const key = (name) => () => page.keyboard.press(name);
  await page.waitForTimeout(2500); // the desk rises and the headline settles
  await frame(1400);
  await animate(key('Enter'), 14);
  await frame(900);
  await animate(key('Space'), 9);
  await frame(1300);
  await animate(key('j'), 14); // into box 2
  await animate(async () => {}, 12); // next card comes out
  await frame(900);
  await animate(key('Space'), 9);
  await frame(1200);
  await animate(key('f'), 18); // missed: shake, back to box 1
  await animate(async () => {}, 12);
  await frame(1600);

  await writeFile(`${framesDir}/durations.json`, JSON.stringify(durations));
  console.log(`${index} frames in ${framesDir}`);
}

await browser.close();
