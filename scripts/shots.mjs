// Screenshots of the main screens at iPad landscape/portrait, phone and desktop, light and dark.
// node scripts/shots.mjs <outDir> [themes=cloud,night] [views=home,overview,docs,plot,review,p4]
import { chromium } from 'playwright';
const [out = 'shots', themesArg = 'cloud,night', viewsArg = 'home,overview,docs,plot,review,p4'] = process.argv.slice(2);
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173/';
const VP = { ipadL: [1180, 820], ipadP: [820, 1180], phone: [390, 844], desk: [1440, 900] };
const only = process.env.VP ? process.env.VP.split(',') : Object.keys(VP);
const views = viewsArg.split(',');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errs = [];
for (const theme of themesArg.split(',')) for (const v of only) {
  const [w, h] = VP[v];
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: v === 'phone' || v.startsWith('ipad'), isMobile: v === 'phone' });
  await ctx.addInitScript((t) => { try { localStorage.setItem('r3d-theme', t); localStorage.setItem('r3d-lang', 'id'); localStorage.setItem('r3d-intro', '1'); } catch {} }, theme);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errs.push(`${theme}/${v}: ${e.message}`));
  await page.goto(BASE); await page.waitForSelector('a[href^="#p-"]', { timeout: 30000 }); await page.waitForTimeout(1500);
  const href = await page.locator('a[href^="#p-"]').first().getAttribute('href');
  const pid = href.slice(1).replace(/-(overview|docs|plot|review)$/, '');
  for (const view of views) {
    if (view === 'home') { await page.goto(BASE + '#home'); await page.waitForTimeout(1500); }
    else if (view === 'p4') {
      await page.goto(BASE + '#' + pid + '-review'); await page.waitForSelector('button.tool', { timeout: 30000 }); await page.waitForTimeout(3500);
      await page.locator('button.tool[data-tip="Progres 4D"], button.tool[data-tip="4D progress"]').first().click().catch(() => {});
      const demo = page.locator('button', { hasText: /Seruni WF/ }).first();
      await demo.waitFor({ timeout: 8000 }).catch(() => {});
      if (await demo.count()) { await demo.click(); await page.waitForSelector('.p4-stats', { timeout: 60000 }).catch(() => {}); await page.waitForTimeout(2500); }
      await page.evaluate(() => { const s = document.querySelector('.p4-slider'); if (s) { s.value = 80; s.dispatchEvent(new Event('input', { bubbles: true })); } });
      await page.waitForTimeout(2000);
    } else { await page.goto(BASE + '#' + pid + '-' + view); await page.waitForTimeout(view === 'review' || view === 'plot' ? 4000 : 1800); }
    await page.screenshot({ path: `${out}/${theme}-${v}-${view}.png` });
  }
  await ctx.close();
}
await browser.close();
if (errs.length) console.log('PAGE ERRORS\n' + errs.join('\n')); else console.log('shots ok');
