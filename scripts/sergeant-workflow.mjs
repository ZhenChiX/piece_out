import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createSolid, loadKernel } from '../src/mesh/kernel.ts';
import { readBinaryStl } from '../src/mesh/stl.ts';
import { observeCutPreviews } from './cut-preview-evidence.mjs';
import { inspectStl } from './stl-evidence.mjs';

/** Exercise the private miniature through the same controls and files a user sees. */
export async function sergeantWorkflow(page) {
  page.setDefaultTimeout(30_000);
  const apply = await observeCutPreviews(page);
  const kernel = await loadKernel();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const split = button('Split model');
  const review = page.locator('[data-cut-preview="verified"]');
  const warning = page.getByRole('alert').or(page.locator('.geometry-warning'));
  const sourceVolume = inspectStl(await readFile(process.env.PIECEOUT_SERGEANT_STL), { topology: false }).volume;
  const cases = [
    { name: 'sergeant-global' },
    { name: 'sergeant-one-leg', points: [[410, 464], [518, 464]], legs: 1 },
    { name: 'sergeant-two-legs', points: [[407, 455], [659, 509]], legs: 2 },
    { name: 'sergeant-connector', connector: true },
  ];
  for (const { name, points, legs, connector } of cases) {
    await page.getByRole('button', { name: /Add Sergeant sample/ }).click();
    await page.getByText('Closed mesh · ready to cut', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('source-triangles').textContent(), '307,750');
    if (points) {
      const x = page.getByRole('group', { name: 'Rotation', exact: true }).getByLabel('X (°)', { exact: true });
      await x.fill('90');
      await x.press('Enter');
      await button('Frame selection').click();
      await button('Drop to plate').first().click();
      await page.locator('button[title="Undo drop to plate"]').waitFor();
    }
    await button('Edit cutting plane').click();
    if (points) {
      await button('Local').click();
      await page.keyboard.press('k');
      await page.mouse.move(...points[0]);
      await page.mouse.down();
      await page.mouse.move(...points[1], { steps: 12 });
    } else {
      await button('Place plane manually').click();
      await button('Global').click();
      await button(connector ? 'Y' : 'Z').click();
    }
    const start = performance.now();
    if (points) await page.mouse.up();
    else {
      const position = page.getByRole('spinbutton', { name: 'Position (mm)' });
      await position.fill(connector ? '-6.323' : '14.92021');
      await position.press('Enter');
      if (connector) {
        await page.getByRole('checkbox', { name: 'Add connector' }).check();
        await page.getByText('Fits', { exact: true }).waitFor({ timeout: 60_000 });
      }
    }
    await review.or(warning).first().waitFor();
    assert.deepEqual(await warning.allTextContents(), []);
    const seconds = ((performance.now() - start) / 1000).toFixed(2);
    if (!points && !connector) {
      const toggle = page.getByRole('checkbox', { name: 'Add connector' });
      await toggle.check();
      await page.getByText(/No connector fits inside this cut face/).first().waitFor();
      assert.ok(await split.isDisabled(), 'an invalid joint must block the split');
      await toggle.uncheck();
      await review.waitFor();
      console.log('PASS Sergeant narrow face rejects the connector and recovers the flat preview');
    }
    if (points) {
      assert.equal(await page.getByLabel('Picked seams').textContent(), `${legs} picked`);
      await page.getByLabel('Cut preview colors').getByText('Detached').waitFor();
    }
    if (process.env.PIECEOUT_CUT_SCREENSHOTS) {
      await page.screenshot({ path: join(process.env.PIECEOUT_CUT_SCREENSHOTS, name + '.png') });
    }
    const result = await apply(split);
    const halves = [];
    for (const side of ['positive', 'negative']) {
      const pending = page.waitForEvent('download');
      await page.getByTestId('download-' + side).click();
      const download = await pending;
      try {
        const bytes = await readFile(await download.path());
        result.check(side, bytes);
        const stl = inspectStl(bytes, { axis: connector ? 1 : 2, offset: result.plane.offset });
        assert.equal(stl.degenerateFacets, 0);
        halves.push({ bytes, stl });
      } finally { await download.delete(); }
    }
    const removed = sourceVolume - halves[0].stl.volume - halves[1].stl.volume;
    if (connector) assert.ok(removed > 0 && removed < 10, 'only socket clearance should be lost');
    else assert.ok(Math.abs(removed) < 0.001);
    if (points) {
      const { body } = createSolid(kernel, readBinaryStl(Uint8Array.from(halves[1].bytes).buffer, 1));
      const shells = body.decompose();
      try {
        assert.equal(shells.length, legs);
        const bounds = shells.map((part) => part.boundingBox()).sort((a, b) => a.min[0] - b.min[0]);
        assert.ok(bounds[0].max[0] < -7 && bounds[0].max[2] < 13 && bounds[0].min[2] === 0);
        if (legs === 2) assert.ok(bounds[1].min[0] > -2 && bounds[1].max[2] < 17 && bounds[1].min[2] === 0);
        assert.ok(halves[0].stl.max[2] > 38, 'the upper body stays with the remainder');
        if (legs === 1) assert.ok(halves[0].stl.max[0] > 9 && halves[0].stl.min[2] === 0);
      } finally {
        shells.forEach((shell) => shell.delete());
        body.delete();
      }
    } else {
      assert.equal(result.plane.offset, connector ? -6.323 : 14.92021);
      assert.ok(halves.every(({ stl }) => stl.capFacets > 0));
    }
    console.log(`PASS ${name} · verified preview ${seconds} s · watertight STL exports match the preview`);
    await button('Reset scene').click();
  }
}
