/** Line icons drawn on a 24-unit grid. Decorative: the button around one carries the name. */
const PATHS = {
  key: '<circle cx="8" cy="15" r="5"/><path d="m12 12 9-9m-5 5 3 3m-1-5 3 3"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  more: '<path d="M4 8h16M4 16h16"/>',
  settings: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="3"/><circle cx="8" cy="17" r="3"/>',
  heart: '<path d="M12 20S4 15.2 4 9.3A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.3C20 15.2 12 20 12 20z"/>',
  star: '<path fill="currentColor" d="M12 3.6l2.5 5.3 5.8.7-4.3 4 1.2 5.7-5.2-2.9-5.2 2.9L8 13.6l-4.3-4 5.8-.7z"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): SVGSVGElement {
  return svg('0 0 24 24', 'icon', PATHS[name]);
}

/** The mark: a card's way up, five boxes as five steps. Same drawing as public/logo.svg. */
export function brandMark(): SVGSVGElement {
  const steps = [1, 2, 3, 4, 5].map((box, i) => `<rect data-box="${box}" x="${i * 6}" y="${21 - i * 4.5}" width="6" height="${9 + i * 4.5}"/>`).join('');
  return svg('0 0 30 30', 'brand-mark', steps);
}

function svg(viewBox: string, className: string, content: string): SVGSVGElement {
  const element = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  element.setAttribute('viewBox', viewBox);
  element.setAttribute('class', className);
  element.setAttribute('aria-hidden', 'true');
  element.innerHTML = content;
  return element;
}
