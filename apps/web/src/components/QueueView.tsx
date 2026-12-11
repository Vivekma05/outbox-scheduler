import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { errorText } from '../lib/mail';
import { Back } from './MailUI';

interface Snapshot { counts: Record<string, number>; workers: number; paused: boolean; updatedAt: string }
export function QueueView({ onBack }: { onBack: () => void }) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let timer: number;
    async function poll() {
      try {
        const data = await api<Snapshot>('/mail/queue');
        if (active) { setSnapshot(data); setError(''); }
      } catch (cause) { if (active) setError(errorText(cause)); }
      if (active) timer = window.setTimeout(poll, 3000);
    }
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, []);
  return <div className="mail-app full-page">
    <header className="page-bar"><Back onBack={onBack} /><h1>Live queue</h1></header>
    <main className="queue-view">
      <h2>BullMQ delivery queue</h2>
      {error && <p role="alert" className="mail-error">{error} Retrying…</p>}
      {!snapshot && !error && <p role="status">Checking queue…</p>}
      {snapshot && <>
        <p>{error ? 'Last known state' : snapshot.paused ? 'Paused' : snapshot.workers ? 'Running' : 'Waiting for a worker'}
          {' · '}{snapshot.workers} {snapshot.workers === 1 ? 'worker' : 'workers'} · {new Date(snapshot.updatedAt).toLocaleTimeString()}</p>
        <dl>{['waiting','delayed','active','completed','failed','paused'].map(state =>
          <div key={state}><dt>{state}</dt><dd>{snapshot.counts[state] ?? 0}</dd></div>)}</dl>
        <p>Shared queue totals refresh every 3 seconds. A campaign queues one recipient at a time.</p>
      </>}
    </main>
  </div>;
}
