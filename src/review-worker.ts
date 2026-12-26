import { analyse } from './analysis';
import { deepSearch } from './deep-search';

self.onmessage = ({
  data,
}: MessageEvent<{
  index: number;
  sfen: string;
  usi: string;
  budget?: number;
  maxDepth?: number;
}>) => {
  const { index, sfen, usi, budget } = data;
  try {
    if (budget) {
      deepSearch(sfen, usi, budget, (result) => self.postMessage({ index, result }), data.maxDepth);
      self.postMessage({ index, done: true });
      return;
    }
    self.postMessage({ index, result: analyse(sfen, usi) });
  } catch {
    self.postMessage({ index, result: null });
  }
};
