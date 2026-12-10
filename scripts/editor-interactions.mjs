import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Euler, MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { makeFixture } from './fixture.mjs';
import { inspectStl } from './stl-evidence.mjs';

/** Exercise real mouse gestures at normalized canvas positions, including cancellation with capture held. */
async function drag(page, from, to, cancel = false) {
  const rect = await page.locator('canvas').boundingBox();
  const screen = ([u, v]) => [rect.x + u * rect.width, rect.y + v * rect.height];
  await page.mouse.move(...screen(from));
  await page.mouse.down();
  await page.mouse.move(...screen(to), { steps: 6 });
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up();
}

/** Read the displayed Euler angles independently with Three's XYZ convention. */
async function readPlane(page) {
  await openPanel(page, 'Plane precision');
  const degrees = await page.getByRole('group', { name: 'Orientation from preset' })
    .getByRole('spinbutton').evaluateAll((nodes) => nodes.map((node) => Number(node.value)));
  const n = new Vector3(0, 0, 1).applyEuler(new Euler(...degrees.map(MathUtils.degToRad), 'XYZ'));
  return { normal: n.toArray(), offset: Number(await page.getByLabel('Position (mm)', { exact: true }).inputValue()) };
}

/** Reveal an inspector panel without closing it when it already starts expanded. */
export async function openPanel(page, title) {
  const summary = page.locator('summary:is(.panel-title, .section-summary)').filter({ hasText: title });
  if (await summary.locator('..').getAttribute('open') === null) await summary.click();
}

/** Project a visible mesh point from the editor's framed isometric view. */
export function projectFramed(point, canvas, center, size) {
  const camera = new PerspectiveCamera(40, canvas.width / canvas.height);
  camera.up.set(0, 0, 1);
  const target = new Vector3(...center);
  const distance = size * Math.max(1, 0.9 / camera.aspect);
  camera.position.copy(target).addScaledVector(new Vector3(1.27, -1.82, 1.25), distance);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const { x, y } = new Vector3(...point).project(camera);
  return [canvas.x + (x + 1) * canvas.width / 2, canvas.y + (1 - y) * canvas.height / 2];
}

/** The inspector scrolls independently while both the canvas and the commit button stay in view. */
export async function desktopLayout(page) {
  const sizes = [[1280, 720], [1536, 864], [1920, 1080], [2560, 1440], [3840, 2160]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const fits = await page.evaluate(() => {
      const editor = document.querySelector('.inspector-scroll');
      const canvas = document.querySelector('canvas'), action = document.querySelector('.inspector-action button');
      const before = canvas.getBoundingClientRect();
      editor.scrollTop = editor.scrollHeight;
      const after = canvas.getBoundingClientRect(), button = action.getBoundingClientRect();
      return document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight &&
        after.top === before.top && after.bottom <= innerHeight && button.bottom <= innerHeight && button.top >= 0;
    });
    assert.ok(fits, 'Desktop viewport bounds at ' + width + ' × ' + height);
  }
  await page.setViewportSize({ width: 1360, height: 900 });
  const grip = page.getByRole('separator', { name: 'Inspector width' });
  const dock = page.getByRole('complementary', { name: 'Mesh tools' });
  const before = await dock.boundingBox();
  await grip.focus();
  await grip.press('ArrowLeft');
  assert.ok((await dock.boundingBox()).width > before.width + 10);
  const g = await grip.boundingBox();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x - 30, g.y + g.height / 2);
  await page.mouse.up();
  assert.ok((await dock.boundingBox()).width > before.width + 35);
}

/** Pick visible points on opposite sides of the tilted seam with Shift held over the actual mesh. */
async function toggleCutPieces(page, plane, row) {
  const canvas = await page.locator('canvas').boundingBox();
  const camera = new PerspectiveCamera(40, canvas.width / canvas.height);
  const center = new Vector3(5, 0, 0);
  const distance = 40 * Math.max(1, 0.9 / camera.aspect);
  camera.up.set(0, 0, 1);
  camera.position.copy(center).addScaledVector(new Vector3(1.27, -1.82, 1.25), distance);
  camera.lookAt(center);
  camera.updateMatrixWorld();
  const normal = new Vector3(...plane.normal);
  const points = [];
  for (const x of [-14, 0, 14]) for (const z of [-14, 0, 14]) {
    points.push(center.clone().add(new Vector3(x, -20, z)));
    points.push(center.clone().add(new Vector3(x, z, 20)));
  }
  points.sort((a, b) => a.dot(normal) - b.dot(normal));
  assert.ok(points[0].dot(normal) < plane.offset && points.at(-1).dot(normal) > plane.offset);
  const click = async (point) => {
    const pixel = point.clone().project(camera);
    await page.locator('canvas').click({ position: { x: (pixel.x + 1) * canvas.width / 2, y: (1 - pixel.y) * canvas.height / 2 },
      modifiers: ['Shift'] });
  };
  await click(points.at(-1));
  assert.equal(await row.filter({ hasText: 'Housing-positive.stl' }).getAttribute('aria-pressed'), 'false');
  assert.equal(await row.filter({ hasText: 'Housing-negative.stl' }).getAttribute('aria-pressed'), 'true');
  await click(points.at(-1));
  await click(points[0]);
  assert.equal(await row.filter({ hasText: 'Housing-negative.stl' }).getAttribute('aria-pressed'), 'false');
  await click(points[0]);
}

