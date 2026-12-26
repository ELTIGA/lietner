/**
 * Applies a stored light or dark choice before the first paint, on every page. src/theme.ts is the app's side of it.
 * Its hash is allowed by the Content-Security-Policy in vercel.json; src/theme.test.ts fails when the two disagree.
 */
export const THEME_SCRIPT =
  "try{var t=localStorage.getItem('lietner-theme');if(t==='light'||t==='dark'){document.documentElement.dataset.theme=t;" +
  "var m=document.querySelector('meta[name=theme-color][media*='+t+']').cloneNode();m.removeAttribute('media');m.id='theme-color';" +
  "document.querySelector('meta[name=theme-color]').before(m)}}catch(e){}";

/** Puts the script right after the theme-color tags it reads. */
export function injectThemeScript(html: string): string {
  return html.replace(/<meta name="theme-color"[^>]*dark[^>]*>/, (tag) => `${tag}\n    <script>${THEME_SCRIPT}</script>`);
}
