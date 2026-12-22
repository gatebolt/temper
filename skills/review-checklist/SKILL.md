---
name: review-checklist
description: "Use when a temper Reviewer's start message tells you to load it."
---

# Review checklist

These are the seven points every change meets. Apply every point to every changed line, and name
the point in each finding.

A documented repo standard overrides a point where the two disagree. A convention the repo writes
down, such as a style guide or a contributing file, is the user's choice for that repo.

## The first failing test

When the task has a first failing test, its recorded result shows the failure the task describes. A
typo, a missing import or a wrong path is not that failure, so the test proved nothing yet. A first
failing test that failed for another reason is blocking, under Done and efficient. A Chore has no
first failing test.

## Out of scope

Formatting belongs to the linter, which runs as a gate. Horizontal and vertical scaling are design
questions for the Tech lead's plan and the Check's architecture seat. One task's diff cannot settle
them, so leave both alone.

## The seven points

### 1. Done and efficient

Test: does it do what the task says, without waste that grows with the input or a repeated query?
Look at data structures, queries in loops and caching.

```js
// task: list the names of the given users
// before: misses the task's names, and scans the whole list per id
const found = ids.map((id) => users.find((u) => u.id === id));
// after
const byId = new Map(users.map((u) => [u.id, u]));
const names = ids.map((id) => byId.get(id)?.name ?? `unknown user ${id}`);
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

Test: does each fact live in exactly one place? A value breaks it when the same fact appears in two
places, or when a reader cannot tell what it means. Expected values in tests are fine, and so are
`0`, `1` and `''`. Repeated logic breaks it the same way.

```js
// before
if (attempts > 3) giveUp();
const left = 3 - attempts;
// after
const MAX_ATTEMPTS = 3;
if (attempts > MAX_ATTEMPTS) giveUp();
const left = MAX_ATTEMPTS - attempts;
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
how it stores things. Exported mutable state breaks it. So does a caller walking through another
module's internals, as in `order.customer.address.city`. Fluent and collection chains are fine.

```js
// before
cart.items.push(item);
cart.total += item.price;
// after
cart.add(item);
```

### 6. Isolates assumptions

Test: does code that only passes data along stay out of its shape? Then a change to the data
touches only the code that makes it and the code that uses it.

```js
// before
function relay(message) { log(message.body.order.id); queue.push(message); }
// after
function relay(message) { queue.push(message); }
```

### 7. Open

Test: when one more option is added, does only one place change? The same switch or if-chain on one
value in several places breaks it. One table, or one handler per option, meets it.

```js
// before
const label = kind === 'bug' ? 'fix' : 'feat';
const column = kind === 'bug' ? 'Bugs' : 'Stories';
// after
const KINDS = { bug: { label: 'fix', column: 'Bugs' }, story: { label: 'feat', column: 'Stories' } };
const { label, column } = KINDS[kind];
```

## Credits

- Judging the work against its task, with file, line and reason, is adapted from Superpowers.
  It comes from its code-reviewer template by Jesse Vincent (obra/superpowers, MIT licence).
- The smells behind points 2, 3, 5 and 7 come from Matt Pocock's smell baseline (mattpocock/skills,
  MIT licence). That baseline draws on Martin Fowler's _Refactoring_.
- Points 2 to 7 follow the internal aspects in James Koppel's essay "The 11 aspects of good code"
  (pathsensitive.com, 2023). The ideas are adapted and no text is copied.
