import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="auth-page">
      <div className="panel auth-card stack">
        <h2>404</h2>
        <p className="muted">This page does not exist. · Bu sayfa yok.</p>
        <Link href="/" className="btn">
          wizmoni
        </Link>
      </div>
    </main>
  );
}
