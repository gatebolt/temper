# Kaneo plugins: facts for step 0 (read 2026-12-21)

Sources: `usekaneo/kaneo` on GitHub, `main` — `apps/docs/core/plugins/index.mdx`,
`apps/docs/core/plugins/writing-plugins.mdx`, `.github/workflows/nightly.yml`; npm registry.

- **Nightly images from `main`.** `nightly.yml` runs daily at 02:17 UTC and publishes
  `ghcr.io/usekaneo/kaneo:nightly`, `:nightly-YYYYMMDD` and `:nightly-<sha>`.
  v2.53.0 (latest release) has no plugin system.
- **Not on npm yet.** `@kaneo/plugin-sdk` and `@kaneo/config` both return 404 from the
  npm registry. The SDK has to come from the upstream source at the nightly's commit
  (or from inside the image).
- **Instance folder.** Kaneo reads `kaneo.config.{ts,js,mjs}` from `/kaneo` (or
  `KANEO_CONFIG`). Compose mounts the folder read-only at `/kaneo`, including its
  `node_modules`. Plugins are regular dependencies of that folder's `package.json`.
  No config means no plugins. `DISABLE_PLUGINS=true` boots without them.
- **Startup checks**, in order: resolve, entry, compatibility (`engines.kaneo` range
  must include the running version), options, import, start. A failure stops the
  boot. `kaneo plugin check` (shipped in the image) runs them up to import without
  starting Kaneo; exit 1 on failure, JSON output without a TTY.
- **Package shape.** `exports` `.` (factory, `definePlugin(import.meta.url)`),
  `./server` (`defineServer`), `./web` (`defineWeb`), built by `kaneo-plugin build`
  into `dist/`; no runtime `dependencies` (everything is bundled; React and
  TanStack Query come from Kaneo). Plugin ID comes from the package name or
  `kaneo.id`; `kaneo.name` is the display name.
- **Pages.** `defineWeb({ pages: [{ id, title, component, icon? }] })` adds a sidebar
  entry and page; the component gets `workspaceId`.
- **Off by default.** An added plugin is off in every workspace until an admin turns
  it on under Settings → Workspace → Plugins.
- **Styling.** Plugin CSS must prefix Tailwind classes; the build fails on unprefixed
  ones.
