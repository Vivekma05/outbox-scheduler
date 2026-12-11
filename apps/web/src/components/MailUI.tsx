import { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Clock3, Star, X } from 'lucide-react';
import { formatTime, labels, type Account, type Message } from '../lib/mail';

export function Avatar({ account }: { account: Account }) {
  const [failed, setFailed] = useState(false);
  return account.avatar && !failed
    ? <img className="mail-avatar" src={account.avatar} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    : <span className="mail-avatar" aria-hidden="true">{account.name.slice(0,1).toUpperCase()}</span>;
}

export function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function click(e: PointerEvent) { if (!ref.current?.contains(e.target as Node)) setOpen(false); }
    function escape(e: KeyboardEvent) { if (e.key === 'Escape') setOpen(false); }
    document.addEventListener('pointerdown', click);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', click);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return { ref, open, setOpen };
}

export function StatusBadge({ message }: { message: Message }) {
  return <span className={'status-badge ' + message.status} title={labels[message.status]}>
    {message.status === 'scheduled'
      ? <><Clock3 size={13} /><span className="sr-only">Scheduled </span>{formatTime(message.scheduledAt)}</>
      : labels[message.status]}
  </span>;
}

export function StarButton({ message, onStar }: { message: Message; onStar: () => void }) {
  const label = message.starred ? 'Remove star' : 'Star email';
  return <button type="button" className={'mail-icon star-button' + (message.starred ? ' selected' : '')}
    aria-label={label} title={label} aria-pressed={message.starred} onClick={onStar}>
    <Star size={18} fill={message.starred ? 'currentColor' : 'none'} />
  </button>;
}

export function Back({ onBack }: { onBack: () => void }) {
  return <button type="button" aria-label="Back to mailbox" title="Back to mailbox" className="mail-icon back" onClick={onBack}>
    <ArrowLeft size={22} />
  </button>;
}

export function Notice({ text, dismiss }: { text: string; dismiss: () => void }) {
  return <div className="mail-notice" role="status">{text}
    <button className="mail-icon" aria-label="Dismiss" onClick={dismiss}><X size={16} /></button>
  </div>;
}
