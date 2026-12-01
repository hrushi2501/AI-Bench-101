"use client";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return <main className="mx-auto max-w-5xl px-6 py-16">
    <h1 className="text-2xl font-semibold">Something went wrong.</h1>
    <p className="mt-3 text-muted-foreground">Please try again.</p>
    <button onClick={reset} className="mt-5 rounded-md bg-primary px-4 py-2 text-primary-foreground">Retry</button>
  </main>;
}
