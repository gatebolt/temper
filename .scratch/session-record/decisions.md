# TEMPER-88 grill decisions (2026-12-20, agreed with the user)

1. Every agent, in one file: main session first, then one section per agent in `temper tree`'s order, each headed by its tree line.
2. Results included as one `↳` line cut at ~200 characters; `💬` text whole; `▶` commands cut at ~200; `🧠` only where readable.
3. The readable file sits beside the raw `.jsonl.gz`; it does not replace it.
4. Only watcher cards get a saved record (as TEMPER-86 decision 5); local builds can still be viewed with the command.
5. Its own command: `temper session <ticket>`, with TEMPER-86's build choice (no argument, `--list`, `<number>`).
6. Reads the VM's kept copy first; when it is gone, downloads the card's readable attachment and prints it (finished sessions only).
7. `--agent <n>` follows one agent (`<n>` = its line in `temper tree`); without it, all agents interleaved in time order, each line prefixed with the agent's short name.
8. Summary both at the top of the file and in the end-of-session comment: 5 slowest commands, silences over 3 min, timeline of progress lines and commits; cut to fit with TEMPER-86's tree under 10,000 characters.
9. Same `redact` with the watcher's secrets on the attachment and in the VM's live view; on the Mac, your own session unredacted.
10. One readable file per session, named like the raw one (`<session>.log.md`); the command shows the latest session and lists the others.
11. (User's addition) The readable file respects Kaneo's upload limit: split into parts like the raw transcript, or trimmed with a note saying what was cut; never fail the upload.
12. Over the limit: split into parts at line boundaries (`<session>.log.part1of2.md`…), each readable alone, summary at the top of part 1. Safety net: past 5 parts, keep the first and last parts, drop the middle, and note in part 1 which lines were cut.
