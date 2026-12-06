import { useEffect, useMemo, useRef, useState } from 'react';
import type { Raycaster } from 'three';
import type { SurfacePickInput, SurfacePickReply, SurfacePickRequest, SurfacePickResult } from '../mesh/surfacePick.worker.ts';
import type { ScenePart } from '../mesh/types.ts';
import { targetOf } from './scene.ts';

type Status = 'idle' | 'preparing' | 'ready' | 'error';
type Session = {
  input: SurfacePickInput; worker: Worker; ready: boolean; id: number;
  pending: Map<number, (reply: SurfacePickResult) => void>;
};

/** Hold an index for the original posed parts while Surface outline is active.
 * Split previews and display detail changes keep using the same surface. */
export function useSurfacePick(selected: ScenePart | null, parts: ScenePart[]) {
  const input = useMemo<SurfacePickInput | null>(() => selected ? { selected: selected.id, parts: parts.map((part) =>
    ({ ...targetOf(part), bounds: part.asset.inspection.bounds })) } : null, [selected, parts]);
  const current = useRef<Session | null>(null);
  const [state, setState] = useState<{ input: SurfacePickInput; status: Status } | null>(null);
  useEffect(() => {
    if (!input) return;
    const worker = new Worker(new URL('../mesh/surfacePick.worker.ts', import.meta.url), { type: 'module' });
    const session: Session = { input, worker, ready: false, id: 0, pending: new Map() };
    current.current = session;
    const clear = () => {
      for (const resolve of session.pending.values()) resolve({ kind: 'unavailable' });
      session.pending.clear();
    };
    const fail = () => {
      session.ready = false;
      clear();
      setState({ input, status: 'error' });
    };
    worker.onmessage = ({ data }: MessageEvent<SurfacePickReply>) => {
      if (data.kind === 'ready') {
        session.ready = true;
        setState({ input, status: 'ready' });
      } else if (data.kind === 'picked') {
        session.pending.get(data.id)?.(data.result);
        session.pending.delete(data.id);
      } else fail();
    };
    worker.onerror = fail;
    worker.postMessage({ kind: 'prepare', input } satisfies SurfacePickRequest);
    return () => {
      current.current = null;
      worker.terminate();
      clear();
    };
  }, [input]);

  function pick(ray: Raycaster): Promise<SurfacePickResult> {
    const session = current.current;
    if (!session?.ready || session.input !== input) return Promise.resolve({ kind: 'unavailable' });
    const id = ++session.id;
    return new Promise((resolve) => {
      session.pending.set(id, resolve);
      session.worker.postMessage({ kind: 'pick', id,
        ray: { origin: ray.ray.origin.toArray(), direction: ray.ray.direction.toArray(), near: ray.near, far: ray.far },
      } satisfies SurfacePickRequest);
    });
  }
  const status: Status = !input ? 'idle' : state?.input === input ? state.status : 'preparing';
  return { status, pick };
}
