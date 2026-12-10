# Pastel New implementation discovery

Reviewed December 2, 2026. This is a source and build-artifact review of the local `Pastel New` prototype. Browser interactions, cross-origin embedding, and deployment were outside the verification performed here.

Pastel New is a browser-only website feedback prototype. A Vue review shell displays a built-in demo page in an iframe. A JavaScript overlay inside that page places pins, collects comments, and captures suggested text changes. The shell organizes feedback in a sidebar. Both sides keep their state in memory. The destination, `E:\RMC\rmc-feedback-tool`, currently contains a React/Vite starter.

## Entry points and runtime boundaries

| Source | Responsibility |
| --- | --- |
| [`index.html`](../../pastel%20new/index.html) and [`src/parent/main.js`](../../pastel%20new/src/parent/main.js) | Mount the Vue 3 review app. Tailwind CSS supplies the shell styles. |
| [`src/parent/App.vue`](../../pastel%20new/src/parent/App.vue) | Active shell. Owns the demo iframe, review controls, sidebar threads, filters, and parent-side message handling. |
| [`src/child/overlay.js`](../../pastel%20new/src/child/overlay.js) | Runs inside the preview. Owns DOM anchoring, pin rendering, the comment popup, in-page editing, position tracking, and navigation signals. Uses `css-selector-generator`, Floating UI, and `diff-match-patch`. |
| [`src/parent/App copy.vue`](../../pastel%20new/src/parent/App%20copy.vue) | Alternate shell outside the active entry point. Contains controls and handlers for read-only and user gating, URL navigation, edit review, and telemetry. Treat these as reference paths when deciding rebuild scope. |
| [`vite.config.js`](../../pastel%20new/vite.config.js) | Builds the parent app and a separate `assets/child-overlay.js` entry. The active iframe template loads `/src/child/overlay.js`. The existing built parent bundle still contains that source URL, so the checked build does not point the iframe at the emitted overlay asset. |

The active preview uses an unsandboxed `srcdoc` iframe with fixed demo HTML. There is no project URL input, site-loading service, or general-purpose injection flow in the active shell. The parent checks messages against the iframe window and expected origin. The child checks the parent window and uses the referrer origin when available, with a wildcard fallback. Connecting arbitrary or cross-origin sites would require an explicit preview and overlay delivery model.

## Implemented review flows

| Flow | Current behavior |
| --- | --- |
| Browse and Comment | The shell starts in Comment mode. The footer toggle switches modes. The child highlights eligible DOM elements and creates draft pins in Comment mode. Browse mode disables new pin creation. The child also supports Alt+C to toggle its mode. That shortcut updates a separate parent flag, leaving the footer toggle state unsynchronized. |
| Draft and post | Clicking an element opens an anchored popup with a draft pin. Closing it discards the draft. Posting nonblank text commits it, allocates the next pin number, and adds it to the sidebar. Saving a text suggestion can also commit a draft without a comment. |
| Select and locate | Clicking a committed pin opens the popup and selects its sidebar thread. Selecting a thread sends the child a selection command and scrolls to the target when it can be found. The detail view has previous/next navigation through the current filtered, sorted list. |
| Find and triage | Sidebar rows are grouped by path. Search matches the selector, comment, and inactive reason. Rows sort newest or oldest first and filter by Active, In Progress, In Review, and Resolved. The detail view can change status and assign a hardcoded team member. The separate Filter button and path group headers have no action handlers. |
| Edit and reply | The sidebar can edit the root comment and delete the pin, with update/delete messages sent to the overlay. Replies, status, assignee, visibility, and read tracking are local state. The Everyone/Team control stores a value without enforcing access. The overlay's initial posted comment is stored both as the root comment and as a thread entry, so it can appear twice and count as a reply. |
| Preview widths | Desktop uses the available width, Tablet uses 768 px, and Mobile uses 394 px. The child records the active device on new pins. Existing pins continue to be tracked against the resized DOM, with no device-based display filter. |
| Suggest text changes | The popup's Edit Text action makes the target `contenteditable`. Saving captures the before/after markup, a text diff, computed style changes, edit mutations, and the current document HTML. It restores the original target markup and sends the captured suggestion to the shell. Cancel restores the original content. The child handles Ctrl/Cmd+Enter to save and Escape to close. The active parent stores the before/after HTML, but its comparison and clipboard helpers have no rendered controls. |

## How pins survive changes to the page

