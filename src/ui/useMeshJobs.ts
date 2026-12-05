import { useCallback, useEffect, useRef, useState } from 'react';
import type { Job, WorkerReply } from '../mesh/types.ts';

/** Run cancellable transactions and accept responses only from the active worker. */
export function useMeshJobs() {
  const worker = useRef<Worker | null>(null);
  const [progress, setProgress] = useState<{ label: string; fraction?: number } | null>(null);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  useEffect(() => () => worker.current?.terminate(), []);

  /** Termination also releases the WASM heap retained by a completed dense job. */
  const finish = useCallback((): void => {
    worker.current?.terminate();
    worker.current = null;
    setProgress(null);
  }, []);

  /** Start one transaction and apply only its final result to editor state. */
  const start = useCallback((job: Job, accept: (reply: Exclude<WorkerReply, { kind: 'progress' } | { kind: 'error' }>) => void): void => {
    if (worker.current) return;
    setNotice(null);
    setProgress({ label: 'Starting mesh worker…', fraction: job.kind === 'cut' || job.kind === 'support' ? 0 : undefined });
    try {
      const instance = new Worker(new URL('../mesh/mesh.worker.ts', import.meta.url), { type: 'module' });
      worker.current = instance;
      instance.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
        if (worker.current !== instance) return;
        if (data.kind === 'progress') {
          setProgress({ label: data.label, fraction: data.fraction });
          return;
        }
        finish();
        try {
          if (data.kind === 'error') setNotice({ kind: 'error', text: data.message });
          else accept(data);
        } catch (error) {
          setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) });
        }
      };
      instance.onerror = () => {
        if (worker.current !== instance) return;
        finish();
        setNotice({ kind: 'error', text: 'The mesh worker stopped. Try a smaller file if it happens again.' });
      };
      instance.postMessage(job);
    } catch (error) {
      finish();
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) });
    }
  }, [finish]);

  /** Cancel immediately and leave the committed scene and downloads available. */
  function cancel(): void {
    finish();
    setNotice({ kind: 'info', text: 'Job canceled. Your scene and history are still available.' });
  }

  return { progress, notice, setNotice, start, stop: finish, cancel };
}
