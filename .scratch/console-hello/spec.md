# Spec: console hello (TEMPER-102, step 0)

Status: ready-for-agent

## Problem Statement

The owner wants to run temper from a web UI instead of the terminal (TEMPER-102). The
plan is to build that UI as a plugin for Kaneo, the board temper already uses. Kaneo's
plugin system exists only on upstream `main`, not in any release, and nobody has yet
seen a plugin of ours load in a real Kaneo. Before building real features (Answer and
Go buttons, a Machines page, the grill chat), the owner needs proof that the whole
chain works: an image with plugins, our plugin package, its build, and Kaneo loading it
and showing its page.

## Solution

A new folder `console/` in the temper repo holds the plugin, the "console". It may
become its own product later, so nothing in its names says Kaneo. It has its own
`package.json` and builds on its own.

The plugin adds one page to Kaneo's sidebar, called "Console", which says hello.

`console/dev/` holds a Docker Compose setup for a **test Kaneo** on the owner's Mac. It
runs a pinned, dated nightly image built from Kaneo's `main`, with the console plugin
mounted in. It listens on a fixed port that can be reached over the owner's tailnet, so
the owner can open it from another device. The owner signs up in the fresh test Kaneo,
turns the plugin on for the workspace and opens the page.

## User Stories

1. As the owner, I want a test Kaneo that runs on my Mac with one command, so that I can try plugins without touching my live board.
2. As the owner, I want that test Kaneo pinned to one dated nightly image, so that it changes only when a pull request bumps the tag.
3. As the owner, I want to open the test Kaneo from another device on my tailnet, so that I can look at it away from the Mac.
4. As the owner, I want to sign up in the fresh test Kaneo myself, so that I have an account and a workspace to try the plugin in.
5. As the owner, I want the console plugin to show up under Settings → Workspace → Plugins with the name "Console", so that I can turn it on.
6. As the owner, I want a "Console" entry in the sidebar once the plugin is on, so that I can open its page.
7. As the owner, I want the Console page to say hello, so that I can see our plugin's code running inside Kaneo.
8. As the owner, I want the plugin's code under `console/` with no Kaneo in its names, so that it can become its own product later.
9. As the owner, I want the console to build with one command from `console/`, so that a fresh checkout can produce what Kaneo loads.
10. As the owner, I want Kaneo's own `kaneo plugin check` to pass against the test instance folder inside the pinned image, so that I know the plugin will load before I start Kaneo.
11. As the owner, I want the test Kaneo's data kept between restarts, so that I don't have to sign up again each time.
12. As the owner, I want a short README in `console/dev/` saying how to build, check, start, stop and open the test Kaneo, so that I or a later session can do it again.
13. As a temper developer, I want temper's existing gates to keep passing with `console/` in the repo, so that the new folder doesn't break the watcher's checks.
14. As a temper developer, I want the console's own dependencies kept out of temper's package, so that installing temper doesn't pull in Kaneo's toolkit or React.

## Implementation Decisions

- **Ticket and branch.** TEMPER-102, built locally on `feat/TEMPER-102-console-hello`.
- **Folder.** Everything new lives under `console/`. The plugin package is at its root;
  the test instance and compose file are under `console/dev/`.
- **Names.** The package, the plugin ID, the display name and the page carry no
  "Kaneo". The package name is scoped to the repo's owner, for example
  `@gatebolt/console`. The display name and the page title are "Console". Kaneo's own
  required markers (the `engines.kaneo` range, the `kaneo` field in `package.json`,
  the `kaneo-plugin` keyword, the `kaneo.config.*` file) are Kaneo's contract, not our
  names, and stay.
- **Plugin shape.** It follows Kaneo's plugin package: a factory entry with no options,
  and a web entry that adds one page. It has no server entry unless Kaneo requires
  one. No settings, routes, events or storage in this step.
- **The page.** A sidebar entry "Console" opens a page that says hello. Any styling uses
  Kaneo's prefixed-class rule, or no CSS at all.
- **The toolkit.** `@kaneo/plugin-sdk` and `@kaneo/config` aren't on npm. The build gets
  them from Kaneo's source at the commit of the pinned nightly, so the toolkit and the
  running Kaneo match. How it's fetched (git dependency, a vendored tarball, or copying
  from the image) is the plan's choice. It must be repeatable from a fresh checkout and
  must not run upstream install scripts.
- **Image.** `ghcr.io/usekaneo/kaneo:nightly-YYYYMMDD`, the newest dated nightly that
  has the plugin system at build time, pinned in the compose file.
- **Compatibility range.** The plugin's `engines.kaneo` range includes the version the
  pinned nightly reports.
- **Test instance.** `console/dev/` holds the instance folder Kaneo mounts read-only at
  `/kaneo` (its `package.json`, lockfile and `kaneo.config.*`, which adds the console
  plugin), plus the compose file: Kaneo and Postgres 16, with a named volume for the
  database.
- **Network.** The test Kaneo listens on one fixed port on the Mac (one not used by the
  live Kaneo, 5173), reachable on all interfaces so the tailnet can reach it. Kaneo's
  client and API URLs are set for the Mac's tailnet address, so the browser works from
  another device. Registration is on, so the owner can sign up.
- **Secrets.** The auth secret and database password come from a git-ignored `.env`
  in `console/dev/`, with a committed example file. No real secret is committed.
- **Isolation from temper.** The console has its own `package.json` and lockfile and
  isn't part of temper's package. temper's typecheck, lint, format check, plugin
  validation and tests keep passing: the console's files are either valid under them
  or ignored by them, decided in the plan. temper's published package doesn't include
  `console/`.
- **Nothing existing changes.** No temper behaviour is replaced. The watcher, the
  board client and the live Kaneo are untouched.

## Testing Decisions

- **One seam, at the top: Kaneo loading the plugin.** The proof is, in order:
  1. the console builds;
  2. `kaneo plugin check` in the pinned image passes against `console/dev/`, and lists
     the console plugin;
  3. the test Kaneo starts, and its log shows the plugin loaded with no failure;
  4. the owner signs up, turns the plugin on and sees the hello page, over the tailnet.
- **No automated Docker test in this step.** temper's gates don't start Docker. The
  check above is run by hand during the build, and its result goes in the pull
  request.
- **temper's gates** run once, after the last task, to prove `console/` doesn't break
  them.
- **Good tests** check what the owner can observe (the plugin passes Kaneo's checks,
  Kaneo loads it, the page renders), not how the files are laid out.
- **Prior art:** temper's hand-run live tests in `test/live`; Kaneo's
  `examples/plugins/task-progress` and `examples/instance`.

## Out of Scope

- The watcher connecting to a stream, and any change to the watcher (a later step).
- Production: the owner's live Kaneo isn't touched and gets no plugin.
- Routes, events, storage, settings, task panels, commands, rights, live pushes.
- Answer and Go buttons, Machines, the machine agent, the watchdog, bots, GitHub, the
  grill chat, the agent tree (steps 1–8 of TEMPER-102).
- Publishing the console to npm, building our own image, and any fork of Kaneo.
- An automated test that starts Docker.

## Further Notes

- Decisions and rulings are on TEMPER-102's comments (2026-12-21).
- Research notes: `.scratch/console-hello/research/kaneo-plugins.md`.
- After the build, the session starts the test Kaneo and tells the owner the link
  (`http://<the Mac's tailnet address>:<port>`), with the steps: sign up, turn on
  Console under Settings → Workspace → Plugins, open Console in the sidebar.
- The Mac is `agents-zayaan` on the tailnet (100.77.241.100).
