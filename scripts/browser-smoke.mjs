import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { PerspectiveCamera, Vector3 } from 'three';
import { denseRepair, denseThreeMf, milestoneWorkflow } from './milestone-workflow.mjs';
import { editorInteractions, openPanel } from './editor-interactions.mjs';
import { batchSupportWorkflow } from './batch-support-workflow.mjs';
import { denseSupport, organicSupportWorkflow, prototypeWorkflow } from './prototype-workflow.mjs';
import { largeCases, makeFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';
import { publicSiteWorkflow } from './public-site-workflow.mjs';
import { connectorWorkflow } from './connector-workflow.mjs';
import { contourShapeWorkflow } from './contour-shape-workflow.mjs';

const dist = resolve('dist');
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};
const sizes = {
  '2m': { file: 'fixtures/2m.stl', triangles: 1_997_568 },
  '3m': { file: 'fixtures/3m.stl', triangles: 2_988_012 },
};
const args = process.argv.slice(2);
const dense = args.includes('--dense');
const stress = args.includes('--300mb');
const dev = args.includes('--dev');
const site = args.includes('--site');
const repeatsArgument = args.find((arg) => arg.startsWith('--repeats='));
const repeats = repeatsArgument ? Number(repeatsArgument.split('=')[1]) : 1;
assert.ok(Number.isSafeInteger(repeats) && repeats > 0, 'Expected a positive repeat count');

/** Serve the existing production artifact under both a root and project URL. */
async function serve(request, response) {
  const { pathname } = new URL(request.url, 'http://localhost');
  const path = pathname.replace(/^\/(?:piece_out\/)?/, '');
  const relative = !path || path.endsWith('/') ? path + 'index.html' : path;
  const file = resolve(dist, relative);
  if (!file.startsWith(dist + sep) || !Object.hasOwn(mime, extname(file))) {
    response.writeHead(404).end();
    return;
  }
  try {
    const { size } = await stat(file);
    response.writeHead(200, { 'Content-Type': mime[extname(file)], 'Content-Length': size });
    createReadStream(file).on('error', () => response.destroy()).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
}

/** Open a fresh browser context with every non-app origin blocked. */
async function inWorkspace(browser, origin, mount, run, display = {}) {
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1360, height: 900 }, ...display });
  const external = [];
  const pageErrors = [];
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (new URL(url).origin === origin) return route.continue();
    external.push(url);
    return route.abort();
  });
  // Measure actual indexed draw calls so dense preview tests also catch accidental decimation.
  await context.addInitScript(() => {
    window.maxDrawnIndices = 0;
    const gl = WebGL2RenderingContext.prototype;
    const drawElements = gl.drawElements;
    gl.drawElements = function (mode, count, type, offset) {
      if (mode === this.TRIANGLES) window.maxDrawnIndices = Math.max(window.maxDrawnIndices, count);
      return drawElements.call(this, mode, count, type, offset);
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && /THREE.*shader|VALIDATE_STATUS/i.test(message.text())) pageErrors.push(message.text());
  });
  try {
    await page.goto(origin + mount + 'app/');
    await page.getByRole('heading', { name: 'Print prep' }).waitFor();
    await page.locator('canvas').waitFor();
    await run(page, context);
    assert.deepEqual(external, [], 'the built app attempted requests off-origin');
    assert.deepEqual(pageErrors, [], 'the app raised an unhandled error');
  } finally {
    await context.close();
  }
}

/** Read both user downloads, verify their names, and inspect the serialized geometry. */
async function downloadPieces(page, basename, inspection) {
  const pieces = [];
  for (const side of ['positive', 'negative']) {
    const pending = page.waitForEvent('download');
    await page.getByTestId(`download-${side}`).click();
    const download = await pending;
    assert.equal(download.suggestedFilename(), `${basename}-${side}.stl`);
    try {
      pieces.push(inspectStl(await readFile(await download.path()), inspection));
    } finally {
      await download.delete();
    }
  }
  return pieces;
}

/** Wait for the next expected state or report a worker error immediately. */
async function waitFor(page, expected) {
  const error = page.getByRole('alert').or(page.locator('.geometry-warning'));
  await expected.or(error).first().waitFor();
  assert.deepEqual(await error.allTextContents(), []);
}

