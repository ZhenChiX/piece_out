import { useEffect, useState } from 'react';
import type { AttachedCut, CutJob, CutResult } from '../mesh/types.ts';
import { useMeshJobs } from './useMeshJobs.ts';

/** Check a settled cutter draft. Edits abort stale workers and hide their outputs immediately.
 * The current reply owns the same mesh assets that Split will commit. */
export function useCutPreview(request: CutJob | null) {
  const { start, stop, progress, notice } = useMeshJobs();
  const [running, setRunning] = useState<CutJob | null>(null);
  const [review, setReview] = useState<{ request: CutJob; result: CutResult | AttachedCut } | null>(null);
  const [paused, setPaused] = useState<CutJob | null>(null);

  useEffect(() => {
    setReview(null);
    setRunning(null);
    if (paused && paused !== request) setPaused(null);
    if (!request || paused === request) return;
    const timer = window.setTimeout(() => {
      setRunning(request);
      start(request, (result) => {
        if (result.kind === 'cut' || result.kind === 'cut-attached') setReview({ request, result });
      });
    }, 240);
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [request, paused, start, stop]);

  const current = review?.request === request ? review?.result : undefined;
  const result = current?.kind === 'cut' ? current : undefined;
  const attached = current?.kind === 'cut-attached' ? current : undefined;
  const error = request && running === request && notice?.kind === 'error' ? notice.text : undefined;
  const stopped = request !== null && paused === request;
  return {
    result, attached, error, stopped,
    pending: Boolean(request && !current && !error && !stopped),
    progress: request && running === request ? progress : null,
    cancel: () => { setPaused(request); stop(); },
    retry: () => setPaused(null),
  };
}
