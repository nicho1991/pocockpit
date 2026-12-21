# One worker process per Running Session

Pocockpit runs multiple pi Sessions concurrently, including in the background while another Session is focused. The pi runtime is an interactive TUI built to own its process: it calls `process.exit` on shutdown, prepends process-wide signal and uncaught-exception handlers, tracks and kills all detached shell children on exit, and relies on process-global theme, keybinding, settings-cache, and HTTP-dispatcher state. Hosting several runtimes inside the Electron main process therefore risks one Session exiting the app, killing another Session's shell commands, or cross-contaminating global state. Each Running Session runs in its own child process (`utilityProcess`) that owns one pi runtime and TUI; the main process owns window, Sidebar, and Session state and routes terminal bytes and lifecycle events over IPC. A Session becomes a worker only when focused/started, so dormant Sessions cost no process.

**Considered Options**

- Multiple pi runtimes in the Electron main process: lower plumbing and memory, but requires shimming pi's process-global exit, signal, shell-child, and dispatcher state and leaves cross-Session failure modes.
- One pi runtime switching Sessions with `switchSession`: rejected because it cannot keep unfocused Sessions running and streaming in the background.
