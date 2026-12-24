# Pariksha load test

A local Node 24 server used a temporary file-backed libSQL database. Each of 500 distinct authenticated sessions started the same 100-question bilingual paper, saved three increasing answer batches, and submitted once. The client checked unique attempt IDs, absence of answer keys during the test, all save revisions, preserved responses, finite scores and the stored completion count. Each phase was sent as a simultaneous burst. There were 2,500 successful requests and 500 stored results in each measured run.

| Phase | Before batching, p95 | After batching, p95 | After batching, p99 |
| --- | ---: | ---: | ---: |
| Start | 4,317 ms | 2,549 ms | 2,565 ms |
| Save 1 | 2,214 ms | 796 ms | 826 ms |
| Save 2 | 2,191 ms | 941 ms | 964 ms |
| Save 3 | 2,189 ms | 535 ms | 554 ms |
| Submit | 5,178 ms | 2,060 ms | 2,068 ms |

p95 is the time by which 95% of that phase's requests finished. This compares individual writes with grouped writes and a combined eligibility and start query on the new schema. Single runs can vary. The measurements exclude registration, email, payment, image downloads, internet latency, production quotas and hosting cold starts. They do not predict hosted capacity or cost.

## Release 3 rerun

A fresh local burst with 500 sessions completed all 2,500 requests with zero errors and stored 500 results. The start p95 was 2,123 ms. The three save waves had p95 times of 589 ms, 518 ms and 430 ms. The submit p95 was 1,892 ms. This was a separate run on local libSQL. Differences between runs are not evidence that folder changes improved throughput.

## Repeat locally

```sh
npm ci
npm run build
npm run check
npm test
npm run smoke
STUDENTS=500 npm run load
```

The browser checks require Linux Chromium. The load harness uses loopback port 8167 and a temporary database. The migration and release tests cover 50 papers with 100 assignments each, 100 distinct source questions reused across the papers, a one-question edit, concurrent publication, payment replay, refund ordering and restoration.

## Hosted staging test

Use a dedicated staging deployment with its own database, payment test mode and synthetic accounts. Running the staging mode creates actual attempts and results, consumes quota and can incur costs. Start small and increase gradually. The script only targets a supplied HTTPS origin in staging mode. It never places an order.

Create an access-restricted JSON file outside the project containing a test reference and one fresh staging session value per synthetic student. Use the raw values of the staging session cookies only. Never use real student cookies. Each student needs access to the same free published test and no active attempt. Use the s, p, v values from a staging start request.

```json
{"test":{"s":"series-id","p":"paper-id","v":1},"sessions":["replace-with-a-test-session-value"]}
```

```sh
STAGING_ORIGIN=https://staging.example.com STAGING_FIXTURE=/private/staging-sessions.json STAGING_CONFIRM=dedicated STUDENTS=1 npm run load -- --staging
```

Record errors and p95 at each step. Compare Turso reads, writes, transfer and storage deltas with successful attempts. Check Cloud Run instance count, throttling, memory, cold starts and request latency. Test representative mobile networks and image-heavy papers separately. Stop increasing load on error, latency or budget regressions. Invalidate synthetic sessions after testing. No hosted test was performed in this workspace.
