/**
 * Records docs/demo.mp4, a ~30 s 1080p promo of the real app, from a running dev server:
 *   npm run dev            # in another terminal
 *   node scripts/capture-video.mjs [http://localhost:5173]
 * Needs an ffmpeg with libx264 on PATH, or its path in FFMPEG (e.g. from `pip install imageio-ffmpeg`).
 *
 * The page runs on Playwright's paused fake clock and every frame advances it by exactly 1/30 s,
 * stepping CSS animations alongside, so GSAP, CSS and the WebGL desk all move smoothly even though
 * headless WebGL renders far slower than real time. Frames are piped straight into ffmpeg.
 */
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

import { chromium } from '@playwright/test';

const url = process.argv[2] ?? 'http://localhost:5173';
const out = 'docs/demo.mp4';
const FPS = 30;
const FRAME_MS = 1000 / FPS;

/** What a chat AI hands back for "Cell Biology", chatter and all. */
const AI_REPLY = `Here are your cards:

\`\`\`json
{"deck": "Cell Biology", "cards": [
  {"front": "What is the powerhouse of the cell?", "back": "The mitochondrion"},
  {"front": "Which organelle makes proteins?", "back": "The ribosome"},
  {"front": "What controls what enters and leaves the cell?", "back": "The cell membrane"},
  {"front": "Where is a eukaryotic cell's DNA kept?", "back": "In the nucleus"},
  {"front": "Which organelle packages and ships proteins?", "back": "The Golgi apparatus"},
  {"front": "Where does photosynthesis happen?", "back": "In the chloroplasts"},
  {"front": "What breaks down the cell's waste?", "back": "Lysosomes"},
  {"front": "What gives an animal cell its shape?", "back": "The cytoskeleton"},
  {"front": "What does the rough ER do?", "back": "Folds and modifies new proteins"},
  {"front": "What is the jelly inside the cell called?", "back": "The cytoplasm"}
]}
\`\`\``;

const OVERLAY_CSS = `
  .toasts { display: none !important; }
  .demo-cursor {
    position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none;
    width: 26px; height: 26px; margin: -3px 0 0 -4px; opacity: 0;
    filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.55));
  }
  .demo-ring {
    position: fixed; z-index: 2147483646; pointer-events: none; width: 44px; height: 44px;
    margin: -22px 0 0 -22px; border-radius: 50%; border: 3px solid var(--fg); opacity: 0;
  }
  .demo-caption {
    position: fixed; left: 760px; top: 96px; z-index: 2147483640; pointer-events: none;
    width: 460px; opacity: 0; text-wrap: balance;
    font-family: var(--font); font-size: 46px; font-weight: 700; line-height: 1.08; letter-spacing: -0.03em; color: var(--fg);
  }
  /* During a review the card fills the middle, so captions run along the desk's edge. */
  .review-hint { display: none !important; }
  .demo-caption.low {
    left: 0; top: auto; bottom: 20px; width: 100%; text-align: center; font-size: 34px; letter-spacing: -0.02em;
  }
  .demo-card {
    position: fixed; inset: 0; z-index: 2147483645; pointer-events: none;
    display: grid; place-content: center; justify-items: center; gap: 14px; text-align: center;
    background: var(--wall); color: var(--fg); font-family: var(--font);
  }
  .demo-card img { width: 128px; height: 128px; }
  .demo-card h1 { margin: 0; font-size: 104px; font-weight: 700; line-height: 1.1; letter-spacing: -0.045em; }
  .demo-card p { margin: 0; font-size: 30px; color: var(--fg-soft); }
  .demo-card .demo-url { margin-top: 18px; font-weight: 600; color: var(--wall); background: var(--fg); padding: 12px 30px; border-radius: 14px; }
`;

const CURSOR_SVG = `<svg class="demo-cursor" viewBox="0 0 26 26" xmlns="http://www.w3.org/2000/svg"><path d="M4 2 L4 21 L9 16.5 L12.5 24 L16 22.5 L12.6 15.2 L19.5 15 Z" fill="#fff" stroke="#15110e" stroke-width="1.6" stroke-linejoin="round"/></svg>`;

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

