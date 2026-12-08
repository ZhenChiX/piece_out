import { useEffect, useRef, useState } from 'react';
import type { CutGuideMessage, CutGuideReply, CutGuideRequest, OutlinePreview, OutlineRequest } from '../mesh/contour.worker.ts';
import type { ScopedDraft } from '../mesh/cutPreview.ts';
import type { CutPreview, CutResult, DrawAsset, Target } from '../mesh/types.ts';

/** Follow the latest motion draft while retaining the last drawn pieces for this scope. */
export function useCutOutline(target: Target | null, request: CutGuideRequest | null, allowOpen: boolean, verified?: CutResult) {
  const latest = useRef(request);
  const send = useRef<() => void>(null);
  const [traced, setTraced] = useState<{ target: Target; request: OutlineRequest; outline?: OutlinePreview; issue?: string } | null>(null);
  const [preview, setPreview] = useState<{ target: Target; draft: ScopedDraft; pieces: CutPreview } | null>(null);
  latest.current = request;

  useEffect(() => {
    if (!target) return;
    const worker = new Worker(new URL('../mesh/contour.worker.ts', import.meta.url), { type: 'module' });
    let sent: CutGuideRequest | null = null, inFlight = false;
    let outline: OutlinePreview | undefined;
    send.current = () => {
      const next = latest.current;
      if (!next || inFlight || next === sent) return;
      outline = undefined;
      const draft = next.draft === sent?.draft ? undefined : next.draft;
      worker.postMessage({ kind: 'guide', request: { outline: next.outline, draft } } satisfies CutGuideMessage);
      sent = next;
      inFlight = true;
    };
    worker.onmessage = ({ data }: MessageEvent<CutGuideReply>) => {
      if (!sent) return;
      if (data.kind === 'seam') {
        if (!sent.outline) return;
        outline = { plane: sent.outline.plane, seam: data.seam, mask: data.mask };
        if (!sent.outline.seam) setTraced({ target, request: sent.outline, outline });
        return;
      }
      if (sent.outline) setTraced({ target, request: sent.outline, issue: data.issue,
        outline: outline && { ...outline, ...data.footprint } });
      if (sent.draft && data.pieces) setPreview({ target, draft: sent.draft, pieces: data.pieces });
      inFlight = false;
      send.current?.();
    };
    worker.onerror = () => {
      if (sent?.outline) setTraced({ target, request: sent.outline, issue: 'The contour preview could not start.' });
    };
    worker.postMessage({ kind: 'prepare', target, allowOpen } satisfies CutGuideMessage);
    send.current();
    return () => { worker.terminate(); send.current = null; };
  }, [target, allowOpen]);

  useEffect(() => { send.current?.(); }, [request]);

  // Keep a compact view of the latest verified pieces in case a narrow feature
  // makes simplification or a later provisional split fail.
  const draft = request?.draft;
  useEffect(() => {
    if (!target || !draft || !verified) return;
    const results = verified.results.map(({ id, pieces, seam, detached }) => ({ id, seam, detached,
      pieces: pieces.map(({ inspection: { bounds, triangles, preview } }) =>
        ({ inspection: { bounds, triangles, preview } })) as [DrawAsset, DrawAsset],
    }));
    setPreview({ target, draft, pieces: { plane: verified.plane, results } });
  }, [target, draft, verified]);

  const outline = traced?.target === target && request?.outline &&
    traced.request.plane.region.snap === request.outline.plane.region.snap ? traced : null;
  const pieces = preview?.target === target && draft &&
    preview.draft.shape?.plane === draft.shape?.plane &&
    Boolean(preview.draft.plane.region) === Boolean(draft.plane.region) &&
    preview.draft.plane.region?.snap === draft.plane.region?.snap &&
    preview.draft.plane.region?.side === draft.plane.region?.side ? preview.pieces : undefined;
  return {
    outline: outline?.outline, issue: outline?.request === request?.outline ? outline?.issue : undefined, pieces,
  };
}
