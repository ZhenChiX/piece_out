import { useEffect, useRef, useState } from 'react';
import type { OutlineMessage, OutlinePreview, OutlineReply, OutlineRequest } from '../mesh/contour.worker.ts';
import type { Target } from '../mesh/types.ts';

/** Coalesce pointer drafts while the section worker traces one plane at a time. */
export function useCutOutline(target: Target | null, request: OutlineRequest | null) {
  const latest = useRef(request);
  const send = useRef<() => void>(null);
  const [result, setResult] = useState<{ target: Target; draft: OutlineRequest; outline?: OutlinePreview; issue?: string } | null>(null);
  latest.current = request;

  useEffect(() => {
    if (!target) return;
    const worker = new Worker(new URL('../mesh/contour.worker.ts', import.meta.url), { type: 'module' });
    let sent: OutlineRequest | null = null, inFlight = false;
    let seam: Float32Array | undefined;
    send.current = () => {
      const draft = latest.current;
      if (!draft || inFlight || draft === sent) return;
      seam = undefined;
      worker.postMessage({ kind: 'outline', request: draft } satisfies OutlineMessage);
      sent = draft;
      inFlight = true;
    };
    worker.onmessage = ({ data }: MessageEvent<OutlineReply>) => {
      if (!sent) return;
      if (data.kind === 'seam') {
        seam = data.seam;
        if (!sent.seam) setResult({ target, draft: sent, outline: { seam } });
        return;
      }
      if (data.kind === 'footprint' && seam) setResult({ target, draft: sent, outline: { ...data.footprint, seam } });
      if (data.kind === 'error') setResult({ target, draft: sent, outline: seam ? { seam } : undefined, issue: data.issue });
      inFlight = false;
      send.current?.();
    };
    worker.onerror = () => {
      if (sent) setResult({ target, draft: sent, issue: 'The contour preview could not start.' });
    };
    worker.postMessage({ kind: 'prepare', target } satisfies OutlineMessage);
    send.current();
    return () => { worker.terminate(); send.current = null; };
  }, [target]);

  useEffect(() => { send.current?.(); }, [request]);

  if (!request || result?.target !== target || result.draft.plane.region.snap !== request.plane.region.snap) return null;
  const current = result.draft === request;
  return { outline: result.outline, issue: current ? result.issue : undefined, current };
}
