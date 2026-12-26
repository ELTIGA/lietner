import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { injectThemeScript, THEME_SCRIPT } from '../build/theme';

describe('theme script', () => {
  it('is allowed by the Content-Security-Policy', () => {
    const hash = createHash('sha256').update(THEME_SCRIPT).digest('base64');
    expect(readFileSync('vercel.json', 'utf8')).toContain(`'sha256-${hash}'`);
  });

  it('reads the key the app writes', () => {
    const key = /THEME_KEY = '([^']+)'/.exec(readFileSync('src/theme.ts', 'utf8'))?.[1];
    expect(THEME_SCRIPT).toContain(`getItem('${key}')`);
  });

  it('goes into every hand-written page', () => {
    for (const page of ['index', 'privacy', 'terms', 'support']) {
      expect(injectThemeScript(readFileSync(`${page}.html`, 'utf8'))).toContain(THEME_SCRIPT);
    }
  });
});
