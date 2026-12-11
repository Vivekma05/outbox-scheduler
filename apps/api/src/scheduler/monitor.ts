import { Queue } from 'bullmq';
import { queueName, redisConnection } from './queue.js';

// Never expose shared job data, traces, Redis credentials or control actions.
export async function queueSnapshot(url: string) {
  const queue = new Queue(queueName, { connection: {
    ...redisConnection(url), connectTimeout: 2000, commandTimeout: 3000,
    maxRetriesPerRequest: 1, retryStrategy: () => null,
  } });
  queue.on('error', () => { /* the request reports unavailability */ });
  try {
    const [counts, workers, paused] = await Promise.all([
      queue.getJobCounts('waiting','delayed','active','completed','failed','paused'),
      queue.getWorkersCount(), queue.isPaused(),
    ]);
    return { counts, workers, paused, updatedAt: new Date().toISOString() };
  } finally {
    await queue.disconnect();
  }
}
