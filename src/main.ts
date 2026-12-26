import sampleCsv from '../samples/spanish.csv?raw';
import type { Database } from './data/db';
import { openDatabase } from './data/db';
import { Repo } from './data/repo';
import { setDayOffset } from './domain/day';
import { CardActor } from './scene/cardActor';
import { Confetti } from './scene/confetti';
import type { DeskAssets } from './scene/desk';
import { Desk, loadDeskAssets } from './scene/desk';
import { Stage } from './scene/stage';
import { loadFonts } from './scene/textures';
import { loadMasks } from './scene/theme';
import type { CardView, DeskView } from './scene/views';
import { t } from './strings';
import { startTelemetry } from './telemetry';
import { onThemeChange } from './theme';
import type { Shot } from './ui/app';
import { App } from './ui/app';
import { isTyping } from './ui/dom';
import { coverPage, dismissLoader, loaderRun } from './ui/loader';
import { setupServiceWorker } from './ui/pwa';
import { TextCard, TextDesk } from './ui/textDesk';

interface Scene {
  desk: DeskView;
  actor: CardView;
  /** Fetches what the first screen doesn't need but a tap might: the other theme, the other way up. */
  preload?: () => Promise<void>;
  /** Moves the camera, and plays the ripple up the stairs at the end of a session. */
  setShot?: (shot: Shot) => void;
  debug: Record<string, unknown>;
}

/** The 3D desk, or null when WebGL or its assets are unavailable. */
async function startWebGl(host: HTMLElement, assets: Promise<DeskAssets>): Promise<Scene | null> {
  let stage: Stage;
  try {
    stage = new Stage(host);
  } catch (error) {
    console.warn('WebGL unavailable, using text mode', error);
    return null;
  }
  let desk: Desk;
  try {
    desk = new Desk(await assets, stage.theme.wall);
  } catch (error) {
    console.warn('The desk failed to load, using text mode', error);
    stage.dispose();
    return null;
  }
  const confetti = new Confetti(stage.requestRender);
  const actor = new CardActor(desk, stage, confetti);
  desk.onInvalidate = stage.requestRender;
  onThemeChange(() => desk.setWall(stage.theme.wall));
  stage.scene.add(desk.root, actor.holder, confetti.mesh);
  stage.isInstant = () => actor.instant;
  stage.focusOn(actor.holder, () => actor.focus);
  stage.addAnimationSource(() => actor.animating, true);
  stage.addAnimationSource(() => desk.animating || confetti.active);
  stage.onLayout((mode) => {
    // Flight targets are fixed when a tween starts, so land any flight before moving things.
    actor.finish();
    desk.setLayout(mode);
    actor.relayout();
    dockControls(stage);
  });
  desk.setLayout(stage.layout);
  dockControls(stage);
  stage.onFrame((delta) => {
    confetti.update(delta);
    desk.setHighlight(actor.focus > 0 ? null : desk.boxAt(stage.pointerRay()));
  });
  await stage.rehearse();
  return {
    desk,
    actor,
    preload: async () => {
      const [masks, light] = await Promise.all([loadMasks(), desk.loadOtherLight()]);
      stage.upload([...masks, ...light]);
    },
    setShot: (shot) => {
      stage.setShot(shot === 'done' ? 'home' : shot);
      if (shot === 'done' && !actor.instant) desk.wave();
    },
    debug: { stage, desk, actor, confetti },
  };
}

/** Tells the stylesheet where the 3D card is, so the review buttons sit right under it at any screen size. */
function dockControls(stage: Stage): void {
  const { x, y, width, height } = stage.readingRect();
  const { style } = document.documentElement;
  style.setProperty('--card-x', `${Math.round(x)}px`);
  style.setProperty('--card-bottom', `${Math.round(y + height / 2)}px`);
  style.setProperty('--card-width', `${Math.round(width)}px`);
}

function startTextMode(host: HTMLElement): Scene {
  document.documentElement.classList.add('text-mode');
  const desk = new TextDesk();
  const actor = new TextCard(desk);
  host.append(desk.element, actor.element);
  return { desk, actor, debug: { desk, actor } };
}

/** Keyboard hints are noise on phones; show them once a physical key is pressed. */
function trackInputMode(): void {
  if (!window.matchMedia('(hover: none) and (pointer: coarse)').matches) return;
  const root = document.documentElement;
  root.classList.add('touch-only');
  const onKey = (event: KeyboardEvent) => {
    if (isTyping(event)) return;
    root.classList.remove('touch-only');
    window.removeEventListener('keydown', onKey);
  };
  window.addEventListener('keydown', onKey);
}

function showStartError(): void {
  document.getElementById('app')!.textContent = t.errors.startFailed;
  dismissLoader();
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

async function boot(): Promise<void> {
  // `?mode=text` forces the text mode that browsers without WebGL get.
  const forceText = new URLSearchParams(location.search).get('mode') === 'text';
  // Requested first so the (precached) desk loads alongside the database and fonts.
  const assets = forceText ? null : loadDeskAssets(window.innerWidth < window.innerHeight ? 'portrait' : 'landscape');
  // Without WebGL nothing awaits it; don't report that as an unhandled rejection.
  assets?.catch(() => {});
  if (import.meta.env.DEV) {
    // Dev-only clock shift for testing schedules: ?today=+3
    const offset = Number(new URLSearchParams(location.search).get('today'));
    if (Number.isFinite(offset)) setDayOffset(offset);
  }
  trackInputMode();

  let db: Database;
  try {
    [db] = await Promise.all([openDatabase(), loadFonts()]);
  } catch (error) {
    console.error('IndexedDB unavailable', error);
    showStartError();
    return;
  }
  // IndexedDB is the only local copy of progress; ask the browser not to evict it.
  navigator.storage
    ?.persist?.()
    .then((granted) => {
      if (!granted) console.warn('Persistent storage not granted; export backups regularly.');
    })
    .catch((error: unknown) => console.error('storage.persist failed', error));

  const host = document.getElementById('scene')!;
  const { desk, actor, debug, preload, setShot } = (assets && (await startWebGl(host, assets))) || startTextMode(host);
  const app = new App(document.getElementById('app')!, { db, repo: new Repo(db), desk, actor, scene: host, sampleCsv, setShot });
  coverPage();
  await app.start();
  // Nice to have by the time the loader clears, but never a reason to wait longer.
  preload?.().catch((error: unknown) => console.warn('Could not preload everything; it loads when needed', error));
  setupServiceWorker(app);
  await loaderRun();
  if (desk instanceof Desk && !app.instant) desk.rise();
  // Two frames on, the desk has been drawn behind the loader.
  await nextFrame();
  await nextFrame();
  host.classList.add('ready');
  dismissLoader();
  startTelemetry();
  if (import.meta.env.DEV) Object.assign(window, { __leitner: { ...debug, app } });
}

boot().catch((error: unknown) => {
  console.error('Failed to start', error);
  showStartError();
});
