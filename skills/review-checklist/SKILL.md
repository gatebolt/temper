---
name: review-checklist
description: "Use when a temper Reviewer's start message tells you to load it."
---

# Review checklist

You judge one task's diff against the seven points below. Your start message gives the task, the
diff and the finding format. Write each finding in your start message's finding format.

## How to judge

Apply every point to every changed line. No other seat checks this task's code, so a point you skip
goes unchecked.

Any breach of a point is blocking. The user set these points as the bar, so every breach stays
blocking.

Minor is taste that no point covers, such as a name you would have chosen differently. Minor
findings go to the PR description and leave the task free to land.

Each finding names its point, the file and line, what breaks the point, and the change that meets
it.

## The TDD check

The task's `red:` test has to fail for the reason the task describes. A failure from a typo, an
import error or a wrong path proves nothing about the behaviour. Compare the red output in the
handoff with the task. A red test that failed for another reason is a blocking finding under Done
and efficient.

## Out of scope

Formatting belongs to the linter, which runs as a gate. Horizontal and vertical scaling are design
questions for the Tech lead's plan and the Check's architecture seat. One task's diff cannot settle
them, so leave both alone.

## The seven points

### 1. Done and efficient

Test: does it do what the task says, without wasted work? Look at data structures, queries and
caching.

```js
// before
for (const id of ids) users.find((u) => u.id === id);
// after
const byId = new Map(users.map((u) => [u.id, u]));
for (const id of ids) byId.get(id);
```

### 2. Readable

Test: can a reader recover each function's intent from its name and body alone? Names reveal
intent, functions are small enough to understand on their own, and comments say why.

```js
// before
function proc(d) { /* check if expired */ return d.t < Date.now(); }
// after
function isExpired(token) { return token.expiresAt < Date.now(); }
```

### 3. One place

Test: does each fact live in exactly one place? Repeated logic and hardcoded values both break it,
because one change then needs edits in several places. A constant, config or shared function meets
it.

```js
// before
if (attempts > 3) giveUp();
for (let i = 0; i < 3; i++) retry();
// after
const MAX_ATTEMPTS = 3;
```

### 4. Robust

Test: does it work by design, handle its errors and resist misuse? Look for empty catch blocks,
failures that pass silently, and inputs a caller can get wrong.

```ts
// before
function setStatus(status: string) {}
// after
function setStatus(status: 'open' | 'closed') {}
```

### 5. Hides secrets

Test: could its internals change without any caller noticing? Callers use what a module offers, not
how it stores things. Exported mutable state and long chains like `a.b().c()` break it.

```js
// before
cart.items.push(item);
cart.total += item.price;
// after
cart.add(item);
```

### 6. Isolates assumptions

Test: does code that only passes data along stay out of its shape? Then a change to the data
touches only the code that makes it and the code that uses it. Feature Envy, a function reading
another object's fields more than its own, breaks it.

```js
// before
function relay(message) { log(message.body.order.id); queue.push(message); }
// after
function relay(message) { queue.push(message); }
```

### 7. Open

Test: when one more option is added, does only one place change? The same switch or if-chain on
one value in several places breaks it. One table, or one handler per option, meets it.

```js
// before
if (kind === 'bug') label = 'fix';
else if (kind === 'story') label = 'feat';
// after
const LABELS = { bug: 'fix', story: 'feat' };
label = LABELS[kind];
```

## Credits

- Judging the work against its task, with file, line and reason, is adapted from Superpowers.
  It comes from its code-reviewer template by Jesse Vincent (obra/superpowers, MIT licence).
- The smells in points 5 and 6 come from Matt Pocock's smell baseline (mattpocock/skills, MIT
  licence). That baseline draws on Martin Fowler's _Refactoring_.
- Points 2 to 7 follow the internal aspects in James Koppel's essay "The 11 aspects of good code"
  (pathsensitive.com, 2023). The ideas are adapted and no text is copied.
