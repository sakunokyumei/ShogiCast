declare const __REVIEW_WORKER__: string;

export function startWorker(): Worker {
  const inline =
    (globalThis as { __SC_WORKER__?: string }).__SC_WORKER__ ||
    (typeof __REVIEW_WORKER__ === 'string' ? __REVIEW_WORKER__ : '');
  if (!inline) {
    return new Worker(new URL('./review-worker.js', import.meta.url));
  }
  const url = URL.createObjectURL(new Blob([inline], { type: 'text/javascript;charset=utf-8' }));
  try {
    return new Worker(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}
