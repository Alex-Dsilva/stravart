import type { MatchedRoute, MatchRequest, Stage } from './matcher';
import type { WorkerMessage } from './worker';

/**
 * Run a match in a background worker. `cancel` stops it immediately. While a deeper search
 * runs, `onPartial` gets the best options so far, so they can be used if the person stops early.
 */
export function startMatch(
  req: MatchRequest,
  onProgress: (stage: Stage, frac: number, best?: number) => void,
  onPartial: (routes: MatchedRoute[]) => void = () => {},
): { result: Promise<MatchedRoute[]>; cancel: () => void } {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  let cancel = () => {};
  const result = new Promise<MatchedRoute[]>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
      const m = e.data;
      if (m.type === 'progress') return onProgress(m.stage, m.frac, m.best);
      if (m.type === 'partial') return onPartial(m.routes);
      worker.terminate();
      if (m.type === 'done') resolve(m.routes);
      else reject(new Error(m.message));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'The route search stopped unexpectedly.'));
    };
    cancel = () => {
      worker.terminate();
      reject(new DOMException('Cancelled', 'AbortError'));
    };
  });
  worker.postMessage(req);
  return { result, cancel };
}
