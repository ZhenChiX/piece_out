import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { makeFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';

export async function connectorWorkflow(page) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.getByLabel('Model file', { exact: true }).setInputFiles({
    name: 'connector-cube.stl', mimeType: 'model/stl', buffer: makeFixture(),
  });
  await page.getByText('Closed mesh · ready to cut', { exact: true }).waitFor();
  await button('Edit cutting plane').click();
  await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
  await button('Z').click();
  await button('Split model').click();

  const drawer = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: 'Cut connector' }) });
  await drawer.locator('summary').click();
  const shape = drawer.getByLabel('Connector shape', { exact: true });
  assert.equal(await shape.inputValue(), 'flat');
  assert.equal(await button('Preview connector').count(), 0);
  await shape.selectOption('square');
  assert.equal(await drawer.getByLabel('Protruding side', { exact: true }).inputValue(), 'positive');
  await drawer.getByLabel('Protruding side', { exact: true }).selectOption('negative');
  const offset = drawer.getByLabel('Offset U (mm)', { exact: true });
  await offset.fill('19');
  await offset.press('Enter');
  await button('Preview connector').click();
  await page.getByRole('alert').filter({ hasText: /needs more room on the cut face/ }).waitFor();
  const undoTitle = await button('Undo').getAttribute('title');

  await offset.fill('0');
  await offset.press('Enter');
  await button('Preview connector').click();
  await button('Apply connector').waitFor();
  await button('Discard connector').click();
  assert.equal(await button('Undo').getAttribute('title'), undoTitle);
  await shape.selectOption('tapered');
  await button('Preview connector').click();
  await button('Apply connector').click();
  await drawer.getByText(/already has a connector/).waitFor();

  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('download-negative').click();
  const peg = await downloadPromise;
  const exported = inspectStl(await readFile(await peg.path()), { axis: 2, offset: 0 });
  assert.equal(exported.max[2], 3);
  assert.equal(exported.degenerateFacets, 0);
  assert.ok(exported.volume > 32_000);
  await peg.delete();

  await button('Undo').click();
  await button('Preview connector').waitFor();
  console.log('PASS cut connector collision rejection, discard, STL export, and undo');
}
