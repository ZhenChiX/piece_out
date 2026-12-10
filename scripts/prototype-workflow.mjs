import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { PerspectiveCamera, Vector3 } from 'three';
import { makeFixture, makeOpenProngsFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';
import { createSolid, loadKernel } from '../src/mesh/kernel.ts';
import { verifySupportGrounding } from '../src/mesh/supports.ts';
import { readThreeMf } from '../src/mesh/threeMf.ts';
import { readBinaryStl, writeBinaryStl } from '../src/mesh/stl.ts';
import { openPanel } from './editor-interactions.mjs';

/** Run guided cutting, Support, and partial cleanup through the production editor. */
export async function prototypeWorkflow(page) {
  page.setDefaultTimeout(20_000);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const file = page.getByLabel('Model file', { exact: true });
  const parts = page.getByRole('list', { name: 'Scene parts' });
  const tooltip = page.getByRole('tooltip');
  await file.setInputFiles({ name: 'floating.stl', mimeType: 'model/stl', buffer: makeFixture({ center: [0, 0, 21] }) });
  await page.getByText('Closed mesh · ready to cut').waitFor();

  await button('Support').locator('.support-tab-alert').hover();
  await tooltip.getByText(/experimental prototype/).waitFor();
  await page.keyboard.press('t');
  assert.equal(await button('Support').getAttribute('aria-pressed'), 'true');
  await page.getByRole('img', { name: 'Support prototype' }).hover();
  await tooltip.getByText(/experimental prototype/).waitFor();
  await page.mouse.move(1, 1);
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
  const drop = page.getByRole('group', { name: 'Mouse tool' }).getByRole('button', { name: 'Drop to plate' });
  assert.equal(await drop.getAttribute('aria-keyshortcuts'), 'P');
  await drop.click();
  const dropped = () => page.waitForFunction(() => document.querySelector('[aria-label="Undo"]').title === 'Undo drop to plate');
  await dropped();
  await button('Undo').click();
  await page.keyboard.press('p');
  await dropped();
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
      document.querySelector('.support-action').getBoundingClientRect().bottom <=
        document.querySelector('.scene-panel').getBoundingClientRect().top;
  }), 'the default Support workflow fits above Scene in the desktop dock');
  await button('Auto prepare').click();
  const reached = report.getByText(/^\d+ \/ \d+ contacts reached$/);
  await reached.waitFor();
  const [supported, candidates] = (await reached.innerText()).match(/\d+/g).map(Number);
  assert.ok(supported > 0 && supported <= candidates);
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

  // Nozzle selection drives both placement modes and keeps edits per preset.
  const nozzle = page.getByRole('group', { name: 'Nozzle', exact: true });
  const fine = nozzle.getByRole('button', { name: '0.2 mm' });
  const standard = nozzle.getByRole('button', { name: '0.4 mm' });
  const advanced = page.locator('.support-advanced > summary');
  await fine.hover();
  await tooltip.getByText(/smaller tips and closer contact spacing/).waitFor();
  assert.match(await fine.getAttribute('aria-description'), /closer contact spacing/);
  await page.mouse.move(3, 3);
  await tooltip.waitFor({ state: 'hidden' });
  await standard.focus();
  await page.keyboard.press('Shift+Tab');
  await tooltip.getByText(/smaller tips and closer contact spacing/).waitFor();
  await page.keyboard.press('Escape');
  await tooltip.waitFor({ state: 'hidden' });
  assert.equal(await parts.getByRole('button', { name: /^sample-pawn\.stl/ }).getAttribute('aria-pressed'), 'true');

  await fine.click();
  await advanced.click();
  const fineTip = page.getByLabel('Needle tip diameter (mm)', { exact: true });
  assert.equal(await fineTip.inputValue(), '0.44');
  assert.equal(await fineTip.getAttribute('step'), '0.01');
  const profiles = page.getByRole('group', { name: 'Support preset' });
  await profiles.getByRole('button', { name: 'Dense' }).click();
  assert.equal(await fineTip.inputValue(), '0.55');
  await profiles.getByRole('button', { name: 'Easy release' }).click();
  assert.equal(await page.getByLabel('Trunk diameter (mm)', { exact: true }).inputValue(), '2');
  await profiles.getByRole('button', { name: 'Miniature' }).click();
  const tipRange = page.getByRole('slider', { name: 'Needle tip diameter (mm) suggested range' });
  await tipRange.press('Home');
  assert.equal(await fineTip.inputValue(), '0.3');
  const fineBranch = page.getByLabel('Branch diameter (mm)', { exact: true });
  await fineBranch.fill('12.5');
  await fineBranch.press('Enter');
  assert.equal(await fineBranch.inputValue(), '2.4');
  await button('Reset support settings').click();
  await fineTip.fill('0.42');
  await fineTip.press('Enter');
  await standard.click();
  assert.equal(await fineTip.inputValue(), '0.84');
  await fine.click();
  assert.equal(await fineTip.inputValue(), '0.42');
  await button('Reset support settings').click();
  assert.equal(await fineTip.inputValue(), '0.44');
  await advanced.click();
  await button('Auto prepare').click();
  await button('Apply supports').waitFor();
  assert.ok(await standard.isDisabled());
  await button('Apply supports').click();
  await button('Show export options').click();
  const fineDownload = page.waitForEvent('download');
  await page.getByTestId('download-support').click();
  const fineSupport = await fineDownload;
  const fineMesh = inspectStl(await readFile(await fineSupport.path()));
  assert.equal(fineMesh.min[2], 0);
  assert.ok(fineMesh.volume > 0 && Math.abs(fineMesh.volume - supportMesh.volume) > 1);
  assert.equal(fineMesh.degenerateFacets, 0);
  await fineSupport.delete();
  await standard.click();
  await button('Reset scene').click();

  await file.setInputFiles({ name: 'test-contacts.stl', mimeType: 'model/stl', buffer: makeFixture({ size: 12, center: [0, 0, 16] }) });
  await parts.getByRole('button', { name: /^test-contacts\.stl/ }).waitFor();
  await button('Manual').click();
  await advanced.click();
  const angle = page.getByRole('spinbutton', { name: 'Overhang angle (°)' });
  await angle.fill('0');
  await angle.press('Enter');
  await button('Preview supports').click();
  await report.getByText('No contacts at this angle and gap', { exact: true }).waitFor();
  await button('Close preview').click();
  await button('Reset support settings').click();
  const branch = page.getByLabel('Branch diameter (mm)', { exact: true });
  await branch.fill('1.0');
  await branch.press('Enter');
  assert.equal(await branch.inputValue(), '1.15');
  assert.ok(await button('Preview supports').isEnabled());
  await branch.fill('2.0');
  await branch.press('Enter');
  assert.equal(await branch.isVisible(), true, 'branch and needle settings share one panel');
  const tip = page.getByLabel('Needle tip diameter (mm)', { exact: true });
  await tip.fill('0.5');
  await tip.press('Enter');
  await button('Preview supports').click();
  await button('Apply supports').click();
  await parts.getByRole('button', { name: /^test-contacts-supports\.stl/ }).waitFor();
  await button('Model').click();
  await openPanel(page, 'Transform');
  const offset = page.getByRole('group', { name: 'Position offset' }).getByLabel('X (mm)', { exact: true });
  await offset.fill('1');
  await offset.press('Enter');
  assert.equal(await parts.getByRole('listitem').count(), 1, 'moving the parent invalidates the old tree');
  await button('Undo').click();
  assert.equal(await parts.getByRole('listitem').count(), 2);
  await page.setViewportSize({ width: 1360, height: 900 });
  await button('Reset scene').click();

  // A wide elevated slab exceeds the old contact cap. Its left underside is obstructed
  // while the clear side still gets a tree and the remaining contacts stay visible.
  await file.setInputFiles({ name: 'routing-obstacle.stl', mimeType: 'model/stl',
    buffer: makeFixture({ size: 80, stretch: [1, 2, 0.3], center: [-40, 0, -6] }) });
  await parts.getByRole('button', { name: /^routing-obstacle\.stl/ }).waitFor();
  await file.setInputFiles({ name: 'wide-overhang.stl', mimeType: 'model/stl',
    buffer: makeFixture({ size: 34, stretch: [1, 1, 0.15], center: [0, 0, 21] }) });
  await parts.getByRole('button', { name: /^wide-overhang\.stl/ }).waitFor();
  await button('Support').click();
  await advanced.click();
  const spacing = page.getByLabel('Contact spacing (mm)', { exact: true });
  await spacing.fill('1');
  await spacing.press('Enter');
  await button('Preview supports').click();
  await report.getByText(/Preview spacing up to/).waitFor();
  const [routed, sampled] = (await reached.innerText()).match(/\d+/g).map(Number);
  assert.ok(routed > 0 && routed < sampled && sampled <= 384);
  assert.equal(await report.getByText('Unreached', { exact: true }).locator('..').locator('dd').textContent(), String(sampled - routed));
  await page.getByText('Unreached contact', { exact: true }).waitFor();
  await button('Apply supports').waitFor();
  await button('Discard preview').click();
  await button('Reset support settings').click();
  await button('Reset scene').click();

  await file.setInputFiles({ name: 'blocked-plate.stl', mimeType: 'model/stl',
    buffer: makeFixture({ size: 90, stretch: [1, 1, 0.25], center: [0, 0, -7] }) });
  await parts.getByRole('button', { name: /^blocked-plate\.stl/ }).waitFor();
  await file.setInputFiles({ name: 'blocked-contacts.stl', mimeType: 'model/stl',
    buffer: makeFixture({ size: 10, center: [0, 0, 17] }) });
  await parts.getByRole('button', { name: /^blocked-contacts\.stl/ }).waitFor();
  await button('Preview supports').click();
  await report.getByText(/^0 \/ [1-9]\d* contacts reached$/).waitFor();
  assert.equal(await button('Apply supports').count(), 0);
  const before = await button('Undo').getAttribute('title');
  await page.keyboard.press('Control+Enter');
  assert.equal(await button('Undo').getAttribute('title'), before);
  await button('Close preview').click();
  await button('Reset scene').click();
  await button('Model').click();

  await file.setInputFiles({ name: 'guided.stl', mimeType: 'model/stl', buffer: makeFixture() });
  await page.getByText('Closed mesh · ready to cut').waitFor();
  await page.keyboard.press('m');
  await page.keyboard.press('Home');
  await page.keyboard.press('c');
  await page.getByRole('group', { name: 'Cut method' }).getByRole('button', { name: 'Plane', exact: true, pressed: true }).waitFor();
  assert.ok(await page.getByRole('group', { name: 'Cut scope' }).isVisible());
  assert.ok(await button('Draw cut').isVisible());
  assert.equal(await page.getByLabel('Cut preview colors').count(), 0);
  assert.ok(await button('Split model').isDisabled());
  await page.keyboard.press('k');
  await button('Local').hover();
  await tooltip.getByText(/Follow the contours of branches/).waitFor();
  await button('Global').click();
  assert.equal(await button('Draw cut').getAttribute('aria-pressed'), 'true');
  assert.ok(await button('Split model').isDisabled());
  assert.equal(await page.getByLabel('Cut preview colors').count(), 0);
  await button('Rotate').click();
  await page.getByLabel('Cut preview colors').waitFor();
  await page.keyboard.press('k');
  await button('Local').click();
  assert.equal(await button('Draw cut').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByLabel('Cut preview colors').count(), 0);
  await button('Global').click();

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
  await page.mouse.click(...project(0));
  await page.getByRole('alert').getByText(/draw a line across a visible area/i).waitFor();
  assert.equal(await page.getByLabel('Cut preview colors').count(), 0);
  async function drawLine() {
    await page.mouse.move(...project(-14));
    await page.mouse.down();
    await page.mouse.move(...project(14), { steps: 18 });
    assert.ok((await page.locator('.cut-stroke polyline').getAttribute('points')).length > 6);
    await page.mouse.up();
    await page.getByLabel('Cut preview colors').waitFor();
    assert.equal(await parts.getByRole('listitem').count(), 1, 'the stroke only proposes a cut');
  }

  await drawLine();
  assert.equal(await button('Global').getAttribute('aria-pressed'), 'true');
  assert.equal(await button('Split model').isEnabled(), true);
  await page.keyboard.press('Control+Enter');
  await page.getByTestId('download-positive').waitFor();
  assert.equal(await parts.getByRole('listitem').count(), 2);
  await button('Undo').click();
  await page.getByLabel('Cut preview colors').waitFor();

  await button('Local').click();
  await button('Draw cut').click();
  assert.equal(await page.getByLabel('Cut preview colors').count(), 0);
  await drawLine();
  await page.getByRole('button', { name: 'Local', exact: true, pressed: true }).waitFor();
  await page.getByRole('slider', { name: 'Contour margin' }).waitFor();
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
  console.log('PASS adaptive and blocked support previews, presets, support exports, guided cuts and open cleanup');
}

