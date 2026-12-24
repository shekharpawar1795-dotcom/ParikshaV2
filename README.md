# Pariksha

[Deploy from Google AI Studio](docs/DEPLOY.md) · [Database and recovery](docs/OPERATIONS.md) · [Local benchmark](docs/BENCHMARKS.md)

Release 3 keeps the v2 database schema. Existing v2 databases need no schema migration. For v1, follow the offline upgrade in the recovery guide before switching traffic.

A bilingual practice test application for students and one designated administrator. The responsive exam view uses a question palette, language selector, review flags and local countdown. The branding and sample questions are illustrative. This is independent of MPSC.

## Run locally

Use Node 24 and npm. In this directory run

```sh
npm ci
npm run demo
```

The install builds the frontend when the client source is present. Run `npm run build` again after editing the UI or if install scripts were skipped. Open http://127.0.0.1:8080. Choose **Take free test**, read the instructions and tick the acknowledgement. Use **DS → Switch to admin → Admin** to create a series. Select **AD** to switch back. Paid cards have a simulated purchase. The six demo series reuse the same eight examples. Local demo data stays in demo.db. Set DEMO_FILE to a new filename to create a fresh local database.

To test registration, select the account initials and **Try email sign-in → Account → Register**. Enter a sample address, select **Send verification link**, then **Open demo email link**. Choose a password of 12 to 256 characters and sign in. The local demo shows links directly instead of sending mail. Use example addresses and test passwords only. Sign out and use **Back to local demo** to see the demo profiles again.

Demo mode accepts simulated identities. Keep it on loopback. Never proxy, publish or forward the demo port. The production command has no demo login or sample data.

## Project layout

| Path | Responsibility |
| --- | --- |
| `server.js` | AI Studio and Cloud Run entry point, port binding, health checks and shutdown |
| `src/client/` | React application, account screens, admin tools, exams and shared components |
| `src/server/` | HTTP routes, configuration, authorization, catalogue, billing, media and grading |
| `src/db/` | Turso client, SQL schema, batched writes and migrations |
| `src/shared/` | Pure question and scoring rules shared by the editor and server |
| `scripts/` | Configuration check, backup, restore, load simulation and browser checks |
| `tests/` | Application, data integrity and deployment regression tests |
| `public/` | Assets copied into the browser build |
| `docs/` | Deployment steps, database operations and benchmark scope |

Only the contents of `dist/` are served as static files. The server authorizes each protected resource and grades attempts. The admin editor and Excel libraries load on demand.

## Prepare a paper

1. Create a series and set the title, category, price, paid validity in days and default marks. Zero days means lifetime access. Validity starts when the payment is recorded and changes apply to new orders. A price of zero makes the series free. Enter a test name, duration and plain text instructions. The second instructions field is for Marathi.
2. Create questions manually, copy a question from the bank or choose Bulk import. Select Excel for mixed text rows, Image questions for image prompts, Image options for picture choices or Universal for mixed media. Download the template. Rename or clear columns under Customise and save the mapping if needed. Select all fields required for the chosen export. The default includes four choices. Enable E through J in custom columns for longer answer lists.
3. Use MCQ, MULTIPLE, TRUE_FALSE, NUMERIC, FILL_BLANK, MATCH or STATEMENT in Type. MATCH and STATEMENT use one coded choice. Put A or A,C in Answer, or TRUE or FALSE, a number, or a text answer. Use consecutive option letters. Provide an explanation. Both language fields are supported. Missing translations fall back to the other language. Use identical media for both languages or include both translations in one image.
4. Select a workbook with optional PNG, WebP or JPEG files, or one ZIP containing a workbook and images. Reference each image by its unique filename. Use trusted files only. Templates support subject, topic, tolerance, marks, penalty, unit and evaluation method. Imported rows are added to the current test for editing. Fix flagged rows before saving. Changing templates does not change previously imported questions. A draft must pass validation. Save before leaving the editor. Unpublishing hides the entire series.
5. Publish to make the series available. New attempts use the new version. Existing attempts keep their original content. Editing a reused question changes its copy in this test. Students can retake completed papers. Scores and explanations are available immediately after submission. This design is intended for practice, since students can share explanations after an attempt.

## Image storage

All new question, option and explanation images are stored in the same database as the tests. The local demo uses file-backed libSQL and the deployed app uses Turso. No image service credentials are needed.

- Select a still PNG, JPG or WebP up to 5 MB and 24 megapixels. The Node server checks and decodes the file, applies its orientation, removes metadata and converts it to WebP. The longest edge is at most 1,920 pixels. If the result still exceeds 512 KiB after compression, crop the diagram and upload again. Check small print in the preview before publishing.
- Each distinct optimised image is stored once in the media table as a BLOB. Each test version contains only references. Images load on demand. Each server process caches up to 256 images within 32 MiB and combines simultaneous reads for the same file. Each request still checks student authentication. Hosting bandwidth, database storage and cache misses count toward provider usage.
- Students can fetch only the images in their own attempt. Explanation images become available after grading. Never include the solution in a question or an answer choice. An image used in both places will be visible in the earlier context.
- Excel exports include references for reuse with the same database. For a different database, supply the original files and filenames. Back up the media table with the rest of the database. External links from an earlier installation need to be replaced with file uploads. Existing external files are not copied or deleted automatically.
- Files are saved when uploaded. Removing a reference from the editor leaves the file in storage to preserve existing versions. When reviewing unused storage, check all historical versions and outstanding edits before deleting anything.

## Marking

