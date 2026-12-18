# Spec: sandbox VM and image setup, its checks, and the on/off setting (TEMPER-1 step 1)

Card: TEMPER-1 on the temper Kaneo board, "Suggested order" step 1. The design is settled on the card and its
comments; this spec covers only step 1. Research notes: `research/incus-access.md` in this folder.

## Problem Statement

The temper watcher runs every card session directly on its VM, as the watcher's own user. A bad card can read the
GitHub token and the Kaneo key, push, reach the private network, and touch other cards' files. TEMPER-1 moves each
card into its own throwaway Incus container. Before any card can run in one, the user needs three things:

- a way to build the sandbox VM and the ready-made container image
- a way to know that the VM is ready
- a switch to choose sandboxing at all

Today the user has none of these. The README says sandboxing is out of scope, and nothing in `temper install` or
`temper status` knows about Incus.

## Solution

- **A new document, `docs/sandbox.md`.** It walks the user through building, by hand:
  - the sandbox VM on their Incus host
  - Incus inside that VM
  - the ZFS pool for cards
  - the watcher user's Incus access
  - the ready-made container image

  The README gains one line pointing to it.
- **A setting.** `"sandbox": true | false` in the watcher's settings file, `~/.config/temper/watch.json`. It is off by
  default and edited by hand.
- **With sandboxing on, `temper install` and `temper status` check that the VM is ready**, and say what is missing
  and how to fix it. A broken sandbox check stops `temper install`, as every other broken check does.
- **With sandboxing on, the watcher runs the same checks when it starts.** If any is broken, it stops and says why.
  If they all pass, it still stops, saying that running cards in containers isn't built yet. It never runs a card
  unsandboxed while the setting is on. Step 2 replaces that last refusal with the container path.
- **With sandboxing off, nothing changes for cards.** `temper status` shows one line saying sandboxing is off.

## User Stories

1. As a watcher operator, I want a single document that takes me from my Incus host to a ready sandbox VM, so that I
   can set up sandboxing without reading the design notes.
2. As a watcher operator, I want the document to start on the Incus host, with the exact command to create an Ubuntu
   26.04 VM with about 12 GB of memory and about 120 GB of disk, so that the VM has room for one card, the watcher
   and the proxy.
3. As a watcher operator, I want the host step to need no nesting setting on the VM, so that I don't change settings
   that containers inside a VM don't need.
4. As a watcher operator on a laptop host that overheats, I want a short note on turning CPU boost off (`no_turbo`),
   and that the setting is lost on restart, so that long card runs don't slow down from heat.
5. As a watcher operator, I want the document to link to the README's existing watcher steps rather than repeat
   them, and to say only what differs on the sandbox VM, so that the two never drift apart.
6. As a watcher operator, I want to be told not to install Docker on the sandbox VM, and why (it clashes with Incus
   over the firewall), so that card networking doesn't break silently.
7. As a watcher operator, I want the steps to install Incus 7.7 or later from Zabbly's stable repository, so that I
   get a version whose nested Docker works.
8. As a watcher operator, I want the steps to install ZFS's tools (`zfsutils-linux`) and restart Incus before
   creating the pool, so that `incus storage create` finds the ZFS driver.
