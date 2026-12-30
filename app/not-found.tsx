import Link from "next/link";

export default function NotFound() {
  return (
    <main>
      <h1>Page not found.</h1>
      <p>The page you asked for does not exist.</p>
      <p>
        <Link href="/">Back to LendLoop</Link>
      </p>
    </main>
  );
}
