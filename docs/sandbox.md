# Sandbox setup

Sandboxing will run each card in its own throwaway Incus container, on the watcher's
VM, instead of as the watcher's own user. These steps set up that VM and the image each
card's container starts from.

Cards can't run in a container yet: that is the next step of TEMPER-1. Until it lands,
the watcher refuses to start while the sandbox is set to `incus`.

**Not yet proven:** these steps haven't been run end to end. The live check after step 2
of TEMPER-1 runs them.

temper never installs or builds any of this, and never uses sudo. `temper install` and
`temper status` only check it, and each problem they find links to the section here that
fixes it.

## The VM

Make the VM on your Incus host:

```sh
incus launch images:ubuntu/26.04 temper-sandbox --vm -c limits.cpu=8 -c limits.memory=12GiB -d root,size=120GiB
```

It needs no nesting setting: it's a VM, so its own Incus runs containers without one.

Incus needs a kernel of 6.12 or later. Ubuntu 26.04's kernel is new enough; `uname -r`
on the VM shows it.

- **12 GiB of memory** is enough for one card, the watcher and the proxy.
- **120 GiB of disk** holds a pool of about 90 GB, for the image and two cards of up
  to 40 GB each, and about 30 GB for Ubuntu, the repo copies, logs and Claude Code.

On a laptop host that overheats, turn off the CPU boost:

```sh
echo 1 | sudo tee /sys/devices/system/cpu/intel_pstate/no_turbo
```

That is lost when the host restarts.

The rest of this page runs on the VM. Get a shell there with
`incus exec temper-sandbox -- bash`, or over SSH.

## The watcher's tools