- The child saves a CSS selector, a fallback selector, a tag-and-sibling-index DOM path, target size, and offsets measured as percentages of the target rectangle. It also keeps viewport coordinates for rendering.
- Target resolution tries a unique primary selector, then the fallback selector, DOM path, and a coordinate probe checked against the target tag and approximate dimensions. Scrolling and resizing are handled by recalculating the pin position from the target rectangle.
- In Comment mode, a frame loop updates positions, the selection outline, and the popup. A mutation observer and a slower reconciliation loop track DOM changes. The child sends changed positions for committed pins and reports missing, hidden, and replaced targets. Replacement can be followed immediately by reactivation on the newly matched node.
- The child records the preview URL/path, viewport, scroll position, browser, OS, screen resolution, user context, and recent stylesheet observations. The sidebar shows selected context fields. It can render a supplied screenshot, but the prototype does not capture one.
- Overlay startup runs any previous cleanup hook. The hook removes overlay nodes, listeners, timers, and observers and restores the original `window.open`.

## State and iframe messages

| State | Where it lives |
| --- | --- |
| Review threads | The parent keeps an in-memory pin list with the anchor/context from the child plus root comment, replies, workflow status, assignee, visibility, and read timestamp. Workflow status is separate from whether the target can currently be found. |
| Drafts and live DOM | The child owns uncommitted drafts, the local pin sequence, DOM references, rendered positions, and current editing state. It strips runtime references from messages. Committing a draft copies serializable data into the parent via `pin-added`. |
| Project and identity | The active shell has one preview and a fixed current user. The inspected source has no application backend, durable storage, project/version records, sessions, or multi-user sync. Reloading starts with an empty review state. There is no message to hydrate saved pins into a reloaded iframe. |

On `child-ready`, the parent sends mode, device, read-only state, user requirement, and user context. The two sides exchange selection and deselection messages. The child reports commits, comments, position changes, target state, and edit lifecycle events. The parent sends `pin-updated` and `pin-deleted` after sidebar actions.

The [existing protocol notes](../../pastel%20new/docs/protocol-and-schema.md) are a reference. The active handlers include tablet and update/delete support beyond those notes. The child emits telemetry, navigation intent, redirect updates, and draft updates that the active parent does not consume. It can also receive navigation and edit commands without corresponding controls in the active shell. The parent receives URL changes but has no active URL display or input.

## Gaps to carry into rebuild planning

| Area | What the prototype leaves open |
| --- | --- |
| Embedding and packaging | The demo proves the intended parent/overlay boundary in source. Real-site onboarding, supported navigation, reload recovery, and a production overlay URL still need a design. |
| Identity and access | The overlay has read-only and require-user guards. The active shell defaults to interactive mode with a fixed user and exposes no access controls. Team visibility, Share, and Finish review have no access or review lifecycle behind them. |
| Review organization | The prototype has useful list and thread interactions. Labels, screenshots, attachments, the additional Filter control, and New version are placeholders. |
| Suggested changes | The child captures detailed artifacts, including full-page HTML. The active shell only retains before/after element HTML. Decide which artifacts should be collected, displayed, and stored. |
| Behavior verification | The source has no test script or checked-in automated tests. The [original hardening backlog](../../pastel%20new/docs/hardening-backlog.md) calls out message isolation, dynamic DOM replacement, nested markup editing, and repeat injection. Add browser checks for built-overlay loading, draft discard, root-comment/reply behavior, and recovery after navigation when those flows enter scope. |

## Proposed implementation boundaries

- **Review shell** owns list and thread UI, workflow status, and preview controls. Keep these concerns independent of direct DOM manipulation inside the preview.
- **Preview and overlay** own preview loading, page-local interaction, anchoring, and text-edit capture. Define how the overlay is delivered, initialized, and restored as pages change.
- **Message contract** defines payloads, origin expectations, and handshake behavior. Give each annotation a stable identity and define how committed annotations reach a fresh overlay.
- **Review data** defines projects, versions, pages, annotations, root comments and replies if needed. Model workflow status and anchor visibility as distinct fields and decide who may read or update review data before adding sharing.

A starting milestone is a production-built demo that supports placing and discarding a draft, posting a comment, reopening it from the sidebar, resizing the preview, and saving a text suggestion that restores the original page content. This gives the rebuild a behavior baseline while preview scope and storage decisions are made.

## Questions for the rebuild

1. Which sites should the first version review: pages you control and can add a script to, third-party URLs supplied by reviewers, or both?
2. Should the first version be a single-user review tool, or should it launch with saved projects and shared reviewer access?
3. Which prototype features are required for the first release beyond pinning and commenting, especially in-page text suggestions, assignments, versions, and finishing a review?
