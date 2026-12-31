write_starter_apps() {
  mkdir -p apps/web apps/phone apps/discord
cat > package.json <<'TEXT'
{
  "name": "greet",
  "version": "1.0.0",
  "type": "module",
  "engines": { "node": ">=20" },
  "bin": { "greet": "src/cli.js" },
  "scripts": {
    "test": "node --test",
    "web": "node apps/web/server.js",
    "phone": "npx expo start apps/phone",
    "discord": "node apps/discord/bot.js"
  }
}
TEXT
cat > apps/web/server.js <<'TEXT'
import { createServer } from 'node:http';
import { greet } from '../../src/greet.js';

createServer((request, response) => {
  const { searchParams } = new URL(request.url, 'http://localhost');
  response.end(greet(searchParams.get('name') ?? 'world'));
}).listen(3000);
TEXT
cat > apps/phone/App.js <<'TEXT'
import { createElement } from 'react';
import { Text } from 'react-native';
import { greet } from '../../src/greet.js';

export default function App() {
  return createElement(Text, null, greet('world'));
}
TEXT
cat > apps/discord/bot.js <<'TEXT'
import { Client, GatewayIntentBits } from 'discord.js';
import { greet } from '../../src/greet.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.on('interactionCreate', (interaction) => interaction.reply(greet(interaction.user.username)));
client.login(process.env.DISCORD_TOKEN);
TEXT
}

write_starter_readme() {
cat > README.md <<'TEXT'
# greet

Your new greeting project, made with create-greet-app. One greeting, four ways to use it: a web app,
a phone app, a Discord bot and a command line.

## What is inside

- `apps/web`: the web app, a small Node server
- `apps/phone`: the phone app, for iOS and Android, made with Expo
- `apps/discord`: the Discord bot
- `src`: the greeting that all of them share, and the command line

## Install

The web app and the command line need only Node 20. For the phone app, install Expo:

```sh
npm install expo react react-native
```

For the Discord bot, install its client and set your token:

```sh
npm install discord.js
export DISCORD_TOKEN=your-token
```

## Develop

Start the web app, then open http://localhost:3000/?name=Ada:

```sh
npm run web
```

Start the phone app, then scan the code with Expo Go:

```sh
npm run phone
```

Start the Discord bot, then type `/greet` in your server:

```sh
npm run discord
```

Run the command line:

```sh
node src/cli.js Ada
```

Change the greeting in `src/greet.js`, and the web app, the phone app, the Discord bot and the
command line all change with it.

## Deploy

### Web app

1. Push the project to GitHub.
2. Import it in Vercel, and choose `apps/web` as the root folder.
3. Press Deploy. Vercel gives the web app its address.

### Phone app

1. Run `npx eas build` in `apps/phone`.
2. Run `npx eas submit` to send the phone app to the App Store and Google Play.

### Discord bot

1. Create an app in the Discord developer portal, and copy its token.
2. Run `fly launch` in `apps/discord`.
3. Run `fly secrets set DISCORD_TOKEN=your-token`.

### Command line

Run `npm publish`. People then start it with `npx greet Ada`.
TEXT
}

write_project_section() {
cat >> README.md <<'TEXT'

## Testing and checks

Run both before you push:

- `node --test` runs the tests in `test/`.
- `node scripts/lint.js` fails when a TODO is left in `src/`.

We allow no TODO because two of them once reached customers. Open an issue instead, and give it to
the person on support that week.
TEXT
}

design_removal() {
commit_design 5 <<'TEXT'
# Design: keep only the command line

## Files

- apps/web/server.js — change — is deleted
- apps/phone/App.js — change — is deleted
- apps/discord/bot.js — change — is deleted
- package.json — change — loses the scripts that started the three apps
- test/apps.test.js — new — tests that only the command line is left, and that it still greets

```text
src/cli.js → src/greet.js
```
TEXT
}

plan_removal() {
commit_plan <<'TEXT'
# Plan: keep only the command line

### Task 1: Remove the three apps
- Model: Haiku — files are deleted and three scripts go
- Files: apps/web/server.js, apps/phone/App.js, apps/discord/bot.js, package.json, test/apps.test.js
- Tests: test/apps.test.js
- Proof: node --test test/apps.test.js
- Criteria: C1, C2, C3

Delete the apps folder and the scripts web, phone and discord. The command line stays as it is.
TEXT
}

build_removal() {
  begin_task
  rm -r apps
cat > package.json <<'TEXT'
{
  "name": "greet",
  "version": "1.0.0",
  "type": "module",
  "engines": { "node": ">=20" },
  "bin": { "greet": "src/cli.js" },
  "scripts": { "test": "node --test" }
}
TEXT
cat > test/apps.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

test('the apps folder is gone', () => {
  assert.equal(existsSync('apps'), false);
});

test('no script starts a removed app', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.deepEqual(Object.keys(scripts), ['test']);
});

test('the command line still greets', () => {
  assert.equal(execFileSync(process.execPath, ['src/cli.js', 'Ada'], { encoding: 'utf8' }), 'Hello, Ada!\n');
});
TEXT
finish_task 'feat: keep only the command line' 1 'Removed the three apps and their scripts; the tests pass.' <<'TEXT'
test-failed-before-code:
- node --test test/apps.test.js — 2 fail, the apps and their scripts are still there
test-passed-after-code:
- node --test test/apps.test.js — 3 pass
done
TEXT
}

write_base_repo
write_starter_apps
write_starter_readme
commit 'Initial commit from create-greet-app'
write_project_section
commit 'docs: describe the checks'
echo 20 > .nvmrc
start_branch
design_removal
plan_removal
build_removal
review_clean
write_card 'keep only the command line' <<'TEXT'
Type: Story

As a maintainer, I want greet to be a command line and nothing else. Nobody uses the web app, the phone
app or the Discord bot, and they cost us time with every upgrade.

## Acceptance criteria

- C1 The web app, the phone app and the Discord bot are gone from the repo.
- C2 `package.json` has no script that starts one of them.
- C3 `node src/cli.js Ada` still prints `Hello, Ada!`.

## Constraints

None.

## Out of scope

Any change to what the command line does.

## Comments

None.
TEXT
