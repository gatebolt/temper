# Console hello Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hello plugin in `console/` and a test Kaneo in `console/dev/`, pinned to one nightly image, that loads it and shows a "Console" page.

**Architecture:** `console/` is a standalone pnpm package, outside temper's own package. It builds with Kaneo's `kaneo-plugin build`, which is taken from the pinned image together with the rest of the plugin SDK, because the SDK isn't on npm. `console/dev/` holds a compose file (Kaneo plus Postgres 16) that mounts a two-file instance (`package.json` and `kaneo.config.mjs`) at `/kaneo`, and the console package at `/kaneo/node_modules/@gatebolt/console`.

**Tech Stack:** TypeScript, React 19 (provided by Kaneo at runtime), `@kaneo/plugin-sdk` 0.1.0 from the image, Vite 7 (for the SDK's build), Docker Compose, `ghcr.io/usekaneo/kaneo:nightly-20261220` (commit `961b669`, reports Kaneo 2.50.0).

**Spec:** `.scratch/console-hello/spec.md`. Research: `.scratch/console-hello/research/kaneo-plugins.md`.

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

While working, for each file you change, run only the test files that mention it
by path, file name, or the name it's known by — its file name without extension,
or its folder's name for an index file like `SKILL.md` or `index.*` (search the
repo's test folder for each); when none do, run no tests. A test that reaches it
only indirectly is left to the gate run. Don't run the full suite inside a task.
After the last task, and before the final whole-branch review, the controller runs
every gate command in `.claude/temper.md` once; not an implementer.

## Global Constraints

- Everything new lives under `console/`. No temper file outside `console/` changes, except the ignore lists in Task 1.
- No "Kaneo" in our own names: the package is `@gatebolt/console`, the plugin ID is `console`, the display name and the page title are `Console`. Kaneo's contract markers (`engines.kaneo`, the `kaneo` field, the `kaneo-plugin` keyword, `kaneo.config.mjs`) stay.
- Image: exactly `ghcr.io/usekaneo/kaneo:nightly-20261220`, written once, in `console/dev/compose.yml`. Everything else that needs the image reads it from there.
- `engines.kaneo` is `>=2.50.0 <3`.
- The console has no runtime `dependencies`. Dev dependencies only. Installs run with `--ignore-scripts`.
- No real secret is committed. `console/dev/.env` is git-ignored, and `console/dev/.env.example` is committed.
- Test Kaneo port on the Mac: `5280` (the live Kaneo uses 5173).
- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.

## Code design

```
console/
├── package.json          @gatebolt/console: exports ".", "./web"; scripts sdk, build, typecheck
├── pnpm-lock.yaml
├── tsconfig.json         editor and typecheck only (noEmit)
├── scripts/fetch-sdk.sh  copies /app/packages/plugin-sdk out of the image named in dev/compose.yml into console/.sdk
├── src/index.ts          export default definePlugin(import.meta.url)
├── src/web.tsx           defineWeb({ pages: [{ id: "hello", title: "Console", component: HelloPage }] })
├── src/hello-page.tsx    HelloPage: the hello text, no CSS
└── dev/
    ├── compose.yml       postgres:16-alpine + the pinned Kaneo on 5280:5173, mounts below
    ├── .env.example      KANEO_CLIENT_URL, POSTGRES_PASSWORD, AUTH_SECRET
    ├── instance/package.json      { private, type: module }
    ├── instance/kaneo.config.mjs  export default { plugins: [consolePlugin()] }
    └── README.md         build, check, start, stop, open
```

Mounts on the `kaneo` service: `./instance/package.json:/kaneo/package.json:ro`,
`./instance/kaneo.config.mjs:/kaneo/kaneo.config.mjs:ro`, `..:/kaneo/node_modules/@gatebolt/console:ro`.
Files are mounted rather than the whole instance folder, because a read-only `/kaneo`
can't hold the mountpoint for the package (found in the spike).

## Review Focus

- **A fresh checkout with no `.sdk`:** `pnpm install` fails on the missing `file:` dependency. Expected: the README and the `sdk` script say to run `pnpm sdk` first, and `pnpm sdk` works with only Docker installed. Task 1, Step 4 runs it from a clean `.sdk`.
- **Bumping the image:** only `compose.yml` changes, and `pnpm sdk` follows it. Task 1, Step 3 reads the tag from `compose.yml`, never from a second copy.
- **Unprefixed CSS:** `kaneo-plugin build` fails on unprefixed Tailwind classes. Expected: the page uses no CSS. Task 1's build must report `"warnings":[]`.
- **temper's gates seeing console files:** eslint, prettier and tsc at the root must not trip on `console/.sdk`, `console/dist` or `console/node_modules`. Task 1, Step 1 adds the ignores, and the controller's gate run proves them.
- **The check passing without the build:** `kaneo plugin check` fails at `entry` when `dist/` is missing. Expected: the README's order is sdk, install, build, check, up. Task 2, Step 3 runs the check after a build.

---

### Task 1: The console package builds

**Files:**
- Create: `console/package.json`, `console/tsconfig.json`, `console/scripts/fetch-sdk.sh`, `console/src/index.ts`, `console/src/web.tsx`, `console/src/hello-page.tsx`, `console/pnpm-lock.yaml` (generated)
- Create: `console/dev/compose.yml`, holding only the `kaneo` service's `image:` line plus what Task 2 adds (the script reads the image from here)
- Modify: `.gitignore` (add `console/.sdk/`), `.prettierignore` (add `console/.sdk`), `eslint.config.js` (add `'console/.sdk'` and `'console/dist'` to `ignores`)

**Interfaces:**
- Produces: the package `@gatebolt/console`, whose `dist/index.js` default export is the factory (no options), and whose `dist/web/index.js` adds the page `{ id: "hello", title: "Console" }`. `pnpm sdk` fills `console/.sdk` with the SDK at the image's version.

- [ ] **Step 1: Ignores.** Add the three ignore entries above.

- [ ] **Step 2: `package.json`.** It has: `name` `@gatebolt/console`, `version` `0.0.1`, `private: true`, `type: module`, `license: MIT`, `keywords: ["kaneo-plugin"]`, `engines: { kaneo: ">=2.50.0 <3" }`, `kaneo: { id: "console", name: "Console" }`, `exports` `.` → `{ types: ./dist/index.d.ts, default: ./dist/index.js }` and `./web` → `./dist/web/index.js`, `files: ["dist"]`. Scripts: `sdk` → `sh scripts/fetch-sdk.sh`, `build` → `node .sdk/dist/cli/kaneo-plugin.mjs build`, `typecheck` → `tsc --noEmit`. devDependencies: `@kaneo/plugin-sdk: file:./.sdk`, `vite ^7`, `react ^19`, `@types/react ^19`, `typescript ^5.9`. A `tsconfig.json` as in Kaneo's writing-plugins doc (ES2022, NodeNext, `jsx: react-jsx`, strict, noEmit, `include: ["src"]`), with `types: ["node"]` only if `@types/node` is added, else none.

- [ ] **Step 3: `scripts/fetch-sdk.sh`.** `set -eu`. Read the image from the `image: ghcr.io/usekaneo/kaneo:` line of `dev/compose.yml` relative to the script's folder, and fail with a clear message if it isn't found. `docker create` it, `docker cp <id>:/app/packages/plugin-sdk/. .sdk/` into a freshly emptied `.sdk`, and `docker rm` the container even when the copy fails (`trap`). Print `sdk: <image> → console/.sdk`.

- [ ] **Step 4: Fetch and install from clean.** Run: `cd console && rm -rf .sdk node_modules && pnpm sdk && pnpm install --ignore-scripts`. Expected: `.sdk/dist/cli/kaneo-plugin.mjs` exists, and the install succeeds.

- [ ] **Step 5: Source.** `src/index.ts` is `definePlugin(import.meta.url)` from `@kaneo/plugin-sdk`. `src/hello-page.tsx` exports `HelloPage(props: { workspaceId: string })`, which renders a heading "Console" and the line `Hello from temper's console.` with no class names. `src/web.tsx` is `defineWeb` from `@kaneo/plugin-sdk/web` with the single page above.

- [ ] **Step 6: Build and typecheck.** Run: `cd console && pnpm build && pnpm typecheck`. Expected: the build prints JSON with `"id":"console"`, `"name":"Console"`, `"engines":">=2.50.0 <3"`, the files `dist/index.js`, `dist/index.d.ts` and `dist/web/index.js`, and `"warnings":[]`; typecheck exits 0.

- [ ] **Step 7: Commit** `console/` and the three ignore files: `feat(TEMPER-102): console plugin package with a hello page`.

### Task 2: The test Kaneo loads it

**Files:**
- Modify: `console/dev/compose.yml` (full services)
- Create: `console/dev/.env.example`, `console/dev/instance/package.json`, `console/dev/instance/kaneo.config.mjs`, `console/dev/README.md`
- Modify: `.gitignore` (add `console/dev/.env`)

**Interfaces:**
- Consumes: Task 1's built package at `console/` (`dist/`), and the image line in `compose.yml`.

- [ ] **Step 1: Instance.** `instance/package.json` is `{ "private": true, "type": "module" }`. `instance/kaneo.config.mjs` imports the default export of `@gatebolt/console` as `consolePlugin` and exports `{ plugins: [consolePlugin()] }`. No `@kaneo/config` import, because the package isn't on npm and Kaneo only needs a plain object with a `plugins` array.

- [ ] **Step 2: Compose and env.** Follow Kaneo's own `compose.yml` at `961b669`: `postgres` (`postgres:16-alpine`, `env_file: .env`, a named volume `console_postgres`, the `pg_isready` healthcheck) and `kaneo` (the pinned image, ports `5280:5173`, `env_file: .env`, `depends_on` postgres healthy, the three mounts from Code design, and the `/api/health` healthcheck). Set the compose project `name: temper-console`, so it can't clash with another Kaneo stack. `.env.example` has `KANEO_CLIENT_URL=http://<the Mac's tailnet address>:5280`, `POSTGRES_DB=kaneo`, `POSTGRES_USER=kaneo`, `POSTGRES_PASSWORD=` and `AUTH_SECRET=`, with a comment to generate both with `openssl rand -hex 32`.

- [ ] **Step 3: Plugin check.** Run from `console/dev`: `docker run --rm -v "$PWD/instance/package.json:/kaneo/package.json:ro" -v "$PWD/instance/kaneo.config.mjs:/kaneo/kaneo.config.mjs:ro" -v "$PWD/..:/kaneo/node_modules/@gatebolt/console:ro" <image> kaneo plugin check`. Expected: exit 0 and JSON with `"failed":0`, `"kaneoVersion":"2.50.0"` and a plugin `{"status":"ok","id":"console","packageName":"@gatebolt/console"}`. Also validate the compose file with `docker compose -f compose.yml config -q` after copying `.env.example` to a throwaway `.env` (expected: exit 0), then delete that `.env`. Don't start the stack.

- [ ] **Step 4: README.** In plain words: what this is (step 0 of TEMPER-102); first-time setup (`cd console && pnpm sdk && pnpm install --ignore-scripts && pnpm build`, then `cp dev/.env.example dev/.env` and fill it in); the check command from Step 3 (or a `check` script in `console/package.json` that runs it, if that's shorter); `docker compose up -d`, `logs`, `down`; how to open it (the URL, sign up, Settings → Workspace → Plugins → turn on Console, then Console in the sidebar); bumping the image (edit `compose.yml`, `pnpm sdk`, `pnpm install`, build, check); `DISABLE_PLUGINS=true` as the escape hatch.

- [ ] **Step 5: Commit**: `feat(TEMPER-102): test kaneo compose that loads the console plugin`.

### After the last task (controller only)

Run temper's gates once. Then start the stack for the owner: write `console/dev/.env` with the tailnet URL `http://100.77.241.100:5280` and fresh secrets, `docker compose up -d`, wait for the healthcheck, confirm the log shows the console plugin loaded with no failure and that `http://100.77.241.100:5280/api/health` answers, and hand the owner the link and the steps.
