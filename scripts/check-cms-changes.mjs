import { readFileSync } from 'node:fs';

const contentFiles = new Set(['content/home.json', 'content/faq.json', 'content/releases.json']);
const siteImage = /^public\/site-media\/[A-Za-z0-9][A-Za-z0-9_.-]*\.(png|jpe?g|webp|avif)$/i;

// The PR diff uses NUL separators so filenames cannot be split or hidden by quoting.
const paths = readFileSync(0, 'utf8').split('\0').filter(Boolean);
const blocked = paths.filter((path) => !contentFiles.has(path) && !siteImage.test(path));
if (blocked.length) {
  console.error('CMS pull requests can change the public content files and site images. Unexpected paths:', blocked);
  process.exitCode = 1;
}
