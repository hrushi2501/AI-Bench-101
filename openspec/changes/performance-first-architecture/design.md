# System design

## Serving baseline and remaining work

- The recommendation page renders its form without a server-side catalog await. The picker uses bounded server search with debounce and cancellation. Verify the prompt-first homepage and remaining interaction states.
- Recommendations make at most one judge call with a four-second timeout. Catalog owns evidence queries. Response validation and request deadline propagation still need verification.
- The model profile loads ECharts on interaction and includes chart data in the initial profile payload. The page-wide nonce CSP requires dynamic rendering. Static shell work must preserve this security boundary.
- Redis and the database pooler are already wired. Their production latency, region placement, cache hit rate, and connection limits need measurement.

## Languages and module boundaries

| Area | Choice and style |
|---|---|
| Browser and serving | TypeScript, Next.js App Router and React. Keep routes thin, data access server-only, interactive components small, and state local to each interaction. Parse request and provider boundaries with Zod. |
| Recommendation domain | Pure TypeScript for eligibility, cohort selection, fallback ordering, and validation. Typed results distinguish ranked, clarify, unsupported, and unavailable states. Provider and storage calls sit outside this domain. |
| Collection and normalization | Python with Pydantic, Ruff, Pyright, and pytest. Source-specific functions fetch and map data. Shared validation and transactional publishing handle every source. Run collection separately from web requests. |
| Storage and publication | Reviewed SQL and Supabase Postgres are authoritative. Drizzle maps bounded reads. Redis handles cache and quota. Optional raw archives stay off the read path. |

Use direct module imports. Keep framework components, query code, and ranking rules independently testable. A runtime rewrite in Go or Rust would need a profile showing a CPU bottleneck that survives query, network, and rendering improvements.

## Serving design

1. Render the prompt, primary actions, and catalog navigation immediately. Defer live counts and model suggestions to independent Suspense boundaries. Keep the existing nonce protection. Cache validated data behind the shell and test CSP and hydration together. Consider static HTML only in a dedicated change with an equivalent security policy. [Next.js production checklist](https://nextjs.org/docs/app/guides/production-checklist) · [Next.js CSP guidance](https://nextjs.org/docs/app/guides/content-security-policy)
2. Keep canonical public list and search reads in the catalog module. Add a bounded server-side name and alias search with keyset pagination, input debounce, and cancellation. Keep selected items visible across searches. Verify query plans against realistic published data before choosing indexes.
3. Keep profile summaries and citations server-rendered. Fetch detailed chart data and import the existing chart code when a user opens it. Use tables for primary scores. Measure route JavaScript and network requests to verify the chart stays deferred. [Next.js lazy loading](https://nextjs.org/docs/app/guides/lazy-loading)
4. Resolve selected versions and fetch publication-scoped evidence as one bounded repository operation. Start with indexed SQL. Add a derived published evidence table only if measured join latency misses the database budget. Commit new evidence before switching the publication ID. Use that ID in server cache keys and verify CDN invalidation for public API responses independently.
5. Use at most one synchronous judge call. For a manually chosen task, load that task's evidence and let the judge assess the shortlist. In automatic mode, provide a bounded task list and evidence for the selected models, then validate the returned task, model IDs, and citations. If the evidence packet exceeds its budget, ask the user to pick a task. Enforce hard constraints in code, keep measurements sourced from the database, and return a labeled deterministic fallback when the task is known. Never cache or log prompts. Track judge quality, latency, token use, and fallback rate by version.

## Minimal component design

The homepage centers on **Describe your task**, **Choose models**, and **Compare**. Keep the initial screen to a single column, a readable type scale, and one primary action. Results appear immediately below the form. Each model card has its name, a short reason, and a disclosure for evidence and trade-offs.

Reuse shared form fields, buttons, status messages, model rows, and evidence disclosures. Prefer native inputs and details elements. Use an accessible combobox only for multi-select search. Keep visible focus, mobile-safe input sizing, zoom, and keyboard operation. Use reduced-motion support and short opacity or transform transitions where they communicate state. Review real mobile hardware. Use Superdesign for the component and mobile draft during implementation and test the accepted design in the actual app.

## Deployment and testing

Keep Vercel Node.js for web requests and place database-backed functions in the verified Supabase region. Retain transaction pooling with compatible driver settings. Keep staging and production credentials separate. Verify actual region and pool limits before configuration changes. Gate production promotion on staging smoke, read-only role isolation, and publication-aware cache checks. Keep application rollback compatible with forward SQL changes. [Vercel regions](https://vercel.com/docs/functions/configuring-functions/region) · [Fluid compute](https://vercel.com/docs/fluid-compute) · [Supabase connections](https://supabase.com/docs/guides/database/connecting-to-postgres)

- **Vitest** for table-driven ranking and capability rules, provider contract failures, aborts, and cache keys. Use recorded or synthetic labeled fixtures in CI.
- **pytest and disposable Postgres** for source contracts, duplicate replay, atomic publish failure, RLS, and schema parity. Verify hosted role isolation separately.
- **Playwright** for keyboard search, mobile layout, empty states, source links, timeout fallback, and chart loading on demand. Check accessibility with keyboard and screen reader spot tests.
- **Lighthouse and bundle reporting** in preview CI. Use real-user Web Vitals when traffic is sufficient. Use k6 against staging for cache hit, cache miss, cold start, and concurrent workloads with the judge stubbed. Run a separate bounded real-judge smoke and evaluation. [Core Web Vitals thresholds](https://web.dev/articles/defining-core-web-vitals-thresholds) · [k6 thresholds](https://grafana.com/docs/k6/latest/using-k6/thresholds/)
