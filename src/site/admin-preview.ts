import CMS, { React } from '@sveltia/cms';
import type { CustomPreviewTemplateProps, GetAsset } from '@sveltia/cms';
import type { SyntheticEvent } from 'react';
import template from '../../index.html?raw';
import publicStyles from './public.css?inline';
import previewStyles from './admin-preview.css?inline';
import { renderHome, siteImagePath } from './home';
import type { PublicDocuments } from './home';

const { createElement: h, useEffect, useLayoutEffect, useRef, useState } = React;
const widths = { Desktop: 1280, Mobile: 390 } as const;
const documents = ['home', 'faq', 'releases'] as const;
type DocumentName = typeof documents[number];
type PreviewProps = CustomPreviewTemplateProps & { file: DocumentName; site: URL; collection: string };

const previewTemplate = template
  .replace('<head>', `<head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' blob:; style-src 'unsafe-inline'; form-action 'none'" />`)
  .replace('<link rel="stylesheet" href="/src/site/public.css" />',
    `<style>${publicStyles}\n.editor-preview img[src=""] { visibility: hidden; }</style>`);

/** Sveltia supplies blob URLs for both uploads in progress and files fetched from the repo. */
function imageSource(image: string | undefined, getAsset: GetAsset, site: URL) {
  if (!image) return '';
  const assetUrl = getAsset(image)?.url;
  if (assetUrl?.startsWith('blob:') && URL.parse(assetUrl)?.origin === site.origin) return assetUrl;
  return siteImagePath.test(image) ? new URL(image.replace(/^\//, ''), site).href : '';
}

/** Fit the page to the CMS pane while giving its own media queries an actual device width. */
function PagePreview({ entry, getAsset, getCollection, file, site, collection }: PreviewProps) {
  const [saved, setSaved] = useState<PublicDocuments | null>();
  const [device, setDevice] = useState<keyof typeof widths>('Desktop');
  const [size, setSize] = useState({ width: 0, height: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const scrollTop = useRef<number | undefined>(undefined);

  useEffect(() => {
    let active = true;
    getCollection(collection).then((entries) => {
      if (!active) return;
      if (!Array.isArray(entries)) {
        setSaved(null);
        return;
      }
      const content: PublicDocuments = {};
      for (const item of entries) {
        const slug = item.get('slug');
        if (documents.some((name) => name === slug)) {
          Object.assign(content, { [slug]: item.get('data')?.toJS() });
        }
      }
      setSaved(content);
    }).catch(() => {
      if (active) setSaved(null);
    });
    return () => { active = false; };
  }, [collection, getCollection]);

  useLayoutEffect(() => {
    const element = stage.current!;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);

  const width = widths[device];
  const scale = Math.min(size.width / width, 1);
  const content = { ...saved, [file]: entry.get('data')?.toJS() };
  const image = imageSource(content.home?.image, getAsset, site);
  // Leave navigation to the built-site preview. The draft frame can scroll and open FAQ items.
  const html = renderHome(previewTemplate, content, image).replace(/(<a\b[^>]*?)\s+href="[^"]*"/g, '$1');

  function restoreScroll(event: SyntheticEvent<HTMLIFrameElement>) {
    const view = event.currentTarget.contentWindow;
    if (!view) return;
    if (scrollTop.current !== undefined) view.scrollTo(0, scrollTop.current);
    else if (file !== 'home') view.document.getElementById(file)?.scrollIntoView();
    scrollTop.current = view.scrollY;
    view.addEventListener('scroll', () => { scrollTop.current = view.scrollY; }, { passive: true });
  }

  return h('div', { className: 'preview-layout' },
    h('div', { className: 'preview-toolbar' },
      h('span', { className: 'preview-width' }, `${width} px`),
      h('div', { className: 'preview-sizes', role: 'group', 'aria-label': 'Preview viewport' },
        (Object.keys(widths) as (keyof typeof widths)[]).map((name) =>
          h('button', { key: name, type: 'button', 'aria-pressed': device === name, onClick: () => setDevice(name) }, name)),
      ),
    ),
    h('div', { className: 'preview-stage', ref: stage },
      saved && scale > 0 && size.height > 0
        ? h('div', { className: 'preview-viewport', style: { width: width * scale } },
          h('iframe', {
            title: 'PieceOut homepage preview', srcDoc: html, sandbox: 'allow-same-origin', onLoad: restoreScroll,
            style: { width, height: Math.ceil(size.height / scale), transform: `scale(${scale})` },
          }),
        )
        : h('p', { className: 'preview-status', role: 'status' },
          saved === null ? 'The site preview could not load. Reopen this entry to try again.' : 'Loading site preview…'),
    ),
  );
}

export function registerSitePreviews(site: URL, collection: string) {
  CMS.registerPreviewStyle(previewStyles, { raw: true, collection });
  for (const file of documents) {
    CMS.registerPreviewTemplate(file, (props) => h(PagePreview, { ...props, file, site, collection }));
  }
}
