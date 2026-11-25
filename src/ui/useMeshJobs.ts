import { useEffect, useRef, useState } from 'react';
import type { Cut, Inspection, Job, Plane, Source, WorkerReply } from '../mesh/types.ts';
import { axisIndex } from '../mesh/types.ts';

/**
 * Own the UI's committed model and cut. Terminating the worker cancels even a
 * synchronous WASM call. Keep the original File so a later cut can recover.
 */
export function useMeshJobs() {
  const worker = useRef<Worker | null>(null);
  const hasSolid = useRef(false);
  const jobActive = useRef(false);
  const [source, setSource] = useState<Source | null>(null);
  const [model, setModel] = useState<Inspection | null>(null);
  const [cut, setCut] = useState<Cut | null>(null);
  const [plane, setPlane] = useState<Plane>({ axis: 'Z', offset: 0 });
  const [view, setView] = useState<'source' | 'result'>('source');
  const [progress, setProgress] = useState('');
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  useEffect(() => () => worker.current?.terminate(), []);

  /** Start one job. Worker identity prevents canceled jobs from publishing stale results. */
  function start(job: Job): void {
    if (jobActive.current) return;
    setNotice(null);
    setProgress('Starting mesh worker…');
    jobActive.current = true;
    try {
      if (worker.current === null) {
        const instance = new Worker(new URL('../mesh/mesh.worker.ts', import.meta.url), { type: 'module' });
        worker.current = instance;
        instance.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
          if (worker.current !== instance) return;
          if (data.kind === 'progress') {
            setProgress(data.label);
            return;
          }

          setProgress('');
          jobActive.current = false;
          if (data.kind === 'error') {
            if (data.fatal) resetWorker();
            setNotice({ kind: 'error', text: data.message });
          } else if (data.kind === 'opened') {
            hasSolid.current = data.inspection.volume !== null;
            setModel(data.inspection);
            setSource(data.source);
            setPlane({ axis: 'Z', offset: midpoint(data.inspection, 'Z') });
            setCut(null);
            setView('source');
          } else {
            hasSolid.current = true;
            setCut(data.cut);
            setView('result');
          }
        };
        instance.onerror = () => {
          if (worker.current !== instance) return;
          resetWorker();
          setNotice({ kind: 'error', text: 'The mesh worker stopped. Try the job again with a smaller file if it repeats.' });
        };
      }
      worker.current.postMessage(job);
    } catch (error) {
      resetWorker();
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) });
    }
  }

  /** Discard temporary worker state while preserving the committed UI data. */
  function resetWorker(): void {
    worker.current?.terminate();
    worker.current = null;
    hasSolid.current = false;
    jobActive.current = false;
    setProgress('');
  }

  /** A cancellation keeps both the last good preview and any completed downloads. */
  function cancel(): void {
    resetWorker();
    setNotice({ kind: 'info', text: 'Job canceled. Your last completed work is still available.' });
  }

  /** Keep the old solid in the worker when possible. Reopen the committed file after cancellation. */
  function split(): void {
    if (source && model?.volume != null) {
      setView('source');
      start({ kind: 'cut', plane, reload: hasSolid.current ? undefined : source });
    }
  }

  return { model, source, cut, plane, setPlane, view, setView, progress, notice, start, cancel, split };
}

/** Pick a plane halfway between the input bounds on this axis, in source millimeters. */
export function midpoint(model: Inspection, axis: Plane['axis']): number {
  const i = axisIndex[axis];
  const { min, max } = model.bounds;
  const center = (min[i] + max[i]) / 2;
  // Hide float32 conversion noise in the starting value without moving a very narrow cut to a boundary.
  const rounded = Number(center.toPrecision(7));
  return rounded > min[i] && rounded < max[i] ? rounded : center;
}
