# Browser verification

Injected by `hooks/inject-once.sh` once per thread (main and each subagent), on the first chrome-devtools call.

- **No routine screenshots.** `take_snapshot` (a11y tree) for structure/labels/state, `evaluate_script` geometry assertions (`getBoundingClientRect`, `elementsFromPoint`, computed z-index) for exact visuals, console for errors.
- Screenshot only on explicit ask or Figma-vs-build diff at UI done-check (`browser-verifier` reports differences+severity+location).
- Actions run on `browser-verifier` (`hooks/browser-main-guard.sh`); the main thread reads or selects a page a worker left.
- **A download is proven by the file on disk**, never by an in-page hook: list the download folder for a new file after the click and check its size and first bytes (`%PDF-` for a PDF). Hooking `HTMLAnchorElement.prototype.click` misses FileSaver, which dispatches a mouse event instead.
- **Offline emulation is proven before each action that relies on it:** a `fetch` in the page must fail first. An emulate call can silently not apply, and an online press then has real side effects, like a download or a submit.
- **A local server is proven to be this repo's before it is used:** the working directory of the port's holder (`lsof -nP -iTCP:<port> -sTCP:LISTEN`, then `lsof -a -p <pid> -d cwd`) must be the repo under test. A port number and a logged-in tab do not identify the app; sibling apps share ports.
