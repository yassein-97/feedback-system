# RMC Design Feedback

RMC Design Feedback is a single-owner workspace for reviewing landing pages with clients. Projects can group multiple pages, with a separate version, round, approval, and publication record for each page. Clients can open a project overview or a direct page link without entering the staff workspace.

## Frontend structure

- `src/app/` defines the routes, starts the owner session, and loads the dashboard, review screen, and client portal on demand.
- `src/features/` keeps each workflow’s components, hooks, and styles close to their callers. The preview feature owns the iframe and its annotation overlay.
- `src/shared/` contains reusable UI, the API client, and polling for visible tabs. The root `shared/` folder contains contracts that both the frontend and the server use.
- `src/styles/index.css` defines the Tailwind theme and the workspace’s global styles. Use utilities in components and keep feature CSS alongside the feature when it handles browser behavior or integration styles.

## Local setup

Use Node.js 24.11 or newer in the 24.x release line, and npm. Node supplies the SQLite driver.

1. Run `npm ci`.
2. Copy `.env.example` to `.env` (`Copy-Item .env.example .env` in PowerShell or `cp .env.example .env` in a POSIX shell).
3. Set `OWNER_EMAIL` and optionally `OWNER_NAME` in `.env`. Run `npm run hash-password`, enter a password of 12–256 characters at the hidden prompt, and paste the printed `OWNER_PASSWORD_HASH=...` line into `.env` in place of the blank entry. Restart the server after configuration changes. Changing the email or password hash invalidates existing owner sessions.
4. Run `npm run dev` and open [http://localhost:5173](http://localhost:5173). Sign in with the email and password you configured.

Vite proxies `/api` and `/previews` to Express on port 3001 by default. The first launch applies the SQL migrations in `server/migrations/` and creates `data/margin.sqlite`. Run `npm run lint` and `npm run build` to check the source and build the frontend. To check the Vite production bundle locally with the default development configuration, stop `npm run dev`, run `npm run dev:api` in one terminal, then run `npm run preview` in another.

If the default web port is already in use, stop the existing development server or set `APP_ORIGIN=http://localhost:5174` and launch with `npm run dev -- --port 5174`. If Vite reports an existing process for this project that you need to leave running, add `--bypass-lock` to the alternate-port command.

## Review and sharing

1. Choose **New project** and select **Single Landing Page**, **Multiple Landing Pages**, or **Website**. Enter one public HTTPS URL for a single page. Multi-page projects start with two URL fields. Use **Add URL** for each additional page. To extend an existing project, choose **Add landing page** in the project library.
2. Use the sharing dialog that opens after creation or choose **Share project** from the project library. Choose a lifetime of 1–365 days and an optional review password of 12–128 characters. The default lifetime is 30 days. Choose **Generate link**, then **Copy link**. The link opens an overview where clients can select and review any active page in the project. Test in a separate browser profile and communicate any password separately.
3. When a client needs several projects, choose **Share multiple projects** in the project library and select the projects for their link. The client sees one card per project with its landing pages inside. Each link can expire, require a password, or be revoked independently.
4. New active reviews open in **Comment** mode. Use the bottom toolbar to switch between **Browse** and **Comment** or open **Feedback**. Phones always use their available preview width. **Mobile** on larger screens emulates 390 × 844 CSS pixels. Tap or click an element, activate it with the keyboard, or choose **General comment**. On phones, find **General comment** in **Preview options**. Write a comment and choose **Save** to post it. Tap outside, press Escape, or choose **Cancel** to discard the draft. Verified clients and signed-in staff can recover an encrypted draft in the same browser for up to 12 hours.
5. Select a pin to open the thread. Select a thread in the panel to locate its pin. The owner can reply, resolve, and reopen threads. All participants can read replies and statuses. The review checks for updates every five seconds and when the tab regains focus.
6. Use **Revoke link** to stop access or **Generate replacement** to rotate the token. Both end existing access through that link. Existing links without an expiry retain their original lifetime until revoked or replaced. The raw token is shown when generated and held in memory until the workspace reloads or the owner signs out. The database stores token and password hashes.
7. Use **Edit** or **Delete** on your own feedback while the round accepts writes. Previous versions are read-only. Use **Submit a correction in the current review** on an owned historical thread when the current round opens. Edit and delete history is retained. Staff can archive or restore pages in the landing page actions menu. Choose **Delete Page** to permanently remove a page from its project and end access to its review. Stored review and audit history is retained. Staff can also cancel a project and revoke its client links.
8. Search the project library by project name or landing page, and filter by sharing status. Use a project’s actions menu to rename it. From an owner review, use **Share** to manage the client link. Search feedback by author, comment, or reply.
9. To include a replacement asset, choose **Attach files** or drop images on the attachment area. Use the same controls under **Edit** to add, remove, or replace images, then save the edit. A comment can contain up to three PNG, JPEG, GIF, or WebP images of 5 MB each. The server checks image signatures, structure, and dimensions. Previously accepted SVG and PDF files remain available as downloads. Attachments are stored with their comment in SQLite and included in backups. Downloads require owner or scoped review access.
10. Deleting a comment updates the remaining numbers on the page and in the feedback panel. Search and status filters keep the numbers from the complete review so they continue to match the pins.
11. Open a thread to see the original viewport, scroll position, and anchor availability. On supported Chrome browsers, **Capture preview screenshot** asks to share the current tab and attaches only the controlled preview area. You can also attach a screenshot manually. Only the configured language, theme, text direction, and eligible element fragment can appear in saved URL context. [Chrome Element Capture documentation](https://developer.chrome.com/docs/web-platform/element-capture)

## Approval, notifications, and analytics

- Saving a comment marked as a required change moves that page to **Changes Requested** and records the feedback immediately.
- A client can use **Approve Page** on the first review of a landing page or after staff resolve all requested changes, including on a previously submitted round. A valid client review link grants page approval and any link password must be unlocked first. The server blocks approval while required feedback is open and asks clients to acknowledge any open optional feedback. Confirming approval moves only that page to **Approved**. A new review version requires fresh approval.
- The notification bell shows client comments and keeps unread alerts across reloads. A new comment also displays a brief alert while the owner workspace is open. Choosing a notification opens the corresponding review and thread. Previously posted comments appear as read activity.
- The owner API manages captured builds, review rounds, deadlines, and publication. Previously shared review links and version-specific feedback continue to open. Revision-limit exceptions require an explicit reason.
- Authorized approvers may optionally **Sign off viewport** at the displayed CSS size. Use **Revoke approval** with a reason before publication. Staff can record publication after the exact approved build goes live. Clients then use **Request a post-launch change**, which creates a separate request and draft.
- **Analytics** includes filterable page status, review metrics with sample sizes, exceptions, and a staff audit log. Reports and audit events have scoped CSV exports. Verified activity, ordinary link access, and final approval are distinct events. Staff can save private notes on a feedback thread. The repository has no connected CRM task source, so assignment, task synchronization, delivery, and overdue task reporting require that integration.

## Enable Google client identification

New comments use **Client reviewer** or the client's verified Google profile name. A client can enter a name separately when replying. When Google sign-in is configured, **Client identity** opens Google's account chooser and lets a client manage the connected account. After the client consents, comments and replies use their Google profile name and show a **Google profile** label. Access to the review still requires its share link.

1. In Google Auth Platform, configure [Sign in with Google](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) and create an OAuth client of type **Web application**. Add your review workspace origin under **Authorized JavaScript origins**. For local testing, add both `http://localhost` and `http://localhost:5173`. For production, add the deployed HTTPS origin.
2. If the Google app is in testing mode, add your test Google accounts to its audience. Configure its audience for external clients when you publish.
3. Set `GOOGLE_CLIENT_ID` in the server's `.env` and restart Express. The popup integration uses the public client ID and needs no client secret or redirect URI. Leave the value unset for display-name-only reviews.

The app verifies Google's ID token on the server. It retains the profile name and a hashed Google subject for attribution and ownership of feedback. For verified Gmail and Google Workspace identities, it also retains a hash of the confirmed address to match the owner-managed viewport sign-off list. Google photos and ID tokens are discarded. A browser can reuse the verified identity for up to 30 days. Signing in with the same Google account on another device restores ownership of verified feedback, subject to the round's edit policy.

In a page's **Share** dialog, add Gmail or managed Google Workspace addresses under **Viewport sign-off access** to allow those reviewers to sign off on individual viewport sizes. Clients can approve the page using their review link. Google sign-in adds optional reviewer attribution.

## Use published landing pages

The default supports publicly accessible HTTPS pages on any domain. Leave `PREVIEW_IMPORT_ORIGINS` unset or set it to `*` to use this mode. Set it to a comma-separated list of exact HTTPS origins, such as `https://lp.resultsmattercorp.com,https://possumranger.com.au`, to restrict imports. An empty value disables URL imports and keeps registered builds available. Restart Express after changing the setting.

Imports require publicly accessible HTML. Express rejects private, loopback, and other non-public network destinations and applies the same checks to redirects. Pages that require sign-in or block automated requests may fail to import. Give Express outbound HTTPS access to the sites you review.

URL projects choose their preview automatically. The review runs the saved page’s HTML, CSS, and scripts in an isolated frame. In **Browse**, clients can try menus, sliders, and animations. If the interactive review fails to connect, the tool opens the saved snapshot.

Pages with a supported iframe form run their original drawer, carousel, and other page scripts in an isolated preview. The form provider supplies the form’s appearance. In **Browse**, clients can open the drawer and use the carousel. Filling and submitting the form happen on the published page. If the interactive preview cannot connect, the saved snapshot keeps the inline form and supports the original `side_form` links. Moovs booking embeds are supported by default. Set `PREVIEW_FORM_FRAME_ORIGINS` to a comma-separated list of exact HTTPS form-provider origins to replace the default, or set an empty value to disable embeds. The form provider must permit framing by the review site.

Copied previews recognize common Google reCAPTCHA, hCaptcha, and Cloudflare Turnstile widgets on imported websites. Verification and form submission remain on the published page.

The interactive copy uses the same element IDs as the saved snapshot when both come from the same markup. Existing projects load the current source to initialize their interactive copy. For new projects the source is saved at import. Use a unique `data-review-id` on elements that should keep their pins across published revisions and preview versions.

The review copies load the publisher's font files and bring approved external SVG symbols into the preview document. Server-side asset fetches can use the imported page's origin and supported CDNs. If your site uses a separate icon CDN, add its HTTPS origin to `PREVIEW_ICON_ASSET_ORIGINS` and restart Express. Browser CORS rules still apply to requests inside the preview.

URL projects automatically get a thumbnail from the saved copy. Thumbnails are stored with the preview in SQLite. Chromium is used if installed for Playwright, with system Google Chrome as a fallback. On a server without either browser, install Chromium as the runtime user with `npx playwright-core install chromium`. On Linux, install any required system dependencies with `npx playwright-core install --with-deps chromium`. To use a specific browser binary, set `THUMBNAIL_BROWSER_EXECUTABLE`. Thumbnail capture loads assets from the imported page's origin and common font and stylesheet CDNs. Use `THUMBNAIL_ASSET_ORIGINS` for additional comma-separated HTTPS asset origins. If capture fails, the project remains available with a placeholder. On the next startup, the server retries thumbnails that are missing.

## Register a landing page build

1. Build the site as self-contained HTML, CSS, and JavaScript. Use relative URLs for bundled files. Published review artifacts block external resource and form requests. Third-party assets, APIs, embedded frames, and live form behavior require a supported offline alternative before a build can be used for approval.
2. Copy the built files into `previews/<id>/` with `index.html` at the top. Use an ID made of lowercase letters, digits, and hyphens, beginning with a letter or digit.
3. Add an entry to `previews/registry.json` and restart Express. An authenticated owner can capture the registered build with `POST /api/reviews/:projectId/versions` using its `previewId`, then activate it with `POST /api/reviews/:projectId/versions/:versionId/activate` using the current `expectedActive` version ID or `null` for a new page. Keep an existing preview ID registered as long as a project uses it.

   ```json
   [
     { "id": "spring-launch", "name": "Spring launch landing page" }
   ]
   ```

4. Add a unique, stable `data-review-id` to elements that should receive pins.

   ```html
   <a data-review-id="hero-cta" href="#pricing">See pricing</a>
   ```

IDs can include letters, digits, underscores, dots, colons, and hyphens. Start with a letter or digit and keep each ID at 128 characters or fewer. Preserve IDs across deployments and keep them unique in the rendered page, including responsive variants. Comments survive deleted, duplicate, hidden, or unidentified anchors and display **Position unavailable** until a unique, visible match returns. Anchors apply to the entry page for the registered preview, including hash navigation within it.

Register only builds and scripts you control, and keep private files out of the preview folders. Versioned reviews store the page build and a fallback review bridge in SQLite. The isolated frame uses the captured page files, and the review controls use the current bridge when available. Finish copying a build before capturing it. The capture limit is 40 MiB and 1,200 files. Capture errors leave the current review intact. Older registered reviews retain their legacy preview mode until staff activate a captured build.

## Database upgrade and rollback

Before starting the new server against existing data, stop writes and take a SQLite-aware backup of `margin.sqlite`. A raw copy requires a stopped process and a complete, consistent database, including any uncheckpointed WAL. Record the application revision and test the backed-up database in a separate `STORAGE_DIR` first.

Migrations `008` through `015` add project groups and types, single- and multi-project link grants, approver policies, frozen artifacts and review lifecycles, audit and retained feedback history, private notes, viewport sign-offs, and build thumbnails. Each previously stored page gets its own project group and a legacy version. Existing URLs, comments, attachments, and recorded approvals remain available. Legacy versions have no immutable artifact or verified approval decision backfilled. Historical timestamps and completed rounds that the previous app did not record remain unknown.

Migration `016` adds the reviewer identifier to new page approvals so the original reviewer can revoke their decision. Earlier approvals retain their stored history and revocation rules.

For a rollback, stop the new application, back up its current database, restore the pre-upgrade database into a separate directory, and point the previous application revision at that restored database. Verify access and records there before switching traffic. Any records created after the upgrade remain in the upgraded backup and require an explicit reconciliation if they must be transferred. The migration runner has no down command.

## Verify locally

Run `npm run lint`, `npm run build`, `npm test`, and `npm run test:browser`. The browser suite serves the production bundle through Express with temporary SQLite databases and uses the Playwright Chromium install or system Chrome. Set `BROWSER_TEST_EXECUTABLE` to choose a different compatible Chromium executable. Use a valid client review link to test page approval. Use a designated test Google account to check optional identity and viewport sign-offs manually.

## Publish to GitHub

Create an empty GitHub repository. From this directory, connect it as `origin` and push `main`. If this folder has no Git history, first run `git init -b main`, `git add .`, and `git commit -m "Initial project setup"`.

```sh
git remote add origin https://github.com/YOUR_ACCOUNT/YOUR_REPO.git
git push -u origin main
```

Git ignores `.env`, local SQLite files, `data/`, `node_modules/`, `dist/`, and Vercel CLI state. Commit `.env.example` and `package-lock.json` so a fresh checkout has the configuration template and the locked dependencies.

## Deploy on Vercel

Vercel serves the Vite build and runs Express as a Node Function under the same domain. Turso Cloud supplies the hosted SQLite-compatible database. Vercel Hobby and Turso Free are available for a personal trial within their included quotas. [Vercel Hobby](https://vercel.com/docs/plans/hobby) [Turso Free](https://turso.tech/pricing)

1. Import the GitHub repository root in Vercel with the **Vite** preset and Node.js 24.x. Use the repository's build settings. Vercel runs `npm run build && npm run db:migrate` and serves `dist`.
2. Use **Storage** in the Vercel project to add the **Turso** integration and connect a new Free database to **Production**. Confirm `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` are available to that environment. Connect a separate database for **Preview** deployments. Each deployment applies any missing SQL migrations to its configured database. [Turso on Vercel Marketplace](https://vercel.com/marketplace/tursocloud/database)
3. Add `OWNER_EMAIL` and `OWNER_PASSWORD_HASH` in **Environment Variables**. Generate the hash locally with `npm run hash-password`. Add `OWNER_NAME` and `GOOGLE_CLIENT_ID` if needed. Add `APP_ORIGIN` with the exact public URL if you use a custom domain. Otherwise, the app uses Vercel's production domain and each preview deployment's own domain.
4. Deploy, open `/api/health` on the app domain, sign in, and create a test project. Open its share link in another browser session, post a comment, and check that the comment survives a redeploy with the same database.

On Vercel, the bundled Chromium generates thumbnails in the Node function and saves them to Turso. When a page card first loads without a saved thumbnail, the server generates one from the saved preview or active captured version. Image uploads are limited to 3.8 MB per request within the 4 MB request budget. A fresh Turso database starts empty. Local development uses its existing SQLite file when the Turso variables are unset. [Vercel Function limits](https://vercel.com/docs/functions/limitations#request-body-size)

## Deploy one server

1. Run `npm ci` and `npm run build` on the deployment machine or in a build step. Ship `dist/`, `server/` including migrations, `shared/`, `previews/`, and the package files. Use `npm ci --omit=dev` to install runtime dependencies if the build ran elsewhere.
2. Configure `NODE_ENV=production`, `APP_ORIGIN=https://reviews.example.com` (your exact browser origin), the owner settings, and `STORAGE_DIR` with an absolute path to a persistent, writable volume. Keep configuration in the server environment or a server-only `.env`. Configure `PREVIEWS_DIR` if your registered builds live outside the app folder. The owner cookie uses HttpOnly, SameSite=Lax, and Secure in production.
3. Start `npm start` from the app directory. Put Express behind an HTTPS reverse proxy on the configured origin and forward all app, API, and preview paths. The default bind is `127.0.0.1:3001`. Set `API_HOST` and `API_PORT` for your host topology. If the proxy sanitizes forwarding headers and the app is reachable only through that proxy, set `TRUST_PROXY` to the proxy's address or subnet so rate limits use the client IP. For a same-host proxy, use `loopback`.
   Allow request bodies up to 16 MB on the proxy for comment uploads. Allow Express outbound HTTPS access to Google's verification endpoints if Google identification is enabled.
4. Keep the storage volume outside the app's public and preview folders, and preserve it across restarts and releases. Back up the database with a SQLite-aware backup or stop the process before taking a filesystem copy of the storage directory. Start a single Express process against the database. Use `GET /api/health` to check that the API can query SQLite.

The UI shows a share URL with the token in the fragment and sends the token to the review API in an Authorization header. Asset requests in the isolated iframe use a short-lived preview capability bound to the underlying grant or staff session. Redact `/previews/_versions/` capability paths, Authorization headers, and cookies from access logs. Grant revocation blocks subsequent review and asset requests.
