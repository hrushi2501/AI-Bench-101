# Bench 101 web application

- Read `RESEARCH_PLAN.md` and relevant research documents before implementing catalog features.
- Use Next.js App Router, TypeScript and server components by default. Make components client-side only when browser interaction requires it.
- Keep database URLs and cache credentials in server-only modules. Never put administrative database credentials in browser code.
- The reviewed SQL in `research/` is the authoritative database schema. Drizzle mappings are consumers of that schema; do not use schema push or destructive migration commands.
- Public model claims must reference validated, published and redistributable evidence. Do not fill missing scores, cost, latency or provenance with invented values.
- Keep MongoDB optional and outside the ordinary catalog read path. Redis is a cache, never canonical storage.
- Prefer bounded payloads, keyset pagination, on-demand charts and targeted cache invalidation.
- Keep code simple; use existing components and dependencies before introducing abstractions.
- For UI iteration, consult project-local design skills where available and ensure keyboard access, visible focus, readable contrast and responsive layouts.
