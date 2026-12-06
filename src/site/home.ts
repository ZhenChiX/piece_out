type WorkflowStep = { title?: string; description?: string };
type Resource = { label?: string; url?: string };
type Question = { question?: string; answer?: string };
type Release = { date?: string; title?: string; summary?: string; changes?: string[] };

/** CMS fields may be temporarily empty while someone edits a draft. */
export type PublicDocuments = {
  home?: {
    headline?: string;
    description?: string;
    image?: string;
    imageAlt?: string;
    imageCaption?: string;
    workflow?: WorkflowStep[];
    resources?: Resource[];
  };
  faq?: { items?: Question[] };
  releases?: { items?: Release[] };
};

export const siteImagePath = /^\/?site-media\/[A-Za-z0-9][A-Za-z0-9_.-]*\.(png|jpe?g|webp|avif)$/i;
const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' });
const workflowIcons = [
  '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5m-8 4.5v9"/>',
  '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="m8 8 12 12M8 16l12-12M13 11l-1 1"/>',
  '<path d="M3 21h18M12 21V11m0 5-6-5V6m6 8 6-5V4M3 6h6m6-2h6"/>',
];

export const workflowStepCount = workflowIcons.length;

export function isHttpsLink(value: unknown): value is string {
  const url = typeof value === 'string' ? URL.parse(value) : null;
  return !!url && url.protocol === 'https:' && !url.username && !url.password;
}

export function isReleaseDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function escapeHtml(value: unknown) {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return typeof value === 'string' ? value.replace(/[&<>"']/g, (char) => entities[char]) : '';
}

function list<T>(value: T[] | undefined): T[] {
  return Array.isArray(value) ? value : [];
}

/** Fill the same HTML template for the public build and the CMS. The caller resolves the image URL. */
export function renderHome(template: string, { home, faq, releases }: PublicDocuments, heroImage: string) {
  const e = escapeHtml;
  const fields: Record<string, string> = {
    headline: e(home?.headline), description: e(home?.description),
    heroImage: e(heroImage), imageAlt: e(home?.imageAlt), imageCaption: e(home?.imageCaption),
    workflow: list(home?.workflow).slice(0, workflowStepCount).map((step, i) =>
      '<article class="workflow-card"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      workflowIcons[i] + '</svg><h3>' + e(step?.title) + '</h3><p>' + e(step?.description) + '</p></article>').join('\n'),
    resources: list(home?.resources).map((link) =>
      '<a class="text-link"' + (isHttpsLink(link?.url) ? ' href="' + e(link.url) + '"' : '') + '>' +
      e(link?.label) + ' <span class="link-arrow out" aria-hidden="true"></span></a>').join('\n'),
    faq: list(faq?.items).map((item, i) =>
      '<details' + (i === 0 ? ' open' : '') + '><summary>' + e(item?.question) + '</summary><p>' + e(item?.answer) + '</p></details>').join('\n'),
    releases: [...list(releases?.items)].sort((a, b) => e(b?.date).localeCompare(e(a?.date))).map((release) => {
      const date = release?.date;
      const time = isReleaseDate(date)
        ? '<time datetime="' + date + '">' + dateFormat.format(new Date(date + 'T00:00:00Z')) + '</time>' : '';
      return '<article>' + time + '<h3>' + e(release?.title) + '</h3><p>' + e(release?.summary) + '</p><ul>' +
        list(release?.changes).map((change) => '<li>' + e(change) + '</li>').join('') + '</ul></article>';
    }).join('\n'),
  };
  return template.replace(/\{\{(\w+)\}\}/g, (token, key) => Object.hasOwn(fields, key) ? fields[key] : token);
}
