# @elithecho/pi-hooks

A [pi](https://pi.dev) extension that runs **repo-local JSON hooks** after pi tool events. Define checks in `.pi/pi-hooks/*.json`; when a hook exits `0`, nothing happens. When it exits non-zero, pi surfaces the hook output back to the agent and user.

> **Status:** Early release. Currently wired for successful `edit` tool results.

## Features

- **Repo-local hooks** — each repository can define its own `.pi/pi-hooks/*.json` files
- **Edit hook support** — runs after successful `edit` tool calls
- **Silent success** — passing hooks do not clutter the conversation
- **Visible failures** — non-zero exit codes append stdout/stderr to the tool result and mark it as an error
- **Path filters** — only run hooks for matching edited paths, with `*`, `?`, and `**` glob support
- **Generic bash runner** — hooks are plain shell commands run through `/bin/bash`
- **Useful environment** — hook scripts receive repo root, changed paths, hook name, tool name, and event metadata

## Install

```bash
pi install git:github.com/elithecho/pi-hooks
```

Or load directly for development:

```bash
pi -e /Users/elijah/Workspace/pi-hooks
```

## Quick Start

Create a hook in your repo:

```bash
mkdir -p .pi/pi-hooks
cat > .pi/pi-hooks/alembic.json <<'JSON'
{
  "name": "alembic-check",
  "event": "edit",
  "paths": ["control/alembic/versions/**"],
  "command": "python -m compileall control/alembic/versions"
}
JSON
```

Now when pi edits a file under `control/alembic/versions/`, the command runs.

- If it succeeds, pi stays quiet.
- If it fails, the command output is returned to the agent and shown to you.

## Hook JSON

Each `.json` file may contain:

- a single hook object
- an array of hook objects
- an object with a `hooks` array

### Single hook

```json
{
  "name": "alembic-check",
  "event": "edit",
  "paths": ["control/alembic/versions/**"],
  "command": "python -m compileall control/alembic/versions",
  "timeoutMs": 120000
}
```

### Multiple hooks

```json
[
  {
    "name": "format-check",
    "paths": ["src/**"],
    "command": "npm run format:check"
  },
  {
    "name": "typecheck",
    "paths": ["src/**"],
    "command": "npm run typecheck"
  }
]
```

### Wrapped hooks

```json
{
  "hooks": [
    {
      "name": "tests",
      "command": "npm test"
    }
  ]
}
```

## Fields

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Optional display name used in failure output |
| `event` | string | Optional event name. Defaults to `edit`; only `edit` is currently emitted |
| `command` | string | Shell command to run with `/bin/bash` |
| `bash` | string | Alias for `command` |
| `script` | string | Alias for `command` |
| `paths` | string or string[] | Optional glob(s), relative to repo root |
| `cwd` | string | Optional command working directory, relative to repo root |
| `timeoutMs` | number | Optional timeout. Defaults to `120000` |

## Environment

Hooks receive:

| Variable | Description |
|----------|-------------|
| `PI_HOOK_EVENT` | Hook event name, e.g. `edit` |
| `PI_HOOK_NAME` | Hook display name |
| `PI_HOOK_FILE` | Absolute path to the JSON hook file |
| `PI_TOOL_NAME` | pi tool name that triggered the hook |
| `PI_REPO_ROOT` | Repository root containing `.pi/pi-hooks` |
| `PI_CWD` | pi's current working directory |
| `PI_CHANGED_PATHS` | Newline-separated absolute paths from the tool input |

## Example: Alembic migration guard

For your case:

```json
{
  "name": "alembic-migration-check",
  "paths": ["control/alembic/versions/**"],
  "command": "python -m compileall control/alembic/versions"
}
```

Put it at:

```text
~/Workspace/a440/paperbase/.pi/pi-hooks/alembic.json
```

Any pi edit under:

```text
~/Workspace/a440/paperbase/control/alembic/versions/
```

will trigger the hook.

## Development

```bash
pi -e ./extensions/pi-hooks.ts
```
