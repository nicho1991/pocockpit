# Questionnaire UI live proof fixture

Stages the built Pocockpit app inside the outer KDE Sandbox for the Questionnaire
UI live proof. The real app, pi runtime, Session Worker, `questionnaire` tool
extension, and renderer run unchanged; a deterministic local mock model calls the
real `questionnaire` tool when a user turn contains `QUESTIONNAIRE-DEMO`.

## Run inside the outer KDE Sandbox

From the worktree root (mounted at `/work` inside the Sandbox):

```bash
npm run build

./tools/kde-sandbox/kde-harness run --name <sandbox> -- \
  python3 tools/kde-sandbox/proofs/questionnaire-ui/stage_proof.py

./tools/kde-sandbox/kde-harness run --name <sandbox> -- sh -c '
  nohup python3 /tmp/pocockpit-q-mock/mock_llm.py --port 8899 \
    --log /tmp/pocockpit-q-mock-state/llm-log.jsonl \
    >/tmp/pocockpit-q-mock-state/mock-llm.out 2>&1 &
'

./tools/kde-sandbox/kde-harness launch --name <sandbox> -- /tmp/pocockpit-q-mock/run-app.sh
```

`stage_proof.py` fails on a stale or incomplete build (missing
`dist/renderer/index.html` or referenced assets, any source input newer than the
newest `dist` file, missing Questionnaire CSS/JS markers, or staged `dist` files
that do not match the built hashes) and prints/writes
`/tmp/pocockpit-q-mock/build-info.json` with the source repo path, `dist` file
hashes and mtimes, and git `HEAD`/dirty status when git is available in the
container.

Then click the seeded `Questionnaire Proof Session` row and type
`QUESTIONNAIRE-DEMO` in the Terminal to make the mock model call the
`questionnaire` tool with two Questions, recommendations, and a context note.

The staged app writes its normal `state.json` under
`$XDG_CONFIG_HOME/pocockpit/state.json` inside the Sandbox. Re-run
`stage_proof.py --reset-state` to clear it between runs. The mock log at
`/tmp/pocockpit-q-mock-state/llm-log.jsonl` records each model request so blocked
terminal input can be asserted as no new request.

## Limits

- The model is deterministic (mock provider `mock-1`) rather than a live LLM;
  the app, agent tool call, worker protocol, IPC, persistence, and renderer are
  all real.
- The fixture is for the outer Sandbox's Nested Desktop; the Sandbox binary path
  resolves the host checkout's installed `node_modules` through `/work`.
