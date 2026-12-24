'use strict';
// Browser part of e2e.sh (Playwright).
const { chromium } = require('playwright');

const { BASE, OUT, CONF, ZIP } = process.env;
(async () => {
  // Umbrel serves the app over https; Selkies needs a secure origin.
  const browser = await chromium.launch({ args: [`--unsafely-treat-insecure-origin-as-secure=${BASE}`] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.on('pageerror', (e) => console.log(`page error: ${e.message}`));
  await page.goto(BASE);
  if (process.argv[2] === 'signin') {
    await page.getByRole('radio', { name: 'CyberGhost' }).check();
    await page.setInputFiles('#certs', ZIP);
    await page.getByText('Zertifikat und Schlüssel gefunden.').waitFor({ timeout: 5000 });
    const countries = await page.locator('#country option').count();
    if (countries < 50) throw new Error(`only ${countries} CyberGhost countries`);
    await page.screenshot({ path: `${OUT}/1-cyberghost.png`, fullPage: true });
    await page.getByRole('radio', { name: 'Anderer Anbieter' }).check();
    await page.setInputFiles('#conffile', CONF);
    await page.waitForFunction(() => document.getElementById('conf').value.includes('[Peer]'));
    await page.getByRole('button', { name: 'Speichern und verbinden' }).click();
    await page.getByText('VPN ist verbunden').waitFor({ timeout: 60000 });
    await page.screenshot({ path: `${OUT}/2-connected.png` });
  } else {
    await page.getByRole('tab', { name: 'JDownloader' }).click();
    const jd = page.frameLocator('#jd iframe');
    await jd.locator('canvas').first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(8000);
    await page.screenshot({ path: `${OUT}/3-jdownloader.png` });
    await page.getByRole('tab', { name: 'Firefox' }).click();
    await page.frameLocator('#firefox iframe').locator('canvas').first().waitFor({ state: 'attached', timeout: 60000 });
    await page.waitForTimeout(15000);
    await page.screenshot({ path: `${OUT}/4-firefox.png` });
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