const ffmpeg = spawn(
  process.env.FFMPEG ?? 'ffmpeg',
  // biome-ignore format: one flag per pair reads better
  ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-r', String(FPS), out],
  { stdio: ['pipe', 'inherit', 'inherit'] },
);
const encoded = new Promise((resolve, reject) => ffmpeg.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)))));
await mkdir('docs', { recursive: true });

// The desk is drawn on the GPU where there is one: software WebGL works too, only slower.
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-gpu', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
await context.grantPermissions(['clipboard-read', 'clipboard-write']);
const page = await context.newPage();
const start = new Date('2026-10-12T09:00:00');
await page.clock.install({ time: start });
await page.goto(url);
await page.clock.pauseAt(new Date(start.getTime() + 10_000));
for (let i = 0; i < 100 && (await page.locator('#loader').count()); i++) await page.clock.runFor(100);
await page.addStyleTag({ content: OVERLAY_CSS });
const logo = await page.evaluate(() => fetch('/logo.svg').then((response) => response.text()));
await page.evaluate(
  ({ cursor, logo }) => {
    const logoUrl = `data:image/svg+xml;base64,${btoa(logo)}`;
    document.body.insertAdjacentHTML(
      'beforeend',
      `${cursor}<div class="demo-ring"></div><div class="demo-caption"></div>
      <div class="demo-card" id="demo-title"><img src="${logoUrl}" alt=""><h1>Lietner</h1><p>Leitner flashcards on a 3D desk</p></div>
      <div class="demo-card" id="demo-end" style="opacity:0"><img src="${logoUrl}" alt=""><h1>Lietner</h1>
        <p class="demo-meta">Free · Open source · Works offline · No account</p><p class="demo-url">lietner.app</p></div>`,
    );
  },
  { cursor: CURSOR_SVG, logo },
);

// ---- Frame stepping ----
let frames = 0;
const pointer = { x: 1000, y: 560 };

/** Advances the fake clock and every CSS animation by one frame, then pipes a screenshot. */
async function frame() {
  await page.clock.runFor(FRAME_MS);
  await page.evaluate((dt) => {
    window.__demoTimes ??= new WeakMap();
    for (const animation of document.getAnimations()) {
      if (animation.playState === 'finished') continue;
      const time = (window.__demoTimes.get(animation) ?? 0) + dt;
      window.__demoTimes.set(animation, time);
      const end = animation.effect?.getComputedTiming().endTime ?? 0;
      if (Number.isFinite(end) && time >= end) animation.finish();
      else {
        animation.pause();
        animation.currentTime = time;
      }
    }
  }, FRAME_MS);
  const image = await page.screenshot({ type: 'jpeg', quality: 96 });
  if (!ffmpeg.stdin.write(image)) await new Promise((resolve) => ffmpeg.stdin.once('drain', resolve));
  frames++;
}

async function hold(seconds) {
  for (let i = 0; i < Math.round(seconds * FPS); i++) await frame();
}

/** Runs `apply(progress)` in the page for each frame of `seconds`, eased. */
async function tween(seconds, apply, arg) {
  const steps = Math.max(1, Math.round(seconds * FPS));
  for (let i = 1; i <= steps; i++) {
    await page.evaluate(apply, { t: ease(i / steps), arg });
    await frame();
  }
}

const setOpacity = ({ t, arg }) => {
  document.querySelector(arg.selector).style.opacity = String(arg.from + (arg.to - arg.from) * t);
};
const fade = (selector, from, to, seconds = 0.5) => tween(seconds, setOpacity, { selector, from, to });

async function placeCursor() {
  await page.evaluate(({ x, y }) => {
    document.querySelector('.demo-cursor').style.transform = `translate(${x}px, ${y}px)`;
  }, pointer);
  // The real mouse follows too, so hover styles and the camera's slight parallax react.
  await page.mouse.move(pointer.x, pointer.y);
}

async function moveTo(x, y, seconds = 0.6) {
  const from = { ...pointer };
  const steps = Math.max(1, Math.round(seconds * FPS));
  for (let i = 1; i <= steps; i++) {
    const t = ease(i / steps);
    pointer.x = from.x + (x - from.x) * t;
    pointer.y = from.y + (y - from.y) * t;
    await placeCursor();
    await frame();
  }
}

