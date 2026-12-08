import assert from 'node:assert/strict';
import { mkdtemp, readFile, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { productionFixture } from './production-fixture.mjs';
import { unzipSync } from 'fflate';
import { PerspectiveCamera, Vector3 } from 'three';
import { observeCutPreviews } from './cut-preview-evidence.mjs';
import { makeFixture, makeOpenProngsFixture, makeStitchFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';
import { openPanel } from './editor-interactions.mjs';

/** Open a downloaded file for byte-level assertions or to reimport its exact contents. */
async function save(page, button) {
  const pending = page.waitForEvent('download');
  await button.click();
  return pending;
}

async function open(page, name, buffer) {
  await page.getByLabel('Model file', { exact: true }).setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
}

/** Exercise the repair failure through the viewport, worker, undo, cut, and format picker. */
export async function milestoneWorkflow(page, downloadPieces) {
  page.setDefaultTimeout(20_000);
  const applyPreview = await observeCutPreviews(page);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const list = page.getByRole('list', { name: 'Scene parts' });
  const row = (name) => list.getByRole('button', { name });
  const picker = page.getByLabel('Export format', { exact: true });
  await open(page, 'seam.stl', makeStitchFixture());
  await page.getByText('1 zero-area face · 3 open edges · 0 non-manifold or misoriented edges').waitFor();

  // A broken part continues to be selectable alongside healthy targets.
  await button('Add sample').click();
  await row(/^sample-pawn\.stl/).waitFor();
  await row(/^seam\.stl/).click({ modifiers: ['Shift'] });
  await button('Cutter').click();
  await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
  await page.getByText('1 selected part needs repair and will be skipped.').waitFor();
  await button('Split model').click();
  await row(/^sample-pawn-positive\.stl/).waitFor();
  assert.equal(await row(/^seam\.stl/).count(), 1);
  await button('Delete selected').click();
  await row(/^seam\.stl/).click();

  await button('Repair mesh').click();
  const preview = page.getByLabel('Repair preview', { exact: true });
  await preview.getByText(/Stitched 1 seam and filled 0 small holes/).waitFor();
  await preview.getByText('Closed mesh · ready to cut').waitFor();
  await button('Apply repair').click();
  await page.getByText('Closed mesh · ready to cut').waitFor();
  await button('Undo').click();
  await page.getByText('1 zero-area face · 3 open edges · 0 non-manifold or misoriented edges').waitFor();
  await button('Redo').click();
  await page.getByText('Closed mesh · ready to cut').waitFor();

  // Pick an actual side face in Fast display mode. Projection uses the app's framed camera.
  await button('Frame selection').click();
  await page.getByLabel('Viewport detail').selectOption('Fast');
  await button('Place face').click();
  const canvas = await page.locator('canvas').boundingBox();
  const camera = new PerspectiveCamera(40, canvas.width / canvas.height);
  const size = 40 * Math.max(1, 0.9 / camera.aspect);
  camera.up.set(0, 0, 1);
  camera.position.set(size * 1.27, size * -1.82, size * 1.25);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const front = new Vector3(0, -20, 8).project(camera);
  const frontPosition = { x: (front.x + 1) * canvas.width / 2, y: (1 - front.y) * canvas.height / 2 };
  await page.locator('canvas').hover({ position: frontPosition });
  await page.getByTestId('placement-preview').filter({ hasText: 'Flat face' }).waitFor();
  await page.locator('canvas').click({ position: frontPosition });
  await page.waitForFunction(() => document.querySelector('[aria-label="Undo"]').title === 'Undo place face on plate');
  await openPanel(page, 'Transform');
  const angle = page.getByRole('group', { name: 'Rotation', exact: true }).getByLabel('X (°)', { exact: true });
  assert.ok(Math.abs(Number(await angle.inputValue()) - 90) < 1e-6);
  const placed = await save(page, page.getByTestId('download-source'));
  const onPlate = inspectStl(await readFile(await placed.path()));
  assert.ok(Math.abs(onPlate.min[2]) < 1e-5 && Math.abs(onPlate.max[2] - 40) < 1e-5);
  await placed.delete();
  await button('Undo').click();
  await button('Drop to plate').click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Undo"]').title === 'Undo drop to plate');

  await button('Cutter').click();
  await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
  await button('Z').click();
  await button('Split model').click();
  await page.getByTestId('download-positive').waitFor();
  const pieces = await downloadPieces(page, 'seam', { axis: 2, offset: 20 });
  assert.ok(pieces.every((piece) => piece.degenerateFacets === 0 && piece.capFacets > 0));
  assert.ok(Math.abs(pieces.reduce((sum, piece) => sum + piece.volume, 0) - 64_000) < 1e-5);

  // Move just one named piece and keep both pieces selected for a single placed export.
  await row(/^seam-positive\.stl/).click();
  await openPanel(page, 'Transform');
  const x = page.getByRole('group', { name: 'Position offset', exact: true }).getByLabel('X (mm)', { exact: true });
  await x.fill('50');
  await x.press('Enter');
  await row(/^seam-negative\.stl/).click({ modifiers: ['Shift'] });
  await button('Show export options').click();
  assert.equal(await picker.evaluate((element) => element === document.activeElement), true);
  await picker.selectOption('3mf');
  const zip = await save(page, button('Download 3MF'));
  assert.equal(zip.suggestedFilename(), 'piece-out-parts.3mf');
  const packed = await readFile(await zip.path());
  const xml = new TextDecoder().decode(unzipSync(packed)['3D/3dmodel.model']);
  assert.match(xml, /unit="millimeter"/);
  assert.match(xml, /name="seam-positive"/);
  assert.match(xml, /name="seam-negative"/);
  assert.match(xml, /<vertex x="30"/);
  await zip.delete();

  await button('Reset scene').click();
  await page.locator('.import-options summary').click();
  await page.getByLabel('Import units').selectOption('inches');
  await open(page, 'reopened.3mf', packed);
  await row(/^seam-negative\.stl/).waitFor();
  assert.equal(await list.getByRole('listitem').count(), 2);
  assert.equal(await button('Undo').getAttribute('title'), 'Undo import parts');
  await row(/^seam-positive\.stl/).click();
  await page.getByText('40 × 40 × 20 mm', { exact: true }).waitFor();
  await button('Undo').click();
  await page.getByText('Scene is empty').waitFor();
  await button('Redo').click();
  await row(/^seam-positive\.stl/).waitFor();
  await button('Reset scene').click();
  await page.getByLabel('Import units').selectOption('millimeters');
  await open(page, 'slicer-project.3mf', Buffer.from(productionFixture(packed)));
  await row(/^seam-negative\.stl/).waitFor();
  assert.equal(await list.getByRole('listitem').count(), 2);
  await row(/^seam-positive\.stl/).click();
  await page.getByText('Closed mesh · ready to cut').waitFor();

  // The file picker also accepts text STL. It uses the same solid checks as binary input.
  const cube = makeFixture({ size: 2 });
  const text = ['solid text'];
  for (let i = 0; i < cube.readUInt32LE(80); i++) {
    text.push('facet normal 0 0 0', 'outer loop');
    for (let j = 0; j < 3; j++) {
      const start = 96 + i * 50 + j * 12;
      text.push('vertex ' + [0, 4, 8].map((offset) => cube.readFloatLE(start + offset)).join(' '));
    }
    text.push('endloop', 'endfacet');
  }
  text.push('endsolid text');
  await open(page, 'text.stl', Buffer.from(text.join('\n')));
  await page.getByText('ASCII STL', { exact: true }).waitFor();
  await page.getByText('2 × 2 × 2 mm', { exact: true }).waitFor();
  await page.getByLabel('Import units').selectOption('inches');
  await button('Reopen current file with these units').click();
  await page.getByText('50.8 × 50.8 × 50.8 mm', { exact: true }).waitFor();
  await button('Reset scene').click();
  await page.getByLabel('Import units').selectOption('millimeters');
  await picker.selectOption('stl');
  await open(page, 'curved.stl', makeFixture({ divisions: 24, curved: true }));
  await page.getByText('Closed mesh · ready to cut').waitFor();
  await button('Place face').click();
  const center = await page.locator('canvas').boundingBox();
  const centerPosition = { x: center.width / 2, y: center.height / 2 };
  await page.locator('canvas').hover({ position: centerPosition });
  await page.getByTestId('placement-preview').filter({ hasText: 'Envelope plane' }).waitFor();
  await page.locator('canvas').click({ position: centerPosition });
  await page.waitForFunction(() => document.querySelector('[aria-label="Undo"]').title === 'Undo place face on plate');
  const dropped = await save(page, page.getByTestId('download-source'));
  const measured = inspectStl(await readFile(await dropped.path()));
  assert.ok(Math.abs(measured.min[2]) < 1e-5);
  assert.equal(measured.triangles, 12 * 24 ** 2);
  await dropped.delete();
  await button('Reset scene').click();

  await open(page, 'open-cube.stl', makeFixture({ omitLast: true }));
  await page.getByText(/3 open edges/).waitFor();
  await button('Cutter').click();
  await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
  await button('X').click();
  await page.getByRole('alert').getByText(/cut seam is open/).waitFor();
  assert.ok(await button('Cut open mesh').isDisabled());
  assert.equal(await page.locator('[data-cut-preview="verified"]').count(), 0);
  assert.equal(await row(/^open-cube\.stl/).count(), 1);
  await button('Z').click();
  await page.getByRole('spinbutton', { name: 'Position (mm)' }).fill('1.25');
  const openGlobal = await applyPreview(button('Cut open mesh'));
  const positive = await save(page, page.getByTestId('download-positive'));
  const negative = await save(page, page.getByTestId('download-negative'));
  const cutPlane = { axis: 2, offset: 1.25 };
  const positiveBytes = await readFile(await positive.path());
  const negativeBytes = await readFile(await negative.path());
  openGlobal.check('positive', positiveBytes);
  openGlobal.check('negative', negativeBytes);
  const pos = inspectStl(positiveBytes, { ...cutPlane, topology: false });
  const neg = inspectStl(negativeBytes, cutPlane);
  assert.ok(pos.capFacets > 0 && pos.capFacets === neg.capFacets);
  assert.equal(pos.min[2], 1.25);
  await positive.delete();
  await negative.delete();
  await page.getByText('Mesh defects remain', { exact: false }).waitFor();
  await picker.selectOption('3mf');
  const openBuild = await save(page, button('Download 3MF'));
  const build = new TextDecoder().decode(unzipSync(await readFile(await openBuild.path()))['3D/3dmodel.model']);
  assert.match(build, /name="open-cube-positive"/);
  assert.match(build, /name="open-cube-negative"/);
  await openBuild.delete();
  await picker.selectOption('stl');
  await button('Undo').click();
  await button('Model').click();

  await button('Seal openings').click();
  const sealed = page.getByLabel('Repair preview');
  await sealed.getByText(/filled 1 opening/).waitFor();
  await sealed.getByText('Closed mesh · ready to cut').waitFor();
  await button('Apply repair').click();
  await button('Edit cutting plane').click();
  await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
  await button('Z').click();
  await button('Split model').click();
  await page.getByTestId('download-positive').waitFor();
  const sealedPieces = await downloadPieces(page, 'open-cube', { axis: 2, offset: 0 });
  assert.ok(sealedPieces.every((piece) => piece.capFacets > 0 && piece.degenerateFacets === 0));
  assert.ok(Math.abs(sealedPieces.reduce((sum, piece) => sum + piece.volume, 0) - 64_000) < 1e-5);

  await button('Reset scene').click();
  await open(page, 'open-prongs.stl', makeOpenProngsFixture());
  await page.getByText('0 zero-area faces · 4 open edges · 0 non-manifold or misoriented edges').waitFor();
  await button('Seal openings').click();
  await page.getByRole('alert').getByText(/No sealable openings/).waitFor();
  await button('Cutter').click();
  await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
  await button('Z').click();
  await page.getByRole('spinbutton', { name: 'Position (mm)' }).fill('6');
  await page.getByRole('alert').getByText(/cut seam is open/).waitFor();
  assert.ok(await button('Cut open mesh').isDisabled());
  await button('Size').click();
  assert.equal(await button('Local').getAttribute('aria-pressed'), 'true');
  await openPanel(page, 'Rectangle dimensions and orientation');
  for (const [label, value] of [['Center X', '4'], ['Center Y', '4'], ['Width X', '6'], ['Height Y', '8']]) {
    const input = page.getByRole('spinbutton', { name: label + ' (mm)', exact: true });
    await input.fill(value);
    await input.press('Enter');
  }
  const openLocal = await applyPreview(button('Cut open mesh'));
  const detached = await save(page, page.getByTestId('download-positive'));
  const retained = await save(page, page.getByTestId('download-negative'));
  const detachedBytes = await readFile(await detached.path());
  openLocal.check('positive', detachedBytes);
  openLocal.check('negative', await readFile(await retained.path()));
  const geometry = inspectStl(detachedBytes, { axis: 2, offset: 6 });
  assert.ok(Math.abs(geometry.volume - 192) < 1e-8);
  assert.ok(geometry.capFacets > 0);
  await detached.delete();
  await retained.delete();
  await row(/^open-prongs-negative\.stl/).click();
  await page.getByText('0 zero-area faces · 4 open edges · 0 non-manifold or misoriented edges').waitFor();
  await button('Undo').click();
  assert.equal(await list.getByRole('listitem').count(), 1);
  assert.equal(await button('Local').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('spinbutton', { name: 'Center X (mm)', exact: true }).inputValue(), '4');
  console.log('PASS seam repair, Global and Local open-mesh cuts, flat and curved placement, and STL and 3MF imports');
}

/** Verify the reported defect signature near the user's triangle count. */
export async function denseRepair(page) {
  const bytes = makeStitchFixture({ divisions: 350 });
  const start = performance.now();
  const dir = await mkdtemp(join(tmpdir(), 'piece-out-repair-'));
  const file = join(dir, 'dense-seam.stl');
  try {
    await writeFile(file, bytes);
    await page.getByLabel('Model file', { exact: true }).setInputFiles(file);
    await page.getByText('1 zero-area face · 3 open edges · 0 non-manifold or misoriented edges').waitFor();
    const read = performance.now() - start;
    const repairStarted = performance.now();
    await page.getByRole('button', { name: 'Repair mesh' }).click();
    const preview = page.getByLabel('Repair preview', { exact: true });
    await preview.getByText('Closed mesh · ready to cut').waitFor();
    const repair = performance.now() - repairStarted;
    await page.getByRole('button', { name: 'Apply repair' }).click();
    await page.getByRole('button', { name: 'Edit cutting plane' }).click();
    await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
    await page.getByRole('button', { name: 'Split model' }).click();
    await page.getByTestId('download-positive').waitFor();
    console.log('PASS dense seam ' + bytes.readUInt32LE(80) + ' triangles · import ' + (read / 1000).toFixed(2) +
      ' s · repair ' + (repair / 1000).toFixed(2) + ' s · closed cut produced');
  } finally {
    await unlink(file);
    await rmdir(dir);
  }
}

/** Round trip a near-limit STL through the actual browser and named 3MF package. */
export async function denseThreeMf(page) {
  const picker = page.getByLabel('Model file', { exact: true });
  await picker.setInputFiles('fixtures/3m.stl');
  await page.getByText('Closed mesh · ready to cut').waitFor();
  await page.getByRole('button', { name: 'Show export options' }).click();
  await page.getByLabel('Export format', { exact: true }).selectOption('3mf');
  const start = performance.now();
  const file = await save(page, page.getByRole('button', { name: 'Download 3MF' }));
  const rendered = await file.path();
  const writeSeconds = (performance.now() - start) / 1000;
  const dir = await mkdtemp(join(tmpdir(), 'piece-out-roundtrip-'));
  const path = join(dir, 'dense.3mf');
  try {
    await writeFile(path, await readFile(rendered));
    const { size } = await stat(path);
    await page.getByRole('button', { name: 'Reset scene', exact: true }).click();
    const started = performance.now();
    // Reset the draw tally. The reimport must render all source indices independently.
    await page.evaluate(() => { window.maxDrawnIndices = 0; });
    await picker.setInputFiles(path);
    await page.getByText('3MF', { exact: true }).waitFor();
    await page.getByText('Closed mesh · ready to cut').waitFor();
    assert.equal(await page.getByTestId('source-triangles').textContent(), '2,988,012');
    await page.waitForFunction(() => window.maxDrawnIndices === 8_964_036);
    console.log('PASS near-150-MB STL through 3MF round trip · ' + (size / 1e6).toFixed(2) +
      ' MB · export ' + writeSeconds.toFixed(2) + ' s · reimport ' + ((performance.now() - started) / 1000).toFixed(2) + ' s');
  } finally {
    await file.delete();
    await unlink(path);
    await rmdir(dir);
  }
}
