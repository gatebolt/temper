# Incus access for a non-root service (Incus 7.7)

Researched 2026-12-18 from the lxc/incus repo at tag `v7.7.0` (main is already `7.8` dev) and Zabbly's package README.
`B` = `https://github.com/lxc/incus/blob/v7.7.0`. Items marked *inference* are read from code paths, not stated in docs.

## 1. The `incus` group (incus-user restricted project) cannot do the job

- Two sockets, two groups. `B/doc/packaging.md`: "`incus-admin` which grants access to the `unix.socket` socket and effectively grants full control over Incus." / "`incus` which grants access to the `user.socket` socket which provides users with a restricted Incus project."
- `B/doc/authorization.md`: "Those who are only members of the `incus` group will instead be restricted to a single project tied to their user."
- The project incus-user creates, `B/cmd/incus-user/server.go` (lines ~223-236), named `user-<uid>`:
  ```
  "features.images": "true", "features.networks": "false", "features.profiles": "true",
  "features.storage.volumes": "true", "restricted": "true",
  "restricted.containers.nesting": "allow", "restricted.devices.gpu": "allow",
  "restricted.devices.disk": "allow", "restricted.devices.disk.paths": pw[5],
  "restricted.idmap.uid": pw[2], "restricted.idmap.gid": pw[3],
  "restricted.networks.access": networkName   // incusbr-<uid>
  ```
  It also creates a per-user bridge `incusbr-<uid>` and a default profile with root on pool `default`.
