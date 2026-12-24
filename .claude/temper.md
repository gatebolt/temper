# temper

- Install: pnpm install --frozen-lockfile
- Gates: pnpm install --frozen-lockfile; pnpm typecheck; pnpm lint; claude plugin validate .; pnpm test
- Risky paths: .claude-plugin/** (none)
- Verify: none
- Commits: subject line only, with no body and no trailer (not even Co-Authored-By); lowercase, at most 80 characters, saying what changed; one logical change per commit, and each commit passes its gates
