import { useEffect, useState } from 'react';
import { ExternalLink, FileText, Printer } from 'lucide-react';
import { api } from '../lib/api';
import { errorText, formatTime, setStar, type Account, type FullMessage } from '../lib/mail';
import { Avatar, Back, StarButton, StatusBadge } from './MailUI';

export function MessageView({ id, account, onBack }: { id: string; account: Account; onBack: () => void }) {
  const [message, setMessage] = useState<FullMessage | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api<FullMessage>('/mail/emails/' + encodeURIComponent(id), { signal: controller.signal })
      .then(data => setMessage(data))
      .catch(cause => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => controller.abort();
  }, [id]);

  async function star() {
    if (!message) return;
    try { setMessage({ ...message, ...await setStar(message) }); setError(''); }
    catch (cause) { setError(errorText(cause)); }
  }
  return <div className="mail-app full-page">
    <header className="page-bar">
      <Back onBack={onBack} /><h1>{message?.subject ?? 'Email'}</h1>
      {message && <div className="page-actions">
        <StarButton message={message} onStar={star} />
        <button className="mail-icon" title="Print" aria-label="Print email" onClick={() => window.print()}><Printer /></button>
        {message.previewUrl && <a className="mail-icon" title="Open in Ethereal" aria-label="Open in Ethereal"
          href={message.previewUrl} target="_blank" rel="noreferrer"><ExternalLink /></a>}
        <span className="avatar-divider" /><Avatar account={account} />
      </div>}
    </header>
    <main className="mail-reading">
      {error && <p className="mail-error" role="alert">{error}</p>}
      {!message && !error && <p role="status">Opening email…</p>}
      {message && <article>
        <div className="sender-block">
          <span className="sender-initial">{message.sender.charAt(0).toUpperCase()}</span>
          <div className="sender-lines"><strong>{message.sender}</strong><span>To {message.recipient}</span></div>
          <time>{formatTime(message.finishedAt ?? message.scheduledAt, true)}</time>
        </div>
        <div className="message-body">
          <div className="reading-status"><StatusBadge message={message} />{message.detail && <span>{message.detail}</span>}</div>
          {message.html ? <div className="email-copy" dangerouslySetInnerHTML={{ __html: message.html }} />
            : <div className="plain-copy">{message.body}</div>}
          <div className="mail-files">{message.attachments.map((file, i) => {
            const url = 'data:' + file.mime + ';base64,' + file.data;
            return <a key={i} className="mail-file" download={file.name} href={url}>
              {file.mime.startsWith('image/') ? <img src={url} alt="" /> : <FileText />}
              <strong>{file.name}</strong><small>{Math.ceil(file.data.length * 0.75 / 1024)} KB</small>
            </a>;
          })}</div>
        </div>
      </article>}
    </main>
  </div>;
}
