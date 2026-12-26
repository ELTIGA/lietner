import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import layout from './scene/deskLayout.json';

describe('box colours', () => {
  it('are the same on the page as on the 3D desk', () => {
    const css = readFileSync('src/tokens.css', 'utf8');
    const page = layout.colors.map((_, i) => new RegExp(`--box-${i + 1}: (#[0-9a-f]{6});`).exec(css)?.[1]);
    expect(page).toEqual(layout.colors);
  });
});
