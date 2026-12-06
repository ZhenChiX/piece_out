import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { readThreeMf } from '../src/mesh/threeMf.ts';
import { writeBinaryStl } from '../src/mesh/stl.ts';
import { makeFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';
import { openPanel } from './editor-interactions.mjs';

/** Verify batch preview and undo, collision messaging, and the actual slicer downloads. */
export async function batchSupportWorkflow(page) {
  page.setDefaultTimeout(20_000);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const parts = page.getByRole('list', { name: 'Scene parts' });
  const row = (name) => parts.getByRole('button', { name: new RegExp('^' + name + '\\.stl ') });
  const input = page.getByLabel('Model file', { exact: true });
  const guide = page.getByRole('region', { name: 'Print prep workflow' });
  await button('Workflow guide').click();
  await guide.getByRole('heading', { name: 'Send to your slicer' }).waitFor();
  await button('Close workflow guide').click();
  await guide.waitFor({ state: 'hidden' });

  await button('Show export options').click();
  const format = page.getByLabel('Export format', { exact: true });
  await format.selectOption('3mf');
  await page.getByLabel('3MF grouping', { exact: true }).waitFor();
  assert.ok(await button('Download 3MF').isDisabled());
  await format.selectOption('stl');

  for (const [name, x] of [['wing-a', -30], ['wing-b', 0], ['wing-c', 0]]) {
    await input.setInputFiles({ name: name + '.stl', mimeType: 'model/stl', buffer: makeFixture({ size: 12, center: [x, 0, 16] }) });
    await row(name).waitFor();
  }
  await button('Support').click();
  await button('Manual').click();
  const warning = page.getByRole('alert').getByText(/overlap or are too close.*move the models apart/i);
  await button('Preview supports').click();
  await warning.waitFor();
  assert.equal(await parts.getByRole('listitem').count(), 3);
  assert.equal(await button('Apply supports').count(), 0);
  await openPanel(page, 'Transform');
  const offset = page.getByRole('group', { name: 'Position offset' }).getByLabel('X (mm)', { exact: true });
  await offset.fill('12.2');
  await offset.press('Enter');
  await button('Preview supports').click();
  await warning.waitFor();
  await offset.fill('30');
  await offset.press('Enter');

  // One selected model yields only its own support. Escape leaves the committed scene intact.
  await button('Preview supports').click();
  await button('Apply supports').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await parts.getByRole('listitem').count(), 3);
  assert.equal(await button('Apply supports').count(), 0);

  await row('wing-a').click({ modifiers: ['Shift'] });
  await row('wing-b').click({ modifiers: ['Shift'] });
  await button('Preview supports').click();
  await button('Apply supports').waitFor();
  const breakdown = page.locator('.support-breakdown');
  assert.equal(await breakdown.getAttribute('open'), '');
  assert.equal(await breakdown.getByRole('listitem').count(), 3);
  await button('Apply supports').click();
  await row('wing-c-supports').waitFor();
  assert.equal(await parts.getByRole('listitem').count(), 6);
  await button('Undo').click();
  assert.equal(await parts.getByRole('listitem').count(), 3);
  await button('Redo').click();
  assert.equal(await parts.getByRole('listitem').count(), 6);
  await button('Show export options').click();

  async function download(locator) {
    const pending = page.waitForEvent('download');
    await locator.click();
    const handle = await pending;
    try {
      return { name: handle.suggestedFilename(), bytes: await readFile(await handle.path()) };
    } finally {
      await handle.delete();
    }
  }

  const stls = new Map();
  let foot;
  for (const [index, name] of ['wing-a', 'wing-b', 'wing-c'].entries()) {
    for (const [kind, stem] of [['source', name], ['support', name + '-supports']]) {
      const file = await download(page.getByTestId('download-' + kind).nth(index));
      assert.equal(file.name, stem + '.stl');
      const mesh = inspectStl(file.bytes);
      assert.equal(mesh.degenerateFacets, 0);
      if (kind === 'support') {
        assert.equal(mesh.min[2], 0);
        if (name === 'wing-b') {
          // A vertex at plate height places the next model directly on a tree foot.
          for (let i = 96; i + 11 < file.bytes.length && !foot; i += 50) {
            for (const j of [i, i + 12, i + 24]) {
              if (file.bytes.readFloatLE(j + 8) === 0) foot = [file.bytes.readFloatLE(j), file.bytes.readFloatLE(j + 4)];
            }
          }
        }
      }
      stls.set(stem, mesh);
    }
  }
  assert.equal(stls.get('wing-c').min[0], 24, 'STL bakes the committed translation');
  const zip = await download(button('Download aligned STL ZIP'));
  assert.equal(zip.name, 'piece-out-aligned-stls.zip');
  const entries = unzipSync(zip.bytes);
  assert.equal(Object.keys(entries).length, stls.size);
  for (const [name, inspected] of stls) assert.deepEqual(inspectStl(Buffer.from(entries[name + '.stl'])), inspected);

  await format.selectOption('3mf');
  const { bytes } = await download(button('Download 3MF'));
  const packageFiles = unzipSync(bytes);
  const xml = new TextDecoder().decode(packageFiles['3D/3dmodel.model']);
  assert.equal([...xml.matchAll(/<item objectid=/g)].length, 3);
  assert.equal([...xml.matchAll(/<component objectid=/g)].length, 6);
  const labels = new TextDecoder().decode(packageFiles['Metadata/model_settings.config']);
  assert.match(labels, /<part id="\d+" subtype="normal_part"><metadata key="name" value="wing-c-supports"\/>/);
  const components = [...readThreeMf(bytes).parts];
  for (const { name, mesh } of components) {
    assert.deepEqual(inspectStl(Buffer.from(writeBinaryStl(mesh, 3))), stls.get(name));
  }
  assert.equal(components.length, stls.size);
  await page.getByLabel('3MF grouping', { exact: true }).selectOption('assembly');
  const assembly = await download(button('Download 3MF'));
  const assemblyXml = new TextDecoder().decode(unzipSync(assembly.bytes)['3D/3dmodel.model']);
  assert.equal([...assemblyXml.matchAll(/<item objectid=/g)].length, 1);
  assert.equal([...assemblyXml.matchAll(/<component objectid=/g)].length, stls.size);
  const { parts: assembled } = readThreeMf(assembly.bytes);
  for (const { name, mesh } of assembled) {
    assert.deepEqual(inspectStl(Buffer.from(writeBinaryStl(mesh, 3))), stls.get(name));
    stls.delete(name);
  }
  assert.equal(stls.size, 0);

  // Showing or dismissing the guide leaves model selections and transactions alone.
  await page.setViewportSize({ width: 320, height: 844 });
  await button('Workflow guide').click();
  await guide.waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.keyboard.press('Escape');
  await guide.waitFor({ state: 'hidden' });
  assert.equal(await parts.locator('button[aria-pressed=true]').count(), 3);

  assert.ok(foot, 'a support STL contains a vertex at plate height');
  await page.setViewportSize({ width: 1280, height: 800 });
  await input.setInputFiles({ name: 'foot-obstacle.stl', mimeType: 'model/stl',
    buffer: makeFixture({ size: 2, center: [...foot, 1] }) });
  await row('foot-obstacle').waitFor();
  await button('Preview supports').click();
  await warning.waitFor();
  assert.match(await warning.innerText(), /wing-b-supports\.stl/);
  assert.equal(await parts.getByRole('listitem').count(), 7);
  console.log('PASS guide, overlap and near-clearance warnings, batch supports, and paired STL/3MF coordinates');
}
