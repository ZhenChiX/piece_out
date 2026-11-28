import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';
import { preview } from 'vite';

const execFile = promisify(execFileCallback);
const homeFile = 'content/home.json';
const fixtureImage = 'public/site-media/rook-cutter.jpg';
const screenshotDirectory = process.env.SITE_SCREENSHOTS;

async function screenshot(page, name) {
  if (!screenshotDirectory) return;
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, name), fullPage: true, animations: 'disabled' });
}

/** Check the public route and follow its real link into the editor. */
async function checkSite(browser, url, home, takeScreenshots = false) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 990 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(url);
    await page.getByRole('heading', { name: home.headline, exact: true }).waitFor();
    const hero = page.getByRole('img', { name: home.imageAlt, exact: true });
    assert.ok(await hero.evaluate((image) => image.complete && image.naturalWidth > 0));
    const expectedImage = new URL(home.image.replace(/^\//, ''), url).href;
    assert.equal(await hero.evaluate((image) => image.currentSrc), expectedImage);
    const faq = page.locator('#faq details').last();
    await faq.locator('summary').click();
    assert.equal(await faq.getAttribute('open'), '');
    await faq.locator('summary').click();
    await page.evaluate(() => scrollTo(0, 0));

    if (takeScreenshots) await screenshot(page, 'homepage.png');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (takeScreenshots) await screenshot(page, 'homepage-mobile.png');
    await page.setViewportSize({ width: 1440, height: 990 });

    await page.getByRole('main').getByRole('link', { name: 'Open editor' }).click();
    assert.equal(page.url(), new URL('app/', url).href);
    await page.getByRole('heading', { name: 'Print prep' }).waitFor();
    await page.getByRole('button', { name: 'Load sample' }).click();
    await page.getByText('Closed mesh · ready to cut').waitFor();
    await page.getByRole('link', { name: 'PieceOut home' }).click();
    assert.equal(page.url(), url);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

/** Drive the real CMS UI, replacing only the browser's native folder chooser. */
async function editLocalContent(browser, origin, files, fixture) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 990 } });
  page.setDefaultTimeout(15_000);
  try {
    // A private browser folder gives the CMS writable files without touching the real checkout.
    await page.addInitScript(() => {
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory())
        .getDirectoryHandle('piece_out', { create: true });
    });
    await page.goto(origin + '/admin/');
    await page.evaluate(async (entries) => {
      const repo = await showDirectoryPicker();
      for (const [path, bytes] of Object.entries(entries)) {
        const segments = path.split('/');
        const filename = segments.pop();
        let directory = repo;
        for (const name of segments) directory = await directory.getDirectoryHandle(name, { create: true });
        const target = await directory.getFileHandle(filename, { create: true });
        const stream = await target.createWritable();
        await stream.write(Uint8Array.from(bytes));
        await stream.close();
      }
    }, Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, [...bytes]])));
    await page.getByRole('button', { name: 'Work with Local Repository' }).click();
    await page.getByRole('row', { name: /Homepage/ }).click();
    await page.getByRole('textbox', { name: 'Headline', exact: true }).fill(fixture.headline);
    const imageField = page.getByRole('group', { name: /Hero screenshot/ });
    await imageField.locator('input[type="file"]').first()
      .setInputFiles({ name: fixture.filename, mimeType: 'image/png', buffer: fixture.bytes });
    await imageField.getByText(fixture.filename, { exact: false }).first().waitFor();
    await screenshot(page, 'cms-home-edit.png');
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    const readDraft = async ({ headline, imageName }) => {
      const repo = await showDirectoryPicker();
      const content = await repo.getDirectoryHandle('content');
      const data = await (await content.getFileHandle('home.json')).getFile();
      const home = JSON.parse(await data.text());
      if (home.headline !== headline) return null;
      const pub = await repo.getDirectoryHandle('public');
      const media = await pub.getDirectoryHandle('site-media');
      try {
        const image = await (await media.getFileHandle(imageName)).getFile();
        return { home, image: [...new Uint8Array(await image.arrayBuffer())] };
      } catch (error) {
        if (error.name === 'NotFoundError') return null;
        throw error;
      }
    };
    const query = { headline: fixture.headline, imageName: fixture.filename };
    for (let attempt = 0; attempt < 50; attempt++) {
      const saved = await page.evaluate(readDraft, query);
      if (saved) return saved;
      await setTimeout(100);
    }
    assert.fail('The CMS did not write the headline and image. ' + await page.locator('body').innerText());
  } finally {
    await page.close();
  }
}

export async function publicSiteWorkflow(browser, origin) {
  const sourceFiles = [homeFile, 'content/faq.json', 'content/releases.json', fixtureImage];
  const files = Object.fromEntries(await Promise.all(sourceFiles.map(async (file) => [file, await readFile(file)])));
  const home = JSON.parse(files[homeFile]);
  await checkSite(browser, origin + '/', home, true);
  await checkSite(browser, origin + '/piece_out/', home);
  console.log('Public site, FAQ, image, and editor navigation passed at root and project paths.');

  files['.git/HEAD'] = Buffer.from('ref: refs/heads/main\n');
  const fixture = {
    headline: 'CMS preview for model prep', filename: 'cms-preview.png', bytes: await readFile('docs/samples/trial/02-local.png'),
  };
  const saved = await editLocalContent(browser, origin, files, fixture);
  assert.equal(saved.home.headline, fixture.headline);
  assert.equal(saved.home.image, '/site-media/' + fixture.filename);
  assert.deepEqual(Buffer.from(saved.image), fixture.bytes);

  // Build the saved draft with the actual site and editor in a disposable checkout.
  const draftRoot = await mkdtemp(join(tmpdir(), 'pieceout-site-'));
  let server;
  try {
    const input = ['index.html', 'vite.config.js', 'package.json', 'src', 'admin', 'app', 'public', 'content', 'scripts/site-content.mjs'];
    await Promise.all(input.map(async (file) => {
      const destination = join(draftRoot, file);
      await mkdir(dirname(destination), { recursive: true });
      await cp(file, destination, { recursive: true });
    }));
    await symlink(resolve('node_modules'), join(draftRoot, 'node_modules'), 'junction');
    await writeFile(join(draftRoot, homeFile), JSON.stringify(saved.home, null, 2) + '\n');
    await writeFile(join(draftRoot, 'public/site-media', fixture.filename), Buffer.from(saved.image));
    await execFile(process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'build'], {
      cwd: draftRoot, env: { ...process.env, CF_PAGES_BRANCH: 'cms/public_site/home' },
    });
    server = await preview({ configFile: false, root: draftRoot, preview: { host: '127.0.0.1', port: 0 } });
    const url = server.resolvedUrls.local[0];
    await checkSite(browser, url, saved.home);
    const page = await browser.newPage();
    try {
      await page.goto(new URL('admin/', url).href);
      await page.getByRole('status').filter({ hasText: 'This deployment previews a branch' }).waitFor();
      assert.equal(await page.getByRole('button', { name: /Sign [Ii]n/ }).count(), 0);
    } finally {
      await page.close();
    }
    assert.deepEqual(await readFile(homeFile), files[homeFile]);
    console.log('CMS headline and image save, draft build, read-only branch admin, and editor smoke passed.');
  } finally {
    await server?.close();
    await rm(draftRoot, { recursive: true, force: true });
  }
}
