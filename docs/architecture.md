# Architecture

Lietner is a static single-page app: TypeScript and Vite, with no UI framework. A three.js scene draws the desk, and a DOM overlay holds the controls. IndexedDB on the device is the source of truth. An optional Supabase project mirrors each account's decks so they can sync between devices. Apart from SQL migrations, there is no server code.

```mermaid
flowchart LR
  subgraph Device
    UI[src/ui<br/>DOM overlay] --> Scene[src/scene<br/>three.js desk]
    UI --> Data[src/data<br/>Repo · IndexedDB]
    UI --> Domain[src/domain<br/>Leitner rules]
    Data --> Domain
    Sync[src/sync<br/>SyncEngine] --> Data
    Auth[src/auth<br/>session] --> Sync
  end
  Sync <-->|push dirty rows<br/>pull by server_at| Supabase[(Supabase Postgres<br/>RLS + triggers)]
```

## Layers

| Folder | Responsibility | Depends on |
|---|---|---|
| `src/domain` | Leitner scheduling and calendar-day math. Pure functions, no I/O. | nothing |
| `src/data` | IndexedDB schema and migrations, the `Repo` used by the UI, CSV/JSON import, JSON backup, sign-out wipe | `domain` |
| `src/sync` | `SyncEngine` (push/pull), `SyncScheduler` (when to sync), the `Remote` interface and its Supabase implementation | `data`, `domain` |
| `src/auth` | Supabase session, email codes, Google OAuth, passkeys | `sync` |
| `src/scene` | three.js stage, desk, boxes, the animated card, canvas-drawn card faces | `domain` |
| `src/ui` | App controller, review session, editor, starter sheet, dialogs, settings, account | all of the above |
| `src/telemetry` | Page views and crash reports, with card text scrubbed out | nothing |
| `supabase/` | SQL migration (tables, row-level security, triggers) and pgTAP tests | — |

`src/strings.ts` holds every user-visible string, so the UI can be translated in one place.

## Scheduling (`src/domain`)

- A card sits in box 1 to 5, or in box 6, which means mastered. Landing in box *n* makes the card due again after `INTERVALS[n - 1]` days (1, 2, 4, 8, 16).
- Grading is a pure function. `grade(card, knew, day)` returns a new card with its box, due day and grade history updated.
- Days are integers from `dayNumber()`, which projects the local calendar date onto UTC. Time zones and daylight-saving shifts never move a card by a day.
- `sessionQueue()` orders due cards by box, lowest first, and shuffles them within each box.

## Local storage (`src/data`)

- IndexedDB database `leitner-3d`, schema version 2. It has three stores:
  - `decks`, indexed by `dirty`.
  - `cards`, indexed by `deckId` and `dirty`.
  - `meta`, for sync cursors and per-device settings.
- Every deck and card row carries `updatedAt`, `deletedAt` and `dirty`:
  - Deleting a row leaves a tombstone, so the deletion can sync. Every read skips tombstones.
  - `updatedAt` is monotonic per row, so a local edit always beats the version it was based on.
- The client enforces the limits in `LIMITS` (1,000 characters per side, 5,000 cards, 100 decks). The database enforces the same limits.
- A JSON backup (`leitner-3d-backup`, version 1) holds every deck and card, including grade history. Importing one turns the backup's rows into fresh local edits, so a signed-in account converges on the backup at the next sync.

> **Never rename** the database (`leitner-3d`) or the backup format string. Existing users' decks and old backup files depend on both.

## Rendering (`src/scene`)

- `Stage` owns the renderer, the camera and the layout:
  - **Layout.** It picks a landscape, short (phones on their side) or portrait framing. Portrait screens get the boxes in two columns.
  - **Shots.** `setShot()` moves the camera between `home`, `aside` (beside the starter sheet) and `review`.
  - **Focus.** `focusOn()` names the card being read. `Backdrop` blurs the room behind it and draws the card on top, sharp. While only the card moves, the blurred room is reused.
  - **Loader.** `index.html` holds a loading screen in plain HTML and CSS: a card climbing the six boxes. It covers the static page (what crawlers and visitors without JavaScript get) for 3 seconds, one whole climb, or longer if the desk isn't ready; then `src/ui/loader.ts` clears it as the 3D boxes rise. Meanwhile `Stage.rehearse()` draws an unseen frame of a review, so every shader and texture is on the GPU, and the other theme, the other screen orientation and the offline cache are fetched. The page behind stays `inert`. With reduced motion the loader is a still picture and clears as soon as the desk is ready. It gives way by itself after 20 seconds if the app never starts.
  - **Render on demand.** It draws a frame only while something animates or the layout changes.
  - **Quality.** Phones cap the device pixel ratio at 1.75. If frames run slow, quality drops automatically.
- `Desk` builds the room, the five boxes, the mastered tray and the card stacks from the baked assets below. `setCards()` fills the boxes. The card that changed last stands at the front of its box with its question on it; the ones behind it show only their stripe, 14 at most. A filed card hands its face over to the box, so its text never blinks out. Boxes get taller from 1 to 5, so a card that is known climbs.
- `theme.ts` holds the day and night lighting. The scene and the CSS follow the choice in `src/theme.ts`: the device's setting unless the reader pinned light or dark in Settings. `build/theme.ts` puts a small inline script in every page, so a pinned theme is there from the first paint. If you edit that script, update its hash in `vercel.json`.
- `deskLayout.json` holds the box sizes, positions and colours. Both the app and the Blender script read it. `src/tokens.css` repeats the colours for CSS, and `src/tokens.test.ts` fails if the two disagree.
- `CardActor` animates the card under review with GSAP timelines: draw, flip, file into a box, and follow a swipe. Every animation can be fast-forwarded with `finish()`.
- `textures.ts` draws card faces on a canvas:
  - Text wraps with `Intl.Segmenter`, so Chinese, Japanese and Thai break at word boundaries.
  - Right-to-left text lays out right to left.
