# Codex implementation prompt

You are a senior full-stack engineer working inside my existing landing-page feedback and client approval application. Your task is to inspect the current repository and implement the selected enhancements end to end, not to scaffold a replacement application or merely write an implementation plan.

## Context and non-negotiable constraints
Extend the existing agency landing-page review portal; do not replace it. The current workflow already supports client share links, Browse/Comment modes, element-pinned comments, image attachments, comment deletion, revision requests and client acceptance. Preserve those behaviors and integrate the selected enhancements. The external client experience must remain separate from the internal CRM.

Scope: sections 03, 04, 06, 08, 09, 10, 12, 13 and the selected edge cases. No new advertising, deployment automation, AI, voice/video or unrelated modules. Publication state is used only for approval and change-request safeguards. P0 = required foundation; P1 = follow-on within the agreed scope. Defaults are proposals to adapt to the existing codebase.

Read AGENTS.md (if present), repository documentation, existing routes, database migrations/models, authentication, preview/annotation architecture, task integration, UI components/design tokens, and tests. Inspect git status and preserve unrelated changes. Detect the actual stack; do not assume Laravel, React or any particular framework. Reuse existing components, patterns, styles, services, job queues and conventions. Keep existing functionality and URLs backward compatible; do not redesign the portal or expose CRM navigation/internal data to clients. Avoid new dependencies unless justified. Do not overwrite environment secrets, deploy to production, reset databases or delete data.

First produce a concise gap analysis and implementation sequence mapped to the requirement IDs below, then proceed with implementation in small, verifiable increments. Do not stop at planning. If a feature already exists, verify and harden it rather than duplicate it. Where a critical integration is unavailable, implement the safe supported boundary, document the blocker and continue independent work; do not fake success or create a second task system. Use reasonable conservative defaults for non-blocking ambiguities and document them.

## State model
Draft -> active review version -> changes requested / review locked -> implementation -> new version -> re-review -> approved. Deployment is a separate state; after publication, changes use a new change request. Keep project, page, version, review round, comment/task and approval states separate.

Use existing names where possible; map them to these semantics. Suggested entities, only where not already present: Project, LandingPage, PageVersion, ReviewRound, Comment/CommentRevision, ElementAnchor, Attachment, Approval, ReviewGrant, TaskLink, ChangeRequest and AuditEvent. Ensure project/page ownership and version/round consistency with database constraints and application policies. Store UTC timestamps with display timezone. Keep client-facing data minimal.

## Functional requirements

### 03. Version Control & Revision Management
- **V01 [P0] Immutable review versions:** Create a numbered, timestamped version per landing page. Preserve the actual approved/reviewed build, assets and relevant rendering configuration, not just a URL or comment history. Keep the active review stable while designers edit a separate draft.
- **V02 [P0] Version history and links:** Show version name, number, author, date, review status and comments. Use a persistent page link for the current review and a version-specific link for history. Old versions are read-only and show a latest-version banner.
- **V03 [P0] Version-bound feedback and approvals:** Bind feedback to its originating version and approval to the exact version/build. New versions require fresh approval. Keep earlier approvals as historical records. Carry unresolved feedback forward by reference without overwriting the original.
- **V04 [P1] Revision tools:** Provide revision summaries, side-by-side comparison at matching viewport sizes, and rollback as a new draft/version. Allow configurable revision limits; never silently delete historic versions.
- **V05 [P0] Safe version publishing:** Create and activate versions transactionally; enforce unique per-page version numbers and one active review version. Do not expose a partially captured build. Report capture failures and retry safely.

### 04. Responsive & Device Review
- **D01 [P0] Responsive preview:** Offer desktop, tablet and mobile presets with visible viewport dimensions, actual responsive rendering and browse/comment modes. Support real mobile browsers, touch selection and scrolling.
- **D02 [P0] Device-specific feedback:** Store page/version, CSS viewport size, browser/OS where available, element anchor, relative coordinates, scroll position, safe URL parameters and a screenshot when supported. Show the original context when opening a comment.
- **D03 [P0] Adaptive pin positioning:** Recalculate pin locations after resize, scroll and layout changes. Do not show a mobile-only issue as though it occurred on desktop. Clearly label the original viewport and allow switching to it.
- **D04 [P1] Extended preview controls:** Support custom viewport dimensions, portrait/landscape, full-screen clean preview and optional device-specific sign-off. Distinguish emulated viewports from testing on real devices.