async function center(locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`Not on screen: ${locator}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Glides the cursor to the element, clicks it with a ripple, and lets the result play out. */
async function click(locator, { travel = 0.6, after = 0 } = {}) {
  const target = await center(locator);
  await moveTo(target.x, target.y, travel);
  await hold(0.08);
  await page.mouse.down();
  await page.mouse.up();
  for (let i = 1; i <= 10; i++) {
    await page.evaluate(
      ({ x, y, t }) => {
        const ring = document.querySelector('.demo-ring');
        ring.style.transform = `translate(${x}px, ${y}px) scale(${0.4 + t * 0.9})`;
        ring.style.opacity = String(0.9 * (1 - t));
      },
      { ...target, t: i / 10 },
    );
    await frame();
  }
  await hold(after);
}

async function caption(html, { low = false } = {}) {
  const visible = await page.evaluate(() => Number(document.querySelector('.demo-caption').style.opacity || 0) > 0);
  if (visible) await fade('.demo-caption', 1, 0, 0.25);
  await page.evaluate(
    ({ html, low }) => {
      const element = document.querySelector('.demo-caption');
      element.innerHTML = html;
      element.classList.toggle('low', low);
    },
    { html, low },
  );
  await tween(0.35, ({ t }) => {
    const element = document.querySelector('.demo-caption');
    element.style.opacity = String(t);
    element.style.transform = `translateY(${(1 - t) * 12}px)`;
  });
}

// ---- Storyboard ----
await placeCursor();

// 1. Title card over the welcome desk.
await hold(1.6);
await fade('#demo-title', 1, 0, 0.7);
await fade('.demo-cursor', 0, 1, 0.3);

// 2. Let an AI write the cards.
const deckName = page.getByRole('textbox', { name: 'Deck name' });
await click(deckName, { travel: 0.8 });
for (const character of 'Cell Biology') {
  await page.keyboard.type(character);
  await frame();
  await frame();
}
await hold(0.3);
await click(page.getByRole('button', { name: 'Create deck' }), { after: 0.5 });
// Captions sit on the bare wall, so they wait until the camera has stepped back from the headline shot.
await caption('Let any AI write your cards');
await click(page.getByRole('button', { name: 'Copy prompt' }), { after: 1.0 });
const paste = page.getByRole('textbox', { name: 'Cards from your AI' });
await click(paste, { travel: 0.5 });
await caption('Paste its reply. Deck done.');
await page.keyboard.insertText(AI_REPLY);
await hold(1.0);
await fade('.demo-caption', 1, 0, 0.25);
await click(page.getByRole('button', { name: 'Import cards' }), { after: 1.3 });

// 3. Review on the desk.
await click(page.getByRole('button', { name: /Start review/ }), { after: 0.4 });
await caption('Review on a 3D desk', { low: true });
await hold(0.6);
await click(page.getByRole('button', { name: /Show answer/ }), { after: 1.0 });
await caption('Knew it? It climbs a box.', { low: true });
await click(page.getByRole('button', { name: /Knew it/ }), { after: 1.6 });
await click(page.getByRole('button', { name: /Show answer/ }), { after: 0.9 });
await caption('Missed? Back to box 1.', { low: true });
await click(page.getByRole('button', { name: /Missed/ }), { after: 1.6 });
await caption('Every box comes due later: 1, 2, 4, 8, 16 days', { low: true });
await click(page.getByRole('button', { name: /Show answer/ }), { after: 0.7 });
await click(page.getByRole('button', { name: /Knew it/ }), { after: 1.6 });
await moveTo(1180, 640, 0.5);

// 4. End card.
await tween(0.3, ({ t }) => {
  for (const selector of ['.demo-caption', '.demo-cursor']) document.querySelector(selector).style.opacity = String(1 - t);
});
await fade('#demo-end', 0, 1, 0.6);
await hold(2.6);

ffmpeg.stdin.end();
await encoded;
await browser.close();
console.log(`${out}: ${frames} frames, ${(frames / FPS).toFixed(1)} s`);