/** Drag the upper corner of the 40 mm fixture's Z plane using the framed camera pose. */
async function resizeLocalPlane(page) {
  assert.equal(await page.locator('.cut-precision').getAttribute('open'), null);
  await openPanel(page, 'Rectangle dimensions and orientation');
  const canvas = await page.locator('canvas').boundingBox();
  const camera = new PerspectiveCamera(40, canvas.width / canvas.height);
  const size = 40 * Math.max(1, 0.9 / camera.aspect);
  camera.up.set(0, 0, 1);
  camera.position.set(size * 1.27, size * -1.82, size * 1.25);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  function project(x, y) {
    const point = new Vector3(x, y, 0).project(camera);
    return [canvas.x + (point.x + 1) * canvas.width / 2, canvas.y + (1 - point.y) * canvas.height / 2];
  }
  const width = page.getByRole('spinbutton', { name: 'Width X (mm)' });
  const before = Number(await width.inputValue());
  await page.mouse.move(...project(20.4, 20.4));
  await page.mouse.down();
  await page.mouse.move(...project(26, 22), { steps: 4 });
  await page.mouse.up();
  assert.ok(Number(await width.inputValue()) > before + 4);
}

/** Walk the normal and invalid-input paths of the shipped user interface. */
async function smoke(browser, origin) {
  await inWorkspace(browser, origin, '/', async (page) => {
    assert.equal(await page.getByLabel('Viewport detail').inputValue(), 'Full');
    const shortcuts = page.locator('.shortcut-menu');
    await shortcuts.getByText('Toggle part selection').waitFor();
    await shortcuts.locator('summary').click();
    await shortcuts.getByText('Toggle part selection').waitFor({ state: 'hidden' });
    await shortcuts.locator('summary').click();
    await page.getByRole('button', { name: 'Load sample' }).click();
    await waitFor(page, page.getByText('Closed mesh · ready to cut'));
    for (const title of ['Scene', 'Part inspector', 'Transform', 'Export parts']) {
      const panel = page.locator('summary.panel-title').filter({ hasText: title }).locator('..');
      assert.equal(await panel.getAttribute('open'), '', title + ' starts expanded');
    }
    assert.equal(await page.getByTestId('source-triangles').textContent(), '2,432');
    await page.keyboard.press('r');
    assert.equal(await page.getByRole('button', { name: 'Rotate', exact: true }).getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('g');
    await openPanel(page, 'Transform');
    const rotateX = page.getByRole('spinbutton', { name: 'X (°)', exact: true });
    await rotateX.fill('90');
    await rotateX.press('Enter');
    await page.getByRole('button', { name: 'Show export options' }).click();
    const pending = page.waitForEvent('download');
    await page.getByTestId('download-source').click();
    const exported = await pending;
    const mesh = inspectStl(await readFile(await exported.path()), { topology: true });
    assert.ok(Math.abs(mesh.max[1] - mesh.min[1] - 32.4) < 1e-4);
    assert.ok(Math.abs(mesh.max[2] - mesh.min[2] - 24) < 1e-4);
    assert.equal(mesh.triangles, 2432);
    await exported.delete();
    await page.getByRole('button', { name: 'Reset transform' }).click();

    const canvas = page.locator('canvas');
    const canvasBounds = await canvas.boundingBox();
    await canvas.click({ position: { x: canvasBounds.width / 2, y: canvasBounds.height / 2 }, modifiers: ['Shift'] });
    assert.equal(await page.getByRole('list', { name: 'Scene parts' }).getByRole('button').getAttribute('aria-pressed'), 'false');
    await canvas.click({ position: { x: canvasBounds.width / 2, y: canvasBounds.height / 2 } });
    await page.getByRole('button', { name: 'Cutter', exact: true }).click();
    await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
    await shortcuts.getByText('Free rotate plane').waitFor();
    assert.equal(await shortcuts.getByText('Toggle part selection').count(), 0);
    await page.getByRole('button', { name: 'Split model' }).click();
    await waitFor(page, page.getByTestId('download-positive'));
    const parts = page.getByRole('list', { name: 'Scene parts' });
    assert.equal(await parts.getByRole('listitem').count(), 2);
    await page.getByRole('button', { name: 'Add sample' }).click();
    await parts.getByRole('button', { name: 'sample-pawn.stl 2,432' }).waitFor();
    assert.equal(await parts.getByRole('listitem').count(), 3);
    await page.getByRole('button', { name: 'Delete selected' }).click();
    assert.equal(await parts.getByRole('listitem').count(), 2);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    assert.equal(await parts.getByRole('listitem').count(), 3);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    assert.equal(await parts.getByRole('listitem').count(), 2);
    await page.getByRole('button', { name: 'Reset scene' }).click();
    await page.getByText('Scene is empty').waitFor();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    assert.equal(await parts.getByRole('listitem').count(), 2);
    await parts.getByRole('button').first().click();
    await page.setViewportSize({ width: 320, height: 844 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth, null, { timeout: 5_000 });
    assert.ok(await page.getByRole('group', { name: 'Editor workspaces' }).evaluate((tabs) => {
      const controls = tabs.nextElementSibling.getBoundingClientRect();
      const palette = document.querySelector('.tool-palette').getBoundingClientRect();
      const canvas = document.querySelector('canvas').getBoundingClientRect();
      return tabs.getBoundingClientRect().bottom <= controls.top &&
        [...tabs.querySelectorAll('kbd, .support-tab-alert')].every((mark) => mark.getBoundingClientRect().width > 0) &&
        canvas.top >= controls.bottom && palette.top >= canvas.top;
    }), 'workspace labels and keycaps fit above the view controls at 320 px');
  });
  await inWorkspace(browser, origin, '/piece_out/', async (page) => {
    const file = page.getByLabel('Model file', { exact: true });
    const cube = makeFixture({ units: 25.4 });
    await file.setInputFiles({ name: 'cube.stl', mimeType: 'model/stl', buffer: cube });
    await waitFor(page, page.getByText('Closed mesh · ready to cut'));
    await page.locator('.import-options summary').click();
    await page.getByLabel('Import units').selectOption('inches');
    await page.getByRole('button', { name: 'Reopen current file with these units' }).click();
    await page.getByText('40 × 40 × 40 mm', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Cutter', exact: true }).click();
    await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
    await page.getByRole('button', { name: 'Local', exact: true }).click();
    await resizeLocalPlane(page);
    await page.getByRole('button', { name: 'Global', exact: true }).click();
    await page.getByRole('button', { name: 'X', exact: true }).click();
    const offset = page.getByRole('spinbutton', { name: 'Position (mm)' });
    await offset.fill('20');
    assert.ok(await page.getByRole('button', { name: 'Split model' }).isDisabled());
    await offset.fill('5');
    await page.getByRole('button', { name: 'Split model' }).click();
    await waitFor(page, page.getByTestId('download-positive'));

    const [positive, negative] = await downloadPieces(page, 'cube', { axis: 0, offset: 5 });
    assert.ok(Math.abs(positive.volume - 24_000) < 1e-5 && Math.abs(negative.volume - 40_000) < 1e-5);
    assert.equal(positive.min[0], 5);
    assert.equal(negative.max[0], 5);
    assert.ok(positive.capFacets && negative.capFacets);
    assert.equal(positive.degenerateFacets + negative.degenerateFacets, 0);

    await file.setInputFiles({ name: 'truncated.stl', mimeType: 'model/stl', buffer: cube.subarray(0, -1) });
    await page.getByRole('alert').getByText(/complete triangle table/).waitFor();
    // The full-cap acceptance is covered by the dense fixture. One extra byte must fail at the picker.
    await file.evaluate((input) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new ArrayBuffer(300_000_001)], 'oversized.stl'));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.getByRole('alert').getByText(/300 MB import limit/).waitFor();
    assert.ok(await page.getByTestId('download-positive').isVisible());
    const parts = page.getByRole('list', { name: 'Scene parts' });
    assert.equal(await parts.getByRole('listitem').count(), 2);
    await parts.getByRole('button', { name: /^cube-positive\.stl/ }).click();
    await page.getByRole('button', { name: 'Edit cutting plane' }).click();
    await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
    await page.getByRole('button', { name: 'Z', exact: true }).click();
    await page.getByRole('button', { name: 'Local', exact: true }).click();
    await openPanel(page, 'Rectangle dimensions and orientation');
    await page.getByRole('spinbutton', { name: 'Width X (mm)' }).fill('2');
    await page.getByRole('button', { name: 'Split model' }).click();
    await page.getByRole('alert').getByText(/part of a cut seam/).waitFor();
    assert.equal(await parts.getByRole('listitem').count(), 2);
    await page.getByRole('button', { name: 'Fit region to selection' }).click();
    await page.getByRole('button', { name: 'Split model' }).click();
    await parts.getByRole('button', { name: /^cube-positive-positive\.stl/ }).waitFor();
    assert.equal(await parts.getByRole('listitem').count(), 3);
    assert.equal(await parts.getByRole('button', { name: /^cube-negative\.stl/ }).count(), 1);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    assert.equal(await parts.getByRole('listitem').count(), 2);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    assert.equal(await parts.getByRole('listitem').count(), 3);
    await page.getByLabel('Import units').selectOption('millimeters');

    await file.setInputFiles({ name: 'open.stl', mimeType: 'model/stl', buffer: makeFixture({ omitLast: true }) });
    await page.getByText(/mesh must be closed/i).waitFor();
    await page.getByRole('button', { name: 'Show export options' }).click();
    const defects = page.getByRole('checkbox', { name: 'Include selected meshes with defects' });
    assert.equal(await page.getByTestId('download-source').count(), 0);
    await defects.check();
    const pendingDefective = page.waitForEvent('download');
    await page.getByTestId('download-source').click();
    const defective = await pendingDefective;
    assert.equal(defective.suggestedFilename(), 'open.stl');
    assert.equal(inspectStl(await readFile(await defective.path()), { topology: false }).triangles, 11);
    await defective.delete();
    await defects.uncheck();
    await page.getByLabel('Export format').selectOption('3mf');
    assert.ok(await page.getByRole('button', { name: 'Download 3MF' }).isDisabled());
    await page.getByLabel('Export format').selectOption('stl');
    await page.getByRole('button', { name: 'Edit cutting plane' }).click();
    await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
    assert.ok(await page.getByRole('button', { name: 'Local', exact: true }).isEnabled());
    await page.getByLabel('Cut preview colors').waitFor();
    assert.ok(await page.getByRole('button', { name: 'Cut open mesh' }).isEnabled());
    assert.equal(await page.getByTestId('download-positive').count(), 0);
    await page.getByRole('button', { name: 'Model', exact: true }).click();

    const small = makeFixture({ size: 1, omitLast: true });
    const previous = Buffer.from(small.subarray(84, 134));
    previous.copy(previous, 24, 12, 24);
    const damaged = Buffer.concat([small, previous]);
    damaged.writeUInt32LE(12, 80);
    await file.setInputFiles({ name: 'repair.stl', mimeType: 'model/stl', buffer: damaged });
    await page.getByText(/zero-area triangles must be repaired/i).waitFor();
    await page.getByRole('button', { name: 'Repair mesh' }).click();
    await page.getByText(/Removed 1 zero-area face/).waitFor();
    assert.ok(await page.getByRole('button', { name: 'Apply repair' }).isEnabled());
    await page.getByRole('button', { name: 'Apply repair' }).click();
    await waitFor(page, page.getByText('Closed mesh · ready to cut'));
    assert.ok(await page.getByRole('button', { name: 'Edit cutting plane' }).isEnabled());
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByText(/zero-area triangles must be repaired/i).waitFor();
  });
  console.log('PASS production smoke at / and /piece_out/ with off-origin requests blocked');
}

/** Exercise a dense file through the same inputs and downloads. */
async function benchmark(browser, origin, name, run, fixture = sizes[name]) {
  const { file, triangles, preset = 'Z', position = 1.25, verifyHistory = false } = fixture;
  const axis = { X: 0, Y: 1, Z: 2 }[preset];
  await inWorkspace(browser, origin, '/piece_out/', async (page) => {
    const expected = triangles.toLocaleString('en-US');
    console.log(`Running ${name} fixture, repetition ${run}…`);
    await page.getByLabel('Model file', { exact: true }).setInputFiles(file);
    await waitFor(page, page.getByText('Closed mesh · ready to cut'));
    assert.equal(await page.getByTestId('source-triangles').textContent(), expected);
    await page.waitForFunction((count) => window.maxDrawnIndices === count, triangles * 3);
    if (name === '3m') assert.ok(await page.getByText(/Large mesh/).isVisible());
    if (name === '2m' && run === 1) {
      const quality = page.getByRole('combobox', { name: 'Viewport detail' });
      await page.evaluate(() => { window.maxDrawnIndices = 0; });
      await quality.selectOption('Fast');
      await page.waitForFunction(() => window.maxDrawnIndices > 6 && window.maxDrawnIndices <= 72_000);
      await quality.selectOption('Full');
      await page.waitForFunction((count) => window.maxDrawnIndices === count, triangles * 3);
      await quality.selectOption('Auto');
    }
    const importTiming = await page.getByTestId('import-timing').textContent();
    await page.getByRole('button', { name: 'Edit cutting plane' }).click();
    await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
    await page.getByRole('button', { name: preset, exact: true }).click();

    const offset = page.getByRole('spinbutton', { name: 'Position (mm)' });
    const split = page.getByRole('button', { name: 'Split model' });
    await offset.fill(String(position));
    await page.locator('[data-cut-preview="global-live"]').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Preview pieces' }).count(), 0);
    assert.ok(await split.isDisabled());
    await waitFor(page, page.locator('[data-cut-preview="verified"]'));
    await split.click();
    await waitFor(page, page.getByTestId('download-positive'));

    const [positive, negative] = await downloadPieces(page, name, { axis, offset: position, topology: false });
    const source = inspectStl(await readFile(file), { topology: false });
    assert.ok(Math.abs(positive.min[axis] - position) < 1e-5 && Math.abs(negative.max[axis] - position) < 1e-5);
    // Even on a sphere, the extrema on other axes may all belong to one half.
    assert.deepEqual(positive.max.map((value, i) => Math.max(value, negative.max[i])), source.max);
    assert.deepEqual(negative.min.map((value, i) => Math.min(value, positive.min[i])), source.min);
    assert.ok(positive.capFacets > 0 && negative.capFacets > 0);
    assert.equal(positive.degenerateFacets + negative.degenerateFacets, 0);
    assert.ok(positive.volume > 0 && negative.volume > 0);
    const drift = Math.abs(positive.volume + negative.volume - source.volume);
    assert.ok(drift <= source.volume * 1e-4);
    const cutTiming = await page.getByTestId('cut-timing').textContent();
    if (verifyHistory) {
      const parts = page.getByRole('list', { name: 'Scene parts' });
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      assert.equal(await parts.getByRole('listitem').count(), 1);
      assert.equal(Number(await offset.inputValue()), position);
      await page.getByRole('button', { name: 'Redo', exact: true }).click();
      assert.equal(await parts.getByRole('listitem').count(), 2);
      assert.ok(await page.getByTestId('download-positive').isVisible());
    }
    if (name === '300-sphere') {
      await page.getByLabel('Export format', { exact: true }).selectOption('3mf');
      await page.getByText(/A 3MF export is limited to 5,000,000 triangles/).waitFor();
      const exportButton = page.getByRole('button', { name: 'Download 3MF' });
      assert.ok(await exportButton.isDisabled());
      await page.getByRole('list', { name: 'Scene parts' }).getByRole('button', { name: /^300-sphere-positive\.stl/ }).click();
      assert.ok(await exportButton.isEnabled());
    }
    console.log(`PASS ${name} run ${run} (${expected} triangles) · ${importTiming} · ${cutTiming} · ${positive.triangles} + ${negative.triangles} output triangles · ${drift.toExponential(2)} mm³ drift${verifyHistory ? ' · undo and redo verified' : ''}`);

    if (name === '2m' && run === 1) {
      await page.getByRole('list', { name: 'Scene parts' }).getByRole('button', { name: /^2m-positive\.stl/ }).click();
      await page.getByRole('button', { name: 'Edit cutting plane' }).click();
      await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
      await page.getByRole('button', { name: 'Local', exact: true }).click();
      await offset.fill('2.5');
      await page.locator('[data-cut-preview="scoped-live"]').waitFor();
      await page.getByRole('status').getByText('Splitting and capping full mesh…').waitFor();
      const progress = page.getByRole('progressbar', { name: 'Mesh job progress' });
      assert.ok(Number(await progress.getAttribute('value')) > 0);
      await page.getByRole('button', { name: 'Cancel job' }).click();
      assert.equal(await progress.count(), 0);
      const resumePreview = page.getByRole('button', { name: 'Resume cut preview' });
      await resumePreview.waitFor();
      await page.getByRole('button', { name: 'Show export options' }).click();
      await page.getByTestId('download-positive').waitFor();
      assert.match(await page.getByTestId('cut-timing').textContent(), /1\.25 mm/);
      await resumePreview.click();
      await split.click();
      await waitFor(page, page.getByTestId('cut-timing').filter({ hasText: /^Z = 2\.5 mm/ }));
      console.log('PASS canceled a dense cut, retained downloads, and cut again in a new worker');
    }
  });
}

/** Count every near-limit import, Full draw, cut, two geometry downloads, undo and redo in isolation. */
async function stressUploadLimit(browser, origin) {
  const failures = [];
  const planes = [['Z', 1.25], ['X', -2.125], ['Y', 2.125], ['X', 1.125], ['Z', 2.25]];
  const cases = Object.entries(largeCases);
  for (const [index, [name, sources]] of cases.entries()) {
    const file = `fixtures/${name}.stl`;
    const triangles = sources.reduce((sum, { divisions }) => sum + 12 * divisions ** 2, 0);
    const [preset, position] = planes[index];
    try {
      const { size } = await stat(file);
      assert.equal(size, 84 + 50 * triangles);
      assert.ok(size >= 298_000_000 && size <= 300_000_000);
      await benchmark(browser, origin, name, 1, { file, triangles, preset, position, verifyHistory: true });
    } catch (error) {
      failures.push(name);
      console.error(`FAIL ${name}: ${error.message}`);
    }
  }
  console.log(`Near-300-MB gate: ${cases.length - failures.length}/${cases.length} passed`);
  assert.deepEqual(failures, []);
}

/** Exercise imports against a cold Vite server, including the first worker startup. */
async function devImports(browser, origin) {
  await inWorkspace(browser, origin, '/', async (page) => {
    let navigations = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) navigations++;
    });
    await page.getByRole('button', { name: 'Load sample' }).click();
    await waitFor(page, page.getByText('Closed mesh · ready to cut', { exact: true }));
    assert.equal(await page.getByTestId('source-triangles').textContent(), '2,432');
    await page.getByRole('button', { name: 'Reset scene', exact: true }).click();
    // This flow opens binary and ASCII STL, reimports Core and Production 3MF, and checks model readiness.
    await milestoneWorkflow(page, downloadPieces);
    assert.equal(navigations, 0, 'imports must not reload the dev page');
  });
  console.log('PASS cold Vite server imports sample, binary and ASCII STL, and 3MF without reloading');
}