### 06. Project & Multiple Landing Pages Management
- **P01 [P0] Project review portal:** One secure project link lists its permitted landing pages with thumbnail, name, current version, review state and outstanding comments. Provide direct page links and navigation between pages.
- **P02 [P0] Independent page lifecycle:** Each page has independent review rounds, versions, approvals, comments and deployment state. Calculate project progress from eligible active pages; permit partial approval and handoff without approving other pages.
- **P03 [P1] Page administration:** Allow authorized staff to archive and restore pages, or duplicate a page as a new draft without copying approvals, reviewer grants or comments by default. Exclude archived pages from active progress.

### 08. Feedback Deadlines & Revision Scope
- **R01 [P0] Review rounds and deadline:** Store round number, version, due date/time and timezone. Display the deadline and state. At cutoff, close client writes server-side, even if a scheduled worker is delayed. Existing feedback remains readable.
- **R02 [P0] Pause, resume and submit:** Allow authorized staff to pause/resume and extend deadlines with an audit reason. Submitting changes closes that round by default. Internal work remains available. Late client feedback is blocked or explicitly queued for a new round by policy.
- **R03 [P1] Reminders and scope:** Configure reminders, round count and allowed revision limit. Classify changes as in-scope, out-of-scope or clarification required. Additional rounds require explicit PM authorization where limits apply. Never infer approval from silence.
- **R04 [P0] Approval safeguards:** Use the existing approval action, with server-side checks for current version, verified approver, review state and unresolved mandatory feedback. Warn about non-blocking open items. Support authorized revocation before deployment and retain history; after deployment open a change request.

### 09. Users, Roles & Permissions
- **A01 [P0] Scoped identity and access:** Keep the client portal separate from the internal CRM. Reuse existing authentication; invite clients through opaque, scoped, revocable links and verified identity for approval. Support expiration, revocation, regeneration and optional password protection.
- **A02 [P0] Server-side authorization:** Deny by default. Check project/page membership and action permission on every request, including attachments, version previews, exports and APIs. Separate client-visible comments from internal notes in all payloads.
- **A03 [P0] Reviewer and approver separation:** Allow multiple reviewers. Designated verified approvers alone can approve; configure required approval policy (default: one designated approver). Reject stale or conflicting decisions until policy is satisfied.
- **A04 [P0] Forwarded links and identity:** A forwarded link never inherits the original recipient identity or approval rights. Apply sharing policy; verify identities on new devices and revoke sessions/grants when access is withdrawn.

Role policy (adapt to existing roles):
- **Admin / PM:** Manage project, access, deadlines, assignments, archive, version activation and permitted revocation; no client approval by default.
- **Designer:** Assigned projects only; view feedback, internal notes, task updates, draft/version creation as granted; no client approval.
- **Client Reviewer:** Permitted pages and client-visible history; add/edit/delete own feedback only in allowed round; submit change requests; no internal records.
- **Client Approver:** Reviewer permissions plus verified, explicitly granted version approval/revocation subject to policy.

### 10. Internal Team & Task Management
- **T01 [P0] Feedback-to-task integration:** Reuse the existing CRM task module. Create or link an actionable task once per feedback item; use stable IDs and idempotent events. Keep author, source page/version, screenshot and link to the original comment.
- **T02 [P0] Assignment and status:** Assign a responsible designer, and track Open, In Progress, Needs Clarification, Ready for Review, Resolved, Reopened and Dismissed (map to existing states). Implementation complete does not mean client approval. Keep internal notes private.
- **T03 [P0] Synchronization:** Define one source of truth and explicit state mapping for comments and tasks; prevent circular updates and duplicate tasks. Retry failed sync, show pending/error states, and record audit events. Notify assignees of edits/deletions.
- **T04 [P1] Operational tools:** Add priority, due date, filtering, bulk assignment/resolve, duplicate linking and reassignment. Do not bulk-resolve mandatory items without required verification. Make time tracking optional only if already supported.

