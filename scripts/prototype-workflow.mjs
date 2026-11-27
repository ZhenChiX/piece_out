import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PerspectiveCamera, Vector3 } from 'three';
import { makeFixture, makeOpenProngsFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';

/** Run guided cutting, Support, and partial cleanup through the production editor. */
export async function prototypeWorkflow(page) {
  page.setDefaultTimeout(20_000);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const file = page.getByLabel('Model file', { exact: true });
  const parts = page.getByRole('list', { name: 'Scene parts' });
  await file.setInputFiles({ name: 'floating.stl', mimeType: 'model/stl', buffer: makeFixture({ center: [0, 0, 21] }) });
  await page.getByText('Closed mesh · ready to cut').waitFor();

  await page.keyboard.press('t');
  assert.equal(await button('Support').getAttribute('aria-pressed'), 'true');
  const highlighted = page.getByRole('checkbox', { name: 'Show overhangs' });
  assert.ok(await highlighted.isChecked());
  await page.keyboard.press('o');
  assert.equal(await highlighted.isChecked(), false);
  await page.keyboard.press('o');
  assert.ok(await highlighted.isChecked());
  await page.keyboard.press('a');
  const measurement = page.getByLabel('Overhang measurement');
  await measurement.getByText('1,600 mm²', { exact: true }).waitFor();
  await page.keyboard.press('f');
  assert.equal(await button('Place face').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  await page.keyboard.press('p');
  await page.waitForFunction(() => document.querySelector('[aria-label="Undo"]').title === 'Undo drop to plate');
  assert.equal(await measurement.count(), 0, 'changing the pose must hide an old measurement');
  await button('Measure overhangs').click();
  await measurement.getByText('0 mm²', { exact: true }).waitFor();
  await button('Reset scene').click();
  await file.setInputFiles({ name: 'guided.stl', mimeType: 'model/stl', buffer: makeFixture() });
  await page.getByText('Closed mesh · ready to cut').waitFor();
  await page.keyboard.press('m');
  await page.keyboard.press('Home');
  await page.keyboard.press('c');
  await page.getByLabel('Cut preview colors').waitFor();
  await page.keyboard.press('k');
  assert.equal(await button('Draw cut').getAttribute('aria-pressed'), 'true');
  assert.ok(await button('Split model').isDisabled());

  const box = await page.locator('canvas').boundingBox();
  const camera = new PerspectiveCamera(40, box.width / box.height);
  const size = 40 * Math.max(1, 0.9 / camera.aspect);
  camera.up.set(0, 0, 1);
  camera.position.set(size * 1.27, size * -1.82, size * 1.25);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  function project(x) {
    const point = new Vector3(x, -20, 2).project(camera);
    return [box.x + (point.x + 1) * box.width / 2, box.y + (1 - point.y) * box.height / 2];
  }
  await page.mouse.move(...project(-14));
  await page.mouse.down();
  await page.mouse.move(...project(14), { steps: 18 });
  assert.ok((await page.locator('.cut-stroke polyline').getAttribute('points')).length > 6);
  await page.mouse.up();
  await page.getByRole('button', { name: 'Local', exact: true, pressed: true }).waitFor();
  await page.getByLabel('Cut preview colors').waitFor();
  assert.equal(await parts.getByRole('listitem').count(), 1, 'the stroke only proposes a cut');
  await page.keyboard.press('Control+Enter');
  let volume = 0;
  for (const side of ['positive', 'negative']) {
    const pending = page.waitForEvent('download');
    await page.getByTestId('download-' + side).click();
    const stl = await pending;
    const mesh = inspectStl(await readFile(await stl.path()));
    assert.equal(mesh.degenerateFacets, 0);
    volume += mesh.volume;
    await stl.delete();
  }
  assert.ok(Math.abs(volume - 64_000) < 1e-3);
  assert.equal(await page.getByLabel('Cut preview colors').count(), 0);
  await button('Undo').click();
  await page.getByLabel('Cut preview colors').waitFor();

  await button('Model').click();
  await button('Reset scene').click();
  const open = makeOpenProngsFixture();
  const degenerate = Buffer.from(open.subarray(84, 134));
  degenerate.copy(degenerate, 24, 12, 24);
  const defective = Buffer.concat([open, degenerate]);
  defective.writeUInt32LE(open.readUInt32LE(80) + 1, 80);
  await file.setInputFiles({ name: 'open-prongs.stl', mimeType: 'model/stl', buffer: defective });
  await page.getByText(/1 zero-area face · 4 open edges/).waitFor();
  await page.keyboard.press('h');
  await button('Apply cleanup').click();
  await page.getByText(/0 zero-area faces · 4 open edges/).waitFor();
  await button('Undo').click();
  await page.getByText(/1 zero-area face · 4 open edges/).waitFor();
  console.log('PASS Support overlay controls, posed overhang measurement, drawn Local cut, and reversible open cleanup');
}