A question setting overrides the test, which overrides the series. Blank settings inherit. Penalty is a positive magnitude. Units are %, Fixed, 1/n and Off. A fixed value of 0 disables deductions. Use the denominator for 1/n. Empty responses earn zero. Numerical answers accept an absolute tolerance. Typed answers use case-insensitive comparison after trimming.

| Multiple answer method | Scoring |
| --- | --- |
| Exact | Only the full correct set earns credit. Every other attempted set incurs the penalty. |
| Partial | Correct subsets earn proportional credit. Any incorrect selection incurs one full penalty. |
| Partial without penalty | Correct subsets earn proportional credit. Any incorrect selection scores zero. |
| Per option | Proportional credit minus a penalty per wrong option, with a floor of minus one penalty. Selecting everything may earn credit. |

Totals can be negative. Rounding is for display. The server grades every paper.

## Production setup

Use a full-stack Node deployment through Google AI Studio with Google Cloud Run. Build with npm ci and npm run build, then use npm start and the platform PORT. A Dockerfile is included for Cloud Run. If the AI Studio project cannot import this source or supply the server secrets, deploy the same code to Cloud Run from source. A static upload alone cannot run the API. Share the published HTTPS URL after verification. Do not share an editor link.

Run npm commands from the source project. Production needs a fresh database or an offline migration of the previous schema. Use .env.example as the variable list. Use private runtime secrets in the deployment. Keep credentials out of the repository, the Vite bundle and chat. The production process requires Turso, Razorpay, administrator and origin settings. Run `npm run preflight` to check all required fields including SMTP. Incomplete mail settings disable registration and reset requests. Existing users can sign in. For testing use a separate Turso database and Razorpay test credentials.

- Set APP_ORIGIN to the exact public HTTPS origin without a trailing slash. Set ADMIN_EMAIL to the address controlled by the owner. Register that address in the application, open the verification email and set a password. Only the verified account matching ADMIN_EMAIL receives admin access. Secure the owner mailbox with two-factor authentication.
- Provide SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM from your email provider. Use a verified address or a display name with one email in angle brackets for SMTP_FROM. Port 465 uses implicit TLS. Port 587 requires STARTTLS. Test delivery, spam filtering, and the links on mobile before inviting students. The production server sends mail via SMTP and never returns a verification link to the browser.
- Accounts and sessions are stored in Turso. Passwords use salted scrypt. Registration and reset links expire after 30 minutes and work once. Password resets revoke prior sessions. The browser stores a seven-day Secure, HttpOnly session cookie. Each authenticated request performs an indexed session lookup. There are no session writes from the countdown. Email links should open on the same HTTPS origin as the application. Existing users from any earlier identity system require a separate verified migration to retain historical user IDs, purchases and results.
- Login and email requests have per-process limits. Set TRUST_PROXY_HOPS only if your reverse proxy is trusted and has a known, fixed hop count. Check client IP forwarding and apply edge limits before a large simultaneous sign-in. Ask students to register and sign in before a scheduled test.
- Supply TURSO_DATABASE_URL and TURSO_AUTH_TOKEN for a dedicated writable database. The server creates tables and indexes at startup. Use a region near the application, backups, budget alerts and restricted credentials.
- Set RAZORPAY_ID, RAZORPAY_SECRET and a separate WEBHOOK_SECRET. Enable automatic capture. Register the HTTPS endpoint /api/webhook for payment.captured, payment.failed, payment.refunded and refund.processed where supported. The backend prices purchases in paise, verifies the returned signature and fetches the provider payment, or accepts a verified capture webhook. A refund revokes that payment for future starts, including a partial refund. Existing attempts remain accessible. Refresh the catalogue if payment is pending. Reconcile orders with Razorpay before retrying a payment.
- Test registration, reset, admin permissions, real device checkout, webhook retries, failed payments, refunds and WhatsApp browser redirects in staging. Use live keys only after successful tests, merchant approval, a security review, and adding your contact, terms, privacy and refund policy information. Set service quotas, request limits at the edge, billing alerts and monitoring. The built-in API limiter is per process. Do not rely on it as the only traffic control.

## Performance and checks

The server caches public summaries for up to ten seconds and retains up to 24 immutable test papers per process. Prices and purchase rights are checked against the database. Starting a paper sends the questions once without answer keys or explanations. The local countdown sends no ticks to the server. Each change updates local browser storage. Only dirty answers sync approximately every 5.5–7.5 seconds, on hiding the tab, on reconnection, and more frequently near expiry. Submission includes the final responses before the server deadline. Updates use a revision check to prevent stale tabs from silently overwriting newer saves. Use one active tab and keep the connection available.

If the browser is closed, the server enforces the original deadline and grades the last saved responses when the attempt is next accessed. Responses that reach the server after expiry cannot count. Very slow connections, sleep or device shutdown can lose unsynced answers. A browser reload cannot extend the deadline. History displays up to 200 attempts. A series holds up to 100 tests. Each paper supports 1–500 questions and must be smaller than 3.5 MB of JSON. The editor stages papers individually. Published paper references are committed together. Review storage for older versions periodically.

```sh
npm run check
npm test
npm run load
npm run smoke
npm audit
```

The smoke test needs Linux Chromium at /usr/bin/chromium and runs against an isolated loopback demo. API tests exercise local file-backed libSQL with synthetic signed-in sessions. Account tests substitute an in-memory email sink and verify cookie settings, single-use links, expiry, reset and logout. Before a large exam, measure peak start, save and submit traffic against staging with the intended Turso plan, Google service limits and representative paper sizes. Verify p95 latency, failure rate, database rows read and written, and the cost per attempt. The local simulation does not establish production capacity.
