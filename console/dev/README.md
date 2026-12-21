# Test Kaneo for the console plugin

Step 0 of TEMPER-102: a local Kaneo that loads the `@gatebolt/console` hello plugin. The Kaneo image is pinned in `compose.yml`, and only there.

## First-time setup

```sh
cd console
pnpm sdk && pnpm install --ignore-scripts && pnpm build
cp dev/.env.example dev/.env
```

Fill in `dev/.env`: replace the `<...>` placeholder in the URL with the Mac's tailnet address (keep port 5280) and two secrets from `openssl rand -hex 32`. Keep `AUTH_SECRET` stable.

## Check the plugin loads

```sh
pnpm check
```

It runs `kaneo plugin check` in the pinned image against the built plugin. Expect `"failed":0` and the `console` plugin with status `ok`.

## Run

```sh
cd dev
docker compose up -d
docker compose logs -f kaneo
docker compose down
```

Port 5280 is published on every interface with sign-up open, so it is reachable on any LAN the Mac joins, not only the tailnet. Run `docker compose down` when not testing.

After a plugin rebuild or a change to `kaneo.config.mjs` (both mounted files), run `docker compose restart kaneo`. After a change to `.env`, run `docker compose up -d`.

## Open it

Go to the URL from `KANEO_CLIENT_URL`, sign up, then Settings → Workspace → Plugins → turn on Console. Console appears in the sidebar.

## Bump the image

Edit the `image:` line in `compose.yml`, then `docker compose up -d` in `console/dev`, and in `console`: `pnpm sdk`, `pnpm install --ignore-scripts`, `pnpm build`, `pnpm check`.

## Escape hatch

If a plugin breaks Kaneo, set `DISABLE_PLUGINS=true` in `dev/.env` and run `docker compose up -d`.