/** Start one loopback server for the requested browser checks. */
async function startServer() {
  if (dev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      optimizeDeps: { force: true },
      server: { host: '127.0.0.1', port: 0, watch: null },
    });
    try {
      await vite.listen();
      return { origin: new URL(vite.resolvedUrls.local[0]).origin, close: () => vite.close() };
    } catch (error) {
      await vite.close();
      throw error;
    }
  }

  await stat(resolve(dist, 'index.html'));
  const server = createServer((request, response) => void serve(request, response));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { origin: 'http://127.0.0.1:' + server.address().port, close: () => server.close() };
}

const { origin, close } = await startServer();
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (process.platform === 'linux' ? '/usr/bin/chromium' : undefined),
    args: ['--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  console.log(`Chromium ${browser.version()}`);
  if (dev) {
    await devImports(browser, origin);
    await inWorkspace(browser, origin, '/', prototypeWorkflow);
  } else if (stress) {
    await stressUploadLimit(browser, origin);
  } else if (site) {
    await publicSiteWorkflow(browser, origin);
  } else {
    await smoke(browser, origin);
    await inWorkspace(browser, origin, '/piece_out/', (page) => editorInteractions(page, downloadPieces));
    await inWorkspace(browser, origin, '/piece_out/', connectorWorkflow);
    await inWorkspace(browser, origin, '/piece_out/', contourShapeWorkflow);
    await inWorkspace(browser, origin, '/piece_out/', (page) => milestoneWorkflow(page, downloadPieces));
    await inWorkspace(browser, origin, '/piece_out/', prototypeWorkflow);
    await inWorkspace(browser, origin, '/piece_out/', organicSupportWorkflow);
    await inWorkspace(browser, origin, '/piece_out/', batchSupportWorkflow);
    await inWorkspace(browser, origin, '/', async (page) => {
      await page.getByRole('button', { name: 'Load sample' }).click();
      await page.getByText('Closed mesh · ready to cut').waitFor();
      assert.ok(await page.locator('.inspector-scroll').evaluate((dock) => dock.scrollHeight <= dock.clientHeight + 1),
        'the standard expanded Model panels fit at 1280 × 720');
      await page.getByRole('button', { name: 'Edit cutting plane' }).click();
      await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
      await page.getByRole('button', { name: 'Local', exact: true }).click();
      await page.getByLabel('Cut preview colors').getByText('Detached').waitFor();
      assert.ok(await page.locator('.cutter-panel').evaluate((panel) => {
        const position = panel.querySelector('#cut-position').getBoundingClientRect();
        const slider = panel.querySelector('[aria-label="Plane position"]').getBoundingClientRect();
        const preview = panel.querySelector('.cut-review').getBoundingClientRect();
        const dock = panel.closest('.inspector-scroll').getBoundingClientRect();
        return slider.right <= position.left && slider.top > position.top && slider.bottom < position.bottom &&
          position.bottom < preview.top && panel.getBoundingClientRect().bottom <= dock.bottom;
      }), 'Local cutter controls and preview share the dock at 1280 × 720');
      assert.ok(await page.evaluate(() => devicePixelRatio === 1.5 && document.documentElement.scrollHeight <= innerHeight &&
        document.querySelector('.inspector-action').getBoundingClientRect().bottom <= innerHeight));
      const shortcuts = page.locator('.shortcut-panel');
      assert.ok(await shortcuts.evaluate((panel) => {
        const viewport = document.querySelector('.viewport').getBoundingClientRect();
        const bounds = panel.getBoundingClientRect();
        return bounds.top >= viewport.top && bounds.left >= viewport.left &&
          panel.scrollHeight <= panel.clientHeight + 1 && getComputedStyle(panel).overflowY === 'visible';
      }), 'all Cutter shortcuts fit at 1280 × 720');
      await page.getByRole('button', { name: 'Show export options' }).click();
      await page.getByLabel('Export format').selectOption('3mf');
      assert.ok(await page.getByRole('button', { name: 'Download 3MF' }).evaluate((button) => {
        const bounds = button.getBoundingClientRect();
        const dock = button.closest('.inspector-scroll').getBoundingClientRect();
        return bounds.top >= dock.top && bounds.bottom <= dock.bottom;
      }), 'the 3MF download stays visible when the format adds grouping options');
      await page.setViewportSize({ width: 320, height: 640 });
      assert.ok(await shortcuts.evaluate((panel) => {
        const bounds = panel.getBoundingClientRect();
        const viewportBottom = document.querySelector('.viewport-bottom').getBoundingClientRect();
        return bounds.top >= viewportBottom.top && bounds.bottom <= viewportBottom.bottom &&
          bounds.left >= 0 && bounds.right <= innerWidth &&
          panel.scrollHeight <= panel.clientHeight + 1 && getComputedStyle(panel).overflowY === 'visible';
      }), 'the full shortcut panel flows below the canvas in narrow windows');
    }, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });

    if (dense) {
      await inWorkspace(browser, origin, '/piece_out/', denseSupport);
      await inWorkspace(browser, origin, '/piece_out/', denseRepair);
      await inWorkspace(browser, origin, '/piece_out/', denseThreeMf);
      for (const name of Object.keys(sizes)) {
        for (let run = 1; run <= repeats; run++) await benchmark(browser, origin, name, run);
      }
    }
  }
} finally {
  await browser?.close();
  await close();
}
