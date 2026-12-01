export default function Loading() {
  return <main aria-busy="true" aria-label="Loading models" className="mx-auto max-w-5xl px-6 py-16">
    <div className="h-10 w-72 animate-pulse rounded bg-muted" />
    <div className="mt-8 space-y-3">{Array.from({ length: 5 }, (_, i) => <div key={i} className="h-12 animate-pulse rounded bg-muted" />)}</div>
  </main>;
}