### 12. Activity Log & Audit Trail
- **L01 [P0] Durable audit events:** Record actor/role, action, UTC timestamp, project/page/version/round, target ID, relevant before/after values and correlation ID. Capture link access, comment changes, task assignment/status, round changes, version creation, approvals/revocation, access changes and archive actions.
- **L02 [P0] History and privacy:** Use append-only or tamper-resistant audit records, accessible only to authorized staff. Keep edit history and soft-deleted records under retention policy. Redact secrets, tokens and unnecessary personal data. Client activity view must exclude internal data.
- **L03 [P1] Search and export:** Filter by page, actor, action and date; provide permission-scoped export. Clearly distinguish link opened from verified reviewer activity or actual approval.

### 13. Dashboard & Reporting
- **M01 [P0] Operational dashboard:** Show active pages, awaiting review, overdue, in revision, awaiting re-review, approved, and approved but not deployed. Provide project, owner, client, date and status filters; drill down to actionable records.
- **M02 [P1] Performance metrics:** Average approval time = first review sent to first valid final approval for completed pages; average revision turnaround = changes submitted to next review sent; average revision rounds = completed change-request rounds per completed page. First-round approval rate = pages approved in round one / completed approved pages. Show sample sizes and period.
- **M03 [P1] Operational exceptions:** Show unresolved mandatory comments, overdue tasks, aging reviews and failed sync/capture events. Export scoped reports; exclude archived/cancelled pages from active counts. Handle empty denominators and missing dates explicitly.

## Mandatory edge-case acceptance criteria
- **E01 — Old version link:** Display read-only history with a latest-version action; preserve permission checks.
- **E02 — Referenced element removed:** Keep original comment and screenshot; mark anchor missing and show original context.
- **E03 — Element moved or changed:** Try stable ID then reliable contextual matching. If uncertain, mark unlinked and allow authorized manual reattachment; never guess silently.
- **E04 — Accidental approval:** Authorized approver/PM per policy can revoke before deployment with reason and audit entry; restore review state.
- **E05 — Change requested after publication:** Create a post-launch change request and new draft; keep deployed version and prior approval intact.
- **E06 — Approval with open feedback:** Block if mandatory feedback remains; warn for non-blocking items. Validate on server in same transaction.
- **E07 — Client comments during implementation:** Apply pause policy or explicitly queue for the next round; never mutate a locked round.
- **E08 — Designer edits during review:** Keep the active review artifact unchanged; edit a separate draft and publish only as a new version.
- **E09 — Client deletes comment after work starts:** Soft delete, retain history/task link, notify assignee; PM determines whether work continues.
- **E10 — Client edits an old comment:** Retain edit history and notify assignee. If its round is locked, submit an explicit correction in the current/next round instead of changing the historic record.
- **E11 — Client switches device:** Restore verified identity and authorized access; do not rely on local browser identity alone.
- **E12 — Client forwards link:** Apply link scope, expiry and identity verification. No inherited approval rights.
- **E13 — Browser closes before submission:** Recover draft scoped to reviewer, page and version; clear after success/logout or expiry; do not leak on shared devices.
- **E14 — Network fails during submit:** Show pending/failure state; retry with same idempotency key; reconcile if the first request succeeded.
- **E15 — Image upload fails:** Keep draft, show actionable error, retry attachment; never silently discard or mark failed upload as complete.
- **E16 — Double submission:** Use server idempotency and uniqueness constraints for comments and approvals; return original result.
- **E17 — Concurrent version creation:** Use transaction/lock or optimistic concurrency with unique version sequence; reject or reconcile stale activation.
- **E18 — Partial project approval:** Only approved pages change state; project remains partially approved until required pages satisfy policy.
- **E19 — Project cancelled:** Archive project, revoke review links/sessions and block writes; retain history according to policy.

