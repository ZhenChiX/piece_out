import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { isHttpsLink, isReleaseDate, siteImagePath, workflowStepCount } from '../src/site/home.ts';

function requireText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(label + ' is required.');
}

function requireList(value, label) {
  if (!Array.isArray(value) || !value.length) throw new Error(label + ' must contain at least one item.');
}

/** Read the CMS fields at build time. Validation also runs for a local preview request. */
export function readSiteContent(root) {
  const read = (name) => {
    const file = 'content/' + name + '.json';
    try {
      return JSON.parse(readFileSync(resolve(root, file), 'utf8'));
    } catch (error) {
      throw new Error('Could not read ' + file + '. ' + error.message);
    }
  };
  const home = read('home');
  const faq = read('faq');
  const releases = read('releases');
  for (const field of ['headline', 'description', 'image', 'imageAlt', 'imageCaption']) {
    requireText(home?.[field], 'Homepage ' + field);
  }
  if (!siteImagePath.test(home.image)) throw new Error('Choose a PNG, JPEG, WebP, or AVIF from the site media folder.');
  const media = home.image.replace(/^\//, '');
  const file = statSync(resolve(root, 'public', media), { throwIfNoEntry: false });
  if (!file?.isFile() || file.size > 25 * 1024 ** 2) {
    throw new Error('The homepage image must exist in public/site-media and fit the host’s 25 MiB asset limit.');
  }
  requireList(home.workflow, 'Workflow');
  if (home.workflow.length !== workflowStepCount) throw new Error('The homepage has three workflow steps.');
  for (const step of home.workflow) {
    requireText(step?.title, 'Workflow title');
    requireText(step?.description, 'Workflow description');
  }
  requireList(home.resources, 'Resource links');
  for (const link of home.resources) {
    requireText(link?.label, 'Resource label');
    if (!isHttpsLink(link?.url)) throw new Error('Resource URL needs an HTTPS link.');
  }
  requireList(faq?.items, 'FAQ');
  for (const item of faq.items) {
    requireText(item?.question, 'FAQ question');
    requireText(item?.answer, 'FAQ answer');
  }
  requireList(releases?.items, 'Release notes');
  for (const item of releases.items) {
    if (!isReleaseDate(item?.date)) throw new Error('Each release needs a valid date in YYYY-MM-DD format.');
    requireText(item.title, 'Release title');
    requireText(item.summary, 'Release summary');
    requireList(item.changes, 'Release changes');
    for (const change of item.changes) requireText(change, 'Release change');
  }
  return { documents: { home, faq, releases }, heroImage: './' + media };
}
