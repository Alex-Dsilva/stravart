import { matchShape, searchArea, type MatchedRoute, type MatchRequest, type Stage } from './matcher';
import { fetchWays } from './roads';

export type WorkerMessage =
  | { type: 'progress'; stage: Stage; frac: number; best?: number }
  | { type: 'partial'; routes: MatchedRoute[] }
  | { type: 'done'; routes: MatchedRoute[] }
  | { type: 'error'; message: string };

const post = (m: WorkerMessage) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<MatchRequest>) => {
  const req = e.data;
  try {
    post({ type: 'progress', stage: 'roads', frac: 0 });
    const ways = await fetchWays(req.mode, req.area ?? searchArea(req));
    post({ type: 'progress', stage: 'roads', frac: 1 });
    const routes = matchShape(req, ways, (stage, frac, best) => post({ type: 'progress', stage, frac, best }), {
      onPartial: (partial) => post({ type: 'partial', routes: partial }),
    });
    post({ type: 'done', routes });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
