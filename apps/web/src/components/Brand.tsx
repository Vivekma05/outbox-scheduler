export function Brand() {
  return (
    <a className="brand" href="/" aria-label="Outbox home">
      <span className="brand-symbol" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none">
          <path d="M4 9h16v11H4zM4 9l8 6 8-6M12 3v6m-3-3 3 3 3-3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span>outbox<span className="brand-period">.</span></span>
    </a>
  );
}
