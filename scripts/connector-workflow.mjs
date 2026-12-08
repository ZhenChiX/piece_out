import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { observeCutPreviews } from './cut-preview-evidence.mjs';
import { makeFixture, makeProngsFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';
import { openPanel } from './editor-interactions.mjs';

/** The draft leaves only committed scene rows visible in the inspector. */
export async function connectorWorkflow(page) {
  page.setDefaultTimeout(20_000);
  const applyPreview = await observeCutPreviews(page);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const rows = page.getByRole('list', { name: 'Scene parts' }).getByRole('listitem');
  const split = button('Split model');
  const legend = page.getByLabel('Cut preview colors', { exact: true });
  const model = page.getByLabel('Model file', { exact: true });
  const add = page.getByRole('checkbox', { name: 'Add connector' });
  async function open(name, buffer, scope) {
    await model.setInputFiles({ name, mimeType: 'model/stl', buffer });
    await page.getByText('Closed mesh · ready to cut', { exact: true }).waitFor();
    await button('Edit cutting plane').click();
    await button('Place plane manually').click();
    await button(scope).click();
    await button('Z').click();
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
      return inspectStl(bytes, { axis: 2, offset });
    } finally {
      await file.delete();
    }
  }

  await open('prongs.stl', makeProngsFixture(), 'Local');
  await openPanel(page, 'Rectangle dimensions and orientation');
  await enter('Position (mm)', 6);
  await enter('Center X (mm)', 4);
  await enter('Width X (mm)', 2);
  await page.getByRole('alert').filter({ hasText: /part of a cut seam/ }).waitFor();
  assert.equal(await legend.count(), 0);
  assert.ok(await split.isDisabled());
  await enter('Center X (mm)', 8.5);
  await enter('Width X (mm)', 15);
  await legend.getByText('Detached').waitFor();
  await legend.getByText('Remainder').waitFor();
  await page.getByText('Partially enclosed neighbors stay attached.').waitFor();
  await page.getByRole('checkbox', { name: 'Separate preview pieces' }).check();
  const canvas = await page.locator('canvas').boundingBox();
  await page.mouse.click(canvas.x + canvas.width * 0.1, canvas.y + canvas.height * 0.4);
  assert.ok(await legend.isVisible(), 'a click without a plane drag keeps the verified preview');
  assert.equal(await rows.count(), 1);
  assert.equal(await add.isChecked(), false);
  const local = await applyPreview(split);
  const [edge, remainder] = [await exported('positive', 6, local), await exported('negative', 6, local)];
  assert.deepEqual(edge.min, [2, 1, 6]);
  assert.deepEqual(edge.max, [6, 7, 14]);
  assert.ok(Math.abs(edge.volume - 192) < 1e-7);
  assert.equal(remainder.max[2], 14);
  assert.ok(Math.abs(edge.volume + remainder.volume - 1120) < 1e-7);
  await button('Reset scene').click();

  await open('connector-cube.stl', makeFixture(), 'Global');
  await legend.waitFor();
  assert.equal(await add.isChecked(), false);
  assert.equal(await page.getByLabel('Connector shape', { exact: true }).count(), 0);
  await add.check();
  await page.getByRole('group', { name: 'Connector placement' }).getByRole('button', { name: 'Auto', exact: true, pressed: true }).waitFor();
  await page.getByText('Fits', { exact: true }).waitFor();
  await button('Manual').click();
  const shape = page.getByLabel('Connector shape', { exact: true });
  await shape.selectOption('square');
  const pegSide = page.getByLabel('Protruding side', { exact: true });
  assert.equal(await pegSide.inputValue(), 'positive');
  await pegSide.selectOption('negative');
  await enter('Offset U (mm)', 19);
  await page.getByRole('alert').filter({ hasText: /needs more room on the cut face/ }).waitFor();
  assert.equal(await legend.count(), 0, 'an invalid connector clears the reviewed pieces');
  assert.ok(await split.isDisabled(), 'an invalid joint never commits a flat cut');
  assert.equal(await rows.count(), 1);
  await add.uncheck();
  await legend.waitFor();
  assert.ok(await split.isEnabled(), 'turning off the connector restores flat cuts');

  await add.check();
  await shape.selectOption('tapered');
  await enter('Offset U (mm)', 0);
  await legend.waitFor();
  assert.ok(await split.isEnabled());
  await page.getByRole('checkbox', { name: 'Separate preview pieces' }).uncheck();
  assert.equal(await rows.count(), 1, 'preview never edits the scene');
  const global = await applyPreview(split);
  const peg = await exported('negative', 0, global);
  const socket = await exported('positive', 0, global);
  assert.equal(peg.max[2], 3);
  assert.equal(peg.degenerateFacets, 0);
  assert.ok(peg.volume > 32_000 && socket.volume < 32_000);
  assert.equal(await rows.count(), 2);
  await button('Undo').click();
  assert.equal(await rows.count(), 1, 'one undo restores the uncut model');
  assert.ok(await add.isChecked());
  assert.equal(await shape.inputValue(), 'tapered');
  await legend.waitFor();
  await button('Redo').click();
  assert.equal(await rows.count(), 2);
  console.log('PASS exact Local preview, grazing neighbor, pre-cut connector fit, matched STL exports, and atomic undo/redo');
}