/** Check focus, undo boundaries, actual exported bytes, and a second tilted cut on one output. */
export async function editorInteractions(page, downloadPieces) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const row = page.getByRole('list', { name: 'Scene parts' }).getByRole('button');
  const group = (name) => page.getByRole('group', { name, exact: true });
  const numbers = (name) => group(name).getByRole('spinbutton').evaluateAll((nodes) => nodes.map((node) => Number(node.value)));
  const cube = makeFixture();
  await page.getByLabel('Model file').setInputFiles({ name: 'original.stl', mimeType: 'model/stl', buffer: cube });
  await page.getByText('Closed mesh · ready to cut').waitFor();

  const workspaces = group('Editor workspaces');
  for (const [name, key] of [['Model', 'M'], ['Cutter', 'C'], ['Support', 'T']]) {
    const tab = workspaces.getByRole('button', { name, exact: true });
    assert.equal(await tab.getAttribute('aria-keyshortcuts'), key);
    assert.ok(await tab.getByText(key, { exact: true }).isVisible());
  }
  await button('Model').click();
  await page.mouse.move(1, 1);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('c');
  assert.equal(await button('Cutter').getAttribute('aria-pressed'), 'true');
  assert.equal(await button('Support').getAttribute('aria-pressed'), 'false');
  assert.ok(await button('Support').evaluate((tab) => tab.matches(':focus-visible') &&
    getComputedStyle(tab).outlineStyle === 'none' &&
    getComputedStyle(tab.querySelector('.mode-label')).textDecorationLine === 'underline'),
    'keyboard focus uses the label underline');
  await page.keyboard.press('t');
  assert.equal(await button('Support').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('m');
  assert.equal(await button('Model').getAttribute('aria-pressed'), 'true');

  await page.getByLabel('Part name').fill('Housing');
  await page.getByLabel('Part name').press('Enter');
  await page.getByText('Source file · original.stl').waitFor();
  await page.getByLabel('Viewport detail').selectOption('Fast');
  await button('Show export options').click();
  const pending = page.waitForEvent('download');
  await page.getByTestId('download-source').click();
  const file = await pending;
  assert.equal(file.suggestedFilename(), 'Housing.stl');
  assert.deepEqual(await readFile(await file.path()), cube);
  await file.delete();

  await button('Clear selection').click();
  await drag(page, [0.48, 0.48], [0.54, 0.55]);
  assert.equal(await row.getAttribute('aria-pressed'), 'false');
  await row.click();
  await openPanel(page, 'Transform');
  await button('Frame selection').click();
  await button('Move').click();
  await drag(page, [0.40, 0.55], [0.46, 0.50]);
  const moved = await numbers('Position offset');
  assert.ok(moved.some((v) => Math.abs(v) > 1), 'Dragging the selected mesh moved its pivot');
  assert.equal(await button('Undo').getAttribute('title'), 'Undo move parts');
  await button('Undo').click();
  assert.deepEqual(await numbers('Position offset'), [0, 0, 0]);
  await button('Redo').click();
  assert.deepEqual(await numbers('Position offset'), moved);
  await button('Reset transform').click();
  await button('Rotate').click();
  await drag(page, [0.4, 0.57], [0.49, 0.63], true);
  assert.deepEqual(await numbers('Rotation'), [0, 0, 0]);
  assert.equal(await button('Undo').getAttribute('title'), 'Undo reset transform');
  await drag(page, [0.4, 0.57], [0.49, 0.63]);
  assert.ok((await numbers('Rotation')).some((v) => Math.abs(v) > 5));
  await button('Reset transform').click();
  const offsetX = group('Position offset').getByLabel('X (mm)', { exact: true });
  await offsetX.fill('5');
  await offsetX.press('Enter');
  await button('Frame selection').click();
  await button('Cutter').click();
  await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
  await desktopLayout(page);
  await button('Frame selection').click();

  // A real Z arrow drag on the centered, framed cube must change only the plane's signed offset.
  const canvas = await page.locator('canvas').boundingBox();
  const start = Number(await page.getByLabel('Position (mm)', { exact: true }).inputValue());
  const midX = canvas.x + canvas.width / 2, midY = canvas.y + canvas.height / 2;
  await page.mouse.move(midX, midY - canvas.height * 0.07);
  await page.mouse.down();
  await page.mouse.move(midX, midY - canvas.height * 0.11, { steps: 5 });
  await page.locator('[data-cut-preview="global-live"]').waitFor();
  assert.ok(await button('Split model').isDisabled());
  assert.equal(await page.getByLabel('Cut preview colors').count(), 0);
  await page.mouse.up();
  assert.ok(Number(await page.getByLabel('Position (mm)', { exact: true }).inputValue()) > start + 1);
  const movedPlane = await readPlane(page);
  assert.deepEqual(movedPlane.normal, [0, 0, 1]);
  await button('Local').click();
  assert.deepEqual(await readPlane(page), movedPlane);
  assert.ok(await button('Split model').isDisabled());
  assert.ok(await button('Size').isDisabled());
  await button('Global').click();

  await page.keyboard.down('Shift');
  try { await drag(page, [0.78, 0.33], [0.83, 0.4]); }
  finally { await page.keyboard.up('Shift'); }
  const rotated = await readPlane(page);
  assert.ok(Math.abs(rotated.normal[2]) < 0.99, 'Free drag tilted the normal away from the axis preset');
  await button('Move').click();
  await drag(page, [0.8, 0.3], [0.78, 0.34]);
  const shifted = await readPlane(page);
  assert.ok(Math.abs(rotated.offset - shifted.offset) > 0.1);
  assert.deepEqual(shifted.normal, rotated.normal);
  await page.getByLabel('Show plane').uncheck();
  await page.getByLabel('Show plane').check();
  assert.deepEqual(await readPlane(page), shifted);
  assert.equal(await button('Undo').getAttribute('title'), 'Undo move part');
  await button('Split model').click();
  await page.getByTestId('download-positive').waitFor();
  assert.equal(await row.count(), 2);
  const [positive, negative] = await downloadPieces(page, 'Housing', shifted);
  assert.ok(positive.minDistance > -1e-5 && negative.maxDistance < 1e-5 && positive.capFacets && negative.capFacets);
  assert.ok(Math.abs(positive.volume + negative.volume - 64_000) < 0.02);
  assert.equal(Math.min(positive.min[0], negative.min[0]), -15);
  assert.equal(Math.max(positive.max[0], negative.max[0]), 25);
  assert.equal(await button('Undo').getAttribute('title'), 'Undo global cut');

  await toggleCutPieces(page, shifted, row);
  await openPanel(page, 'Transform');
  const groupX = group('Move group by').getByLabel('X (mm)', { exact: true });
  await groupX.fill('4');
  await groupX.press('Enter');
  const translated = await downloadPieces(page, 'Housing', { ...shifted, offset: shifted.offset + 4 * shifted.normal[0] });
  assert.ok(Math.abs(translated[0].min[0] - positive.min[0] - 4) < 1e-5);
  assert.ok(Math.abs(translated[1].max[0] - negative.max[0] - 4) < 1e-5);
  await button('Undo').click();
  await row.first().click();
  await button('Solo selection').click();
  await page.getByText('Solo · 1 of 2 parts').waitFor();
  await button('Frame selection').click();
  await button('Cutter').click();
  await page.getByRole('button', { name: 'Place plane manually', exact: true }).click();
  await button('Z').click();
  await button('Rotate').click();
  await drag(page, [0.78, 0.32], [0.70, 0.39]);
  const recut = await readPlane(page);
  await button('Split model').click();
  await row.filter({ hasText: 'Housing-positive-positive.stl' }).waitFor();
  assert.equal(await row.count(), 3);
  const pieces = await downloadPieces(page, 'Housing-positive', recut);
  assert.ok(pieces.every((piece) => piece.capFacets > 0 && piece.degenerateFacets === 0));
  assert.ok(Math.abs(pieces[0].volume + pieces[1].volume - positive.volume) < 0.02);
  assert.ok(pieces[0].minDistance > -1e-5 && pieces[1].maxDistance < 1e-5);
  await button('Undo').click();
  assert.equal(await row.count(), 2);
  assert.deepEqual(await readPlane(page), recut);
  assert.equal(await button('Cutter').getAttribute('aria-pressed'), 'true');
  console.log('PASS camera/model/cutter focus, mouse poses, solo, group move, tilted STL exports and desktop layouts');
}
