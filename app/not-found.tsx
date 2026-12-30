import Link from "next/link";

export default function NotFound() {
  return (
    <>
      <header className="site-header">
        <Link href="/" className="brand-link">
          <svg width="32" height="28" viewBox="0 0 36 32" aria-hidden="true">
            <path
              d="M18 16C4 -8 -5 34 14 21M18 16C32 40 41 -2 22 11"
              stroke="currentColor"
              strokeWidth="5"
              fill="none"
              strokeLinecap="round"
            />
          </svg>
          LendLoop
        </Link>
      </header>
      <main id="main" className="state-page">
        <div className="empty state-card">
          <h1>Page not found.</h1>
          <p>The page you asked for does not exist.</p>
          <div className="actions">
            <Link href="/" className="btn-link">
              Back to LendLoop
            </Link>
          </div>
        </div>
      </main>
    </>
  );
}
