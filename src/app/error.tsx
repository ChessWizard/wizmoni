'use client';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="auth-page">
      <div className="panel auth-card stack">
        <h2>Something went wrong · Bir şeyler ters gitti</h2>
        <pre className="code">{error.message}</pre>
        <button type="button" className="btn" onClick={reset}>
          Try again · Tekrar dene
        </button>
      </div>
    </main>
  );
}
