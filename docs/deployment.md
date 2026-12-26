# Deployment

This guide deploys Lietner the way https://lietner.app runs: a static site on Vercel, plus an optional Supabase project for sign-in and sync. Each service is optional:

- **Static site only.** You get a fully working guest-only app (IndexedDB, offline, no accounts).
- **Add Supabase.** Turns on sign-in and sync.
- **Add Sentry.** Turns on crash reports.

## Environment variables

Set these for **production only**. Preview deploys should leave them empty, so previews run guest-only. Google sign-in only works on origins you register anyway.

| Variable | Value | Needed for |
|---|---|---|
| `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` | Sign-in and sync |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase → Project Settings → API keys → publishable key | Sign-in and sync |
| `VITE_GOOGLE_OAUTH` | Set to `true` after configuring [Google sign-in](#google-sign-in) | Google redirect with PKCE |
| `VITE_GOOGLE_CLIENT_ID` | Web client ID for the existing popup flow | Optional when redirect mode is off |
| `VITE_SENTRY_DSN` | Sentry project DSN | Crash reports |

> **Never** put the Supabase secret or service-role key in Vercel, in `.env` files or in the repository. It bypasses row-level security.

## Your own domain

The production domain appears in a few static files. Replace `lietner.app` in:

- `index.html`: the canonical URL, Open Graph and Twitter tags, and JSON-LD.
- `public/robots.txt` and `public/sitemap.xml`.
- `vercel.json`: the `www` and `*.vercel.app` redirects.
- `privacy.html`, `terms.html` and `support.html`.

## Vercel

1. Import the repository as a new Vercel project. `vercel.json` already sets the build command (`npm run build`), the output directory (`dist`), clean URLs, security headers and asset caching.
2. Add your production domain. Add the `www` subdomain too, which `vercel.json` redirects to the apex domain.
3. Check which `*.vercel.app` hostname Vercel assigned. If it isn't `lietner.vercel.app`, update the `host` value in the second redirect in `vercel.json`.
4. Add the [environment variables](#environment-variables) to the Production environment.
5. Optionally, turn on **Web Analytics**. Production builds already call `inject()`.

The Vercel Git integration builds a preview for every pull request. No other setup is needed.

## Supabase

1. Create a project. Pick the region carefully: it can't be changed later. lietner.app uses `eu-west-1` (Ireland).
2. Apply the schema:

   ```bash
   npx supabase login
   npx supabase link --project-ref <project-ref>
   npx supabase db push
   ```

3. **Authentication → URL configuration**:
   - Set the Site URL to your production URL.
   - Allow the exact app root URL, including the trailing slash, for OAuth redirects. For this site use `https://lietner.app/`.
4. **Authentication → Providers → Email**:
   - Enable the email provider.
   - Set the email OTP length to `6` and the OTP expiry to `3600`.
5. **Email template and SMTP**: hosted templates aren't read from `config.toml`. Supabase's built-in sender is only meant for testing, so use a custom SMTP provider whose sending domain is already verified (SPF, DKIM, DMARC).
   - `scripts/push-auth-email.mjs` sets both through the Management API: Resend SMTP, the code-only template `supabase/templates/magic_link.html` and its subject for both **Magic Link** and **Confirm signup**, OTP length and expiry, the Site URL and the hourly email limit. Edit its constants for your own sender.
     ```bash
     npm run push:auth-email
     ```
     It asks for a Supabase access token and the Resend key with hidden input; `SUPABASE_ACCESS_TOKEN` and `RESEND_SMTP_KEY` in the environment also work.
     After template edits only: `npm run push:auth-email -- --templates-only`.
   - The email shows only the code, never a link: on iOS, links open Safari instead of the installed app.
   - Check by sending yourself a code. The email must contain six digits and no link.
   - When a send is refused, the app tells people to use Google or keep studying as a guest.
6. Optionally, **Authentication → Providers → Google**:
   - Enable it and paste the Web client ID under **Client IDs**.
   - Leave **Skip nonce check** off.
   - For redirect OAuth, enter the client secret in Supabase as described below.
7. Leave **Settings → API → Max rows** at the default `1000`. The sync engine pulls in pages of 1,000.

To pause new sign-ups without affecting existing accounts or guests, turn off **Allow new users to sign up**. New emails then see "New sign-ups are paused".

## Google sign-in

1. In Google Cloud, select the **Web application** OAuth client. Add the Supabase callback under **Authorized redirect URIs**. For Lietner production use `https://tpcsptccqgykwufprkto.supabase.co/auth/v1/callback`. For local testing add `http://127.0.0.1:54321/auth/v1/callback`.
2. Configure the consent screen with the homepage, support contact, privacy policy and terms. Use the `openid`, `email` and `profile` scopes.
3. In Supabase **Authentication → Providers → Google**, save the Web client ID and secret. Keep the secret server-side. Check **URL Configuration** for the exact app root URL.
4. Set `VITE_GOOGLE_OAUTH=true` and rebuild. This selects the redirect flow. Existing deployments with only `VITE_GOOGLE_CLIENT_ID` keep the Google Identity Services popup and its authorized JavaScript origins.
5. To run redirect sign-in locally, enable `[auth.external.google]` in the local config, export `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` for the CLI, and restart Supabase. Open `http://localhost:5173/` in the same browser tab for the full flow.

## Passkeys

Enable [Supabase passkeys](https://supabase.com/docs/guides/auth/passkeys) in **Authentication → Passkeys**. Use your app’s hostname as the relying party ID and its full HTTPS origin as the allowed origin. For example, Lietner uses display name `Lietner`, ID `lietner.app` and origin `https://lietner.app`. Keep this ID stable so enrolled keys continue working. The app checks Supabase Auth settings before showing controls. No database migration or frontend flag is needed.

The local stack uses `localhost` and allows ports 5173, 5175 and 4173. Use the hostname `localhost` for the app. After email or Google sign-in, go to **Settings → Passkeys → Add a passkey**, sign out and sign in with the new key. Check that the same decks return. Email remains available for recovery.

Run `npm run test:auth` with local Supabase and Playwright Chromium installed. The suite uses Mailpit, a virtual authenticator, and simulated Google redirects. Verify the real Google consent screen and callback separately after configuring the OAuth client.

## Sentry (optional)

1. Create an organization in the data region you want. lietner.app uses the EU region. Then create a Browser JavaScript project.
2. Under **Settings → Security & Privacy**, turn on **Prevent storing of IP addresses**. Leave Session Replay off.
3. Put the DSN in `VITE_SENTRY_DSN`.

The client already turns off every `dataCollection` category and strips anything that could carry card text (see `src/telemetry/scrub.ts`).

## Content-Security-Policy

`vercel.json` ships the policy as `Content-Security-Policy-Report-Only`. To enforce it:

1. Replace the Supabase host in `vercel.json` (`tpcsptccqgykwufprkto.supabase.co`, the one lietner.app uses) with your own project's. If your Sentry project isn't in the EU region, change the `*.ingest.de.sentry.io` host too.
2. Optionally, append `; report-uri <endpoint>` to collect violation reports. Sentry provides one under **Project Settings → Security Headers**.
3. Use the app for a while: sign in with email and Google, sync, review, go offline.
4. If no violations show up, rename the header key to `Content-Security-Policy`.

## Legal pages

`privacy.html` and `terms.html` are plain-language drafts. Highlighted placeholders (`[OPERATOR NAME]`, `[POSTAL ADDRESS, COUNTRY]`, `[GOVERNING LAW]`, transfer mechanisms and retention periods) must be filled in by whoever operates the deployment. Have someone qualified review both before going live. They are templates, not legal advice.

## Operating notes

- Run `npx supabase db dump -f backup.sql` before every schema migration. The Supabase Free plan has no automatic backups.
- Free Supabase projects pause after a week without database activity. While paused, the app keeps working and shows "Sync paused". Sync resumes once you restore the project.
- Before a release, run the data-loss scenarios covered by the sync tests on real devices: concurrent offline edits, deleting a deck while another device edits it, first sign-in with existing decks, sign-out with unsynced changes, account deletion, and a backend outage.
