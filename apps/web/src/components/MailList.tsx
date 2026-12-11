import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock3, Funnel, Paperclip, RefreshCw, Search, SearchX, Send, Star, X } from 'lucide-react';
import { api } from '../lib/api';
import { errorText, formatTime, labels, setStar, type Folder, type MailPage, type Row, type Status } from '../lib/mail';
import { StarButton, StatusBadge, usePopover } from './MailUI';

interface Filters { starred: boolean; status: string }
interface Props {
  folder: Folder; offset: number; search: string; filter: Filters; revision: number;
  onSearch: (value: string) => void; onFilter: (value: Filters) => void; onOffset: (value: number) => void;
  onOpen: (id: string) => void; onCounts: (value: MailPage['counts']) => void; onNotice: (text: string) => void;
}
const statuses: Record<Folder, Status[]> = { scheduled: ['scheduled','sending'], sent: ['sent','failed','uncertain'] };

export function MailList({ folder, offset, search, filter, revision, onSearch, onFilter, onOffset, onOpen, onCounts, onNotice }: Props) {
  const [page, setPage] = useState<MailPage | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const menu = usePopover();
  const filtered = Boolean(filter.status || filter.starred);
  const searching = Boolean(search.trim());
  const EmptyIcon = filtered || searching ? SearchX : folder === 'scheduled' ? Clock3 : Send;

  useEffect(() => {
    const query = new URLSearchParams({ view: folder, offset: String(offset) });
    if (search.trim()) query.set('q', search.trim());
    if (filter.status) query.set('status', filter.status);
    if (filter.starred) query.set('starred', 'true');
    const controller = new AbortController();
    let timer: number;
    async function load() {
      try {
        const data = await api<MailPage>('/mail/emails?' + query, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (data.items.length === 0 && offset > 0) { onOffset(Math.max(0, offset - 50)); return; }
        setPage(data);
        onCounts(data.counts);
        setError('');
      } catch (cause) {
        if (!controller.signal.aborted) setError(errorText(cause));
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          timer = window.setTimeout(load, 10000);
        }
      }
    }
    setPage(null);
    setError('');
    setLoading(true);
    timer = window.setTimeout(load, search ? 240 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [folder, offset, search, filter.starred, filter.status, refresh, revision, onCounts, onOffset]);

  async function star(row: Row) {
    try {
      const saved = await setStar(row);
      setPage(old => old && ({ ...old, items: old.items.map(item => item.id === row.id ? { ...item, ...saved } : item) }));
      if (filter.starred) setRefresh(n => n + 1);
    } catch (cause) { onNotice(errorText(cause)); }
  }
  function reset() { onSearch(''); onFilter({ starred: false, status: '' }); menu.setOpen(false); }

  return <main className="mail-list">
    <h1 className="sr-only">{folder === 'scheduled' ? 'Scheduled emails' : 'Sent emails'}</h1>
    <div className="mail-toolbar">
      <div className="search-field">
        <Search size={17} />
        <input aria-label="Search emails" type="search" maxLength={150} value={search} placeholder="Search"
          onChange={event => onSearch(event.target.value)} />
        {search && <button className="mail-icon" aria-label="Clear search" onClick={() => onSearch('')}><X size={15} /></button>}
      </div>
      <div className="pop-anchor" ref={menu.ref}>
        <button className={'mail-icon' + (filtered ? ' active' : '')} aria-label="Filter emails" title="Filter emails"
          aria-expanded={menu.open} onClick={() => menu.setOpen(!menu.open)}><Funnel /></button>
        {menu.open && <div className="mail-popover filter-pop">
          <label><input type="checkbox" checked={filter.starred} onChange={e => onFilter({ ...filter, starred: e.target.checked })} />
            <Star size={15} />Starred only</label>
          <label>Status<select value={filter.status} onChange={e => onFilter({ ...filter, status: e.target.value })}>
            <option value="">All</option>
            {statuses[folder].map(status => <option key={status} value={status}>{labels[status]}</option>)}
          </select></label>
          <div className="pop-actions"><button onClick={reset}>Reset</button>
            <button className="outline-action" onClick={() => menu.setOpen(false)}>Done</button></div>
        </div>}
      </div>
      <button className="mail-icon" aria-label="Refresh emails" title="Refresh emails" disabled={loading} onClick={() => setRefresh(n => n + 1)}>
        <RefreshCw className={loading ? 'rotating' : ''} />
      </button>
      {page && (offset > 0 || page.nextOffset !== null) && <div className="mail-pagination">
        <span>{offset+1}–{offset+page.items.length}</span>
        <button className="mail-icon" aria-label="Previous page" disabled={!offset} onClick={() => onOffset(offset-50)}><ChevronLeft /></button>
        <button className="mail-icon" aria-label="Next page" disabled={page.nextOffset === null} onClick={() => onOffset(page.nextOffset!)}><ChevronRight /></button>
      </div>}
    </div>
    {error && <div className="mail-error" role="alert">{error} <button onClick={() => setRefresh(n => n + 1)}>Retry</button></div>}
    {loading && <div className="loading-lines" role="status" aria-label="Loading emails"><i /><i /><i /></div>}
    {page && !page.items.length && !error && <div className="mail-empty">
      <EmptyIcon size={32} strokeWidth={1.4} />
      <h2>{filtered || searching ? 'No matching emails' : folder === 'scheduled' ? 'No scheduled emails' : 'No sent emails'}</h2>
      {filtered || searching ? <button className="text-action" onClick={reset}>Clear search and filters</button>
        : <p>{folder === 'scheduled' ? 'Compose an email to schedule your first send.' : 'Your delivery history will appear here.'}</p>}
    </div>}
    <ul className="message-list">
      {page?.items.map(row => <li className="mail-row" key={row.id}>
        <button className="row-open" onClick={() => onOpen(row.id)}>
          <span className="mail-to" title={row.recipient}>To: {row.recipient}</span>
          <StatusBadge message={row} />
          <span className="row-content"><strong>{row.subject}</strong><span> – {row.snippet}</span></span>
          {row.attachmentCount > 0 && <Paperclip className="row-clip" size={15} aria-label="Has attachments" />}
          {row.finishedAt && <time dateTime={row.finishedAt}>{formatTime(row.finishedAt)}</time>}
        </button>
        <StarButton message={row} onStar={() => star(row)} />
      </li>)}
    </ul>
  </main>;
}
