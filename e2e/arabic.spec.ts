import { expect, test } from '@playwright/test';

import { cardText, openApp, reviewCount } from './helpers';

test.describe('Arabic flashcards', () => {
  test('creates, edits and reviews an Arabic deck with RTL metadata, Arabic font and Arabic keyboard shortcuts', async ({ page, isMobile }) => {
    await openApp(page);

    const fontsLoaded = await page.evaluate(async () => {
      await document.fonts.ready;
      return Array.from(document.fonts)
        .filter((font) => font.status === 'loaded')
        .map((font) => font.family.replace(/^"|"$/g, ''));
    });
    expect(fontsLoaded).toContain('Noto Naskh Arabic');

    await page.getByRole('textbox', { name: 'Deck name' }).fill('أساسيات اللغة العربية');
    await page.getByRole('button', { name: 'Create deck' }).click();

    await expect(page.locator('.deck-select')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('.deck-select')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('.starter .eyebrow')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('.starter .eyebrow')).toHaveCSS('letter-spacing', /^(normal|0px)$/);

    await page.getByRole('button', { name: 'or add cards by hand' }).click();
    const editor = page.locator('aside.drawer.open');
    await expect(editor).toBeVisible();
    await expect(editor.getByRole('textbox', { name: 'Deck name' })).toHaveAttribute('lang', 'ar');

    const front = editor.getByPlaceholder('Front (question)');
    const back = editor.getByPlaceholder('Back (answer)');
    await front.fill('السَّلَامُ عَلَيْكُمْ');
    await expect(front).toHaveAttribute('lang', 'ar');
    await back.fill('وَعَلَيْكُمُ السَّلَامُ');
    await expect(back).toHaveAttribute('lang', 'ar');
    await editor.getByRole('button', { name: /Add card/ }).click();
    await expect(editor.locator('.card-list h3')).toHaveText('1 card');

    await editor.getByText('Import JSON, CSV or Anki text export').click();
    await editor.getByRole('textbox', { name: 'Cards to import' }).fill('السؤال,الإجابة\n"مَا عَاصِمَةُ مِصْرَ، وَمَا نَهْرُهَا؟","القَاهِرَةُ، وَنَهْرُ النِّيلِ"\n');
    await expect(editor.locator('.import-preview')).toHaveText('1 card ready.');
    await editor.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(editor.locator('.card-list h3')).toHaveText('2 cards');

    await editor.getByRole('button', { name: 'Close editor' }).click();
    await expect(page.locator('.home-panel .eyebrow')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('.home-status')).toHaveText('2 cards due today');

    await page.getByRole('button', { name: /Start review/ }).click();
    await expect(reviewCount(page)).toHaveText('1 / 2');
    await expect(cardText(page).locator('span[lang="ar"]')).toBeVisible();

    if (isMobile) {
      await page.getByRole('button', { name: /Show answer/ }).click();
      await page.getByRole('button', { name: /Knew it/ }).click();
      await expect(reviewCount(page)).toHaveText('2 / 2');
    } else {
      await page.keyboard.press('Space');
      // Simulate pressing physical J on an Arabic keyboard layout ("ت").
      await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ت', code: 'KeyJ', bubbles: true })));
      await expect(reviewCount(page)).toHaveText('2 / 2');
      // Simulate pressing physical Z on an Arabic keyboard layout ("ئ") to undo.
      await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ئ', code: 'KeyZ', bubbles: true })));
      await expect(reviewCount(page)).toHaveText('1 / 2');
    }
  });

  test('renders vocalized Arabic cards properly in text mode and imports Arabic JSON via starter sheet', async ({ page }) => {
    await openApp(page, '/?mode=text');
    await page.getByRole('button', { name: 'Create deck' }).click();

    await page
      .getByRole('textbox', { name: 'Cards from your AI' })
      .fill('```json\n{"المجموعة": "المفردات العربية", "البطاقات": [{"السؤال": "كِتَابٌ (مفرد)", "الإجابة": "كُتُبٌ (جمع)\\nBook / Books"}]}\n```');
    await expect(page.locator('.import-preview')).toHaveText('1 card ready.');
    await page.getByRole('button', { name: 'Import cards' }).click();
    await expect(page.locator('.deck-select option:checked')).toHaveText('المفردات العربية');

    await page.getByRole('button', { name: /Start review/ }).click();
    const text = page.locator('.text-card-text');
    await expect(text).toBeVisible();
    await expect(text).toHaveAttribute('dir', 'auto');
    await expect(text).toHaveAttribute('lang', 'ar');
    await expect(text).toHaveText('كِتَابٌ (مفرد)');

    await page.getByRole('button', { name: /Show answer/ }).click();
    await expect(text).toHaveAttribute('lang', 'ar');
    await expect(text).toContainText('كُتُبٌ (جمع)');
    await expect(text).toContainText('Book / Books');
  });
});
