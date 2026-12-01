import { describe, expect, it } from 'vitest';

import { shortcutKey } from './dom';

describe('shortcutKey', () => {
  it('uses the lowercased key for Latin layouts', () => {
    expect(shortcutKey({ key: 'J', code: 'KeyJ' })).toBe('j');
    expect(shortcutKey({ key: ' ', code: 'Space' })).toBe(' ');
    expect(shortcutKey({ key: 'Enter', code: 'Enter' })).toBe('enter');
    // AZERTY physical KeyZ produces Latin "w"; preserve the typed Latin letter.
    expect(shortcutKey({ key: 'w', code: 'KeyZ' })).toBe('w');
  });

  it('maps Arabic keyboard layout keys back to their physical shortcut letter', () => {
    expect(shortcutKey({ key: 'ت', code: 'KeyJ' })).toBe('j');
    expect(shortcutKey({ key: 'ب', code: 'KeyF' })).toBe('f');
    expect(shortcutKey({ key: 'س', code: 'KeyS' })).toBe('s');
    expect(shortcutKey({ key: 'ئ', code: 'KeyZ' })).toBe('z');
    expect(shortcutKey({ key: 'ث', code: 'KeyE' })).toBe('e');
  });
});
