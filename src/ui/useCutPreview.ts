import { useEffect, useRef, useState } from 'react';
import type { AttachedCut, CutJob, CutResult } from '../mesh/types.ts';
import { useMeshJobs } from './useMeshJobs.ts';

/** Verify the latest settled draft automatically. Only that draft can become an edit. */
export function useCutPreview(request: CutJob | null, moving: boolean) {
  const { start, stop, progress, notice } = useMeshJobs();
  const latest = useRef(request);
  latest.current = request;
  const [running, setRunning] = useState<CutJob | null>(null);
  const [review, setReview] = useState<{ request: CutJob; result: CutResult | AttachedCut } | null>(null);
  const [paused, setPaused] = useState<CutJob | null>(null);
  const current = review?.request === request ? review.result : undefined;

  useEffect(() => {
    setReview((previous) => previous?.request === request ? previous : null);
    setPaused((previous) => previous === request ? previous : null);
  }, [request]);

  useEffect(() => {
    setRunning(null);
    if (!request || moving || current || paused === request) return;
    const timer = window.setTimeout(() => {
      setRunning(request);
      start(request, (result) => {
        if (latest.current !== request) return;
        if (result.kind === 'cut' || result.kind === 'cut-attached') setReview({ request, result });
      });
    }, 240);
    return () => { window.clearTimeout(timer); stop(); };
  }, [request, moving, current, paused, start, stop]);

  const result = current?.kind === 'cut' ? current : undefined;
  const attached = current?.kind === 'cut-attached' ? current : undefined;
  const error = request && running === request && notice?.kind === 'error' ? notice.text : undefined;
  const stopped = request !== null && paused === request;
  return {
    result, attached, error, stopped,
    pending: Boolean(request && !moving && !current && !error && !stopped),
    progress: request && running === request ? progress : null,
    cancel: () => { setPaused(request); stop(); },
    retry: () => setPaused(null),
  };
}
