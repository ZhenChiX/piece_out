import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const mediaPattern = /^\/?site-media\/[A-Za-z0-9][A-Za-z0-9_.-]*\.(png|jpe?g|webp|avif)$/i;
const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' });
const icons = [
  '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5m-8 4.5v9"/>',
  '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="m8 8 12 12M8 16l12-12M13 11l-1 1"/>',
  '<path d="M3 21h18M12 21V11m0 5-6-5V6m6 8 6-5V4M3 6h6m6-2h6"/>',
];

function requireText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(label + ' is required.');
}

function requireList(value, label) {
  if (!Array.isArray(value) || !value.length) throw new Error(label + ' must contain at least one item.');
}

function requireHttps(value, label) {
  requireText(value, label);
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password) {
    throw new Error(label + ' needs an HTTPS link.');
  }
}

function requireDate(value) {
  const date = new Date(value + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('Each release needs a valid date in YYYY-MM-DD format.');
  }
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
  if (!mediaPattern.test(home.image)) throw new Error('Choose a PNG, JPEG, WebP, or AVIF from the site media folder.');
  const media = home.image.replace(/^\//, '');
  const file = statSync(resolve(root, 'public', media), { throwIfNoEntry: false });
  if (!file?.isFile() || file.size > 25 * 1024 ** 2) {
    throw new Error('The homepage image must exist in public/site-media and fit the host’s 25 MiB asset limit.');
  }
  requireList(home.workflow, 'Workflow');
  if (home.workflow.length !== icons.length) throw new Error('The homepage has three workflow steps.');
  for (const step of home.workflow) {
    requireText(step?.title, 'Workflow title');
    requireText(step?.description, 'Workflow description');
  }
  requireList(home.resources, 'Resource links');
  for (const link of home.resources) {
    requireText(link?.label, 'Resource label');
    requireHttps(link?.url, 'Resource URL');
  }
  requireList(faq?.items, 'FAQ');
  for (const item of faq.items) {
    requireText(item?.question, 'FAQ question');
    requireText(item?.answer, 'FAQ answer');
  }
  requireList(releases?.items, 'Release notes');
  for (const item of releases.items) {
    requireDate(item?.date);
    requireText(item.title, 'Release title');
    requireText(item.summary, 'Release summary');
    requireList(item.changes, 'Release changes');
    for (const change of item.changes) requireText(change, 'Release change');
  }
  return { home, media, faq: faq.items, releases: releases.items };
}

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, (char) => entities[char]);
}

/** Render crawlable static HTML with plain-text fields and checked link and image URLs. */
export function renderHome(template, { home, media, faq, releases }) {
  const e = escapeHtml;
  const fields = {
    headline: e(home.headline), description: e(home.description),
    heroImage: './' + media, imageAlt: e(home.imageAlt), imageCaption: e(home.imageCaption),
    workflow: home.workflow.map(({ title, description }, i) =>
      '<article class="workflow-card"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      icons[i] + '</svg><h3>' + e(title) + '</h3><p>' + e(description) + '</p></article>').join('\n'),
    resources: home.resources.map(({ label, url }) =>
      '<a class="text-link" href="' + e(url) + '">' + e(label) + ' <span class="link-arrow out" aria-hidden="true"></span></a>').join('\n'),
    faq: faq.map(({ question, answer }, i) =>
      '<details' + (i === 0 ? ' open' : '') + '><summary>' + e(question) + '</summary><p>' + e(answer) + '</p></details>').join('\n'),
    releases: [...releases].sort((a, b) => b.date.localeCompare(a.date)).map(({ date, title, summary, changes }) =>
      '<article><time datetime="' + date + '">' + dateFormat.format(new Date(date + 'T00:00:00Z')) + '</time><h3>' +
      e(title) + '</h3><p>' + e(summary) + '</p><ul>' + changes.map((change) => '<li>' + e(change) + '</li>').join('') + '</ul></article>').join('\n'),
  };
  return template.replace(/\{\{(\w+)\}\}/g, (token, key) => Object.hasOwn(fields, key) ? fields[key] : token);
}
