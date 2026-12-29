# Projects v1 agent-awareness proof evidence

Captured from the real pi runtime in the KDE Sandbox with a scripted mock OpenAI-compatible model (mock-1) against the built Pocockpit app.

## before_move_beta

- lastUser: `PROJECTS-DEMO initial session in Beta`

Prompt section:

```text
<projects>
Pocockpit Projects: This Session belongs to Project "Beta" (id: p_6d398dde-06ef-46a2-a092-8e0e5e6307e8).
A Project is a user-defined grouping of Sessions, independent of the Working Directory.
Call project_state to read the current Projects and Sessions.
</projects>
```

Result:

```text
{"projects":[{"id":"p_11111111-1111-4111-8111-111111111111","name":"Acme Labs"},{"id":"p_6d398dde-06ef-46a2-a092-8e0e5e6307e8","name":"Beta"}],"sessions":[{"id":"2d9a881f-622c-4f4f-8f2b-031b1665be65","title":"PROJECTS-DEMO initial session in Beta","projectId":"p_6d398dde-06ef-46a2-a092-8e0e5e6307e8","archived":false,"running":true,"focused":true,"modifiedAt":"2026-12-29T21:54:54.232Z"},{"id":"legacy-session-1","title":"Legacy Session","projectId":null,"archived":false,"running":false,"focused":false,"modifiedAt":"2025-12-29T18:00:00.000Z"}]}
```

Plan: `{"kind": "text", "text": "Project state JSON:\n{\"projects\":[{\"id\":\"p_11111111-1111-4111-8111-111111111111\",\"name\":\"Acme Labs\"},{\"id\":\"p_6d398dde-06ef-46a2-a092-8e0e5e6307e8\",\"name\":\"Beta\"}],\"sessions\":[{\"id\":\"2d9a881f-622c-4f4f-8f2b-031b1665be65\",\"title\":\"PROJECTS-DEMO initial session in Beta\",\"projectId\":\"p_6d398dde-06ef-46a2-a092-8e0e5e6307e8\",\"archived\":false,\"running\":true,\"focused\":true,\"modifiedAt\":\"2026-12-29T21:54:54.232Z\"},{\"id\":\"legacy-session-1\",\"title\":\"Legacy Session\",\"projectId\":null,\"archived\":false,\"running\":false,\"focused\":false,\"modifiedAt\":\"2025-12-29T18:00:00.000Z\"}]}"}`

## after_move_acme

- lastUser: `PROJECTS-DEMO after move to Acme Labs`

Prompt section:

```text
<projects>
Pocockpit Projects: This Session belongs to Project "Acme Labs" (id: p_11111111-1111-4111-8111-111111111111).
A Project is a user-defined grouping of Sessions, independent of the Working Directory.
Call project_state to read the current Projects and Sessions.
</projects>
```

Result:

```text
{"projects":[{"id":"p_11111111-1111-4111-8111-111111111111","name":"Acme Labs"},{"id":"p_6d398dde-06ef-46a2-a092-8e0e5e6307e8","name":"Beta"}],"sessions":[{"id":"2d9a881f-622c-4f4f-8f2b-031b1665be65","title":"PROJECTS-DEMO initial session in Beta","projectId":"p_11111111-1111-4111-8111-111111111111","archived":false,"running":true,"focused":true,"modifiedAt":"2026-12-29T22:13:41.265Z"},{"id":"legacy-session-1","title":"Legacy Session","projectId":null,"archived":false,"running":false,"focused":false,"modifiedAt":"2025-12-29T18:00:00.000Z"}]}
```

Plan: `{"kind": "text", "text": "Project state JSON:\n{\"projects\":[{\"id\":\"p_11111111-1111-4111-8111-111111111111\",\"name\":\"Acme Labs\"},{\"id\":\"p_6d398dde-06ef-46a2-a092-8e0e5e6307e8\",\"name\":\"Beta\"}],\"sessions\":[{\"id\":\"2d9a881f-622c-4f4f-8f2b-031b1665be65\",\"title\":\"PROJECTS-DEMO initial session in Beta\",\"projectId\":\"p_11111111-1111-4111-8111-111111111111\",\"archived\":false,\"running\":true,\"focused\":true,\"modifiedAt\":\"2026-12-29T22:13:41.265Z\"},{\"id\":\"legacy-session-1\",\"title\":\"Legacy Session\",\"projectId\":null,\"archived\":false,\"running\":false,\"focused\":false,\"modifiedAt\":\"2025-12-29T18:00:00.000Z\"}]}"}`

## relative_artifact

- lastUser: `ARTIFACT-DEMO relative artifact`

Prompt section:

```text
<projects>
Pocockpit Projects: This Session belongs to Project "Acme Labs" (id: p_11111111-1111-4111-8111-111111111111).
A Project is a user-defined grouping of Sessions, independent of the Working Directory.
Call project_state to read the current Projects and Sessions.
</projects>
```

Result:

```text
Published image "Relative artifact proof" to the Artifacts tab: /tmp/projects-proof/acme-workdir/proof-relative.png
```

Plan: `{"kind": "text", "text": "Artifact tool result: Published image \"Relative artifact proof\" to the Artifacts tab: /tmp/projects-proof/acme-workdir/proof-relative.png"}`

## sandbox_status

- lastUser: `SANDBOX-DEMO status check`

Prompt section:

```text
<projects>
Pocockpit Projects: This Session belongs to Project "Acme Labs" (id: p_11111111-1111-4111-8111-111111111111).
A Project is a user-defined grouping of Sessions, independent of the Working Directory.
Call project_state to read the current Projects and Sessions.
</projects>
```

Result:

```text
usable: no
reason: no sandbox attached
```

Plan: `{"kind": "text", "text": "Sandbox status result: usable: no\nreason: no sandbox attached"}`

## truncation

- lastUser: `TRUNCATION-DEMO over bounds`

Prompt section:

```text
<projects>
Pocockpit Projects: This Session is not in a Project (Ungrouped).
A Project is a user-defined grouping of Sessions, independent of the Working Directory.
Call project_state to read the current Projects and Sessions.
</projects>
```

Result:

```text
{"projects":[{"id":"p_22222222-2222-4222-8222-222222222222","name":"Bulk Project"}],"sessions":[{"id":"bulk-session-205","title":"Bulk Session 205","projectId":null,"archived":false,"running":true,"focused":true,"modifiedAt":"2026-12-29T22:18:42.592Z"},{"id":"bulk-session-204","title":"Bulk Session ...TRUNCATED_FOR_DISPLAY
```

Plan: `{"kind": "text", "text": "Project state summary: truncated=True projectsTotal=1 sessionsTotal=205 returnedSessions=200 hasWorkingDirectoryField=False"}`

Truncation summary:

```json
{
  "keys": [
    "projects",
    "sessions",
    "truncated",
    "projectsTotal",
    "sessionsTotal"
  ],
  "truncated": true,
  "projectsTotal": 1,
  "sessionsTotal": 205,
  "returnedSessions": 200,
  "hasWorkingDirectoryField": false,
  "hasPathField": false,
  "payloadBytes": 31950
}
```

