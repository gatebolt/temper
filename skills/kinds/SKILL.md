---
name: kinds
description: "Settles the kind of an ask — bug, improvement, feature, refactor, new app or research — and the grill questions, card types and design step that kind needs. Load when /temper:work or /temper:project tells you to."
---

# Kinds

Every ask has one **kind**. The kind picks the grill's questions, the cards the
grill drafts, and whether the design step runs. The command that loaded you keeps
its own round format; this skill says what goes into the rounds.

## 1. The first question

Question 1 of round 1 is the kind. Read the ask, propose the kind that fits it,
and let the user confirm it:

```
1. **Kind**: is this a bug, improvement, feature, refactor, new app or research?
   ➡️ <the kind you propose, and why, in one line>
```

On `/temper:work`, this question is asked alone, before the worktree exists; the
kind's own questions come in the skill the kind loads.

The rest of round 1 holds the questions that need no kind yet. The kind's own
questions start in round 2, once the user has confirmed it.

Done when the user has confirmed a kind.

## 2. The kinds table

| Kind | `/temper:project` |
|---|---|
| bug | one Bug card when it passes the one-card test; an Initiative tree when it doesn't |
| improvement | one Improvement card when it passes the one-card test; an Initiative tree when it doesn't |
| feature | one Story card when it passes the one-card test; an Initiative tree when it doesn't |
| refactor | one Chore card when it passes the one-card test; an Initiative tree when it doesn't |
| new app | Initiative tree |
| research | one Spike card when it passes the one-card test; an Initiative tree when it doesn't |

Inside a project tree, single cards of any type still appear wherever the work
needs them.

## 3. One card or a tree

An ask passes the one-card test when it runs to about 400 hand-written lines or less, doesn't
split into pieces that could ship on their own, and needs no design step (§6).

## 4. Each kind's questions

Each kind's questions live in the skill that builds that kind locally. Read the
section at grill time, and ask its questions in your rounds. Ask only the
questions: the worktree, `spec.md`, the skills it loads and its other stops belong
to that skill's run, not to this grill. Two of its stops carry over: a stop
that shows the ask needs no card (working as designed, not worth doing) ends the
grill with no card, and a stop that names another kind is a switch (§5).

- **bug:** `${CLAUDE_PLUGIN_ROOT}/skills/work-bug/SKILL.md`, section `## 2. The grill`.
- **feature** and **improvement:** `${CLAUDE_PLUGIN_ROOT}/skills/work-feature/SKILL.md`, section `### A2. The grill`.
- **refactor:** `${CLAUDE_PLUGIN_ROOT}/skills/work-refactor/SKILL.md`, section `## 3. The grill`.
  A refactor too wide for one card is a wide refactor, planned in
  `/temper:project`; it is no longer a separate command.
- **new app:** the feature questions, for the app as a whole, then the design step.
- **research:** the question to answer, what evidence would decide it, and the
  cards its answer affects.

Done when every question the kind's section asks has an answer in the grill record.

## 5. Switching

An answer can show the ask is another kind: a feature that is really a bug, a
refactor that adds behaviour. Say *This is really a <kind>: switching*, keep the
grill record, and ask the new kind's questions in the next round.

From `/temper:project`, a switch of kind goes back through its one-card-or-tree
test in section 2, step 2.

From `temper:project-card`, a switch to a kind or size that needs a tree goes
through its switch to an Initiative tree.

Done when the grill asks the questions of the kind the work really is.

## 6. The design step

The design step runs for:

- a new app;
- a wide refactor;
- a feature that changes the data model, a public API or a cross-module interface.

It runs in `/temper:project` only, after the kind's questions and before any card
is drafted. A single card whose ask needs it switches to an Initiative tree first.

Done when the grill record says whether the design step runs: yes or no.
