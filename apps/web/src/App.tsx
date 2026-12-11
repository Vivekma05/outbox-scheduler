import { useEffect, useState } from 'react';
import { Brand } from './components/Brand';
import { GoogleMark } from './components/GoogleMark';
import { api, ApiError } from './lib/api';
import { Workspace, type Account } from './components/Workspace';

const signInMessages: Record<string, string> = {
  expired: 'That sign-in request expired. Please try again.',
  cancelled: 'Google sign-in was cancelled.',
  failed: 'Google could not verify your account. Please try again.',
  unavailable: 'Sign-in is temporarily unavailable. Please try again.',
};

export function App() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    const reason = new URLSearchParams(location.search).get('signin') ?? '';
    return Object.hasOwn(signInMessages, reason) ? signInMessages[reason]! : null;
  });
  const [account, setAccount] = useState<Account | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function restore() {
      try {
        const { user } = await api<{ user: Account }>('/auth/me');
        if (!active) return;
        setAccount(user);
        history.replaceState(null, '', '/dashboard' + location.hash);
      } catch (cause) {
        if (!active) return;
        if (!(cause instanceof ApiError && cause.status === 401)) {
          setPhase('failed');
          return;
        }
        history.replaceState(null, '', '/');
      }
      setPhase('ready');
    }
    void restore();
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    document.title = account ? 'Workspace · Outbox' : 'Sign in · Outbox';
  }, [account]);

  async function signIn() {
    setPending(true);
    setError(null);
    try {
      const { url } = await api<{ url: string }>('/auth/google');
      window.location.assign(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to connect. Please try again.');
    } finally {
      setPending(false);
    }
  }

  async function signOut() {
    setPending(true);
    setError(null);
    try {
      await api('/auth/logout', { method: 'POST' });
      setAccount(null);
      history.replaceState(null, '', '/');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not sign out. Please try again.');
    } finally {
      setPending(false);
    }
  }

  if (phase === 'loading') return <main className="session-status" role="status">Opening your workspace…</main>;
  if (phase === 'failed') return <main className="session-status">
    <p role="alert">Could not load your workspace.</p>
    <button className="quiet-button" onClick={() => { setPhase('loading'); setAttempt(value => value + 1); }}>Try again</button>
  </main>;
  if (account) return <Workspace account={account} pending={pending} error={error} onLogout={signOut} />;

  return (
    <div className="login-page">
      <header className="page-header">
        <Brand />
        <span className="header-caption">A little more reach.</span>
      </header>

      <main className="login-main">
        <div className="login-content">
          <div className="workspace-label"><span /> YOUR OUTREACH WORKSPACE</div>
          <section className="login-card" aria-labelledby="login-title">
            <div className="welcome-icon" aria-hidden="true">
              <svg viewBox="0 0 32 32" fill="none">
                <rect x="5" y="8" width="22" height="17" rx="4" stroke="currentColor" strokeWidth="1.6" />
                <path d="m6 10 10 8 10-8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M23 4v6m-3-3h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </div>
            <h1 id="login-title">Good to see you.</h1>
            <p className="login-description">Your next conversation starts here.<br />Sign in to your email workspace.</p>

            <button className="google-button transition-colors disabled:cursor-wait" type="button" onClick={signIn} disabled={pending} aria-describedby={error ? 'login-error' : undefined}>
              {pending ? <span className="spinner" aria-hidden="true" /> : <GoogleMark />}
              <span>{pending ? 'Connecting…' : 'Continue with Google'}</span>
              {!pending && <span className="button-arrow" aria-hidden="true">↗</span>}
            </button>

            {error && <p className="error-message" id="login-error" role="alert">{error}</p>}

            <div className="card-divider" />
            <p className="login-note">
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1.5 13 3v4.5c0 3-5 6-5 6s-5-3-5-6V3l5-1.5Z" stroke="currentColor" strokeWidth="1.1" /><path d="m5.5 7.5 1.7 1.7 3.3-3.4" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" /></svg>
              One secure sign-in. Everything in one place.
            </p>
          </section>
          <p className="below-card">Thoughtful outreach. Right on time.</p>
        </div>
      </main>

      <footer className="page-footer">
        <span>Built for better conversations.</span>
        <span className="footer-wordmark">OUTBOX LABS</span>
      </footer>
    </div>
  );
}
