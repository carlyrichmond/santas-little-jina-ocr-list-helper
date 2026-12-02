import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * Renders design/c4-system-context.html to screenshots/c4-system-context.png (or the path given as the first
 * argument), at twice the pixel density. Run it with `npm run render-c4` after changing the architecture, then look
 * at the picture. It exits 1 if any text in the Elastic chips overflows its box, or the padding of the Elastic
 * card is uneven, because those are the two ways an edit to the HTML most often goes wrong.
 */
const source = fileURLToPath(new URL('../design/c4-system-context.html', import.meta.url));
const output = process.argv[2] ?? fileURLToPath(new URL('../screenshots/c4-system-context.png', import.meta.url));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 2000, height: 800 }, deviceScaleFactor: 2 });
const failures: string[] = [];
page.on('pageerror', (e) => failures.push(`page error: ${e.message}`));
page.on('requestfailed', (r) => failures.push(`could not load ${r.url()}`));

await page.goto(`file://${source}`);
await page.waitForLoadState('networkidle');
await page.evaluate(() => document.fonts.ready);

const layout = await page.evaluate(() => {
  const card = document.querySelector('#e')!.getBoundingClientRect();
  const head = document.querySelector('#eh')!.getBoundingClientRect();
  const chips = [...document.querySelectorAll<HTMLElement>('.chip')];
  const boxes = chips.map((c) => c.getBoundingClientRect());
  return {
    // text too wide for its chip, or wrapped onto a second line that spills out of the bottom
    overflowing: chips
      .filter((c) => c.scrollHeight > c.clientHeight || [...c.children].some((e) => e.scrollWidth > c.clientWidth - 32))
      .map((c) => c.textContent),
    // above the first chip, between chips, and below the last one (the card has a 2px border)
    gaps: [
      boxes[0].top - head.bottom,
      ...boxes.slice(1).map((b, i) => b.top - boxes[i].bottom),
      card.bottom - 2 - boxes[boxes.length - 1].bottom,
    ].map(Math.round),
  };
});
if (layout.overflowing.length) failures.push(`text overflows its chip: ${layout.overflowing.join(', ')}`);
if (new Set(layout.gaps).size > 1) failures.push(`uneven padding in the Elastic card (px): ${layout.gaps.join(', ')}`);

await page.locator('#d').screenshot({ path: output });
await browser.close();

if (failures.length) {
  console.error(failures.map((f) => `✗ ${f}`).join('\n'));
  process.exit(1);
}
console.log(`✓ wrote ${output} (padding ${layout.gaps.join(', ')}px)`);
