import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { connection } from "next/server";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Bench 101", template: "%s | Bench 101" },
  description: "Evidence-backed AI model comparisons, strengths, trade-offs and limits.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#fafafa",
  colorScheme: "light",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  await connection();

  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col antialiased">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <header className="sticky top-0 z-30 border-b border-border bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
          <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
            <Link
              href="/"
              className="pressable inline-flex min-h-11 items-center rounded-md px-1.5 text-base font-semibold tracking-tight text-foreground"
            >
              Bench 101
            </Link>
            <nav aria-label="Primary" className="flex flex-wrap items-center justify-end gap-x-2 text-sm">
              <Link
                href="/models"
                className="pressable hover-surface inline-flex min-h-11 items-center rounded-md px-3 font-medium text-foreground"
              >
                Models
              </Link>
              <Link href="/skills" className="pressable hover-surface inline-flex min-h-11 items-center rounded-md px-2 font-medium">Skills</Link>
              <Link href="/coding" className="pressable hover-surface inline-flex min-h-11 items-center rounded-md px-2 font-medium">Coding</Link>
            </nav>
          </div>
        </header>
        <div className="min-w-0 flex-1">{children}</div>
        <footer className="border-t border-border bg-background pb-[env(safe-area-inset-bottom)]">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p>Bench 101 — Evidence-backed AI model discovery.</p>
            <p>Only published models and redistributable benchmark snapshots are shown.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
