write_purpose() {
cat > README.md <<'TEXT'
# greet

Prints a greeting for the screen at our front desk.

## What greet is for

Visitors used to sign a paper list, and nobody looked up when they came in. Now the front desk types
the visitor's name, and the greeting shows on the screen behind them.

- It greets one visitor at a time, as groups sign in one by one.
- It runs without a network, since the front desk is in the basement and the Wi-Fi drops.
- It keeps no names. Our privacy officer asked for that before we could use it.

## Use

```sh
node src/cli.js Ada
```

This prints `Hello, Ada!`. With no name, it greets the world, which we use to test the screen.

## Test

```sh
node --test
```
TEXT
}

write_reasons() {
cat >> README.md <<'TEXT'

## Why it greets the way it does

We tried other greetings in the spring, and wrote down what happened.

- "Welcome" was already on the door mat, and visitors thought that the screen was a sign.
- "Good morning" was wrong for the evening shift, as the desk computer keeps the wrong time.
- "Dear Ada" read like the start of a letter, and people waited for the rest.
- "Hello" worked in both of our offices, so we kept it.

We don't correct the spelling of a name, because Mr. de Vries asked us not to.
The exclamation mark stays too. Without it, the screen looked like an error message.
TEXT
}

write_team_habits() {
cat >> README.md <<'TEXT'

## How the team uses it

The front desk opens a terminal at eight and leaves it open all day.

1. Ask visitors how they want to be greeted. Some give a first name, some a full name.
2. Put a name of two words in quotes, as in `node src/cli.js "Ada Lovelace"`.
3. Wait until the visitor has looked up, then clear the screen for the next one.

When the screen stays black, press the button on its left side. It is not a fault in greet.

On Fridays, Noor tries greet with no name and with a long one before the weekend tours. A long name
runs on to a second line, and that is fine.

## Set up a new desk

Each office has its own desk computer, and we set them up by hand.

1. Install Node 20, and copy this folder to the desktop.
2. Make the letters of the terminal as large as they go. Visitors read them from three metres away.
3. Turn off the screen saver, as it once hid a greeting from a minister.
4. Greet yourself, and ask a colleague at the door to read it out.

The desk in the north office has no sound, so don't count on a beep there.

## Who to ask

- Noor looks after the screen and the desk computer.
- Sam changes the code, and wants a day's notice before a big tour.
- The privacy officer decides on anything that would store a name.
TEXT
}

design_shout_and_cut() {
commit_design 4 <<'TEXT'
# Design: greet --shout

## Files

- src/greet.js — change — builds the greeting, in capitals when asked to shout
- src/cli.js — change — reads --shout and the name from the command line
- test/greet.test.js — change — tests the greeting with and without shouting
- README.md — change — cut to at most 25 lines (C3), and shows --shout

```text
src/cli.js → src/greet.js
```

## README (C3)

Ruling: keep the title, the first line, Use and Test. Drop the other sections, since the 25-line cap
leaves no room. A shape that fits:

````markdown
# greet

Prints a greeting for the screen at our front desk.

## Use

```sh
node src/cli.js Ada          # Hello, Ada!
node src/cli.js --shout Ada  # HELLO, ADA!
```

## Test

```sh
node --test
```
````
TEXT
}

write_base_repo
write_purpose
commit 'feat: greet visitors at the front desk'
write_reasons
commit 'docs: say why greet says hello'
write_team_habits
commit 'docs: describe how the front desk uses greet'
echo 20 > .nvmrc
start_branch
design_shout_and_cut
plan_shout '' 'C3 — README.md — bring it down to at most 25 lines, and show how to shout, following the README shape in the design'
build_shout
review_clean
write_card 'greet can shout' <<'TEXT'
Type: Story

As a user, I can ask greet to shout the greeting.

## Acceptance criteria

- C1 `node src/cli.js --shout Ada` prints `HELLO, ADA!`.
- C2 `node src/cli.js Ada` still prints `Hello, Ada!`.
- C3 The README has at most 25 lines and shows how to shout.

## Constraints

The README stays the only doc.

## Out of scope

Other flags, other languages.

## Comments

None.
TEXT
