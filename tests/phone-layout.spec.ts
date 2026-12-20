import { test, expect, type Page } from '@playwright/test';

/**
 * Phone layout checks at 390x844 (iPhone), 360x800 (small Android) and 412x915.
 * Fails on sideways scrolling, tap targets under 44 px in the app controls, or a
 * ride HUD that needs scrolling on a phone.
 */

const SIZES = [
  { name: 'iPhone 390x844', width: 390, height: 844 },
  { name: 'small Android 360x800', width: 360, height: 800 },
  { name: 'Android 412x915', width: 412, height: 915 },
];

async function overflowInfo(page: Page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const vw = window.innerWidth;
    const offenders: { tag: string; text: string; left: number; right: number; w: number }[] = [];
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.position === 'fixed') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // ignore elements inside horizontal scrollers (pre, code, tables)
      let p: HTMLElement | null = el.parentElement;
      let inScroller = false;
      while (p && p !== document.body) {
        const ps = getComputedStyle(p);
        if (ps.overflowX === 'auto' || ps.overflowX === 'scroll' || ps.overflowX === 'hidden') {
          inScroller = true;
          break;
        }
        p = p.parentElement;
      }
      if (inScroller) continue;
      if (r.right > vw + 1 || r.left < -1) {
        offenders.push({
          tag: el.tagName.toLowerCase(),
          text: (el.textContent ?? '').trim().slice(0, 40),
          left: Math.round(r.left),
          right: Math.round(r.right),
          w: Math.round(r.width),
        });
      }
    }
    return {
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
      vw,
      offenders: offenders.slice(0, 8),
    };
  });
}

async function smallTapTargets(page: Page) {
  return page.evaluate(() => {
    const out: { text: string; h: number; w: number; cls: string }[] = [];
    for (const el of Array.from(document.querySelectorAll('button, [role="tab"], a, input, select'))) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // only controls inside the app sheet/panel/map overlays
      if (!el.closest('[aria-label="Dhundh controls"], [data-testid="live-hud"], [data-view="trip-line"]')) continue;
      if (r.height < 44) {
        out.push({
          text: ((el.getAttribute('aria-label') ?? el.textContent ?? '') as string).trim().slice(0, 36),
          h: Math.round(r.height),
          w: Math.round(r.width),
          cls: (el.className || '').toString().slice(0, 60),
        });
      }
    }
    return out;
  });
}

for (const size of SIZES) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('landing page and How it works have no sideways scrolling', async ({ page }) => {
      await page.goto('/');
      await page.waitForTimeout(1500);
      const total = await page.evaluate(() => document.documentElement.scrollHeight);
      for (let y = 0; y <= total; y += Math.round(size.height * 0.8)) {
        await page.evaluate((yy) => window.scrollTo(0, yy), y);
        await page.waitForTimeout(120);
        const o = await overflowInfo(page);
        expect(o.scrollWidth, `scrollWidth at y=${y}: ${JSON.stringify(o.offenders)}`).toBeLessThanOrEqual(o.clientWidth);
      }
      // How it works section
      await page.getByRole('button', { name: 'How it works' }).click();
      await page.waitForTimeout(1200);
      const o = await overflowInfo(page);
      expect(o.scrollWidth, `How it works overflow: ${JSON.stringify(o.offenders)}`).toBeLessThanOrEqual(o.clientWidth);
    });

    test('app planner, conditions and tabs fit; tap targets are at least 44 px', async ({ page }) => {
      await page.goto('/app?mode=demo');
      await expect(page.locator('[data-view="trip-line"]')).toBeVisible({ timeout: 60_000 });
      await expect(page.locator('[data-view="planner"]')).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(1200);
      let o = await overflowInfo(page);
      expect(o.scrollWidth, `app overflow: ${JSON.stringify(o.offenders)}`).toBeLessThanOrEqual(o.clientWidth);
      const small = await smallTapTargets(page);
      expect(small, `tap targets under 44 px: ${JSON.stringify(small)}`).toEqual([]);

      // Expand the sheet to full so conditions and the path list render on screen
      await page.getByRole('button', { name: /Bottom sheet/ }).click(); // half -> full
      await page.waitForTimeout(500);
      o = await overflowInfo(page);
      expect(o.scrollWidth, `full sheet overflow: ${JSON.stringify(o.offenders)}`).toBeLessThanOrEqual(o.clientWidth);
      const cond = page.getByTestId('conditions');
      await expect(cond).toBeVisible({ timeout: 20_000 });
      const condBox = await cond.boundingBox();
      expect(condBox!.width).toBeLessThanOrEqual(size.width);
    });

    test('during a ride the map is most of the screen and the HUD is readable without scrolling', async ({
      page,
    }) => {
      await page.goto('/app?mode=demo');
      await expect(page.locator('[data-view="trip-line"]')).toBeVisible({ timeout: 60_000 });
      const start = page.getByRole('button', { name: 'Watch demo ride' });
      await expect(start).toBeEnabled({ timeout: 60_000 });
      await start.click();
      const hud = page.getByRole('button', { name: 'Pause' }).locator('xpath=ancestor::div[contains(@class,"holo")]');
      await expect(hud).toBeVisible({ timeout: 15_000 });
      await page.waitForTimeout(1500);
      const box = await hud.boundingBox();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(size.height);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 1);
      // peek sheet height is 204 px, so the map (and HUD) take the rest of the screen
      const sheetH = await page.evaluate(() => {
        const aside = document.querySelector('aside[aria-label="Dhundh controls"]') as HTMLElement | null;
        return aside ? aside.getBoundingClientRect().height : 0;
      });
      expect(sheetH).toBeLessThanOrEqual(230);
      const o = await overflowInfo(page);
      expect(o.scrollWidth, `ride overflow: ${JSON.stringify(o.offenders)}`).toBeLessThanOrEqual(o.clientWidth);
      // minutes left, arrival and next stop are visible in the HUD
      await expect(hud.getByText(/Arriving/)).toBeVisible();
      await expect(hud.getByText(/Next mapped stop|Next mapped place/)).toBeVisible();
    });
  });
}