9. As a watcher operator, I want the steps to create a ZFS pool named `temper-cards` of about 90 GB as a loop file,
   with `volume.zfs.use_refquota=true`, so that disk limits hold and copies take about a second. The pool holds the
   image plus two cards of up to 40 GB each (the card's own container and its landing-check container), and the VM
   keeps about 30 GB for Ubuntu, the watcher's repo copies, logs and Claude Code.
10. As a watcher operator, I want the steps to add the watcher's user to `incus-admin`, with a plain statement that
   this is root-equivalent on the VM, so that I understand the trade-off I'm making.
11. As a watcher operator, I want the document to say why that is acceptable: the watcher already holds the tokens
    on the VM, and a card container is unprivileged and never gets the Incus socket or a device that passes it in.
    Then I know what keeps a card away from it.
12. As a watcher operator, I want to be told that the watcher's service picks up the new group only after my
    session restarts, so that a fresh `incus-admin` membership doesn't look broken.
13. As a watcher operator, I want steps that build the image from an unprivileged Ubuntu 26.04 container launched
    with `security.nesting=true`, so that Docker can be installed and tried inside it while it's built.
14. As a watcher operator, I want the image to hold everything listed below, matching the rig's own setup minus
    secrets, so that a card has what it needs:
    - Node 24 and npm
    - git
    - curl and ca-certificates
    - `gh`, installed but not signed in
    - Claude Code with a placeholder login
    - Docker CE with Compose, from Docker's repository
    - temper, Superpowers and Matt's skills, installed the way `temper install` adds them
15. As a watcher operator, I want git's name and email in the image set to AI Snr Dev's, so that a card can commit.
16. As a watcher operator, I want the document to state plainly what the image must never hold, so that a card can't
    get it:
    - the GitHub token or a `gh` sign-in
    - AI Snr Dev's Kaneo sign-in
    - the `temper` command
    - the watcher service
17. As a watcher operator, I want the last step to publish the container as a local image with the alias
    `temper-card`, so that each card launches from one known image.
18. As a watcher operator, I want the document to say that nesting is not carried into the image and is set on each
    card's container at launch, so that I don't expect the image to hold it.
19. As a watcher operator, I want to know that rebuilding the image after temper or a plugin updates is done by hand
    for now (automated later in TEMPER-59), so that I know when to repeat the image steps.
20. As a watcher operator, I want the document's steps marked as not yet proven until the live check after step 2
    runs them, so that I know they are untested.
21. As a watcher operator, I want to turn sandboxing on with `"sandbox": true` in `~/.config/temper/watch.json`, so
    that the switch lives with the watcher and not in a repo a card could change.
22. As a watcher operator, I want sandboxing off when the setting is missing, so that existing watchers keep working
    after an update.
23. As a watcher operator, I want a clear error naming the file and the key when `sandbox` is not true or false, so
    that a typo doesn't silently turn sandboxing off.
24. As a watcher operator with sandboxing on, I want `temper status` to tell me when the VM's kernel is older than
    6.12, so that I know the VM can't run current Incus.
25. As a watcher operator with sandboxing on, I want `temper status` to tell me when Incus isn't installed, its
    daemon doesn't answer, or its version is older than 7.7, each with a fix, so that I can repair it.
26. As a watcher operator with sandboxing on, I want `temper status` to tell me when the watcher's user has only
    restricted Incus access (the `incus` group, not `incus-admin`), with `incus-admin` and a session restart as the
    fix, so that I don't hit confusing failures later from a project that can't see the pool or the image.
27. As a watcher operator with sandboxing on, I want `temper status` to tell me when the pool `temper-cards` is
    missing, isn't ZFS, or lacks `volume.zfs.use_refquota=true`, so that disk limits can be trusted.
28. As a watcher operator with sandboxing on, I want `temper status` to tell me when the image `temper-card` is
    missing, so that I know to build it.
29. As a watcher operator with sandboxing on, I want `temper status` to mark Docker on the VM as broken, with removing
    it as the fix, so that the clash with Incus is caught before any card runs.
30. As a watcher operator, I want each sandbox check's fix to be a command or a link to the matching section of
    `docs/sandbox.md`, so that I can repair it without searching.
31. As a watcher operator, I want the checks to ask what the watcher's service finds, not what my shell finds, as
    the existing checks do, so that a group my shell has but the service lacks is caught.
32. As a watcher operator with sandboxing on, I want `temper install` to change nothing while a sandbox check is
    broken, so that I never end up with a watcher that refuses to start.
33. As a watcher operator with sandboxing off, I want `temper status` to show one line, `sandbox — off: cards run on
    the VM as the watcher's user`, and run no Incus checks, so that I can see which mode I'm in.
34. As a watcher operator with sandboxing off, I want `temper install` to run no Incus checks, so that a VM without
    Incus installs as it does today.
35. As a watcher operator with sandboxing on and a broken check, I want the watcher to stop at start-up, with the
    reason in its events (`temper logs`) and the fix in `temper status`, as other start-up failures do, so that no
    card ever runs unsandboxed.
36. As a watcher operator with sandboxing on and every check passing, I want the watcher to stop at start-up, saying
    that running cards in containers isn't built yet, so that turning the setting on early can't run cards
    unsandboxed.
37. As a watcher operator with sandboxing off, I want the watcher to start and run cards exactly as it does today, so
    that nothing changes until I opt in.
38. As a reader of the README, I want the Guardrails text to say that sandboxing now has a setting and a setup in
    `docs/sandbox.md`, but that cards can't run in it yet. That replaces "Sandboxing is out of scope for now" and
    "Card sessions share the watcher's Linux user until sandboxing (TEMPER-1) lands".
39. As the developer of step 2, I want one place that runs the sandbox checks, used by `temper install`, `temper
    status` and the watcher, so that I change the refusal in one place.
40. As the developer of later steps, I want the pool and image names fixed (`temper-cards`, `temper-card`), so that
    the container code uses them without a setting.

## Implementation Decisions

- **One shared sandbox-checks module.** It takes a way to run a program, as the watcher's service would run it, and
  returns checks in the existing `Check` shape (name, result ok/broken/warning, found, fix). Three callers use it:
  `temper install`, `temper status` and the watcher at start-up. It holds the fixed names `temper-cards` (pool) and
  `temper-card` (image alias), and the minimums: kernel 6.12, Incus 7.7.
- **Incus is read only through `incus query`**, never by parsing table or text output, so a fake answers in the same
  shape as the real server:
  - `/1.0`: `environment.server_version` and `environment.kernel_version`
  - `/1.0/storage-pools/temper-cards`: `driver`, and `config["volume.zfs.use_refquota"]`
  - `/1.0/images/aliases/temper-card`: whether the alias exists

  `incus query` exits 1, with `Error: …` on stderr, when the daemon can't be reached, access is refused or the
  object doesn't exist. `incus version` is not used: it exits 0 even when the server is unreachable.
- **What each check finds:**
  - **kernel:** broken below 6.12.
  - **Incus:** broken when the program is missing, the daemon doesn't answer, or the server version is below 7.7.
  - **Incus access:**
    - broken when the watcher's service has only restricted access (the `incus` group), with `incus-admin` and a
      session restart as the fix
    - restricted access is told apart from admin access by whether the admin socket is writable, as the service
      finds it. A pool config that comes back null is the server-side sign of the same thing.
    - a refused socket (in neither group) is broken with the same fix
  - **pool:** broken when missing, not ZFS, or `volume.zfs.use_refquota` isn't true.
  - **image:** broken when the alias `temper-card` doesn't exist. Nothing inside the image is checked.
  - **Docker:** broken when `docker` is on the service's PATH, with removing Docker from the VM as the fix.
  - When Incus itself is broken, the checks that need it aren't reported separately as broken; one root cause is
    reported once.
- **The setting.** `sandbox` joins the existing watch settings (`cardCostLimitUsd`, `uploadLimitBytes`) and is read
  by the same reader. The default is false. Any value other than true or false is an error naming
  `~/.config/temper/watch.json` and `sandbox`, the same way the existing keys fail. The container limits are not
  part of this step (they come in step 2).
- **`temper status`:** with sandboxing on, the sandbox checks join the existing checks and count toward its exit
  code. With it off, one ok check reads `sandbox — off: cards run on the VM as the watcher's user`.
- **`temper install`:** with sandboxing on, the sandbox checks are part of the checks that must pass before install
  changes anything. With it off, they are not run.
- **The watcher at start-up:** with sandboxing on, it runs the sandbox checks before anything else that touches
  Kaneo or cards. Any broken check stops the watcher the way other start-up failures stop it: the reason goes to
  its events log and the service ends. If they all pass, it still stops, with a reason saying that running cards in
  containers isn't built yet. That one refusal is what step 2 replaces. With sandboxing off, start-up is unchanged,
  including the existing warning that cards run unsandboxed.
- **`docs/sandbox.md`:**
  - **On the host:** create the Ubuntu 26.04 VM with about 12 GB of memory and a 120 GB disk, with no nesting
    setting, plus the CPU boost note.
  - **In the VM:**
    - follow the README's watcher steps, linked, except Docker
    - Incus 7.7+ from Zabbly
    - ZFS's tools (`sudo apt install zfsutils-linux`), then `sudo systemctl restart incus` so Incus sees the ZFS
      driver. Without both, `incus storage create temper-cards zfs` fails (the tested wall script had to do both).
    - the ZFS pool `temper-cards`, about 90 GB as a loop file, refquota on
    - the watcher's user in `incus-admin`: root-equivalent, why that's acceptable, what keeps cards from it, and
      the session restart
    - set `"sandbox": true`, then `temper install`
  - **The image:** a build container launched from `images:ubuntu/26.04` with `security.nesting=true`; the tools in
    user story 14; git identity; what it must never hold; then stop it and `incus publish` it as `temper-card`. It
    says nesting isn't carried by `incus publish` and that each card's container gets it at launch.
  - **Marked:** "not yet proven" until the live check after step 2.
- **README:** one line pointing to `docs/sandbox.md`. The Guardrails and "Before you run the watcher" sentences about
  sandboxing are rewritten as in user story 38. `docs/sandbox.md` is listed wherever the README lists docs or files.

## Testing Decisions

- Tests check behaviour seen from outside: what `temper status` prints and its exit code, whether `temper install`
  changes anything, what the watcher logs and whether it stops. They don't check the module's internals.
- **Seam 1, the `temper` command end to end:** `main([...], fakeVm)` with a fake `incus` program (and `docker`) on
  the fake VM's PATH, as the existing tests do for `gh`, `claude` and `npm`. The fake `incus` answers `incus query`
  paths with JSON in the real server's shape, and fails with exit 1 and `Error: …` as the real one does. Cases:
  - each check ok and broken
  - the off line
  - install refusing to change anything while a sandbox check is broken
  - install and status running no Incus checks while off

  Prior art: `test/vm-status.test.ts` and `test/vm-install.test.ts` with `test/helpers/fake-vm.ts`.
- **Seam 2, the watcher at start-up:** `runWatcher` with `sandbox: true` and the same fake `incus`. Cases:
  - a broken check stops it, with the reason in its events
  - all checks passing still stop it, with the "not built yet" reason
  - with sandboxing off, it starts as today

  Prior art: the macOS refusal test in `test/watch.test.mjs`.
- **Seam 3, the setting:** the watch-settings reader. Cases: the default is off, true is read, and a non-boolean
  value is an error naming the file and key. Prior art: the existing `cardCostLimitUsd` and `uploadLimitBytes`
  tests.
- The shared module is tested only through those callers, not on its own.
- **The fake's shape is checked live later.** The live check after step 2 captures real `incus query` responses from
  `sandbox-test` (for `/1.0`, the pool and the alias) to confirm the fake matches. On `sandbox-test`, every command is
  shown to the user, who runs it and pastes the output back.
- `docs/sandbox.md` and the README are text; any existing text or link tests that cover the README cover the new line.

## Out of Scope

- **Later steps of TEMPER-1:**
  - running a card in a container, the container limits setting, and setting `security.nesting=true` at launch
    (step 2)
  - the network wall and the Envoy proxy, with their doc steps and checks (step 3)
  - the package store, with its doc steps and checks (step 4)
  - landing checks in a clean container (step 5)
  - the attack tests (step 6)
- **Other cards:**
  - automating the VM and image build, rebuilding on updates, and an out-of-date image warning (TEMPER-59)
  - choosing another type of sandbox, which may widen the setting (TEMPER-38)
  - parallel cards (TEMPER-3)
  - a MacBook watcher (TEMPER-58)
- **Settled as not done:**
  - looking inside the image (tools, plugins)
  - settings to rename the pool or image
  - any check on the Incus host itself
- **Not run in this step:** the document's steps, on `sandbox-test` or anywhere.

## Further Notes

- **Nesting:** `incus publish` does not carry instance settings into the image. Incus 7.7 stores only the image's
  properties and files (research notes). Step 2 must set `security.nesting=true` on each card's container when it
  launches it, along with the limits.
- **Pool at launch:** step 2 must launch card containers onto the pool with `-s temper-cards` (or a profile whose
  root disk uses it). Incus's default pool isn't `temper-cards`, and without this the disk limit and the fast copies
  don't apply.
- **Image volume:** launching from the image on ZFS clones a cached image volume after the first launch. Incus
  deletes that volume ten days after it was last used, so the first card after a quiet spell is slower.
- **Restricted access:** the `incus` group's per-user project allows nesting but can't use a dedicated bridge,
  create network ACLs, read pool config or see an image published in the default project. That's why the watcher's
  user needs `incus-admin`.
- **Development:** uses fakes of Incus only. The first live check is after step 2.
