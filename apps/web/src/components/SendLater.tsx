import { Clock3 } from 'lucide-react';
import { useState } from 'react';
import { usePopover } from './MailUI';
import { formatTime } from '../lib/mail';

function localInput(time: Date) {
  return new Date(time.getTime() - time.getTimezoneOffset() * 60_000).toISOString().slice(0,16);
}
function tomorrow(hour: number) {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(hour, 0, 0, 0);
  return date;
}

export function SendLater({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const menu = usePopover();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  function save() {
    const date = new Date(draft);
    if (!draft || !Number.isFinite(date.getTime()) || date.getTime() <= Date.now() || localInput(date) !== draft) {
      setError('Choose a future date and time.');
      return;
    }
    onChange(date.toISOString());
    menu.setOpen(false);
  }
  return <div ref={menu.ref} className="pop-anchor clock-menu">
    <button className={'mail-icon' + (value ? ' active' : '')} type="button" title="Send later" aria-label="Send later"
      aria-expanded={menu.open} onClick={() => {
        setError(''); setDraft(value ? localInput(new Date(value)) : ''); menu.setOpen(!menu.open);
      }}><Clock3 /></button>
    {menu.open && <div className="mail-popover later-pop" role="dialog" aria-label="Send later">
      <strong>Send Later</strong>
      <label className="time-entry"><span>Pick date &amp; time</span>
        <input type="datetime-local" aria-label="Pick date and time" min={localInput(new Date())} value={draft}
          onChange={e => { setError(''); setDraft(e.target.value); }} />
      </label>
      <div className="presets">
        <button type="button" onClick={() => { setError(''); setDraft(localInput(new Date(Date.now() + 3600000))); }}>In one hour</button>
        {[10,14,18].map(hour => {
          const date = tomorrow(hour);
          return <button type="button" key={hour} aria-pressed={draft === localInput(date)}
            onClick={() => { setError(''); setDraft(localInput(date)); }}>
            Tomorrow, {date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
          </button>;
        })}
      </div>
      {error && <p className="mail-error" role="alert">{error}</p>}
      <div className="pop-actions">
        {value && <button type="button" className="remove-time" onClick={() => { onChange(''); menu.setOpen(false); }}>Clear time</button>}
        <button type="button" onClick={() => menu.setOpen(false)}>Cancel</button>
        <button type="button" className="outline-action" onClick={save}>Done</button>
      </div>
    </div>}
    {value && <span className="when-label">{formatTime(value)}</span>}
  </div>;
}
