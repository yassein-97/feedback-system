# RMC Design Feedback

This project uses React with JavaScript, JSX, ES modules, Vite, and Oxlint. Use the scripts in `package.json` and follow the conventions in nearby files. [`docs/pastel-new-discovery.md`](docs/pastel-new-discovery.md) documents the prototype and proposed rebuild boundaries.

## Organize code by feature

- Keep `src/main.jsx` focused on bootstrapping and preserve `StrictMode`. Use `src/App.jsx` to compose the app shell and any app-wide providers.
- As features grow, give them focused folders under `src/features/`, such as `review/` for comment threads and review workflow and `preview/` for the iframe and its controls. Create folders when there is code to put in them.
- Keep a feature's components, styles, hooks, and helpers close to their callers. Move code into a shared module when multiple features need the same behavior. Shared modules should stay independent of feature code.
- Use `.jsx` for files containing JSX and `.js` for other modules. Name components in PascalCase and hooks with the `use` prefix. Split components around distinct responsibilities and keep domain rules in plain JavaScript functions when they can run independently of React.
- Keep changes scoped to the task. Reuse the existing stack and add dependencies when they solve a concrete need that the existing code and browser APIs do not cover well.

## Write predictable React

- Keep renders pure and treat props and state as immutable. Call Hooks at the top level of components or custom Hooks. Use stable IDs for list keys, especially when items can be filtered, reordered, or deleted. [Rules of React](https://react.dev/reference/rules)
- Keep state with its closest owner and lift it to the nearest common parent when multiple components need it. Derive values such as filtered threads or the selected thread from existing state. Store a selected ID and look up the record. Use a reducer when related transitions become hard to follow and context when multiple parts of a tree need the same value. [Choosing the State Structure](https://react.dev/learn/choosing-the-state-structure)
- Put actions such as submitting a comment in event handlers. Use Effects to synchronize with external systems such as the preview iframe. Include reactive dependencies and clean up subscriptions, observers, and timers. Cancel or ignore stale asynchronous work when its inputs change. [You Might Not Need an Effect](https://react.dev/learn/you-might-not-need-an-effect)
- Use semantic HTML, labeled controls, visible keyboard focus, and accessible names for icon-only buttons. For asynchronous flows, make loading, empty, and error states visible and keep recovery actions clear.

## Keep review data and preview behavior independent

- The review shell owns committed threads, workflow status, and review controls. The preview overlay owns page-local drafts, DOM anchoring, and live pin positions. Keep anchor availability independent of review workflow status. Share stable annotation IDs and serializable data across the boundary.
- Keep iframe messaging in a dedicated module once it is introduced. Verify the sender window, expected origin, and payload shape before acting on a message. Use an explicit target origin for supported previews and clean up listeners when the preview changes. Account for iframe reloads when work involves synchronization of committed annotations.
- Render comment text as text. Treat data from the preview, storage, and APIs as untrusted and validate it at the boundary. Use `VITE_*` variables for public client configuration and keep secrets out of the browser bundle. [Vite environment variables](https://vite.dev/guide/env-and-mode)

## Verify changes

- After application changes, run `npm run lint` and `npm run build`. Use `npm run dev` for local checks and `npm run preview` after building when verifying production asset paths or iframe loading.
- Exercise the affected workflow in the browser. For changes to annotation behavior, cover the relevant steps such as discarding a draft, posting and reopening a thread, resizing the preview, or recovering after an iframe reload. Check keyboard behavior for changed controls.
