import type { CmsConfig, Field } from '@sveltia/cms';
import { workflowStepCount } from './home';

declare const __CMS_PREVIEW__: boolean;

const text = (name: string, label: string): Field => ({ name, label, widget: 'text' });
const string = (name: string, label: string): Field => ({ name, label, widget: 'string' });
const siteCollection = 'public_site';

/** Public content is stored in three independent files so drafts can be reviewed separately. */
function editorConfig(site: URL, authOrigin: string): CmsConfig {
  return {
    load_config_file: false,
    backend: {
      name: 'github',
      repo: 'ZhenChiX/piece_out',
      branch: 'main',
      auth_methods: authOrigin ? ['oauth'] : ['token'],
      ...(authOrigin ? { base_url: authOrigin, site_domain: window.location.hostname } : {}),
    },
    publish_mode: 'editorial_workflow',
    site_url: site.href,
    display_url: site.href,
    logo: { src: new URL('pieceout-mark.svg', site).href },
    media_folder: 'public/site-media',
    public_folder: '/site-media',
    media_libraries: { all: { max_file_size: 25 * 1024 ** 2, slugify_filename: true } },
    collections: [{
      name: siteCollection,
      label: 'Public site',
      editor: { preview: true },
      files: [
        { name: 'home', label: 'Homepage', file: 'content/home.json', format: 'json', fields: [
          string('headline', 'Headline'), text('description', 'Introduction'),
          { name: 'image', label: 'Hero screenshot', widget: 'image', choose_url: false, accept: '.png,.jpg,.jpeg,.webp,.avif',
            hint: 'Choose a PNG, JPEG, WebP, or AVIF under 25 MiB. Use a filename such as cutter-workflow.jpg.' },
          string('imageAlt', 'Screenshot alt text'), string('imageCaption', 'Screenshot caption'),
          { name: 'workflow', label: 'Workflow steps', widget: 'list', min: workflowStepCount, max: workflowStepCount, summary: '{{fields.title}}',
            fields: [string('title', 'Title'), text('description', 'Description')] },
          { name: 'resources', label: 'Resource links', widget: 'list', min: 1, summary: '{{fields.label}}',
            fields: [string('label', 'Label'), { ...string('url', 'HTTPS URL'), pattern: ['^https://', 'Start the link with https://.'] }] },
        ] },
        { name: 'faq', label: 'FAQ', file: 'content/faq.json', format: 'json', fields: [
          { name: 'items', label: 'Questions', widget: 'list', min: 1, summary: '{{fields.question}}',
            fields: [string('question', 'Question'), text('answer', 'Answer')] },
        ] },
        { name: 'releases', label: 'Release notes', file: 'content/releases.json', format: 'json', fields: [
          { name: 'items', label: 'Releases', widget: 'list', min: 1, summary: '{{fields.title}}', fields: [
            { name: 'date', label: 'Date', widget: 'datetime', date_format: 'YYYY-MM-DD', time_format: false, format: 'YYYY-MM-DD' },
            string('title', 'Title'), text('summary', 'Summary'),
            { name: 'changes', label: 'Changes', widget: 'list', min: 1, field: string('change', 'Change') },
          ] },
        ] },
      ],
    }],
  };
}

async function openAdmin() {
  const status = document.getElementById('admin-status')!;
  if (__CMS_PREVIEW__) {
    status.textContent = 'Use the published site’s content editor for GitHub drafts. This deployment previews a branch.';
    return;
  }
  try {
    // The CMS is only downloaded on this route. Public and editor entries stay independent.
    const [{ default: CMS }, { registerSitePreviews }] = await Promise.all([
      import('@sveltia/cms'), import('./admin-preview'),
    ]);
    const site = new URL('../', window.location.href);
    registerSitePreviews(site, siteCollection);
    await CMS.init({ config: editorConfig(site, import.meta.env.VITE_CMS_AUTH_ORIGIN?.trim() ?? '') });
    document.getElementById('admin-entry')?.remove();
  } catch (error) {
    console.error(error);
    status.textContent = 'The content editor could not open. Reload this page or follow the setup guide.';
  }
}

void openAdmin();
