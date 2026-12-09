import { useEffect, useMemo, useRef, useState } from 'react';
import type { Raycaster } from 'three';
import type { SurfacePickInput, SurfacePickRay, SurfacePickReply, SurfacePickRequest, SurfacePickResult } from '../mesh/surfacePick.worker.ts';
import type { ScenePart } from '../mesh/types.ts';
import { targetOf } from './scene.ts';

type Status = 'idle' | 'preparing' | 'ready' | 'error';
type Session = {
  input: SurfacePickInput; worker: Worker; failed: boolean; id: number;
  pending: Map<number, (hits: SurfacePickResult[]) => void>;
};

/** Hold an index for the original posed parts while sketching or picking seams.
 * Split previews and display detail changes keep using the same surface. */
export function useSurfacePick(selected: ScenePart | null, parts: ScenePart[]) {
  const input = useMemo<SurfacePickInput | null>(() => selected ? { selected: selected.id, parts: parts.map((part) =>
    ({ ...targetOf(part), bounds: part.asset.inspection.bounds })) } : null, [selected, parts]);
  const current = useRef<Session | null>(null);
  const [state, setState] = useState<{ input: SurfacePickInput; status: Status } | null>(null);
  useEffect(() => {
    if (!input) return;
    const worker = new Worker(new URL('../mesh/surfacePick.worker.ts', import.meta.url), { type: 'module' });
    const session: Session = { input, worker, failed: false, id: 0, pending: new Map() };
    current.current = session;
    const clear = () => {
      for (const resolve of session.pending.values()) resolve([]);
      session.pending.clear();
    };
    const fail = () => {
      session.failed = true;
      clear();
      setState({ input, status: 'error' });
    };
    worker.onmessage = ({ data }: MessageEvent<SurfacePickReply>) => {
      if (data.kind === 'ready') {
        setState({ input, status: 'ready' });
      } else if (data.kind === 'picked') {
        session.pending.get(data.id)?.(data.hits);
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

  function pickRays(rays: SurfacePickRay[]): Promise<SurfacePickResult[]> {
    const session = current.current;
    if (!session || session.failed || session.input !== input) return Promise.resolve([]);
    const id = ++session.id;
    return new Promise((resolve) => {
      session.pending.set(id, resolve);
      session.worker.postMessage({ kind: 'pick', id, rays } satisfies SurfacePickRequest);
    });
  }
  async function pick(ray: Raycaster): Promise<SurfacePickResult> {
    const [hit] = await pickRays([{ origin: ray.ray.origin.toArray(), direction: ray.ray.direction.toArray(), near: ray.near, far: ray.far }]);
    return hit ?? { kind: 'unavailable' };
  }
  const status: Status = !input ? 'idle' : state?.input === input ? state.status : 'preparing';
  return { status, pick, pickRays };
}
