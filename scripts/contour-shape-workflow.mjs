import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PerspectiveCamera, Vector3 } from 'three';
import { planeFrame } from '../src/mesh/plane.ts';
import { readThreeMf } from '../src/mesh/threeMf.ts';
import { observeCutPreviews } from './cut-preview-evidence.mjs';
import { openPanel } from './editor-interactions.mjs';
import { makeFixture, makeProngsFixture, makeWaistFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';

/** Verify the new viewport gestures and the exact geometry the editor downloads. */
export async function contourShapeWorkflow(page) {
  page.setDefaultTimeout(20_000);
  const applyPreview = await observeCutPreviews(page);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const legend = page.getByLabel('Cut preview colors', { exact: true });
  const rows = page.getByRole('list', { name: 'Scene parts' }).getByRole('listitem');
  const split = button('Split model');
  const canvas = page.locator('canvas');
  async function open(name, buffer) {
    await page.getByLabel('Model file', { exact: true }).setInputFiles({ name, mimeType: 'model/stl', buffer });
    await page.getByText('Closed mesh · ready to cut', { exact: true }).waitFor();
    await button('Edit cutting plane').click();
  }
  async function enter(label, value) {
    const input = page.getByRole('spinbutton', { name: label, exact: true });
    await input.fill(String(value));
    await input.press('Enter');
  }
  async function exported(side, offset, preview) {
    const pending = page.waitForEvent('download');
    await page.getByTestId('download-' + side).click();
    const file = await pending;
    try {
      const bytes = await readFile(await file.path());
      preview.check(side, bytes);
      return inspectStl(bytes, offset === undefined ? undefined : { axis: 2, offset });
    }
    finally { await file.delete(); }
  }
  async function drag(from, to) {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 10 });
    await page.mouse.up();
  }
  function project(point, box, center, size) {
    const camera = new PerspectiveCamera(40, box.width / box.height);
    camera.up.set(0, 0, 1);
    camera.position.copy(center).add(new Vector3(1.27, -1.82, 1.25).multiplyScalar(Math.max(1, 0.9 / camera.aspect) * size));
    camera.lookAt(center);
    camera.updateMatrixWorld();
    const { x, y } = new Vector3(...point).project(camera);
    return [box.x + (x + 1) * box.width / 2, box.y + (1 - y) * box.height / 2];
  }

  await open('contour-prongs.stl', makeProngsFixture());
  await button('Contour').click();
  assert.equal(await page.getByRole('group', { name: 'Cut scope' }).count(), 0);
  await button('Place plane manually').click();
  await button('Z').click();
  await enter('Position (mm)', 6);
  await button('Pick seam').click();
  const prongs = await canvas.boundingBox();
  const prongPoint = (p) => project(p, prongs, new Vector3(10, 4, 7), 20);
  await page.mouse.click(...prongPoint([4, 1, 6]));
  await page.getByRole('slider', { name: 'Contour margin' }).waitFor();
  await legend.getByText('Detached').waitFor();
  const position = await page.getByRole('slider', { name: 'Plane position' }).boundingBox();
  const track = (fraction) => [position.x + position.width * fraction, position.y + position.height / 2];
  await page.mouse.move(...track(0.49));
  await page.mouse.down();
  await page.mouse.move(...track(0.56));
  await page.locator('[data-cut-preview="scoped-live"]').waitFor();
  assert.ok(await split.isDisabled(), 'the moving draft waits for full-resolution validation');
  assert.equal(await page.locator('[data-cut-preview="verified"]').count(), 0, 'the moving draft clears the previous result');
  await page.mouse.move(...track(0.60));
  assert.ok(await page.locator('[data-cut-preview="scoped-live"]').isVisible(), 'the seam guide follows the draft');
  await page.mouse.up();
  await enter('Position (mm)', 9);
  await legend.waitFor();
  await button('Size').click();
  const margin = page.getByRole('slider', { name: 'Contour margin' });
  const initialMargin = Number(await margin.inputValue());
  await drag([prongs.x + prongs.width * 0.52, prongs.y + prongs.height * 0.38],
    [prongs.x + prongs.width * 0.68, prongs.y + prongs.height * 0.38]);
  assert.ok(Number(await margin.inputValue()) > initialMargin);
  await enter('Margin (mm)', 12);
  await legend.getByText('Remainder').waitFor();
  if (process.env.PIECEOUT_CUT_SCREENSHOTS) {
    await page.screenshot({ path: process.env.PIECEOUT_CUT_SCREENSHOTS + '/contour-cut.png' });
  }
  const add = page.getByRole('checkbox', { name: 'Add connector' });
  await add.check();
  await page.getByText('Fits', { exact: true }).waitFor();
  await button('Manual').click();
  await enter('Peg diameter (mm)', 1.6);
  await page.getByText('Fits', { exact: true }).waitFor();
  await button('Position on cut face').click();
  await drag(prongPoint([4, 4, 9]), prongPoint([4.07, 4.08, 9]));
  await page.getByText('Fits', { exact: true }).waitFor();
  const u = await page.getByRole('spinbutton', { name: 'Offset U (mm)', exact: true }).inputValue();
  assert.ok(Math.abs(Number(u) - 0.07) < 0.06, 'the viewport drag adjusts the manual U/V seat');
  if (process.env.PIECEOUT_CUT_SCREENSHOTS) {
    await page.screenshot({ path: process.env.PIECEOUT_CUT_SCREENSHOTS + '/connector-fit.png' });
  }
  await page.keyboard.press('Escape');
  await add.uncheck();
  await legend.waitFor();
  const prongPreview = await applyPreview(split);
  const [tip, rest] = [await exported('positive', 9, prongPreview), await exported('negative', 9, prongPreview)];
  assert.deepEqual(tip.max, [6, 7, 14]);
  assert.equal(rest.max[2], 14);
  assert.ok(Math.abs(tip.volume + rest.volume - 1120) < 1e-6);
  await button('Undo').click();
  await margin.waitFor();
  assert.equal(await margin.inputValue(), '12');
  await button('Model').click();
  await button('Reset scene').click();

  await open('waist.stl', makeWaistFixture());
  await button('Contour').click();
  await button('Place plane manually').click();
  await enter('Position (mm)', 8);
  await button('Pick seam').click();
  await page.mouse.click(...project([0, -3, 8], await canvas.boundingBox(), new Vector3(0, 0, 9), 28));
  await legend.getByText('Detached').waitFor();
  assert.equal(await page.getByLabel('Picked seams').textContent(), '1 picked');
  assert.equal(await page.getByLabel('Attached piece').count(), 0);
  if (process.env.PIECEOUT_CUT_SCREENSHOTS) {
    await page.screenshot({ path: process.env.PIECEOUT_CUT_SCREENSHOTS + '/waist-preview.png' });
  }
  const waist = await applyPreview(split);
  const [torso, legs] = [await exported('positive', 8, waist), await exported('negative', 8, waist)];
  assert.deepEqual(torso.min, [-14, -3, 3]);
  assert.deepEqual(legs.max, [5, 3, 8]);
  assert.equal(torso.volume + legs.volume, 2040);
  await button('Reset scene').click();

  await open('bridged-prongs.stl', makeProngsFixture(false, true));
  await button('Contour').click();
  await button('Place plane manually').click();
  await enter('Position (mm)', 6);
  const bridge = await canvas.boundingBox();
  const bridgePoint = (point) => project(point, bridge, new Vector3(10, 4, 7.5), 20);
  await button('Pick seam').click();
  await page.mouse.click(...bridgePoint([4, 1, 6]));
  const attachment = page.getByText('This piece is still attached.', { exact: true });
  await attachment.waitFor();
  assert.ok(Number(await margin.inputValue()) <= 0.8, 'a new seam starts with its own fitted display margin');
  assert.ok(await split.isDisabled());
  assert.equal(await legend.count(), 0);
  assert.equal(await rows.count(), 1);
  if (process.env.PIECEOUT_CUT_SCREENSHOTS) {
    await page.screenshot({ path: process.env.PIECEOUT_CUT_SCREENSHOTS + '/contour-attachment.png' });
  }
  await button('Add seam').click();
  await page.mouse.click(...bridgePoint([16, 1, 6]));
  await legend.getByText('Detached').waitFor();
  assert.equal(await page.getByLabel('Picked seams').textContent(), '2 picked');
  await button('Remove last seam').click();
  await attachment.waitFor();
  await button('Add suggested seam').click();
  await legend.getByText('Detached').waitFor();
  const bridged = await applyPreview(split);
  const [top, base] = [await exported('positive', 6, bridged), await exported('negative', 6, bridged)];
  assert.deepEqual(top.max, [18, 7, 15]);
  assert.ok(Math.abs(top.volume - 528) < 1e-6 && Math.abs(base.volume - 736) < 1e-6);
  assert.equal(top.degenerateFacets + base.degenerateFacets, 0);
  await button('Undo').click();
  await legend.waitFor();
  assert.equal(await page.getByLabel('Picked seams').textContent(), '2 picked');
  await button('Model').click();
  await button('Reset scene').click();

  await open('precision-prongs.stl', makeProngsFixture());
  await button('Contour').click();
  await button('Place plane manually').click();
  await openPanel(page, 'Plane precision');
  const rotation = [-5.602363, -2.339818, 147.8361];
  for (const [index, axis] of ['X', 'Y', 'Z'].entries()) await enter(axis + ' (°)', rotation[index]);
  const offset = 4.415415292232625;
  await enter('Position (mm)', offset);
  const { n } = planeFrame({ axis: 'Z', rotation, offset });
  const at = (offset - n[0] * 4 - n[1]) / n[2];
  await button('Pick seam').click();
  await page.mouse.click(...project([4, 1, at], await canvas.boundingBox(), new Vector3(10, 4, 7), 20));
  await legend.getByText('Detached').waitFor();
  const precision = await applyPreview(split);
  assert.equal(precision.plane.offset, precision.requestedPlane.offset, 'repair preserves the requested tilted plane');
  const adjusted = [await exported('positive', undefined, precision), await exported('negative', undefined, precision)];
  assert.ok(Math.abs(adjusted[0].volume + adjusted[1].volume - 1120) < 1e-4);
  assert.equal(adjusted[1].max[0], 20, 'the neighboring prong remains with the base');
  await button('Reset scene').click();

  await open('shape-cube.stl', makeFixture());
  await button('Model').click();
  await page.getByLabel('Model file', { exact: true }).setInputFiles({ name: 'foreground.stl', mimeType: 'model/stl',
    buffer: makeFixture({ size: 5, center: [17.7, -25.3, 17.4] }) });
  await page.getByText('Closed mesh · ready to cut', { exact: true }).waitFor();
  await rows.getByRole('button', { name: /^shape-cube\.stl/ }).click();
  await button('Frame selection').click();
  await button('Edit cutting plane').click();
  await button('Surface outline').click();
  await page.getByText('Click the selected model to place the first point and set the drawing view.', { exact: true }).waitFor();
  const box = await canvas.boundingBox();
  const point = (u, v) => [box.x + box.width * u, box.y + box.height * v];
  const points = page.getByLabel('Surface point count', { exact: true });
  await page.mouse.click(...point(0.5, 0.5));
  await page.getByText('Another part covers that point. Orbit the model or use Solo.', { exact: true }).waitFor();
  assert.equal(await points.textContent(), '0 / 24');
  await page.mouse.click(...point(0.1, 0.26));
  await page.getByText('Click the selected model’s visible surface.', { exact: true }).waitFor();
  assert.equal(await points.textContent(), '0 / 24');
  await button('Solo selection').click();
  await page.getByText('Click the selected model to place the first point and set the drawing view.', { exact: true }).waitFor();
  await page.getByLabel('Viewport detail', { exact: true }).selectOption('Fast');
  const sketch = [[0.42, 0.41], [0.55, 0.41], [0.57, 0.51], [0.49, 0.56], [0.42, 0.51]];
  for (const [i, [u, v]] of sketch.entries()) {
    await page.mouse.click(...point(u, v));
    await page.getByText(`${i + 1} / 24`, { exact: true }).waitFor();
  }
  await button('Close outline').click();
  await legend.getByText('Detached').waitFor();
  await enter('Near depth (mm)', 200);
  await page.getByText('Set the far depth beyond the near depth.', { exact: true }).waitFor();
  assert.ok(await split.isDisabled());
  assert.equal(await page.locator('[data-cut-preview="verified"]').count(), 0, 'an invalid depth clears the previous result');
  await enter('Near depth (mm)', -5);
  await enter('Far depth (mm)', 6);
  await legend.getByText('Remainder').waitFor();
  await drag(point(0.55, 0.41), point(0.1, 0.26));
  await page.getByText('Click the selected model’s visible surface.', { exact: true }).waitFor();
  assert.equal(await points.textContent(), '5 / 24');
  await legend.getByText('Detached').waitFor();
  await drag(point(0.55, 0.41), point(0.56, 0.42));
  await legend.getByText('Detached').waitFor();
  if (process.env.PIECEOUT_CUT_SCREENSHOTS) {
    await page.screenshot({ path: process.env.PIECEOUT_CUT_SCREENSHOTS + '/shape-cut.png' });
  }
  assert.equal(await rows.count(), 2);
  const outline = await applyPreview(split);
  assert.equal(await rows.count(), 3);
  const [inside, outside] = [await exported('positive', undefined, outline), await exported('negative', undefined, outline)];
  assert.ok(inside.volume > 1 && outside.volume > inside.volume);
  assert.equal(inside.degenerateFacets + outside.degenerateFacets, 0);
  assert.ok(Math.abs(inside.volume + outside.volume - 64_000) < 0.02);
  await page.getByLabel('Export format').selectOption('3mf');
  const pending = page.waitForEvent('download');
  await button('Download 3MF').click();
  const packageFile = await pending;
  try {
    const parts = [...readThreeMf(await readFile(await packageFile.path())).parts];
    assert.equal(parts.length, 2);
    assert.deepEqual(parts.map(({ name }) => name).sort(), ['shape-cube-negative', 'shape-cube-positive']);
  } finally { await packageFile.delete(); }
  await button('Undo').click();
  await button('Reopen outline').waitFor();
  await button('Redo').click();
  assert.equal(await rows.count(), 3);
  console.log('PASS waist split keeps hanging arms, STL precision retry, confirmed Contour seams, joints, outlines, and exports');
}