Install what the README's [watcher requirements](../README.md#requirements) list, and
[the `temper` command](../README.md#the-temper-command), except Docker.

Don't run `temper install` yet. Run it after [Turn sandboxing on](#turn-sandboxing-on).

## No Docker on the VM

Don't install Docker on the VM. Incus and Docker clash over the firewall's FORWARD rule,
and the cards' containers lose their network. If Docker is there, remove it.

Cards still get Docker: each card's container has its own.

## Incus

Install Incus 7.7 or later, from
[Zabbly's stable repository](https://github.com/zabbly/incus). It needs a kernel of 6.12
or later. Ubuntu 26.04 ships Incus 7.0, which is too old.

Check the repository key. Its fingerprint must be
`4EFC 5906 96CB 15B8 7C73 A3AD 82CC 8797 C838 DCFD`:

```sh
curl -fsSL https://pkgs.zabbly.com/key.asc | gpg --show-keys --fingerprint
```

Then add the key and the repository, and install:

```sh
sudo mkdir -p /etc/apt/keyrings/
sudo curl -fsSL https://pkgs.zabbly.com/key.asc -o /etc/apt/keyrings/zabbly.asc
sudo sh -c 'cat <<EOF > /etc/apt/sources.list.d/zabbly-incus-stable.sources
Enabled: yes
Types: deb
URIs: https://pkgs.zabbly.com/incus/stable
Suites: $(. /etc/os-release && echo ${VERSION_CODENAME})
Components: main
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/zabbly.asc

EOF'
sudo apt-get update
sudo apt-get install incus
```

`sudo incus version` should show a server version of 7.7 or later.

Then set Incus up with its defaults:

```sh
sudo incus admin init --minimal
```

## The ZFS pool

Install ZFS's tools, then restart Incus so it sees the ZFS driver. Without both, the
next command fails.

```sh
sudo apt install zfsutils-linux
sudo systemctl restart incus
```

Then make the pool:

```sh
sudo incus storage create temper-cards zfs size=90GiB volume.zfs.use_refquota=true
```

`size=90GiB` makes the pool a loop file of about 90 GB inside the VM's disk.

The name `temper-cards` is fixed: temper looks for that pool and no other.

- **Why ZFS:** a card can't get past its disk limit, as it can on btrfs. A card's
  container is a copy of the image, and on ZFS that copy takes about a second.
- **Why refquota:** a refquota limits the data a container's filesystem holds, and not
  its snapshots, so a card's disk limit is the disk size the card sees.

## The watcher's Incus access

Put the watcher's Linux user in the `incus-admin` group:

```sh
sudo usermod -aG incus-admin <watcher user>
```

This is root-equivalent on the VM: anyone in `incus-admin` can make a container that
reaches the VM's own files as root. That's acceptable because the watcher already holds
the GitHub token and AI Snr Dev's sign-in there. A card's container is unprivileged, and
it never gets the Incus socket or a device that passes it in.

The `incus` group alone isn't enough. It confines its members to a project of their own,
which can't use the cards' network or see the pool's settings or the image.

The watcher's service picks up the group only after the user's session restarts:

```sh
sudo systemctl restart user@$(id -u <watcher user>)
```

Or reboot the VM.

## The image

Each card's container starts from one local image, `temper-card`. The name is fixed. You
build it from a container, then publish it.

1. Launch the build container on the pool, with nesting on so Docker runs inside it:

   ```sh
   sudo incus launch images:ubuntu/26.04 temper-card-build -s temper-cards -c security.nesting=true
   sudo incus exec temper-card-build -- bash
   ```

   You're root inside it, so the commands below have no `sudo`.

2. Install the tools, as root.

   curl and ca-certificates:

   ```sh
   apt update
   apt install -y curl ca-certificates
   ```

   Node 24, from [NodeSource](https://github.com/nodesource/distributions):

   ```sh
   curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
   apt install -y nodejs
   ```

   git:

   ```sh
   apt install -y git
   ```

   `gh`, from
   [GitHub's apt repository](https://github.com/cli/cli/blob/trunk/docs/install_linux.md).
   Don't sign it in.

   ```sh
   mkdir -p -m 755 /etc/apt/keyrings
   curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg
   chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
   echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list
   apt update
   apt install -y gh
   ```

   Docker CE with the Compose plugin, from
   [Docker's repository](https://docs.docker.com/engine/install/ubuntu/):

   ```sh
   install -m 0755 -d /etc/apt/keyrings
   curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
   chmod a+r /etc/apt/keyrings/docker.asc
   cat > /etc/apt/sources.list.d/docker.sources <<EOF
   Types: deb
   URIs: https://download.docker.com/linux/ubuntu
   Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
   Components: stable
   Architectures: $(dpkg --print-architecture)
   Signed-By: /etc/apt/keyrings/docker.asc
   EOF
   apt update
   apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
   ```

   Try it:

   ```sh
   docker run --rm hello-world
   ```

   Let the image's `ubuntu` user use Docker:

   ```sh
   usermod -aG docker ubuntu
   ```

3. Set up Claude Code, the plugins and git as the `ubuntu` user, which the Ubuntu image
   already has:

   ```sh
   su - ubuntu
   ```

   Claude Code, with the [official install script](https://code.claude.com/docs/en/setup).
   The image holds no Claude login: each card's container gets a placeholder login
   when it is launched (a later step), and a proxy on the VM puts in the real one.
   So don't sign Claude Code in here.

   ```sh
   curl -fsSL https://claude.ai/install.sh | bash
   ```

   Superpowers and Matt's skills. The watcher brings temper's own plugin to each
   card, so it isn't installed here. The last three commands are the ones
   `temper install` uses:

   ```sh
   ~/.local/bin/claude plugin marketplace add anthropics/claude-plugins-official
   ~/.local/bin/claude plugin install superpowers@claude-plugins-official --scope user
   ~/.local/bin/claude plugin install mattpocock-skills@claude-plugins-official --scope user
   ```

   Claude Code may have added the official marketplace already. If the first command
   says so, go on.

   git's name and email, set to AI Snr Dev's. Use the email
   `git config --global user.email` shows for the watcher's user on the VM.

   ```sh
   git config --global user.name "AI Snr Dev"
   git config --global user.email "<AI Snr Dev's email>"
   ```

   Then leave the container: `exit`, twice.

4. The image must never hold:
   - the GitHub token, or a `gh` sign-in
   - AI Snr Dev's Kaneo sign-in
   - the `temper` command
   - the temper plugin: the watcher brings its own to each card
   - the watcher service

   Anything in the image, every card can read.

5. Stop the build container, publish it as `temper-card`, and delete it:

   ```sh
   sudo incus stop temper-card-build
   sudo incus publish temper-card-build --alias temper-card
   sudo incus delete temper-card-build
   ```

`incus publish` doesn't carry `security.nesting`, or any other instance setting, into
the image. temper sets them on each card's container when it launches it.

## Turn sandboxing on

As the watcher's user, run:

```sh
temper sandbox incus
```

It runs the same Incus checks as `temper install`, and changes nothing until they pass.
Then it shows what it found and asks `Use Incus sandboxing?`. Only `y` or `yes` goes on;
anything else changes nothing. With no terminal to ask in, it stops and says so: pass
`--yes` to answer for it. Then it sets `"sandbox": "incus"` in `~/.config/temper/watch.json`, keeping the other
settings, and restarts a running watcher. `temper sandbox` says which sandbox is set.
Then run:

```sh
temper install
```

It checks Incus, the pool, the watcher's access and the image along with the rest. Today
the watcher then refuses to start, saying the network wall and login proxy (TEMPER-1
step 3) aren't built yet. To go back to
running cards on the VM, run `temper sandbox off`.

## After an update

When Superpowers or mattpocock-skills updates, rebuild the image the same way. An image
built with temper in it needs rebuilding too, now that the watcher brings temper's own
plugin. A temper update alone needs no rebuild. Delete the old image first:

```sh
sudo incus image delete temper-card
```

Doing this by hand is for now: TEMPER-59 automates it.
