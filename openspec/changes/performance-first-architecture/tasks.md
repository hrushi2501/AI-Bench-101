## 1. Establish baseline

- [ ] Pin the OpenSpec CLI version for the project and validate this change.
- [ ] Measure production-build route JavaScript, shell paint, cold and warm staging timings, cache hit rate, database query time, and judge p95 and fallback rate.
- [ ] Record test device, throttle, location, fixture size, and request mix with the results.

## 2. Reduce work before interaction

- [ ] Render the prompt-first shell with deferred summary and model suggestions.
- [ ] Reuse form, model picker, status, and evidence components. Verify mobile and keyboard interactions.
- [ ] Introduce bounded catalog search and ensure chart code and data load only on demand.

## 3. Optimize serving and recommendations

- [ ] Put catalog and recommendation reads behind focused server modules and verify query plans.
- [ ] Align staging regions and pooler configuration, then measure under cache-hit, cache-miss, and concurrent loads.
- [ ] Replace the sequential judge calls with the bounded one-call workflow, preserving evidence checks and fallback.
- [ ] Test cache invalidation, reader isolation, publish failure, and rollback compatibility.

## 4. Verify and archive

- [ ] Map automated tests to each spec scenario and compare against the captured baseline.
- [ ] Review real mobile behavior, repeat staging tests, and record actual performance and quality evidence.
- [ ] Promote only after the release checks pass. Sync verified behavior into the main specs and archive the change.

Workflow: [OpenSpec workflows](https://github.com/Fission-AI/OpenSpec/blob/main/docs/workflows.md).
