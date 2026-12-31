# ccs — multi-client Claude Code and Codex sessions

`ccs` keeps named CLI-agent sessions — **Claude Code** and **Codex CLI** — running on your machine so that
**several terminals can attach to the same session at once and stay in sync**, each with the agent's full
rendering in its **own native terminal scrollback**. Detach a terminal, close your laptop, come back
tomorrow from a different machine — the session keeps running. The official Claude phone app keeps working
through Remote Control (Claude sessions only — see [Hosting Codex CLI sessions](#hosting-codex-cli-sessions)).

```
terminal A ─┐
terminal B ─┼─▶ session server ─▶ holder ─▶ claude | codex   (one process, one conversation)
phone (RC) ─┘     (emulator,        (owns the pty)
                 per-client view)         ▲
                        ▲                 │  both are nmux, and run with or without ccsd
                       ccsd  (one per user: knows what an agent is)
```

Installing ccs also puts `nmux` on your PATH: the session host ccs runs on, as a command of its own for shells and any other
program. `nmux help` says what it does. It is one binary, made in Rust, which ccs carries as source in `vendor/` and builds when
it is installed from source; a release package carries it built.

Unlike `tmux` or `screen`, `ccs` does not own your scrollback. Each client renders into its own terminal,
so you scroll with your normal mouse wheel, trackpad, and scrollbar — no prefix key, no copy mode.

## Quick start

On Ubuntu, any other Linux with glibc 2.28 or newer, and macOS (Apple silicon and Intel). No Node, compiler or `sudo` needed:

```sh
curl -fsSL https://raw.githubusercontent.com/kaiwang13/ccs/main/install.sh | sh
```

The same command updates a machine that has ccs already, whatever its version, and sessions that are running go on. Then, with
[Claude Code](https://code.claude.com/docs) or Codex installed and logged in:

```sh
cd my-project
ccs new            # a session: Ctrl+Z leaves it running, ccs a comes back
ccs update         # later: the next release
```

`ccs doctor --lite` checks the machine and says how to fix what is not right. More under [Install](#install).

**Status: v0.7.2.** Runs on **Linux and macOS** from one codebase, with every OS difference behind one platform seam (see
[`CLAUDE.md`](CLAUDE.md)), and hosts Claude Code and Codex CLI on the same terms. New in v0.7:

- **One command installs and updates**, and running sessions go on through an update, their agents undisturbed ([Update](#update)).
- **A view made for a phone**, which `ccs` opens by itself in Termius: conversations as messages, answers with a tap, the session's
  files ([`docs/phone.md`](docs/phone.md)).
- **Alt+S goes on in another session**, Alt+K detaches every other terminal, and Alt+M has the mouse on the bar's buttons.
- Running sessions are on [nmux](https://github.com/kaiwang13/nmux-rs) 0.20, the session host made in Rust that installs beside `ccs`.

Two add-ons come with it, off until you turn them on: [translate](docs/translate.md), to write to the agent in Chinese and read its
replies in Chinese, through a model you name; and [**Feishu (Lark)**](docs/feishu.md), where every session is a topic in one `ccs`
group, to read the conversation as cards, send prompts, answer Claude's questions with a tap, and wake a stopped session. Against a
real Feishu app, connecting, linking sessions, the topic layout and phone-to-terminal input are verified; the rest of the live
checklist in its page is not yet run. See [Limitations](#limitations) for what is not built yet.

## Requirements

- **Linux or macOS.** Process information comes from `/proc` on Linux and `libproc` on macOS, behind a
  single platform seam (`src/common/procinfo.js`); the native TTY addon builds on both.
- **`curl` or `wget`, and `tar`**, to install the prebuilt package, which brings its own Node. Nothing else.
- Only to [install from source](#from-source) or run from a clone:
  - **Node.js 24.x** (`package.json` pins 24.14.1; `install.sh` refuses anything older than 24): the native addons are compiled
    for its ABI, and Codex support needs its built-in `node:sqlite`. With nvm: `nvm install 24.14.1 && nvm alias default 24.14.1`
  - **gcc/clang, make, python3**: `node-gyp` builds `node-pty` and the bundled `ttyctl` addon (on macOS: `xcode-select --install`)
  - **Rust (cargo)**, from [rustup](https://rustup.rs): it builds `nmux`, the binary sessions run on. Without it ccs still works,
    on the older Node nmux it carries, and `ccs doctor` says so
- **Claude Code** installed and logged in. `ccs` accepts any credential Claude itself can use, and
  checks for them in this order: the `oauthAccount` record in `~/.claude.json`; the platform
  credential store (the **macOS Keychain**, or `~/.claude/.credentials.json` on Linux);
  `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` in the environment; or either of them in the `env`
  block of `~/.claude/settings.json` (where a custom gateway's token usually lives). Only existence
  is checked — no secret is kept or logged. This matters on macOS, where a normally logged-in machine has **no**
  `oauthAccount` and no environment variable, because Claude keeps its login in the Keychain.
  Tested against **2.1.267**–**2.1.280**; other versions run but report `UNTESTED_CLAUDE_VERSION`
  (a warning, never a block). Setting `claude.allowNoCredential` hosts a Claude with no credential
  at all — it starts and renders, but its first request fails, so that is for exercising the binary
  (CI) rather than for use.
  `ccs doctor --lite` also verifies control routing for unrecorded decoder builds, rather than
  requiring a downgrade solely because a version or build hash changed
  ([compatibility details](docs/claude-compatibility.md)).
- **Codex CLI** — optional. Tested against **0.155.0**/**0.155.1**; other versions run but report
  `UNTESTED_CODEX_VERSION`. Codex not being installed is never a doctor failure — it's simply unavailable
  until you install it

### Platform differences on macOS

`ccs doctor` reports the first two as warnings. None of them blocks a session; they narrow safety checks
that depend on Linux facilities macOS does not have.

- **Cross-host writer detection.** Claude writes `pidDomain` as `linux:<machine-id>:pid:[<ns>]` on Linux,
  which is how `ccs` tells "another host sharing this home has the same conversation open" from "this
  host". On macOS the field is the bare literal `darwin` with no machine identity, so a session started on
  a Mac is classified as local. A session file written by a *Linux* host sharing the home is still detected
  as remote. This matters only if one home directory is shared between machines — a single-user Mac on
  local disk is unaffected.
- **Orphan detection.** `ccs` finds an agent left over from a crashed session by reading that process's
  environment and argv. macOS does not expose another process's environment, so this scan cannot run and
  `ccs` says so rather than reporting a clean result it did not actually verify.
- **Refusing to attach a session from inside itself.** `ccs` refuses when the attaching client is already
  running inside the session, which it detects from that client's environment — so the same limitation
  applies and the check cannot fire on macOS. It is not replaced with a process-tree test, because a
  genuine client and the agent share the holder as an ancestor and that test would refuse valid attaches.

## Install

### Prebuilt package (recommended)

Each [release](https://github.com/kaiwang13/ccs/releases) has a package per platform — `ccs-linux-x64`,
`ccs-linux-arm64`, `ccs-darwin-arm64` (Apple silicon), `ccs-darwin-x64` (Intel Mac). A package carries the
Node it runs on and its native addons already compiled, so installing needs only `sh`, `tar` and `curl` (or
`wget`): no Node, npm, git or compiler. The Linux packages run on any distribution with glibc 2.28 or newer.

```sh
curl -fsSL https://raw.githubusercontent.com/kaiwang13/ccs/main/install.sh | sh
```

That downloads the package for this machine, checks its SHA-256, unpacks it as a release under
`~/.local/share/ccs/releases/`, points `~/.local/share/ccs/current` at it, and puts `ccs` and `nmux` in
`~/.local/bin`. Where that is not on your PATH, as on macOS, it adds the lines that put it there to the file your shell reads
(`~/.zshrc`, `~/.bashrc`, …), for new terminals; `CCS_NO_MODIFY_PATH=1` leaves your files alone. `CCS_VERSION=v0.6.0` pins a release
instead of the latest. Offline, or to inspect it first:

```sh
tar -xzf ccs-linux-x64.tar.gz          # unpacks to ccs-<version>-linux-x64/
sh ccs-*-linux-x64/install.sh          # installs that directory; nothing is downloaded
```

Then:

```bash
ccs doctor --lite             # fix every FAIL before going further
```

### From source

Builds the native addons and `nmux` on your machine; needs git, Node 24 (the exact version in `package.json`
`engines`), npm, make, a C compiler and cargo:

```sh
git clone https://github.com/kaiwang13/ccs.git ~/src/ccs
cd ~/src/ccs
CCS_REPO="$PWD" sh install.sh
```

Setting `CCS_REPO` is what selects the source build; the layout and the wrapper are the same.

### Update

```sh
ccs update             # the latest release; ccs update 0.7.0 is that one
```

A ccs from before v0.7.0 has no such command. There, and anywhere, the command that installs updates too:

```sh
curl -fsSL https://raw.githubusercontent.com/kaiwang13/ccs/main/install.sh | sh
```

Where you have the latest already, nothing is downloaded. An install that was built from a clone is built again from what the clone
has now: `git pull` there, then `ccs update`. A release takes its place only when that is a later version, or is asked for
(`CCS_VERSION=v0.7.0`).

**Your sessions survive an update — you never recreate them.** Session records live in `~/.local/state/ccs`, outside the install,
and are never touched. The update downloads and checks (or builds) the new release **completely before anything changes**, so a
broken download or a failed build leaves all as it was.

**Nothing stops.** A session is an agent, held by a small
process that does nothing else, and a server that draws, keeps the history and speaks to the terminals. Only the server is
replaced, by the new version's, in about a second; the agent goes on with what it was doing. Attached terminals come back by
themselves and become the new version's in place, with its keys and its bar; what you type in the second they are away is not
kept. `ccs reload NAME|--all` does this for sessions still under an older version. If a new server does not come up, the session goes
on under the old one, and so does a terminal whose new client does not start. What it cannot change until `ccs restart`: how the
agent was started, and the small process itself. A session begun with a ccs too old for this goes on under that one, is named, and
moves with `ccs restart NAME`, its conversation kept. `ccs update --restart` stops every running session first and starts it again. A terminal attached with a ccs from before this could be done has the new keys
once you detach and attach again; `ccs reload` names those.

**Running sessions also follow the installed version by themselves.** ccsd, which looks after the agents, notices that another
release is installed, gives way to that one's, and that one moves the sessions as an update does, one after another, each once nobody
has typed in it for ten seconds. So a session that the update could not move has its turn later, and a rollback is followed too. A
release whose ccsd does not start gets no session, and if the first session it moves fails, it leaves the others as they are.
`ccs ls` names the sessions that are still on another version, and why. `{ "update": { "follow": false } }` turns this off.
Installing a new version is still yours to do: nothing is downloaded by itself.

Releases are immutable directories, so rolling back is one symlink:

```bash
ln -sfn ~/.local/share/ccs/releases/<previous> ~/.local/share/ccs/current
```

A running session holds the native addon mapped from its release directory, which is why an in-place
`git pull` on a live install breaks it — and why updates go through a new directory instead.

### A rule this project keeps

**Installing, updating or uninstalling never touches your session records.** Your sessions are your work.
An update may stop and restart them; it is never allowed to lose, rewrite or orphan a record. This holds
for every future feature too — new session kinds, new state files, new registry fields.

It is enforced by a test rather than a promise: `test/e2e/install-e2e.sh` fingerprints the registry (every
file's path, size and content hash), runs a full install → update → uninstall in a throwaway prefix, and
asserts the tree is byte-identical afterwards. It also plants a session record and checks it survives
uninstall unchanged.

```bash
sh test/e2e/install-e2e.sh                      # against main, built from source
CCS_E2E_REPO=$PWD sh test/e2e/install-e2e.sh    # against your working copy
CCS_E2E_PACKAGE=dist/ccs-linux-x64.tar.gz sh test/e2e/install-e2e.sh   # against a release package
```

An install is **self-contained**: everything lands under `$HOME`, nothing needs `sudo`, no file of yours is changed but the one your
shell reads, where `~/.local/bin` is not on your PATH, and setting
`CCS_HOME`, `CCS_BIN_DIR` and `CCS_STATE_DIR` gives you a fully isolated second install that cannot see or
stop the sessions of the one you use — which is what makes that test safe to run on a live machine.

### Uninstall

```sh
sh ~/.local/share/ccs/current/install.sh uninstall
```

Stops running sessions and removes the install, the commands, and what it added to your PATH, unless `~/.local/bin` has other commands. **Session records are kept** so a
reinstall picks them up; add `--purge` to delete them and the config too. Claude's own transcripts in
`~/.claude/projects` are never touched by any of these commands.

### Building the release packages

`sh tools/build-release.sh` builds the package for the machine it runs on into `dist/` (it downloads the
pinned Node itself, so only a C/C++ toolchain, make, python3 and curl are needed). The `release` workflow
(`.github/workflows/release.yml`) builds all four on GitHub — Linux inside `manylinux_2_28` for the glibc
floor — installs each one on a stock runner of its platform with the e2e test above, and on a `vX.Y.Z` tag
publishes them as the release's assets.

### Running from a clone without installing

```bash
git clone https://github.com/kaiwang13/ccs.git ccs && cd ccs
npm ci && npm run nmux:build && npm test
```

Then point a wrapper at `bin/ccs.js` with an **absolute** node path — sessions outlive your shell, so a
daemon restarted later must not depend on `nvm` being loaded. `UV_THREADPOOL_SIZE=16` matters if your home
is on NFS: a stalled server parks a libuv thread in uninterruptible sleep, and the default pool of 4 is
easy to exhaust.

```sh
#!/bin/sh
export UV_THREADPOOL_SIZE=16
exec /absolute/path/to/node /absolute/path/to/ccs/bin/ccs.js "$@"
```

Stop every session before rebuilding a clone you are running from (`ccs stop --all`): live processes hold
the addon open, and replacing it under them fails.

## Quick start

```bash
cd ~/my-project
ccs new myproject             # creates the session and attaches
```

From a second terminal — another SSH session, another editor, another machine:

```bash
ccs a myproject               # same session, in sync, in your own scrollback
```

**Alt+S** goes on in another session, without leaving first. **Ctrl+Z** or **Ctrl+\\** detaches the terminal you are in; the session keeps
running. **Alt+K** detaches every other terminal and keeps yours. **Alt+M** lets you click these on the bar at the bottom instead. Bare
`ccs` opens a picker of your sessions.

## Commands

| Command                                                                                             | What it does                                                                                                                                           |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ccs`                                                                                             | Session picker on a TTY (↑↓ move, ⏎ attach, `n` new, `s` stop, `q` quit); `ccs ls` otherwise                                                |
| `ccs new [NAME] [--cwd DIR] [--no-attach] [--agent claude\|codex] [--resume ID] [-- --model opus]` | Create a session and attach. `--agent` defaults to `claude` (or `config.defaultAgent`)                                                           |
| `ccs a\|attach [NAME] [--shrink] [--allow-setup]`                                                  | Attach; starts a stopped session first                                                                                                                 |
| `ccs ls [--json]`                                                                                 | List sessions, the last used first: those with a terminal attached, then by when the last one left (`DETACHED`). A `TYPE` column shows `claude` or `codex` |
| `ccs clients [NAME] [--json]`                                                                     | The terminals attached to a session: id, terminal, size, how long attached, last typed. Without NAME: the session you are inside, or every running one |
| `ccs kick [NAME] CLIENT…\|--others`                                                               | Detach those terminals (or, with `--others`, every one but yours). The session keeps running; a kicked terminal does not reconnect                   |
| `ccs stop NAME\|--all`                                                                             | Stop cleanly — `/exit` when idle, then SIGTERM. `claude` is never force-killed                                                                    |
| `ccs restart NAME\|--all`                                                                         | Stop and start again with `--resume`; clears `FAILED`/`BLOCKED`/`EXITED`. `--all`: every session but those stopped with `ccs stop` |
| `ccs reload NAME\|--all`                                                                          | Put a running session under this version of ccs without stopping its agent: see [Update](#update) |
| `ccs phone [NAME]`| The view made for a phone, in any terminal; on a phone ccs opens it by itself: [docs/phone.md](docs/phone.md) |
| `ccs font [yes\|no]`                                                                              | Say whether this terminal's font has icons for the bar's buttons |
| `ccs rm NAME…\|--match RE\|--all [--yes]`                                                         | Remove stopped sessions: those named, those whose name matches a regular expression, or every one. A pattern and `--all` show what would go and ask first (`--yes` does not). What runs is never removed, and **the agent's transcripts are kept** |
| `ccs search PATTERN [NAME…] [--since T] [--until T] [-i] [--json]`                               | Every line any session printed that matches, ended sessions too: name, time, line number                                                               |
| `ccs view NAME [--at T\|--row N\|--grep RE] [--times]`                                              | A session's whole history in `less`, opened at a time, a line number from `search`, or the first match                                             |
| `ccs doctor --lite [--accept-config]`                                                             | Health checks                                                                                                                                          |

### Things worth knowing

**Width is shared.** All attached clients see one terminal, sized to the **narrowest** one. Prefer a full
editor-area terminal over a narrow side panel, or attach the small one with `ccs a NAME --shrink`.

**Session names are visible to other users.** On a host whose `/proc` is mounted without `hidepid`, any
account can read `claude -n NAME` from `/proc/<pid>/cmdline`. The default name is therefore an opaque
`ccs-<id6>`; passing a readable name prints a one-line reminder. Names are `a-z 0-9 . _ -`, up to 40
characters.

**Going from one session to another.** **Alt+S**, or **Switch** on the bar, lists your other running sessions over the one you are in, with
what each does and what was last said in it: the one this terminal came from first, then the last used. Enter goes there, so Alt+S and Enter
go back and forth between two; 1 to 9 or a click go at once, typing finds one by its name, Alt+S again goes down the list, and Esc stays. The
session you leave keeps running. It needs the nmux binary, not the older Node nmux.

**Seeing and detaching other terminals.** To detach everyone but yourself, press **Alt+K**: at once, without
asking, and the agent never sees the key. The bar has a button for it while another terminal is attached. `ccs clients NAME`
lists who is attached (like tmux's `list-clients`); `ccs kick NAME c3` detaches one of them. `! ccs kick --others`
at the agent's prompt does what Alt+K does: run from inside the session, ccs knows your terminal — it is the
one that just typed the command — and NAME can be left out. From another terminal there is no client of yours
to keep, so there you name the clients to detach. Alt+K and Alt+M need the nmux binary, not the older Node nmux.

**`/exit` detaches, it does not stop.** Typing `/exit` or `/quit` disconnects only your terminal; anyone
else stays attached. Use `ccs stop NAME` to end a session.

**Trust dialogs.** In a directory Claude has not trusted, Claude shows its trust dialog. `ccs` never
answers it and never writes `~/.claude.json`; only a client attached with `--allow-setup` can type into it,
which `ccs new` does automatically for an untrusted directory.

## Resuming an existing Claude conversation

```bash
cd ~/my-project
ccs new myproject --resume <session-uuid>
```

Find the UUID for a directory — Claude stores transcripts per project path:

```bash
D=~/.claude/projects/$(readlink -f "$PWD" | sed 's|[/_]|-|g')
ls -t "$D"/*.jsonl | head -5 | xargs -n1 basename -s .jsonl
```

Do not resume a conversation that is already open in a plain `claude`: two writers on one transcript is
not a supported configuration.

## Hosting Codex CLI sessions

Codex is hosted the same way Claude is — attach/detach, multi-client sync, and native scrollback all work
identically. Create one with `--agent codex`:

```bash
cd ~/my-project
ccs new myproject --agent codex
```

`ccs ls` shows it with `TYPE codex` and an honest activity line (`active Nm` / `idle`, derived from Codex's
own thread database) rather than the working/idle/waiting detail Claude sessions get — Codex has no
per-session status file to read, so `ccs` never fabricates one.

**Resuming an existing Codex conversation** works too, but the id has to already exist in Codex's own
thread database (`~/.codex/state_5.sqlite`):

```bash
cd ~/my-project
ccs new myproject --agent codex --resume <thread-id>
```

Find a thread's id from inside Codex with `/status` (it prints `Session: <uuid>`), or list every thread
`ccs` can currently resume:

```bash
node -e "
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(process.env.HOME+'/.codex/state_5.sqlite',{readOnly:true});
for (const r of db.prepare('SELECT id,cwd,name FROM threads ORDER BY CAST(updated_at_ms AS INTEGER) DESC LIMIT 10').all())
  console.log(r.id, r.cwd, r.name||'');
"
```

A **freshly opened** Codex session is not resumable yet: Codex only writes a thread to its database once
there has been real conversation activity — opening it, running `/status`, or switching models does not
count. Send at least one real message first.

### Things specific to Codex

- **Detach with Ctrl+Z or Ctrl+\\, same as Claude — but it matters more here.** Claude's `/exit` is
  specially intercepted by `ccs` as "detach only"; Codex has no such interception, so typing an exit
  command goes straight through and quits the real process. The conversation itself is never lost (it's
  still a real Codex thread — `ccs restart NAME` resumes it), but the running session ends.
- **Your terminal selects and copies, as in a Claude session.** Left to itself Codex takes the alternate screen and the
  mouse, and selects and copies on its own; ccs starts it with `--no-alt-screen`, so what it says goes into your
  terminal's scrollback and the session's history. Codex's `/copy` writes the clipboard through OSC 52, which reaches
  you only with [`clients.osc52`](#clipboard). `"codex": { "inline": false }` leaves Codex its own screen: it then
  selects with the mouse, and copies only through OSC 52. A session started before this keeps its screen until
  `ccs restart NAME`.
- **`--sandbox`, `--ask-for-approval`, `--profile`, `--search` and `--model`** are the extra flags allowed
  after `--` by default (`config.codex.extraArgsAllow`) — Claude's allowlist does not apply.
- **No Remote Control.** Codex's remote-control is a separate daemon (`codex remote-control start`), not a
  per-session flag like Claude's, so the phone app does not currently reach a `ccs`-hosted Codex session.
- **Terminal colours.** `ccs new`/`ccs restart` capture your terminal's real default colours once at
  session start and forward them to Codex, so its input-box tint matches what you'd see running it
  natively. A session created before this existed picks it up on its next `ccs restart`.

## Feishu (optional)

An add-on connects ccs to Feishu/Lark: one `ccs` group with a topic per session (or one group per session, with
`"layout": "groups"`), turn cards, permission prompts and questions answered from your phone, synced with the
terminal. It is off unless you run `ccs feishu setup`, and being off changes nothing. Each host needs its own
Feishu app. See [docs/feishu.md](docs/feishu.md).

## How it works

Each session hosts one agent (`claude` or `codex`), chosen through a small agent adapter (`src/agents/`) so the two never
share code paths. Hosting is a separate project, `nmux`, which knows nothing about agents and which ccs reaches only through
its SDK. Everything that knows what an agent is lives in `ccsd`:

- **The holder** (one per session, `nmux`) owns the agent's pty and nothing else. It never touches NFS and answers terminal
  queries. It takes backpressure from the server, and drains anyway if the server goes quiet, so a slow or absent client can
  never block the agent.
- **The server** (one per session, `nmux`) is restartable. It runs a headless terminal emulator over the output stream and
  keeps a per-client view, so a joining client receives a **snapshot of the current screen** rather than a replay.
- **`ccsd`** (one per user, `src/ccsd/`) runs an `AgentController` for every session: when an agent has really started, whether
  a setup screen needs a person, whether it has suspended, what `/exit` means, how to resume it. What must happen on every
  keystroke, such as the Ctrl+C guard, is declared in the session spec and enforced by the host instead.

`ccsd` is what ccs adds, not what a session depends on. If it dies, sessions keep running and stay attachable; the first server
to notice starts it again and it picks every session up. There is no service to install, and it leaves once idle.

Starting a session is a short-lived process rather than part of `ccsd`, because preflight reads a home that may be a hanging
NFS mount, and that must not be able to stall every other session.

Clients talk to the server over AF_UNIX sockets — there are **no TCP listeners anywhere**. Session state lives in
`~/.local/state/ccs/`, runtime sockets in `/tmp/ccs-<uid>/` (0700, never on NFS).

Crashed sessions are restored automatically; neither agent is ever sent `SIGKILL`, and a test enforces that
the string appears nowhere in the source.

For Codex specifically: `ccs` never writes to `~/.codex/` — `src/codex/threads.js` is the only module that
reads Codex's own (undocumented, versioned) thread database, always read-only, and degrades to "unknown"
on any schema surprise rather than failing a session.

## Configuration

Optional, at `~/.config/ccs/config.json` (override with `CCS_CONFIG`):

```json
{
  "defaultAgent": "claude",
  "claude": { "extraArgsAllow": ["--model", "--permission-mode", "--add-dir"] },
  "codex":  { "extraArgsAllow": ["--model", "--sandbox", "--ask-for-approval", "--add-dir", "--profile", "--search"] },
  "size":   { "floorCols": 50, "floorRows": 8 },
  "env":    { "passthrough": ["MY_VAR"] }
}
```

CA-certificate variables are forwarded to `claude` by default. The environment is **snapshotted when the session
is created** and replayed on every restart.

### Time zone

Every session runs in one time zone, so `claude`, `codex` and the commands they run agree on the date and time
whichever shell created the session. The default is Palo Alto's, `America/Los_Angeles`; to change it, set an IANA
zone name in `config.json`:

```json
{ "env": { "timezone": "Asia/Shanghai" } }
```

`null` turns this off: each session then keeps the `TZ` of the shell that ran `ccs new` (and with no `TZ` there,
the host's zone). A name that is not a known IANA zone, or is in the wrong case (`america/los_angeles`, which the C
library would silently run as UTC), is reported and the default is used. The setting is read at every start, so a
running session picks up a change at `ccs restart NAME`.

### History, and the bar at the bottom

Every line a session prints is kept, with the time it was printed, in `~/.local/state/ccs/history/<id>/`
(`CCS_HISTORY_DIR` moves it), and stays after the session ends or is removed, until you delete it. `ccs search`
looks through all of it, or the sessions named; `ccs view` opens one in `less` with a line where each day begins.
Times are written as `2026-11-01`, `'2026-11-01 14:00'`, `14:00`, `today`, `yesterday`, or `90m`/`2h`/`3d` ago,
in the sessions' time zone:

```console
$ ccs search 'rate limit' --since yesterday
api  2026-11-01 16:42:07  #18342  ⎿  API Error: rate limit exceeded, retrying in 30s
$ ccs view api --at '2026-11-01 16:40'
```

The bar on your terminal's last row says ccs, the session's name and the time in the sessions' time zone, and has a button for
each key: switch, detach, kick others while another terminal is attached, and those of the add-ons that are on. Press **Alt+M** and they
can be clicked: the one under the mouse lights up, the left of the bar says its key and, where there is room, what it does, and a
click does what the key does (after Kick others, or Alt+K, it says how many terminals were detached). The session goes on above, and what you type still reaches the agent. A click on a button or above
the bar, Esc or Alt+M ends it. The buttons cannot always be clickable, because a terminal that reports the mouse to a program no
longer selects or scrolls by itself. A wide terminal also has the date, and each key on its button.

Where a terminal's font is a [Nerd Font](https://www.nerdfonts.com), the buttons can have proper icons and round ends. No terminal
can be asked whether it is one, and in one that is not they would be boxes, so ccs uses them only where it knows: in terminals
that have them built in (Ghostty, WezTerm, kitty), and in those where you have said so. Run `ccs font` in one: it shows you an
icon, asks whether you see it, and remembers that terminal by its name and the shape of its characters. The same terminal
without the font, on another computer for example, looks different and has the plain bar. After changing the font or, for some
fonts, the size of the text, run it again. `{ "overlay": { "nerdFont": true } }` (or `false`) is the same for every terminal instead.

The session scrolls above the bar, into your terminal's own scrollback, and the bar never reaches the scrollback or the
history. Claude keeps its last row empty, so in a Claude session the bar is on that row, and Claude has every row of the
terminal; the bar steps aside while Claude has something there, except in interactive mode. A line in the scrollback marks each
new day. To turn these off:

```json
{ "history": { "keep": false }, "overlay": { "bar": false, "dayLines": false } }
```

### Clipboard

A program can ask your terminal to put text on your clipboard (OSC 52). ccs passes such a request on only if you turn
it on:

```json
{ "clients": { "osc52": "last-typist" } }
```

`last-typist` gives each request to the terminal that typed last, if that terminal was attached with this setting; `all`
gives it to every terminal attached with `all`. `none`, the default, gives it to none. The setting is read when a
terminal attaches, and your terminal has to allow programs to set the clipboard too. Nothing in a session can read
your clipboard through ccs.

### On a phone

In Termius on a phone `ccs`, `ccs a NAME` and `ccs new` open a view made for it by themselves: your sessions with those that need you
first, conversations laid out for a narrow screen, Claude's and Codex's questions answered with a tap, and files to read, in English or
in Chinese. The session stays as wide as your desk's terminal has it, and at a desk nothing is different. See
[docs/phone.md](docs/phone.md).

### Translate

The translate add-on puts Chinese you write into the agent's input in English, by the agent's external-editor key (Ctrl+G in
Claude Code) or Alt+G, or a pad on Alt+E, and shows the agent's replies as Markdown on Alt+R, where a click or a drag
puts the Chinese of a paragraph, or of part of one, under it; Alt+A shows the whole reply in Chinese. It translates through
an OpenAI-compatible API you name. See [docs/translate.md](docs/translate.md).

### Proxy

Without any proxy setting a session keeps the proxy variables of the shell that ran `ccs new`. To choose it
instead, use `ccs proxy` (it edits the `proxy` section of `config.json`):

```bash
ccs proxy                                        # what every session and Feishu use
ccs proxy default http://proxy.example.com:8080       # every session without its own proxy
ccs proxy session NAME none                      # one session: a URL, none, or default (follow the default)
ccs new NAME --proxy http://HOST:PORT            # the same, at creation
ccs proxy feishu http://proxy.example.com:8081        # the Feishu connector (http(s) only)
ccs proxy no-proxy localhost,127.0.0.1,.corp     # hosts proxied sessions reach directly (reset: shell's/localhost)
ccs proxy check                                  # CONNECT through the configured proxies; is local DNS needed?
```

`none` removes every proxy variable; `shell` (for `default` and `feishu`) goes back to the shell's. A URL sets
`http_proxy`, `https_proxy`, `all_proxy` and their upper-case forms, plus `no_proxy`. The setting is read at every
start, so a running session picks up a change at `ccs restart NAME` (the Feishu connector at `ccs feishu stop && ccs feishu start`).

DNS: a client that uses these variables hands the host **name** to the proxy (HTTP `CONNECT`, or `socks5h://`), and
the proxy resolves it — this covers `claude`, `codex`, `curl`, `git`, `pip`, `npm`. Only programs that ignore the
proxy variables (raw sockets, `ssh`, `dig`) and `no_proxy` hosts use this host's own resolver. `ccs proxy check`
shows both.

`CCS_PINNED_NODE` pins the interpreter `doctor` expects, for hosts that keep several around.

## Tests

```bash
npm test                  # every suite below
npm run test:unit
npm run test:golden       # terminal-emulator differential tests
npm run test:integration
```

No test starts a real `claude` or touches your real `~/.claude*`, `~/.local/state/ccs` or `~/.config/ccs`.

The live suites **do** start a real `claude` and are gated behind `CCS_LIVE=1`. They back up
`~/.claude.json` first, run one session at a time, and verify afterwards that nothing shrank. Read
[`docs/RUNBOOK.md`](docs/RUNBOOK.md) before running them.

`test/live/real-agents.test.js` is the exception and the safer option: it points `HOME`,
`CCS_CLAUDE_HOME`, `CCS_CLAUDE_JSON`, `CCS_CODEX_HOME`, the runtime dir and the state dir at one temp
root, so your own `~/.claude`, `~/.claude.json` and `~/.codex` are never read or written — the real
binaries are used, but only their state is redirected. It still makes real API calls:

```sh
CCS_LIVE=1 node --test --test-concurrency=1 test/live/real-agents.test.js
```

### Why the fake-based suites are not sufficient on their own

The fakes are accurate about the protocol and the UI, but they read their own process identity
through the same code `ccs` does, so the two can never disagree. A real agent writes its own session
json independently, and the first run of `real-agents.test.js` found a macOS encoding mismatch that
had made every real session stall in `STARTING` — a class of bug the fakes cannot express. Anything
that depends on what the real binary writes needs a real binary.

## Limitations

Not built yet (planned for later milestones): `ccs start`, `logs`, `rename`, `install` with
immutable releases and cron reconcile, the full `doctor`, and the shell shim. `ccs` currently runs straight
from a clone.

Known gaps in this release:

- The extra-argument allowlist checks flag tokens but cannot tell a stray bare word from a variadic flag's
  value, so a trailing word after `--` can become the agent's initial prompt. `ccs new --no-attach` warns.
- A very long status hint in `ccs ls` can push the trailing columns off the row.
- Codex has no Remote Control (the phone app) and no per-session live status (`ccs ls` shows honest
  activity instead of working/idle/waiting) — both are architectural, not planned for a later milestone.
- The session picker (`ccs`, bare) has no way to choose `--agent codex` for a new session; use
  `ccs new --agent codex` from the command line.

## License

Apache-2.0 — see [LICENSE](LICENSE).
