## Foundation

- [x] Add runtime profiles and authenticated internal endpoints.
- [x] Route public Web calls through Catalog and Recommendations in split mode.
- [x] Add server-side name and slug search and preserve the shortlist across searches.
- [x] Bound the judge to one call and reject unsupported reorderings.
- [x] Add the Python pilot job image with credential-free validation by default.

## Verification

- [x] Cover route isolation, credential scopes, and one-call evidence ordering with Vitest.
- [x] Verify the local pilot in credential-free mode.
- [ ] Run OpenSpec CLI validation and browser tests where the CLI and local listeners are available.
- [ ] Build and run the job image against a container daemon.

## Cutover

- [ ] Add reviewed SQL for atomic snapshots, alias search, and publication-scoped cursors.
- [ ] Test hosted role isolation, cache withdrawal, and rollback on staging.
- [ ] Provision separate projects, run mixed-version and load checks, and promote.
- [ ] Give the publisher a restricted role and schedule the first replay-safe adapter.