- Against the wish list:
  - **Nesting: allowed.** Explicitly `restricted.containers.nesting=allow`. Default otherwise is block: `B/doc/config_options.txt` "restricted.containers.nesting ... :defaultdesc: \"`block`\" ... When set to `allow`, security.nesting can be set to `true`".
  - **limits.memory / limits.cpu / limits.processes / root size: allowed.** They are not in the low-level deny list (`isContainerLowLevelOptionForbidden` in `B/internal/server/project/permissions.go` lists `raw.lxc`, `raw.idmap`, `limits.memory.swap`, `security.idmap.*` etc., not these).
  - **Dedicated bridge: blocked.** NICs are limited to `restricted.networks.access` = the user's own `incusbr-<uid>`. `restricted.devices.nic` defaults to `managed` ("allows using network devices only if `network=` is set"); in `permissions.go`, with `managed`, "Setting the host interface name is forbidden" and vlan keys are forbidden.
  - **Network ACLs: blocked (inference).** With `features.networks=false` networks and ACLs live in the `default` project: `B/internal/server/project/project.go` "otherwise the legacy behaviour of using the default project for networks is used"; `networkACLsPost` in `B/cmd/incusd/network_acls.go` resolves `project.NetworkProject(...)` and then `CheckPermission(... auth.ObjectProject(projectName), auth.EntitlementCanCreateNetworkACLs)`, i.e. against `default`, which the user's cert has no access to. Same for setting `security.acls` on a bridge.
  - **Storage pool config: hidden.** `B/cmd/incusd/storage_pools.go` sets `poolAPI.Config = nil` when the caller lacks `EntitlementCanEdit` on the pool, so the user can't read `volume.zfs.use_refquota` and can't create or edit pools: `B/doc/explanation/projects.md` "Any changes that affect the Incus server and its configuration, for example, adding or removing storage, are not permitted."
  - **Image alias: project-local.** `features.images=true` means the user project has its own image store; an alias published by an admin in `default` is not visible there. Publishing inside `user-<uid>` works (inference: the project isn't restricted on images).
  - **Changing the project: needs admin.** `B/doc/howto/projects_confine.md`: "To modify the project configuration, you must have full access to Incus, which means you must be part of the `incus-admin` group".
- Verdict: an `incus`-group user alone can't use a dedicated bridge, create or attach custom ACLs, or read pool config. It could work if an admin pre-builds the bridge and ACL and widens `restricted.networks.access` (and maybe `features.networks`) on `user-<uid>`. That is a one-time admin step, and the restricted project still limits the service.

## 2. `incus-admin` is root-equivalent

- `B/doc/explanation/projects.md`: "Members of the `incus-admin` group have full access to Incus, including permission to attach file system paths and tweak the security features of an instance, which makes it possible to gain root access to the host system."
- `B/doc/explanation/security.md`: "The root user and all members of the `incus-admin` group can interact with the local daemon." It then pulls in the README security note (restrict daemon access to trusted users).
- `B/doc/packaging.md`: incus-admin "effectively grants full control over Incus".
- So: to do everything in the context with no admin setup, the service user must be in `incus-admin`, which is documented as a path to host root.

## 3. Checks without sudo

How the client picks a socket (`B/client/connection.go`, `socketForDir`): it uses `/run/incus` or `/var/lib/incus` `unix.socket`. If that is not writable but `unix.socket.user` is, it switches to the user socket and project `user-<euid>`:
```go
if !util.PathIsWritable(path) && util.PathIsWritable(userPath) {
    return userPath, fmt.Sprintf("user-%d", os.Geteuid())
```
So a check can tell admin access from user access with `test -w /var/lib/incus/unix.socket` (or `/run/incus/unix.socket`). `INCUS_SOCKET` / `INCUS_DIR` override this.

| Check | Command | Notes |
|---|---|---|
| Client + server version | `incus version` | Prints `Client version: X` / `Server version: Y`. If the server can't be reached it prints `unreachable` **and still exits 0** (`B/cmd/incus/version.go`: `ver := i18n.G("unreachable")`, errors swallowed). Parse the text, don't trust the exit code. |
| Server info as JSON | `incus query /1.0` | Raw REST GET, prints JSON (`B/cmd/incus/query.go`, "Send a raw query to the server"). Fields under `.environment`: `server_version`, `kernel_version`, `storage` ("List of active storage drivers (separate by \" \| \")", e.g. `dir \| zfs`), `storage_version`, `storage_supported_drivers` (`B/doc/rest-api.yaml`). Also `.auth` (`trusted`). |
| Same, human | `incus info` | YAML-like text, **no `--format` flag** (`B/cmd/incus/info.go` has only `--resources`, `--target`, `--show-sensitive`). |
| Daemon reachable | `incus query /1.0` exit code | Exit 1 on any error; prints `Error: <err>` on stderr (`B/cmd/incus/main.go`: `fmt.Fprintf(os.Stderr, "%s %v\n", color.ErrorPrefix, err)` and `globalCmd.ret = 1`). |
| Pool driver + config | `incus query /1.0/storage-pools/<pool>` → `.driver`, `.config["volume.zfs.use_refquota"]`; or `incus storage get <pool> volume.zfs.use_refquota`; `incus storage show <pool>` (YAML) | `config` is **null for callers without edit rights** on the pool (`poolAPI.Config = nil`), so an empty answer on the user socket means "can't see", not "unset". |
| Pools list | `incus storage list --format json` | List commands share the lister flag: `Format (csv\|json\|table\|yaml\|compact\|markdown)` (`B/cmd/incus/utils_list.go`). |
| Alias exists | `incus image alias list <filter> --format json` (empty `[]` if missing, exit 0) or `incus query /1.0/images/aliases/<alias>` (exit 1, `Error: Image alias not found`, 404) | `incus image info <alias>` has no `--format`. If the alias is missing it falls back to treating the name as a fingerprint (`dereferenceAlias` returns `inName`) and fails with `Error: Image not found` (`B/internal/server/db/images.go`), exit 1. |

Socket failure texts come from Go's `net` dial error wrapped by `net/http`, not Incus (inference; no Incus wrapper in `ConnectIncusUnixWithContext`). Expect `... dial unix /var/lib/incus/unix.socket: connect: permission denied` (not in group), `...: no such file or directory` (not installed) or `connection refused` (daemon down). All exit 1, except `incus version`, which prints `unreachable` and exits 0.

## 4. Launch from a local image on ZFS: a clone after the first launch

- `B/doc/reference/storage_drivers.md` "Optimized image storage": "To make instance creation near instantaneous, Incus clones a pre-made image volume when creating an instance rather than unpacking the image tarball from scratch. ... the volume is generated on demand. Therefore, the first instance takes longer to create than subsequent ones."
- `B/doc/reference/storage_zfs.md`: "The `zfs` driver in Incus uses ZFS filesystems and ZFS volumes for images ..., and ZFS snapshots and clones to create instances from images".
- Cache lifetime, `B/doc/explanation/storage.md` (`image` volumes): "If you do not delete it manually, it is deleted automatically ten days after it was last used to launch an instance."
- `incus copy` of a stopped container on ZFS is also a clone by default: `zfs.clone_copy` default `true`, "Whether to use ZFS lightweight clones rather than full dataset copies (Boolean), or `rebase` to copy based on the initial image" (`B/doc/config_options.txt`). Catch: `storage_zfs.md`: "if `zfs.clone_copy` is set to `true`, instance copies use ZFS snapshots too", so a source instance can't be cleanly removed while copies exist. Launching from the image avoids that link between containers, and costs about the same once the image volume exists.
- refquota and clones: `storage_zfs.md` "`quota` restricts the total size of a dataset, including its snapshots and clones. `refquota` restricts only the size of the data in the dataset" → `volume.zfs.use_refquota` on the pool.

## 5. Minimum kernel

- `B/doc/requirements.md`: "The minimum supported kernel version is 6.12." The same line is at tags `v7.0.0` and `v7.7.0`. At `v6.0.0` it read "5.4".
- Same file: "Incus requires LXC 6.0.0 or higher".
- Zabbly README (`https://github.com/zabbly/incus/blob/daily/README.md`) states no kernel minimum. It lists channels `lts-6.0`, `lts-7.0`, `stable` and targets "Ubuntu 22.04 LTS (`jammy`)", "Ubuntu 24.04 LTS (`noble`)", "Ubuntu 26.04 LTS (`resolute`)", "Debian 12 (`bookworm`)", "Debian 13 (`trixie`)". Stock jammy (5.15), noble (6.8) and bookworm (6.1) kernels are below 6.12. That is our inference: packages exist, but upstream doesn't support those kernels for 7.x, so the check should compare `environment.kernel_version` against 6.12.

## Does `incus publish` carry instance settings into the image? (checked 2026-12-18)

No. In Incus v7.7.0, `imgPostInstanceInfo` (cmd/incusd/images.go:252) exports the instance with
`c.Export(metaWriter, rootfsWriter, req.Properties, req.ExpiresAt, tracker)` (line 481). The image is then stored with
`tx.CreateImage(..., info.Properties, info.Type, nil)` (line 578), which records properties and no profiles. The image
format keeps metadata (architecture, dates, properties, templates) and the rootfs, not instance config. The docs'
publish steps list only metadata, templates and in-instance data as what goes into an image
(https://github.com/lxc/incus/blob/v7.7.0/doc/howto/images_create.md). So `security.nesting=true`, and any limits,
must be set on each card's container when it is launched (`incus launch temper-card <name> -c security.nesting=true ...`).
Source read through Context7 (`/lxc/incus/v7.7.0`, commit 93a694552f24).
