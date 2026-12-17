# Installer facts (researched 2026-12-17, docs and source only; [U] = unverified)

- Claude: `curl -fsSL https://claude.ai/install.sh | bash`, binary ~/.local/bin/claude. `claude auth login` works over ssh (open URL, paste code). `claude auth status` exits 0/1. https://code.claude.com/docs/en/setup.md, /authentication.md, /cli-reference.md
- Plugins: `claude plugin marketplace add|update`, `claude plugin install|update p@m --scope user`; re-runs exit 0; `claude plugin list --json` has id, version, installPath. https://code.claude.com/docs/en/plugins/cli-reference.md
- Node: Ubuntu 24.04 ships 18.19.1, 26.04 ships 22.22.1, Debian 12 18.20.4, Debian 13 20.19.2. 26 is Active LTS, 24 maintenance until 2028-04-30. NodeSource setup_24.x is amd64/arm64 only; 26.04 and Debian 13 support [U].
- gh: official apt repo, https://github.com/cli/cli/blob/trunk/docs/install_linux.md. Distro 2.45/2.46 are called broken by its maintainers.
- Fine-grained PAT: `gh auth login --with-token --insecure-storage` takes it on stdin, stored 0600 in ~/.config/gh/hosts.yml; refused while a token env var is set. No endpoint found that lists a PAT's own grants; write access can't be proven without writing [U]. Expiry header for fine-grained [U].
- systemd: own linger needs no root upstream (set-self-linger defaults to yes); distro overrides [U]. `systemctl --user` fails under su/sudo -u. User journal needs persistent storage, else group adm or systemd-journal.
- Hidden prompt: Node's documented primitive is tty setRawMode. Encrypted user credentials need systemd 256-258, so not on Ubuntu 24.04: use 0600 files.
