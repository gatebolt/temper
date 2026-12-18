# Does a Claude Code plugin update pick up a lower version?

Yes, per the docs: update detection is an equality check, not semver ordering.

- "`claude plugin update` and background auto-update compute the version again and don't replace the cached copy when it matches what `installed_plugins.json` records." — https://code.claude.com/docs/en/plugins/loading.md#versions-and-updates
- Users get a new copy "only when the plugin's computed version differs from the one they have." — https://code.claude.com/docs/en/plugins/host-marketplace.md#release-a-new-version
- The manifest `version` wins, then the marketplace entry's `version`. — loading.md#how-claude-code-computes-the-version
- The cache key is `cache/<marketplace>/<plugin>/<version>/`. 0.0.1 lands in a new sibling folder, and the 0.19.0 folder gets `.orphaned_at` and is removed after 14 days. — loading.md#find-plugins-on-disk
- Auto-update is off by default for local directory marketplaces: run `claude plugin update temper@temper` by hand. — https://code.claude.com/docs/en/plugins/install.md#keep-plugins-updated

Not confirmed explicitly: the docs never mention a downgrade by name. It follows from the equality rule.
