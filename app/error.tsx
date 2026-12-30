"use client";
export default function ErrorView({ reset }: { reset: () => void }) {
  return (
    <main>
      <h2>Couldn’t load the board.</h2>
      <button type="button" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
