import { useEffect, useRef, useState } from 'react';
import type { OutlineReply, OutlineRequest } from '../mesh/contour.worker.ts';
import type { Target } from '../mesh/types.ts';

/** Coalesce pointer drafts while the section worker traces one plane at a time. */
export function useCutOutline(target: Target | null, request: OutlineRequest | null) {
  const latest = useRef(request);
  const send = useRef<() => void>(null);
  const [result, setResult] = useState<{ target: Target; draft: OutlineRequest; reply: OutlineReply } | null>(null);
  latest.current = request;

  useEffect(() => {
    if (!target) return;
    const worker = new Worker(new URL('../mesh/contour.worker.ts', import.meta.url), { type: 'module' });
    let sent: OutlineRequest | null = null, inFlight = false;
    send.current = () => {
      const draft = latest.current;
      if (!draft || inFlight || draft === sent) return;
      worker.postMessage({ target: sent ? undefined : target, request: draft });
      sent = draft;
      inFlight = true;
    };
    worker.onmessage = ({ data }: MessageEvent<OutlineReply>) => {
      if (sent) setResult({ target, draft: sent, reply: data });
      inFlight = false;
      send.current?.();
    };
    worker.onerror = () => {
      if (sent) setResult({ target, draft: sent, reply: { issue: 'The contour preview could not start.' } });
    };
    send.current();
    return () => { worker.terminate(); send.current = null; };
  }, [target]);

  useEffect(() => { send.current?.(); }, [request]);

  if (!request || result?.target !== target || result.draft.plane.region.snap !== request.plane.region.snap) return null;
  return { outline: result.reply.outline, issue: result.draft === request ? result.reply.issue : undefined };
}
