import { lazy, Suspense, useEffect, useState } from 'react';
import { Activity, ChevronDown, Clock3, LogOut, MessageSquare, Send } from 'lucide-react';
import { SlackView } from './SlackView';
import { Avatar, Notice, usePopover } from './MailUI';
import { MailList } from './MailList';
import { MessageView } from './MessageView';
import { QueueView } from './QueueView';
import type { Account, Folder } from '../lib/mail';
import '@fontsource-variable/inter/wght.css';
import '../mail.css';

export type { Account } from '../lib/mail';
const Compose = lazy(() => import('./Compose'));
interface Props { account: Account; pending: boolean; error: string | null; onLogout: () => void }

function currentPage() { return location.hash.slice(1) || 'scheduled'; }

export function Workspace({ account, pending, error, onLogout }: Props) {
  const [page, setPage] = useState(currentPage);
  const [counts, setCounts] = useState<Record<Folder, number> | null>(null);
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState({ status: '', starred: false });
  const [offset, setOffset] = useState(0);
  const menu = usePopover();
  const [section, action, id] = page.split('/');
  const folder: Folder = section === 'sent' ? 'sent' : 'scheduled';

  useEffect(() => {
    const change = () => setPage(currentPage());
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  function navigate(next: string, replace = false) {
    const url = '/dashboard' + (next === 'scheduled' ? '' : '#' + next);
    if (replace) history.replaceState(null, '', url);
    else history.pushState(null, '', url);
    setPage(next);
    menu.setOpen(false);
    window.scrollTo(0, 0);
  }
  function openFolder(next: Folder, replace = false) {
    setSearch('');
    setFilter({ status: '', starred: false });
    setOffset(0);
    navigate(next, replace);
  }
  function back() { navigate(folder, true); }
  function afterSchedule(count: number, later: boolean) {
    openFolder('scheduled', true);
    setRevision(n => n + 1);
    setNotice(count + (count === 1 ? ' email' : ' emails') + (later ? ' scheduled' : ' queued for sending'));
  }

  if (action === 'compose') return <Suspense fallback={<main className="session-status">Opening composer…</main>}>
    <Compose onBack={back} onScheduled={afterSchedule} />
  </Suspense>;
  if (action === 'read' && id) return <MessageView id={id} account={account} onBack={back} />;
  if (action === 'queue') return <QueueView onBack={back} />;
  if (action === 'slack') return <SlackView result={id} onBack={back} />;

  return <div className="mail-app mailbox">
    <header className="mail-rail">
      <div className="rail-top">
        <a className="mail-wordmark" href="/dashboard" aria-label="Outbox home">outbox<span>.</span></a>
        <div className="profile-menu pop-anchor" ref={menu.ref}>
          <button className="profile-trigger" aria-expanded={menu.open} aria-label="Account menu" onClick={() => menu.setOpen(!menu.open)}>
            <Avatar account={account} />
            <span className="profile-lines"><strong>{account.name}</strong><span>{account.email}</span></span>
            <ChevronDown size={16} />
          </button>
          {menu.open && <div className="mail-popover account-options">
            <button onClick={() => navigate(folder + '/queue')}><Activity />Live queue</button>
            <button onClick={() => navigate(folder + '/slack')}><MessageSquare />Slack notifications</button>
            <button disabled={pending} onClick={onLogout}><LogOut />{pending ? 'Signing out…' : 'Sign out'}</button>
          </div>}
        </div>
        <button className="outline-action compose-action" aria-label="Compose new email" onClick={() => navigate(folder + '/compose')}>Compose</button>
      </div>
      <nav aria-label="Mail folders" className="folder-nav">
        <span className="nav-caption">Core</span>
        {(['scheduled','sent'] as const).map(name => {
          const Icon = name === 'scheduled' ? Clock3 : Send;
          return <button key={name} aria-current={folder === name ? 'page' : undefined} onClick={() => openFolder(name)}>
            <Icon size={17} /><span>{name === 'scheduled' ? 'Scheduled' : 'Sent'}</span>
            <span className="folder-count">{counts?.[name]?.toLocaleString()}</span>
          </button>;
        })}
      </nav>
      {error && <p className="error-message" role="alert">{error}</p>}
    </header>
    <MailList folder={folder} offset={offset} filter={filter} search={search} revision={revision}
      onSearch={value => { setSearch(value); setOffset(0); }}
      onFilter={value => { setFilter(value); setOffset(0); }}
      onOffset={setOffset} onCounts={setCounts} onOpen={mailId => navigate(folder + '/read/' + mailId)}
      onNotice={setNotice} />
    {notice && <Notice text={notice} dismiss={() => setNotice('')} />}
  </div>;
}