/** Verify Tree settings isolation and both placement modes on the repo miniature. */
export async function organicSupportWorkflow(page) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const rows = page.getByRole('list', { name: 'Scene parts' }).getByRole('listitem');
  await page.getByLabel('Model file', { exact: true }).setInputFiles('docs/samples/rook-orc.stl');
  await page.getByText('Closed mesh · ready to cut').waitFor();
  await button('Support').click();
  assert.equal(await button('Hybrid').getAttribute('aria-pressed'), 'true');
  await button('Tree').click();
  await openPanel(page, 'Advanced settings');
  const walls = page.getByRole('combobox', { name: 'Stem walls' });
  const gap = page.getByRole('spinbutton', { name: 'Top Z gap (mm)', exact: true });
  assert.equal(await gap.inputValue(), '0.16');
  assert.equal(await walls.inputValue(), '2');
  await walls.selectOption('0');
  const merge = page.getByRole('spinbutton', { name: 'Merge reach (mm)', exact: true });
  await merge.fill('7');
  await merge.press('Enter');
  await button('Hybrid').click();
  await page.getByRole('spinbutton', { name: 'Needle tip diameter (mm)', exact: true }).waitFor();
  assert.equal(await walls.count(), 0);
  assert.equal(await merge.count(), 0);
  await button('Tree').click();
  assert.equal(await merge.inputValue(), '7');
  assert.equal(await walls.inputValue(), '0');
  await button('Manual').click();
  assert.equal(await gap.inputValue(), '0.32');
  assert.equal(await merge.inputValue(), '8');
  assert.equal(await walls.inputValue(), '2');
  await button('Automatic').click();
  assert.equal(await gap.inputValue(), '0.16');
  assert.equal(await merge.inputValue(), '7');
  await walls.selectOption('2');
  await button('Auto prepare').click();
  const report = page.getByLabel('Support preview result');
  const reached = report.getByText(/^[1-9]\d* \/ \d+ contacts reached$/);
  await reached.waitFor();
  const coverage = await reached.textContent();
  await button('Apply supports').click();
  assert.equal(await rows.count(), 2);
  assert.equal(await button('Undo').getAttribute('title'), 'Undo apply tree supports');

  await button('Show export options').click();
  async function download(control) {
    const pending = page.waitForEvent('download');
    await control.click();
    const file = await pending;
    try { return await readFile(await file.path()); } finally { await file.delete(); }
  }
  const kernel = await loadKernel();
  async function supportStl() {
    const bytes = await download(page.getByTestId('download-support'));
    const mesh = readBinaryStl(Uint8Array.from(bytes).buffer, 1);
    const body = createSolid(kernel, mesh).body;
    try { verifySupportGrounding(body); } finally { body.delete(); }
    const checks = inspectStl(bytes);
    assert.equal(checks.min[2], 0);
    assert.ok(checks.volume > 0 && checks.degenerateFacets === 0);
    return checks;
  }
  const support = await supportStl();
  const model = inspectStl(await download(page.getByTestId('download-source')));
  await page.getByLabel('Export format', { exact: true }).selectOption('3mf');
  const packed = await download(button('Download 3MF'));
  const parts = [...readThreeMf(packed).parts];
  assert.equal(parts.length, 2);
  for (const { name, mesh } of parts) {
    const roundTrip = inspectStl(Buffer.from(writeBinaryStl(mesh, 3)));
    assert.deepEqual(roundTrip, name.endsWith('-supports') ? support : model);
  }
  await button('Undo').click();
  assert.equal(await rows.count(), 1);
  await button('0.2 mm').click();
  assert.equal(await gap.inputValue(), '0.08');
  await button('Manual').click();
  assert.equal(await gap.inputValue(), '0.16');
  await openPanel(page, 'Transform');
  const angle = page.getByRole('group', { name: 'Rotation', exact: true }).getByLabel('X (°)', { exact: true });
  await angle.fill('30');
  await angle.press('Enter');
  await page.keyboard.press('p');
  await button('Preview supports').click();
  await reached.waitFor();
  const manualCoverage = await reached.textContent();
  await report.getByText(/^[1-9]\d* hollow$/).waitFor();
  await button('Apply supports').click();
  await button('Show export options').click();
  await page.getByLabel('Export format', { exact: true }).selectOption('stl');
  await supportStl();
  console.log('PASS Rook Tree presets, grounded STL and aligned 3MF, auto ' + coverage + ', tilted manual ' + manualCoverage + ', and undo');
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
  await page.getByText('Comparing support routes for part 1 of 1…', { exact: true }).waitFor();
  assert.ok(Number(await page.getByRole('progressbar', { name: 'Mesh job progress' }).getAttribute('value')) > 0);
  await button('Cancel job').click();
  assert.equal(await page.getByRole('progressbar').count(), 0);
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
