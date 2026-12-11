import { useState } from 'react';
import { Brand } from './Brand';

export interface Account { id: string; name: string; email: string; avatar: string | null }
interface Props { account: Account; pending: boolean; error: string | null; onLogout: () => void }

export function Workspace({ account, pending, error, onLogout }: Props) {
  const [imageFailed, setImageFailed] = useState(false);
  return <div className="account-page">
    <header className="account-header">
      <Brand />
      <div className="account-actions">
        {account.avatar && !imageFailed
          ? <img className="avatar" src={account.avatar} alt="" referrerPolicy="no-referrer" onError={() => setImageFailed(true)} />
          : <span className="avatar initials" aria-hidden="true">{account.name.slice(0, 1).toUpperCase()}</span>}
        <div className="account-name"><strong>{account.name}</strong><span>{account.email}</span></div>
        <button type="button" className="quiet-button" disabled={pending} onClick={onLogout}>
          {pending ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
    </header>
    <main className="account-main">
      <h1>Your workspace</h1>
      <section className="profile-card" aria-labelledby="connected-account">
        <h2 id="connected-account">Connected account</h2>
        <dl>
          <dt>Sign-in method</dt><dd>Google</dd>
          <dt>Email address</dt><dd>{account.email}</dd>
        </dl>
      </section>
      {error && <p role="alert" className="error-message">{error}</p>}
    </main>
  </div>;
}
