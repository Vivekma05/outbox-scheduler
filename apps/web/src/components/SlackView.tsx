import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { errorText } from '../lib/mail';
import { Back } from './MailUI';

type Connection = { workspace: string; channel: string; latestAlert: 'sent' | 'failed' | 'pending' | null };
interface Status { configured: boolean; connection: Connection | null }
const endpoint = '/integrations/slack';
const messages: Record<string,string> = {
  connected: 'Slack connected.', cancelled: 'Slack authorization cancelled.',
  expired: 'That connection request expired. Connect again.', failed: 'Slack could not complete authorization. Try connecting again.',
};
export function SlackView({ result, onBack }: { result?: string; onBack: () => void }) {
  const [status,setStatus] = useState<Status>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState(result && messages[result]);
  const [refresh,setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api<Status>(endpoint,{ signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) { setStatus(value); setError(''); }
    }).catch(cause => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => controller.abort();
  }, [refresh]);
  async function connect() {
    setBusy(true); setError(''); setNotice('');
    try { const { url } = await api<{ url: string }>(endpoint + '/start',{ method: 'POST' }); location.assign(url); }
    catch (cause) { setError(errorText(cause)); setBusy(false); }
  }
  async function disconnect() {
    setBusy(true); setError('');
    try {
      await api(endpoint,{ method: 'DELETE' });
      setStatus(old => old && { ...old, connection: null }); setNotice('Slack disconnected.');
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <div className="mail-app full-page">
    <header className="page-bar"><Back onBack={onBack} /><h1>Slack notifications</h1></header>
    <main className="queue-view slack-view">
      <h2>Sender rate-limit alerts</h2>
      <p>Choose a Slack channel to receive an alert when a sending mailbox reaches its hourly limit.</p>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert" className="mail-error">{error} <button onClick={() => setRefresh(n => n+1)}>Refresh</button></p>}
      {!status && !error && <p role="status">Checking connection…</p>}
      {status && <>
        {status.connection && <dl>
          <div><dt>Workspace</dt><dd>{status.connection.workspace}</dd></div>
          <div><dt>Channel</dt><dd>{status.connection.channel}</dd></div>
          <div><dt>Latest alert</dt><dd>{status.connection.latestAlert ?? 'None yet'}</dd></div>
        </dl>}
        {!status.configured && <p className="mail-error">Slack setup is incomplete. Add the Slack app credentials, HTTPS redirect URL and encryption key to the server environment, then restart the API and worker.</p>}
        <div className="slack-actions">
          <button disabled={busy || !status.configured} className="outline-action" onClick={connect}>
            {status.connection ? 'Change channel' : 'Connect Slack'}</button>
          {status.connection && <>
            <button disabled={busy} onClick={disconnect}>Disconnect</button>
            <button disabled={busy} onClick={() => setRefresh(n => n+1)}>Refresh status</button>
          </>}
        </div>
      </>}
    </main>
  </div>;
}
