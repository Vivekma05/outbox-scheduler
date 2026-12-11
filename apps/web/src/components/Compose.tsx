import { useEffect, useRef, useState } from 'react';
import { FileText, Paperclip, Upload, X } from 'lucide-react';
import type { Editor } from '@tiptap/react';
import { api } from '../lib/api';
import { errorText, type Attachment, type Mailboxes } from '../lib/mail';
import { combine, readList, typedAddresses } from '../lib/recipients';
import { Back } from './MailUI';
import { SendLater } from './SendLater';
import { EditorField } from './Editor';
import '../compose.css';

interface Props { onBack: () => void; onScheduled: (count: number, later: boolean) => void }

function readAttachment(file: File) {
  return new Promise<Attachment>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, mime: file.type, data: String(reader.result).split(',')[1]! });
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.readAsDataURL(file);
  });
}

export default function Compose({ onBack, onScheduled }: Props) {
  const [options, setOptions] = useState<Mailboxes>();
  const [sender, setSender] = useState('');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [entry, setEntry] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [importResult, setImportResult] = useState('');
  const [subject, setSubject] = useState('');
  const [delay, setDelay] = useState('');
  const [limit, setLimit] = useState('');
  const [when, setWhen] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [sending, setSending] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [confirmExit, setConfirmExit] = useState(false);
  const editor = useRef<Editor | null>(null);
  const listInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const previous = useRef<{ fingerprint: string; key: string; startAt: string } | null>(null);

  useEffect(() => {
    let active = true;
    setLoadError('');
    api<Mailboxes>('/mail/senders').then(data => {
      if (!active) return;
      setOptions(data);
      setSender(data.senders[0]?.email ?? '');
      setDelay(String(data.minDelayMs / 1000));
      setLimit(String(data.hourlyLimit));
      if (!data.senders.length) setLoadError('No sending mailboxes are available.');
    }).catch(cause => { if (active) setLoadError(errorText(cause)); });
    return () => { active = false; };
  }, [reload]);

  function close() {
    if (sending) return;
    if (subject || entry || recipients.length || attachments.length || editor.current?.getText()) setConfirmExit(true);
    else onBack();
  }

  function addTyped() {
    const all = combine(recipients, typedAddresses(entry));
    setRecipients(all);
    setEntry('');
    return all;
  }

  function commitEntry() {
    if (!entry.trim()) return;
    try { addTyped(); setError(''); }
    catch (cause) { setError(errorText(cause)); }
  }

  async function importLeads(file?: File) {
    if (!file) return;
    setReading(true);
    setError('');
    try {
      const { addresses, skipped } = await readList(file);
      const all = combine(recipients, addresses);
      setRecipients(all);
      const duplicates = recipients.length + addresses.length - all.length;
      setImportResult([duplicates && duplicates + (duplicates === 1 ? ' duplicate skipped' : ' duplicates skipped'),
        skipped && skipped + ' invalid skipped'].filter(Boolean).join(' · '));
    } catch (cause) { setError(errorText(cause)); }
    finally { setReading(false); }
  }

  async function attach(files: File[]) {
    if (!files.length) return;
    setReading(true);
    setError('');
    try {
      const total = attachments.reduce((n, item) => n + atob(item.data).length, 0) + files.reduce((n, f) => n + f.size, 0);
      if (attachments.length + files.length > 5 || total > 3 * 1024 * 1024) throw new Error('Attach up to 5 files totalling 3 MB.');
      if (files.some(f => !['image/jpeg','image/png','application/pdf'].includes(f.type))) throw new Error('Choose a PNG, JPEG or PDF.');
      const added = await Promise.all(files.map(readAttachment));
      setAttachments([...attachments, ...added]);
    } catch (cause) { setError(errorText(cause)); }
    finally { setReading(false); }
  }

  async function submit() {
    if (!options || sending || reading) return;
    setError('');
    try {
      const addresses = addTyped();
      const body = editor.current?.getText().trim();
      if (!sender) throw new Error('Choose a sending mailbox.');
      if (!addresses.length) throw new Error('Add at least one recipient or upload a list.');
      if (!subject.trim()) throw new Error('Add a subject.');
      if (!body) throw new Error('Write your message before sending.');
      const delayMs = Math.round(Number(delay) * 1000);
      const hourlyLimit = Number(limit);
      if (!delay || !Number.isFinite(delayMs) || delayMs < options.minDelayMs || delayMs > 86400000) {
        throw new Error('Choose a delay between ' + options.minDelayMs / 1000 + ' and 86,400 seconds.');
      }
      if (!Number.isInteger(hourlyLimit) || hourlyLimit < 1 || hourlyLimit > options.hourlyLimit) {
        throw new Error('Set an hourly limit between 1 and ' + options.hourlyLimit + '.');
      }
      const mail = { sender, recipients: addresses, subject: subject.trim(), body,
        html: editor.current!.getHTML(), delayMs, hourlyLimit, attachments };
      const fingerprint = JSON.stringify({ ...mail, when });
      // Preserve both the key and the original send-now timestamp on a network retry.
      if (previous.current?.fingerprint !== fingerprint) {
        if (when && new Date(when).getTime() <= Date.now()) throw new Error('Choose a future send time or clear the scheduled time.');
        previous.current = { fingerprint, key: crypto.randomUUID(), startAt: when || new Date().toISOString() };
      }
      setSending(true);
      const response = await api<{ recipientCount: number }>('/mail/schedules', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': previous.current.key },
        body: JSON.stringify({ ...mail, startAt: previous.current.startAt }),
      });
      onScheduled(response.recipientCount, Boolean(when));
    } catch (cause) { setError(errorText(cause)); }
    finally { setSending(false); }
  }

  return <div className="mail-app full-page compose-page">
    <header className="page-bar">
      <Back onBack={close} /><h1>Compose New Email</h1>
      <div className="page-actions">
        <input ref={fileInput} type="file" multiple hidden accept=".png,.jpg,.jpeg,.pdf" aria-label="Attachments"
          onChange={event => { void attach(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
        <button className={'mail-icon' + (attachments.length ? ' active' : '')} title="Attach files" aria-label="Attach files"
          disabled={reading || sending} onClick={() => fileInput.current?.click()}><Paperclip /></button>
        <SendLater value={when} onChange={setWhen} />
        <button className="outline-action send-action" onClick={submit} disabled={!sender || sending || reading}>
          {sending ? 'Sending…' : when ? 'Send Later' : 'Send'}
        </button>
      </div>
    </header>
    <main className="compose-form">
      {loadError && <div role="alert" className="mail-error">{loadError} <button onClick={() => setReload(n => n + 1)}>Retry</button></div>}
      <div className="compose-line from-line">
        <label htmlFor="from">From</label>
        <select id="from" value={sender} onChange={e => setSender(e.target.value)}>
          {!sender && <option>{loadError ? 'Unavailable' : 'Loading…'}</option>}
          {options?.senders.map(box => <option key={box.email} value={box.email}>{box.email}</option>)}
        </select>
      </div>
      <div className="compose-line to-line">
        <label htmlFor="recipients">To</label>
        <div className="recipient-field">
          {(expanded ? recipients : recipients.slice(0,3)).map(address =>
            <span className="recipient" key={address} title={address}><span>{address}</span>
              <button aria-label={'Remove ' + address} disabled={reading} onClick={() => setRecipients(recipients.filter(a => a !== address))}><X /></button>
            </span>)}
          {recipients.length > 3 && <button className="more-recipients" onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Show less' : '+' + (recipients.length - 3)}
          </button>}
          <input id="recipients" type="text" inputMode="email" autoComplete="off" disabled={reading} value={entry}
            placeholder={recipients.length ? '' : 'recipient@example.com'} onChange={event => setEntry(event.target.value)}
            onBlur={commitEntry} onKeyDown={event => {
              if (['Enter',',',';'].includes(event.key)) { event.preventDefault(); commitEntry(); }
              if (event.key === 'Backspace' && !entry) setRecipients(recipients.slice(0,-1));
            }} />
        </div>
        <input ref={listInput} type="file" hidden accept=".csv,.txt,text/csv,text/plain" aria-label="Lead file"
          onChange={event => { void importLeads(event.target.files?.[0]); event.target.value = ''; }} />
        <button className="upload-list" disabled={reading} onClick={() => listInput.current?.click()}><Upload size={15} />Upload List</button>
      </div>
      {recipients.length > 0 && <div className="recipient-summary" role="status">{recipients.length} {recipients.length === 1 ? 'recipient' : 'recipients'}
        {importResult && ' · ' + importResult}
        <button disabled={reading} onClick={() => { setRecipients([]); setImportResult(''); }}>Clear list</button>
      </div>}
      <div className="compose-line subject-line"><label htmlFor="subject">Subject</label>
        <input id="subject" maxLength={300} placeholder="Subject" value={subject} onChange={event => setSubject(event.target.value)} />
      </div>
      <div className="delivery-settings">
        <label>Delay between emails (sec)
          <input type="number" min={options ? options.minDelayMs / 1000 : 0} step="0.001" max={86400} value={delay} onChange={e => setDelay(e.target.value)} />
        </label>
        <label>Hourly Limit
          <input type="number" min={1} max={options?.hourlyLimit} value={limit} onChange={e => setLimit(e.target.value)} />
        </label>
      </div>
      {error && <div className="mail-error" role="alert">{error}</div>}
      <EditorField editorRef={editor} />
      <div className="mail-files">{attachments.map((file, i) => <div key={i} className="mail-file">
        {file.mime.startsWith('image/') ? <img src={'data:' + file.mime + ';base64,' + file.data} alt="" /> : <FileText />}
        <button className="remove-file" aria-label={'Remove ' + file.name} onClick={() => setAttachments(attachments.filter((_, n) => n !== i))}><X size={15} /></button>
        <strong>{file.name}</strong><small>{Math.ceil(file.data.length * 0.75 / 1024)} KB</small>
      </div>)}</div>
    </main>
    {confirmExit && <div className="exit-layer"><div role="alertdialog" aria-label="Discard email" className="mail-popover exit-dialog">
      <strong>Discard this email?</strong><div className="pop-actions">
        <button autoFocus onClick={() => setConfirmExit(false)}>Keep editing</button>
        <button className="outline-action" onClick={onBack}>Discard</button>
      </div>
    </div></div>}
  </div>;
}
