/** The loading screen written in index.html. It also holds the page behind it still until it clears. */

/** How long it runs, from its first frame: one card's climb from box 1 to the star (--climb in style.css). */
const RUN_MS = 3000;

/** Keeps focus, screen readers and shortcuts off the page while it is covered. */
export function coverPage(): void {
  document.getElementById('app')!.inert = true;
}

/**
 * Resolves once the loader has had its run; everything the app needs later loads and renders meanwhile. With reduced
 * motion it is a still picture with nothing to finish, so there is no wait.
 */
export async function loaderRun(): Promise<void> {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const shownAt = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? performance.now();
  const left = shownAt + RUN_MS - performance.now();
  if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
}

/** Clears the loader, once there is a finished page behind it. */
export function dismissLoader(): void {
  document.getElementById('app')!.inert = false;
  const loader = document.getElementById('loader');
  if (!loader) return;
  loader.classList.add('done');
  const remove = () => loader.remove();
  loader.addEventListener('animationend', (event) => {
    if (event.target === loader) remove();
  });
  // Background tabs may never run the fade.
  setTimeout(remove, 1000);
}
