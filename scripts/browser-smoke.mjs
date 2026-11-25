import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { makeFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';

const dist = resolve('dist');
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
};
const sizes = {
  '2m': { file: 'fixtures/2m.stl', triangles: 1_997_568 },
  '3m': { file: 'fixtures/3m.stl', triangles: 3_000_000 },
};
const args = process.argv.slice(2);
const dense = args.includes('--dense');
const repeatsArgument = args.find((arg) => arg.startsWith('--repeats='));
const repeats = repeatsArgument ? Number(repeatsArgument.split('=')[1]) : 1;
assert.ok(Number.isSafeInteger(repeats) && repeats > 0, 'Expected a positive repeat count');

/** Serve the existing production artifact under both a root and project URL. */
async function serve(request, response) {
  const { pathname } = new URL(request.url, 'http://localhost');
  const relative = pathname.replace(/^\/(?:piece_out\/)?/, '') || 'index.html';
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
async function inWorkspace(browser, origin, mount, run) {
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1360, height: 900 } });
  const external = [];
  const pageErrors = [];
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (new URL(url).origin === origin) return route.continue();
    external.push(url);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  try {
    await page.goto(origin + mount);
    await page.getByRole('heading', { name: 'Plane cut' }).waitFor();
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

/** Walk the normal and invalid-input paths of the shipped user interface. */
async function smoke(browser, origin) {
  await inWorkspace(browser, origin, '/', async (page) => {
    await page.getByRole('button', { name: 'Load sample' }).click();
    await waitFor(page, page.getByText('Closed mesh · ready to cut'));
    await page.getByRole('button', { name: 'Split model' }).click();
    await waitFor(page, page.getByTestId('download-positive'));
    assert.equal(await page.getByTestId('source-triangles').textContent(), '2,432');
  });
  await inWorkspace(browser, origin, '/piece_out/', async (page) => {
    const file = page.getByLabel('Binary STL file', { exact: true });
    const cube = makeFixture({ units: 25.4 });
    await file.setInputFiles({ name: 'cube.stl', mimeType: 'model/stl', buffer: cube });
    await waitFor(page, page.getByText('Closed mesh · ready to cut'));
    await page.getByLabel('STL units').selectOption('inches');
    await page.getByRole('button', { name: 'Reopen current file with these units' }).click();
    await page.getByText('40 × 40 × 40 mm', { exact: true }).waitFor();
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
    assert.ok(await page.getByTestId('download-positive').isVisible());
    assert.ok(await page.getByText('cube.stl', { exact: true }).isVisible());

    await file.setInputFiles({ name: 'open.stl', mimeType: 'model/stl', buffer: makeFixture({ omitLast: true }) });
    await page.getByText(/mesh must be closed/i).waitFor();
    assert.ok(await page.getByRole('button', { name: 'Split model' }).isDisabled());
    assert.equal(await page.getByTestId('download-positive').count(), 0);
  });
  console.log('PASS production smoke at / and /piece_out/ with off-origin requests blocked');
}

/** Exercise a dense file through the same inputs and downloads. */
async function benchmark(browser, origin, name, run) {
  const { file, triangles } = sizes[name];
  await inWorkspace(browser, origin, '/piece_out/', async (page) => {
    const expected = triangles.toLocaleString('en-US');
    console.log(`Running ${name} fixture, repetition ${run}…`);
    await page.getByLabel('Binary STL file', { exact: true }).setInputFiles(file);
    await waitFor(page, page.getByText('Closed mesh · ready to cut'));
    assert.equal(await page.getByTestId('source-triangles').textContent(), expected);
    const importTiming = await page.getByTestId('import-timing').textContent();

    const offset = page.getByRole('spinbutton', { name: 'Position (mm)' });
    const split = page.getByRole('button', { name: 'Split model' });
    await offset.fill('1.25');
    await split.click();
    await waitFor(page, page.getByTestId('download-positive'));

    const [positive, negative] = await downloadPieces(page, name, { axis: 2, offset: 1.25, topology: false });
    const source = inspectStl(await readFile(file), { topology: false });
    assert.ok(Math.abs(positive.min[2] - 1.25) < 1e-5 && Math.abs(negative.max[2] - 1.25) < 1e-5);
    // Even on a sphere, the extrema on other axes may all belong to one half.
    assert.deepEqual(positive.max.map((value, i) => Math.max(value, negative.max[i])), source.max);
    assert.deepEqual(negative.min.map((value, i) => Math.min(value, positive.min[i])), source.min);
    assert.ok(positive.capFacets > 0 && negative.capFacets > 0);
    assert.equal(positive.degenerateFacets + negative.degenerateFacets, 0);
    assert.ok(positive.volume > 0 && negative.volume > 0);
    const drift = Math.abs(positive.volume + negative.volume - source.volume);
    assert.ok(drift <= source.volume * 1e-4);
    console.log(`PASS ${name} run ${run} (${expected} triangles) · ${importTiming} · ${await page.getByTestId('cut-timing').textContent()} · ${positive.triangles} + ${negative.triangles} output triangles · ${drift.toExponential(2)} mm³ drift`);

    if (name === '2m' && run === 1) {
      await offset.fill('2.5');
      await split.click();
      await page.getByRole('status').getByText('Splitting and capping full mesh…').waitFor();
      await page.getByRole('button', { name: 'Cancel job' }).click();
      await page.getByText(/job canceled/i).waitFor();
      assert.ok(await page.getByTestId('download-positive').isVisible());
      assert.match(await page.getByTestId('cut-timing').textContent(), /1\.25 mm/);
      await split.click();
      await waitFor(page, page.getByTestId('cut-timing').filter({ hasText: /^Z = 2\.5 mm/ }));
      console.log('PASS canceled a dense cut, retained downloads, and cut again in a new worker');
    }
  });
}

await stat(resolve(dist, 'index.html'));
const server = createServer((request, response) => void serve(request, response));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (process.platform === 'linux' ? '/usr/bin/chromium' : undefined),
    args: ['--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  console.log(`Chromium ${browser.version()}`);
  await smoke(browser, origin);
  if (dense) {
    for (const name of Object.keys(sizes)) {
      for (let run = 1; run <= repeats; run++) await benchmark(browser, origin, name, run);
    }
  }
} finally {
  await browser?.close();
  server.close();
}
