import { useEffect, useRef, useState } from 'react';
import type { AttachedCut, CutJob, CutResult } from '../mesh/types.ts';
import { useMeshJobs } from './useMeshJobs.ts';

/** Check a settled draft automatically for small cuts or on request for dense
 * ones. An edit invalidates both a review and a pending commit. */
export function useCutPreview(request: CutJob | null, automatic: boolean) {
  const { start, stop, progress, notice } = useMeshJobs();
  const latest = useRef(request);
  latest.current = request;
  const [running, setRunning] = useState<CutJob | null>(null);
  const [review, setReview] = useState<{ request: CutJob; result: CutResult | AttachedCut } | null>(null);
  const [paused, setPaused] = useState<CutJob | null>(null);
  const [manual, setManual] = useState<{ request: CutJob; commit?: (result: CutResult) => boolean } | null>(null);
  const intent = manual?.request === request ? manual : null;
  const scheduled = automatic || Boolean(intent);

  useEffect(() => {
    setReview(null);
    setRunning(null);
    if (paused && paused !== request) setPaused(null);
    if (manual && !intent) setManual(null);
    if (!request || !scheduled || paused === request) return;
    const timer = window.setTimeout(() => {
      setRunning(request);
      start(request, (result) => {
        if (latest.current !== request) return;
        if (result.kind === 'cut' && !result.connectorIssue && intent?.commit?.(result)) return;
        if (result.kind === 'cut' || result.kind === 'cut-attached') setReview({ request, result });
      });
    }, intent ? 0 : 240);
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [request, paused, manual, intent, scheduled, start, stop]);

  const current = review?.request === request ? review?.result : undefined;
  const result = current?.kind === 'cut' ? current : undefined;
  const attached = current?.kind === 'cut-attached' ? current : undefined;
  const error = request && running === request && notice?.kind === 'error' ? notice.text : undefined;
  const stopped = request !== null && paused === request;
  function check(commit?: (result: CutResult) => boolean): void {
    if (!request) return;
    setPaused(null);
    setManual({ request, commit });
  }
  return {
    result, attached, error, stopped,
    pending: Boolean(request && scheduled && !current && !error && !stopped),
    progress: request && running === request ? progress : null,
    cancel: () => { setPaused(request); stop(); },
    check,
    retry: () => check(),
  };
}
