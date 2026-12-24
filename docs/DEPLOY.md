# Deploy Pariksha with Google AI Studio and Cloud Run

## 1. Prepare the project

Use the folder containing `package.json`, `server.js`, `index.html`, `src/` and `public/` as the project root. Keep all of them together. The production launcher is `node server.js`. It reads settings from the server environment. Node 24 is recommended.

If updating a GitHub checkout from the flat v2 layout, use the supplied patch on a clean branch or replace the source with the contents of the v3 ZIP. Extracting on top of v2 can leave obsolete source files. Keep any local `.env` and demo database outside your new folder until you need them. The Turso schema is unchanged from v2. For a v1 database, follow [the migration guide](OPERATIONS.md) first.

## 2. Set private values

In your AI Studio project, use its server settings for environment variables and secrets. Labels vary by account. Keep all credentials out of prompts, source, public variables, screenshots and build logs. Rotate any payment key pair, webhook secret or Turso token previously shared in a log. If a key is shared with another application, coordinate its replacement there as well.

| Server setting | How to fill it in |
| --- | --- |
| `APP_ORIGIN` | Paste the HTTPS address students will use, without a path. If AI Studio sets the correct `APP_URL`, leave `APP_ORIGIN` empty. An explicit origin takes priority. |
| `ADMIN_EMAIL` | Your real email address. Register this exact address and verify it to become the admin. |
| `TURSO_DATABASE_URL` | Copy the database URL from Turso. Use the `libsql://` URL for backup support. |
| `TURSO_AUTH_TOKEN` | A private token with write access to this database. |
| `RAZORPAY_ID` and `RAZORPAY_SECRET` | Use a matching test key pair from Razorpay while setting up. |
| `WEBHOOK_SECRET` | A separate random secret shared with your Razorpay webhook. |
| `SMTP_HOST` and `SMTP_PORT` | For Gmail, use `smtp.gmail.com` and `587`. Port 465 uses implicit TLS. |
| `SMTP_USER` and `SMTP_PASS` | For Gmail, use your full email address and a Google App Password with spaces removed. Enable 2-Step Verification and open [App Passwords](https://myaccount.google.com/apppasswords) if your account supports it. For a transactional email service, use its SMTP credentials. |
| `SMTP_FROM` | A verified sender, either the email alone or `Pariksha <your-address@your-domain.com>`. |
| `TRUST_PROXY_HOPS` | Optional. Leave unset until the reverse proxy path and IP forwarding are verified. |

Cloud Run supplies `PORT` automatically. This service listens on all interfaces, defaulting to 3000 in production. Demo identities only work with `npm run demo` on loopback. Cloud Run demo startup is rejected.

If using the same service as before, the origin in the supplied deployment log was `https://pariksha-1-470313583675.asia-southeast1.run.app`. Recheck it if you create a new service.

## 3. Check settings and deploy

1. Open the full-stack app in AI Studio. Import or sync the updated project using the source option available in your account. Check that the file tree includes the new `src/db/schema.sql` and root launcher. A GitHub push alone might not refresh the AI Studio project.
2. Use `npm ci` for installation. When client source is present, the install also builds the UI. If your platform skips lifecycle scripts or copies source later, run `npm run build` once the source is available. The supplied ZIP also includes the compiled `dist/` for environments that run the launcher directly.
3. Run `npm run preflight` in an environment that has the runtime settings. For a local check, copy `.env.example` to `.env`, enter values privately and run the command in PowerShell. It checks names and formats without connecting to providers. Do not add this command to a build stage where runtime secrets are unavailable.
4. Deploy through AI Studio. The service can launch with `node server.js` or `npm start`. If the Starter Tier blocks editing Cloud Run, make the settings in AI Studio before deploying. If your account cannot supply private runtime settings there either, use a Cloud Run project with configuration access. Its source deployment can build the included Dockerfile. This may require billing.
5. Open the service URL with `/healthz` appended. A 200 response confirms the listener is up. Then open `/readyz`. A 200 confirms application initialization and complete mail configuration. These checks do not send mail or charge a payment. A TCP startup probe alone can pass before Turso initialization finishes.
6. Configure the Razorpay webhook at your origin plus `/api/webhook`. Use the same webhook secret, enable automatic capture and subscribe to `payment.captured`, `payment.failed`, `refund.processed` and `payment.refunded` where offered.
7. Verify the admin email, publish a small test, then use a separate student account to register, reset a password, buy with test credentials, submit a paper and check the result. Verify delivery of the capture and refund notifications. Use separate live credentials and a live webhook when ready.

## Troubleshooting

| Symptom | Next step |
| --- | --- |
| Port error or exit 1 | In the failed revision's container logs, find the first application message. Correct every setting listed under “Missing or invalid server settings”. |
| Missing dist/index.html | Build the client in the project root and retain `dist/` alongside `server.js`. |
| Error initializing Turso | Check the URL and write token, outbound connectivity and foreign key enforcement. Review the migration guide for v1. |
| Health responds but readiness stays at 503 | Check for the mail warning or database initialization failure. Missing SMTP configuration leaves sign-in available. New registration and reset requests are blocked before writing any data. |
| Ready but no email arrives | Check your provider's authentication and verified sender, delivery logs, spam folder and sending quotas. |
| Requests return 403 | Verify that the URL in the browser exactly matches the configured origin and that you are using the verified admin account for admin operations. |

The previous Starter Tier service configuration allowed one instance. Measure hosted performance with your actual plan before promising a large simultaneous exam. See [performance notes](BENCHMARKS.md).
