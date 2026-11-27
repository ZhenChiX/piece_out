import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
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

  // Auto Prepare makes a draft with a real tree on the built-in pawn. Escape
  // discards it and Apply records the support and pose as one undo entry.
  await button('Add sample').click();
  await parts.getByRole('button', { name: /^sample-pawn\.stl/ }).waitFor();
  const report = page.getByLabel('Support preview result');
  await page.setViewportSize({ width: 1280, height: 720 });
  assert.ok(await page.evaluate(() => {
    const body = document.querySelector('.inspector-scroll');
    return body.scrollHeight <= body.clientHeight + 1 &&
      document.querySelector('.inspector-action').getBoundingClientRect().bottom <= innerHeight;
  }), 'the default Support workspace fits the desktop dock');
  await button('Auto prepare').click();
  await report.getByText('12 / 12 contacts reached', { exact: true }).waitFor();
  assert.equal(await parts.getByRole('listitem').count(), 1);
  assert.ok(await button('Show export options').isDisabled());
  await page.keyboard.press('Escape');
  assert.equal(await report.count(), 0);
  await page.keyboard.press('Control+Enter');
  await button('Apply supports').click();
  await parts.getByRole('button', { name: /^sample-pawn-supports\.stl/ }).waitFor();
  assert.equal(await parts.getByRole('listitem').count(), 2);
  await button('Undo').click();
  assert.equal(await parts.getByRole('listitem').count(), 1);
  await button('Redo').click();
  assert.equal(await parts.getByRole('listitem').count(), 2);
  await button('Show export options').click();
  const supportDownload = page.waitForEvent('download');
  await page.getByTestId('download-support').click();
  const supportStl = await supportDownload;
  const supportMesh = inspectStl(await readFile(await supportStl.path()));
  assert.equal(supportMesh.min[2], 0);
  assert.ok(supportMesh.volume > 0 && supportMesh.degenerateFacets === 0);
  await supportStl.delete();
  await page.getByLabel('Export format').selectOption('3mf');
  const packageDownload = page.waitForEvent('download');
  await button('Download 3MF').click();
  const package3mf = await packageDownload;
  const model = new TextDecoder().decode(unzipSync(await readFile(await package3mf.path()))['3D/3dmodel.model']);
  assert.match(model, /name="sample-pawn"/);
  assert.match(model, /name="sample-pawn-supports"/);
  assert.equal([...model.matchAll(/<item objectid=/g)].length, 1);
  assert.equal([...model.matchAll(/<component objectid=/g)].length, 2);
  await package3mf.delete();
  await page.getByLabel('Export format').selectOption('stl');
  await button('Reset scene').click();

  await file.setInputFiles({ name: 'test-contacts.stl', mimeType: 'model/stl', buffer: makeFixture({ size: 12, center: [0, 0, 16] }) });
  await parts.getByRole('button', { name: /^test-contacts\.stl/ }).waitFor();
  await button('Manual').click();
  await page.getByLabel('Overhang angle', { exact: true }).press('Home');
  await button('Preview supports').click();
  await report.getByText('No contacts at this angle and gap', { exact: true }).waitFor();
  await button('Reset support settings').click();
  await page.getByText('Tree branches', { exact: true }).click();
  const branch = page.getByLabel('Branch diameter (mm)', { exact: true });
  await branch.fill('1.0');
  await branch.press('Enter');
  assert.ok(await button('Preview supports').isDisabled());
  await branch.fill('2.0');
  await branch.press('Enter');
  await page.getByText('Needle tips', { exact: true }).click();
  assert.equal(await branch.isVisible(), false, 'only one manual settings drawer stays open');
  const tip = page.getByLabel('Needle tip diameter (mm)', { exact: true });
  await tip.fill('0.5');
  await tip.press('Enter');
  await button('Preview supports').click();
  await button('Apply supports').click();
  await parts.getByRole('button', { name: /^test-contacts-supports\.stl/ }).waitFor();
  await button('Model').click();
  await page.locator('summary.panel-title').filter({ hasText: 'Transform' }).click();
  const offset = page.getByRole('group', { name: 'Position offset' }).getByLabel('X (mm)', { exact: true });
  await offset.fill('1');
  await offset.press('Enter');
  assert.equal(await parts.getByRole('listitem').count(), 1, 'moving the parent invalidates the old tree');
  await button('Undo').click();
  assert.equal(await parts.getByRole('listitem').count(), 2);
  await page.setViewportSize({ width: 1360, height: 900 });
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
  console.log('PASS auto and manual supports, compact dock, support STL/3MF, drawn Local cut, and reversible open cleanup');
}

/** Cancel actual routing work on the dense fixture and verify that an immediate retry succeeds. */
export async function denseSupport(page) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const rows = page.getByRole('list', { name: 'Scene parts' }).getByRole('listitem');
  await page.getByLabel('Viewport detail').selectOption('Fast');
  await page.getByLabel('Model file').setInputFiles('fixtures/2m.stl');
  await page.getByText('Closed mesh · ready to cut').waitFor();
  assert.equal(await page.getByTestId('source-triangles').textContent(), '1,997,568');
  await button('Support').click();
  await button('Auto prepare').click();
  await page.getByText('Measuring overhangs and routing supports around the scene…', { exact: true }).waitFor();
  await button('Cancel job').click();
  assert.equal(await rows.count(), 1);
  assert.equal(await button('Undo').getAttribute('title'), 'Undo add part');
  assert.equal(await page.getByLabel('Support preview result').count(), 0);
  const start = performance.now();
  await button('Auto prepare').click();
  const report = page.getByLabel('Support preview result').getByText(/contacts reached/);
  await report.waitFor();
  const elapsed = ((performance.now() - start) / 1000).toFixed(2);
  const result = await report.textContent();
  assert.match(result, /^[1-9]\d* \/ \d+ contacts reached$/);
  await button('Apply supports').click();
  assert.equal(await rows.count(), 2);
  await button('Show export options').click();
  const pending = page.waitForEvent('download');
  await page.getByTestId('download-support').click();
  const download = await pending;
  const mesh = inspectStl(await readFile(await download.path()));
  assert.equal(mesh.min[2], 0);
  assert.ok(mesh.volume > 0 && mesh.degenerateFacets === 0);
  await download.delete();
  console.log(`PASS dense support cancellation and retry · ${result} · ${elapsed} s · ${mesh.triangles} output triangles`);
}
