import { useEffect, useRef, useState } from 'react';
import type { CutGuideMessage, CutGuideReply, OutlinePreview, OutlineRequest } from '../mesh/contour.worker.ts';
import type { Target } from '../mesh/types.ts';

/** Keep one section trace in flight and skip superseded pointer drafts. */
export function useCutOutline(target: Target | null, request: OutlineRequest | undefined) {
  const latest = useRef(request);
  const send = useRef<() => void>(null);
  const [traced, setTraced] = useState<{ target: Target; request: OutlineRequest; outline?: OutlinePreview; issue?: string } | null>(null);
  latest.current = request;

  useEffect(() => {
    if (!target) return;
    const worker = new Worker(new URL('../mesh/contour.worker.ts', import.meta.url), { type: 'module' });
    let sent: OutlineRequest | undefined, inFlight = false;
    let outline: OutlinePreview | undefined;
    send.current = () => {
      const next = latest.current;
      if (!next || inFlight || next === sent) return;
      outline = undefined;
      worker.postMessage({ kind: 'guide', request: next } satisfies CutGuideMessage);
      sent = next;
      inFlight = true;
    };
    worker.onmessage = ({ data }: MessageEvent<CutGuideReply>) => {
      if (!sent) return;
      if (data.kind === 'seam') {
        outline = { plane: sent.plane, seam: data.seam, mask: data.mask };
        if (!sent.seam) setTraced({ target, request: sent, outline });
        return;
      }
      setTraced({ target, request: sent, issue: data.issue,
        outline: outline && { ...outline, ...data.footprint } });
      inFlight = false;
      send.current?.();
    };
    worker.onerror = () => {
      if (sent) setTraced({ target, request: sent, issue: 'The contour preview could not start.' });
    };
    worker.postMessage({ kind: 'prepare', target } satisfies CutGuideMessage);
    send.current();
    return () => { worker.terminate(); send.current = null; };
  }, [target]);

  useEffect(() => { send.current?.(); }, [request]);

  const outline = traced?.target === target && request &&
    traced.request.plane.region.snap === request.plane.region.snap &&
    Boolean(traced.request.seam) === Boolean(request.seam) ? traced : null;
  return { outline: outline?.outline, issue: outline?.request === request ? outline?.issue : undefined };
}