## Technical and security acceptance criteria
- **S01 — Stable element IDs:** Prefer stable data attributes; capture selector, element fingerprint and relative position as fallback. Do not use a brittle CSS path alone.
- **S02 — Screenshot fallback:** Capture the original review context when supported, protect it as a private attachment, and retain it if anchors break. If capture fails, preserve metadata and explain limitations.
- **S03 — Cross-origin handling:** Use controlled preview hosting or authorized instrumentation and validated postMessage origin/source/schema. Respect CSP, frame restrictions and same-origin policy. Show a safe fallback for unsupported content; no arbitrary open proxy.
- **S04 — Dynamic content support:** Support visible menus, popups, sliders and responsive state; record enough context to reproduce. Reposition anchors after DOM changes, and handle unsupported nested frames explicitly.
- **S05 — Secure file uploads:** Allowlist image types; verify content/signature, enforce size limits, generate safe filenames, store privately, authorize reads, scan or safely re-encode as appropriate. Reject executable content; prevent XSS/CSRF and rate-limit submissions.
- **S06 — Accessibility:** Target WCAG 2.2 AA for review UI: keyboard navigation, visible focus, accessible dialogs/labels, screen-reader status announcements, contrast and non-drag alternatives. Provide a general comment option.
- **S07 — Mobile touch support:** Separate scroll and tap-to-comment gestures; support orientation changes and zoom without misplaced pins. Provide usable touch targets and a responsive comment panel.

## Implementation and testing instructions
- Build real persistence, API/server authorization, state transitions, background jobs where supported, and matching UI states. Handle empty/loading/error/permission-denied states and accessible notifications. Do not ship mock data or nonfunctional controls.
- Prefer stable versioned preview artifacts on a controlled origin; if the existing architecture cannot preserve an interactive historical build, explicitly mark legacy or unsupported versions as unavailable rather than pretend a live URL is immutable. Do not activate incomplete captures or approve a different build. Separate preview traffic/forms from real production lead and analytics activity where applicable.
- For uploads, version activation, approvals, comment submission and task sync, enforce server-side idempotency/transactions as appropriate. Reject unauthorized, expired and stale requests without partial side effects. Use a reliable outbox/job mechanism if already available.
- Implement P0 first, then P1; include all selected requirements in the final coverage matrix. Do not silently omit P1.
- **Foundation:** Inspect current code and schema, map requirement IDs to existing features, preserve routes/UI and records. Use additive, reversible migrations and backfill legacy records without fabricating historic snapshots or approvals.
- **Data integrity:** Enforce version immutability, version-bound approvals, server-side state transitions, authorization, unique keys and idempotent writes. Test rollback and legacy compatibility.
- **End-to-end:** Test all E01-E19 and S01-S07, plus two pages with independent approvals, two clients with isolated data, mobile review, expired/revoked links, missed deadline worker, failed task sync and retry.
- **Delivery:** Run existing and new unit, integration and browser tests using repository conventions; report actual commands/results, failures, migrations, setup, known limitations and requirement coverage. No production deployment or destructive data operations.

## Definition of done
Deliver working changes in the existing repository. Provide a requirement-by-requirement status (implemented, already present and verified, blocked, or not completed), changed files, migration/backfill and rollback instructions, actual tests and results, remaining risks, and a short manual QA walkthrough. Do not claim completion for tests you could not run. Stop before production deployment.

## Reference material (behavioral benchmarks, not mandates to clone)
- [Pastel | Managing Versions](https://help.usepastel.com/en/articles/5721890-managing-versions-in-pastel)
- [Pastel | Reviewing Websites (live proxy, not snapshot)](https://help.usepastel.com/en/articles/1996011-reviewing-websites-in-pastel)
- [Pastel | Pausing Comments & Feedback Deadlines](https://help.usepastel.com/en/articles/3667731-pausing-comments-feedback-deadlines)
- [BugHerd | Client Feedback and Project Access](https://support.bugherd.com/en/articles/11424313-get-feedback-from-clients-on-websites-and-files)
- [Marker.io | Data Privacy & Technical Metadata](https://help.marker.io/en/articles/12383990-data-privacy-security-overview)
- [Marker.io | Feedback Integration & Synchronization](https://help.marker.io/en/articles/5546520-how-to-integrate-marker-io-into-your-web-app)
- [MDN | Window.postMessage()](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage)
- [OWASP | File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [OWASP | Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [W3C | WCAG 2.2](https://www.w3.org/TR/WCAG22/)
