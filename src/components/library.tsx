import Link from "next/link";
import { notFound } from "next/navigation";
import { getLibrary, type Library } from "@/lib/server/library/publications";

const titles = { skills: "Skills library", coding: "AI coding library" };

export async function LibraryIndex({ library, query }: { library: Library; query?: string }) {
  const snapshot = await getLibrary(library).catch(() => null);
  const term = query?.trim().slice(0, 80) ?? "";
  const entries = snapshot?.entries.filter(({ title, summary, kind }) =>
    `${title} ${summary} ${kind}`.toLowerCase().includes(term.toLowerCase()),
  ) ?? [];
  return (
    <main id="main-content" className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-3xl font-semibold">{titles[library]}</h1>
      {!!snapshot?.entries.length && (
        <form action={`/${library}`} className="mt-4 flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm">
            Search {library === "skills" ? "skills" : "coding resources"}
            <input name="q" defaultValue={term} maxLength={80} className="min-h-11 rounded border bg-background px-3" />
          </label>
          <button className="min-h-11 rounded border px-3">Search</button>
        </form>
      )}
      {!snapshot ? <p role="status">This library is temporarily unavailable.</p> : entries.length ? (
        <ul className="mt-6 grid gap-3">
          {entries.map((item) => (
            <li key={item.slug} className="rounded border p-4">
              <Link href={`/${library}/${item.slug}`} className="font-semibold underline">{item.title}</Link>
              <p className="mt-1 text-muted-foreground">{item.summary}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-muted-foreground">
          {snapshot.entries.length ? "No published entries match this search." : `There are no published ${library === "skills" ? "skills" : "coding resources"} yet.`}
        </p>
      )}
    </main>
  );
}

export async function LibraryDetail({ library, slug }: { library: Library; slug: string }) {
  const snapshot = await getLibrary(library);
  const item = snapshot.entries.find((entry) => entry.slug === slug);
  if (!item) notFound();
  return (
    <main id="main-content" className="mx-auto max-w-3xl px-4 py-10">
      <Link href={`/${library}`} className="underline">{titles[library]}</Link>
      <h1 className="mt-4 text-3xl font-semibold">{item.title}</h1>
      <p className="mt-2 text-muted-foreground">{item.summary}</p>
      <dl className="my-5 grid grid-cols-2 gap-2 text-sm">
        <dt>Version</dt><dd>{item.version}</dd>
        {item.kind !== "guide" && <>
          <dt>Compatibility</dt><dd>{item.compatibility ?? "Unverified"}</dd>
          <dt>License</dt><dd>{item.license ?? "Unverified"}</dd>
        </>}
      </dl>
      {item.sections.map((section, index) => <p key={index} className="mb-4">{section}</p>)}
      <a className="underline" href={item.source}>{item.kind === "guide" ? "Reference documentation" : "Upstream documentation"}</a>
    </main>
  );
}