- The UI only talks to the scene through the `DeskView` and `CardView` interfaces in `views.ts`. Without WebGL, `src/ui/textDesk.ts` implements the same interfaces in plain DOM (text mode). The review flow is identical in both modes.

### Desk assets

`src/scene/assets/` is generated. To change the desk's shape or lighting, edit `deskLayout.json` or `assets/blender/build_desk.py` and run the scripts in `assets/blender/`:

- `build_desk.py` models the boxes and room in Blender and bakes their soft light with Cycles, once per layout.
- `pack_light.py` packs the bakes into small WebP lightmaps.
- `pack_textures.py` makes the oak texture and the window and lamp light patterns.

At run time there is one real light, a spotlight that throws the window pattern and the shadows of moving cards. Everything else is in the lightmaps, and the shadow map redraws only when a card moves.

## Sync (`src/sync` and `supabase/`)

Sync is local-first. The app works without the network, and the server is a per-account mirror.

**Each run** (`SyncEngine.sync()`):

1. Confirm that the account still exists. If it doesn't, sign this device out.
2. Push rows with `dirty = 1`, decks before cards, in chunks. The server may refuse a row (a limit, for example). That row stays on the device and the rest of the chunk still goes through.
3. Pull every row the server stored since the last cursor. Paging is keyset on `(server_at, id)`, with a 60-second lookback for transactions that commit late.
4. Apply the pulled rows to IndexedDB. Edits made on the device while the push was in flight are kept.

**Server rules** (SQL triggers in `supabase/migrations/`):

- `updated_at` is capped at the server clock, so a device whose clock runs fast can't win every conflict.
- The newer `updated_at` wins, per row.
- Deletions are final. Deleting a deck also tombstones its cards.
- `server_at` is stamped on every write and is what devices pull by. An offline edit pushed days later keeps its old `updated_at`, but it gets a fresh `server_at`, so no device's cursor skips it.
- Row-level security limits every account to its own rows. `delete_account()` removes the caller's auth user, and the foreign keys cascade to their data.

**When it runs** (`SyncScheduler`):

- On start.
- About 2 seconds after the last local change.
- When the window regains focus or the network comes back.

There is no realtime connection and no polling. While the backend is unreachable, the scheduler retries with backoff (30 seconds, doubling up to 5 minutes). The Web Locks API keeps it to one sync at a time across tabs.

**What never syncs:** grade history, animation speed and the last-opened deck. These stay on the device.

## Accounts (`src/auth`, `src/ui/account.ts`)

- The Supabase SDK is loaded with `import()` only when sync is configured and either a session is stored or someone taps Sign in. Guests never download it.
- Available sign-in methods depend on the deployment.
  - **Email.** A 6-digit code (Supabase email OTP).
  - **Google.** Redirect mode uses Supabase OAuth with PKCE. Only the initiating tab exchanges the code, then the usual merge prompt runs. Existing popup deployments use Google ID tokens with a nonce.
  - **Passkeys.** Confirmed users can register or remove credentials in Settings. Supabase Auth handles the WebAuthn challenge and verification. The app checks browser and server support before offering passkeys.
- The signed-in state is read from the stored session without the SDK, so the app starts signed in even when offline.
- **First sign-in.** If both the device and the account already hold decks, the app asks before merging them. The merge is a union by ID, and an untouched sample deck yields to the account's copy.
- **Sign-out.** Unsynced changes are flushed first. If any are still unsynced, the app warns and offers an export. Then account data is wiped from the device, and other open tabs reload.

## Offline and installation

- `vite-plugin-pwa` generates a Workbox service worker. It precaches the app shell, every app chunk except the sign-in SDK, and the Latin and Arabic font subsets. Guest mode works fully offline.
- The fonts (Readex Pro for the interface and cards, Noto Naskh Arabic for Arabic card text) are self-hosted through Fontsource. The app makes no Google Fonts requests.
- When a new version is ready, a toast offers a reload. It never appears during a review.

## Telemetry and privacy (`src/telemetry`)

Both services load only in production builds, after first paint:

- **Vercel Web Analytics.** Cookieless page views, with query strings stripped.
- **Sentry.** Loads only when `VITE_SENTRY_DSN` is set. It runs with no replay, no tracing and every `dataCollection` category off. `scrub.ts` removes anything that could hold card text from events and breadcrumbs.

> Card text must never reach telemetry or logs. `src/telemetry/scrub.test.ts` covers the scrubber. Keep it passing when you add logging.

## Testing

| Suite | Command | Covers |
|---|---|---|
| Unit (Vitest, fake IndexedDB) | `npm test` | Scheduling, imports, storage and migrations, backup, the sync engine against an in-memory server (conflicts, tombstones, refused rows, data-loss drills), telemetry scrubbing |
| Database (pgTAP) | `npm run test:db` | Row-level security isolation between accounts, write rules, limits |
| Integration | `npm run test:integration` | The sync engine against a local Supabase stack |
| End-to-end (Playwright) | `npm run test:e2e` | Review flow, undo, swipes, editor and import, starter sheet, offline reload, text mode. Runs on desktop Chrome, an emulated iPhone and iPad, and a browser with WebGL disabled |

CI (`.github/workflows/ci.yml`) runs every suite on each pull request.
