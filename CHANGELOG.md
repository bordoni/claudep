# Changelog

All notable changes to claudep are recorded here. Add a line under **Unreleased** in the same change that a user could notice; `bun run release` moves that block under a version heading and tags it.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the version numbers follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.9.3] - 2026-12-11

### Fixed

- `claudep doctor` names a file that is neither shared nor known-private once, on the base line, when the base has it too. It used to list it again under every profile as an unexpected private item, which a plugin that keeps state in each config dir turned into a warning per profile.
- `claudep mcp --live` reads the `- Not checked (folder not trusted; …)` status that Claude Code 2.1.341 prints for a stdio server outside a trusted folder, and shows the server as `unknown`. It used to skip the line and report it as not understood.
- `claudep vars` and `claudep.env` refuse five more credential variables that Claude Code 2.1.341 reads: `AGENT_PROXY_AUTH_TOKEN`, `CLAUDE_CODE_SESSION_IDENTITY_TOKEN`, `SELF_HOSTED_RUNNER_ENVIRONMENT_SECRET`, `SELF_HOSTED_RUNNER_POOL_SECRET` and `SHR_GIT_PROXY_TOKEN`.

## [0.9.2] - 2026-12-02

### Changed

- `claudep list` and `status` name the model when a `rate_limit` marker is about one model only, as in `work: Fable limit until Nov 17, 6:00 PM EST`. That takes a usage cache in which the model's week is full and the account's windows are not. `--json` adds `model` to `failure`, and `doctor` prints the same line.
- Times in `claudep list`, `status`, `doctor` and `usage` carry their zone, as in `Nov 13, 8:28 PM EST`, and follow `TZ`.
- `claudep statusline` keeps the per-model windows an earlier `claudep usage` saw until five hours after they reset. It used to drop them from `~/.claudep/.usage/<name>.json`. It also rewrites that file once an hour when the numbers have not changed.

### Fixed

- A `rate_limit` or `billing_error` marker stops showing in `claudep list`, `status` and `doctor` when the limit is over: at the reset time in the profile's usage cache, or five hours after it was seen when the cache has none that applies. It used to stay until a print-mode run exited 0, even when the profile worked again. Login markers and exit codes 75 and 77 are unchanged.
- `claudep usage` saves a reading in which only a model's percentage changed. It used to keep the old one.
- `claudep doctor` knows `child-logs` and `config.json`, which Claude Code 2.1.334 counts as per-profile state, and no longer reports them as unexpected.

## [0.9.1] - 2026-11-28

### Added

- `claudep shim install` writes a `claude` shim to `~/.local/share/claudep/bin/claude`. Put that directory ahead of the real `claude` on PATH and a bare `claude --resume <id>`, as Orca types when it restores panes after a reboot, runs as `claudep run <profile> -- <args>` under the profile that started the session. Everything else, and anything with `CLAUDE_CONFIG_DIR` set, execs the next `claude` on PATH unchanged. Install seeds the records from every profile's `history.jsonl`. It is a POSIX `sh` script and is not written on Windows.
- `claudep <name>`, `run`, `handoff` and alias commands record the profile of every session in `~/.local/state/claudep/sessions/<id>.json`, at launch for `--resume` and `--session-id` and from a SessionStart hook they add to their `--settings`.
- `claudep which <session-id> [--json|--name]` prints the profile a session belongs to and why: `record`, `history` or `none`.

### Changed

- **Breaking:** `which`, `shim` and `hook` are reserved words and cannot be profile names.
- claudep skips `~/.local/share/claudep/bin` when it looks for `claude`, in `run`, `doctor` and everywhere else.

## [0.9.0] - 2026-11-13

### Added

- `claudep list`, `status`, `usage` and `doctor` stop a `claude` that has not answered in 30 seconds, so one stuck profile no longer hangs the whole command. Its row shows `timeout` with the account in `.claude.json` (for `usage`, the last numbers seen), and `--json` adds `"timedOut": true`. `CLAUDEP_TIMEOUT=<seconds>` changes the limit and `0` turns it off. The child gets SIGTERM and three seconds to finish a token refresh before SIGKILL. `claudep <name>`, `run` and `handoff` have no limit.
- `claudep <name>`, `claudep run`, `claudep handoff` and alias commands set `CLAUDEP_RUN` to the profile dir in claude's environment (`default` sets none). `claudep current` inside such a session says `set by: claudep run`, and `--json` returns `"setBy": "run"`. A `CLAUDEP_RUN` naming another dir counts as a manual pin.
- `claudep <name>`, `claudep run`, `claudep handoff` and alias commands add StopFailure hooks to the `--settings` they pass. When claude stops on a login error (`authentication_failed`, `oauth_org_not_allowed`, `account_on_hold`, `verification_required`, `cloud_credential_error`) or a limit (`rate_limit`, `billing_error`), a shell `printf` writes the error's name and the run's id to `~/.claudep/.health/<name>`. After a login error `claudep list` and `status` show `needs login` with when it was seen and `claudep doctor` fails the profile with the login command; after a limit they say `hit a limit`. `--json` adds `failure`. A later print-mode run or `auth login` that exits 0 clears it, and so does `claudep rm`.
- `claudep ps [name…] [--json] [--stale]` lists every live Claude Code session in the base and each profile: pid, name, status and for how long, kind, version and working directory. It reads only `sessions/<pid>.json`, never the `.key` files beside them, and skips records whose process is gone or, on Linux, whose pid was reused or belongs to another pid namespace. `(old)` marks a session on a Claude Code older than the one installed, and `--stale` lists only those.
- `claudep mcp [name…] [--live] [--json] [--server <s>]…` prints a server × profile table. By default it reads only the names in `.claude.json` `mcpServers` and `mcp-needs-auth-cache.json`, never a value. `--cached` is the default. `--live` runs `claude mcp list` from an empty scratch folder and keeps only the name and a state: `connected`, `needs-auth`, `failed`, `off` or `unknown`. It exits 77 when a named server, or with none named any server, needs auth. `claudep doctor` lists servers waiting for auth.

### Changed

- **Breaking:** `claudep <name>`, `claudep run`, `claudep handoff` and alias commands exit with their own code when claudep stops before claude starts: 64 for a usage error or invalid name, 67 for a missing profile, 69 when `claude` cannot be found and 78 for an unreadable `claudep.settings.json` or an empty `CLAUDE_CONFIG_DIR`. They used to exit 1, which a script could not tell from claude's own 1. An invalid or reserved profile name is 64 in every command. The README lists the codes.
- **Breaking:** in print mode (`-p`), a run whose claude stopped on a login error exits 77 and one that hit a limit exits 75, instead of claude's 1. The line on stderr names the error and the login command.
- **Breaking:** `mcp` and `ps` are reserved words and cannot be profile names.
- **Breaking:** `claudep rm` refuses a profile with live sessions and names their pids, because the logout revokes the token under them. `--force` removes it anyway.
- `claudep <name>`, `claudep run`, `claudep handoff` and alias commands now always pass `--settings`, including for `default`, because it carries the StopFailure hooks. Passing your own `--settings` still replaces claudep's.

### Fixed

- On Windows with an npm-installed `claude.cmd`, an argument holding a backslash before a quote, such as JSON passed to `--settings`, reached claude with the backslash lost. Backslashes before a quote are now doubled the way cross-spawn does it.
- `claudep rm` also deletes the profile's usage numbers, so a profile made again under the name starts with none.
- `claudep local` exits 64 for an invalid profile name, like every other command.
- A session started by `claudep run` from a shell the hook had pinned no longer inherits `CLAUDEP_AUTO`, so `claudep current` inside it no longer says "shell hook".
- Short `claude` calls in `list`, `status`, `usage` and `doctor` read stderr as well as stdout, so a child that writes a lot to stderr can no longer block on a full pipe.

## [0.8.0] - 2026-11-05

### Added

- `claudep alias` lists every shim claudep wrote on PATH, with its profile, target and state: `ok`, `missing-target`, `other-target`, `missing-profile` or `shadowed`. `--json` prints the same rows.
- `claudep doctor --json` prints `{schemaVersion, claude, base, profiles, aliases, problems}` with one object per check. The exit code matches the text output. It used to fail with `invalid profile name "--json"`.
- `claudep doctor --accept <name> <item>` records one intended difference in `<profile>/claudep.doctor`. It prints as info and stops counting as a problem, so a customised setup can reach exit 0, and a launch or a plain `claudep init` leaves the item as it is. `--unaccept` undoes it.
- `claudep doctor` checks every shim on PATH: a shim whose target or profile is gone fails, one that runs another claudep or sits behind an earlier PATH entry warns, each with the command that fixes it.
- `claudep doctor` explains a real item that hides the shared one: how many entries link into the base and what only the profile has, or for `settings.json` the top-level keys that differ (names only) and which ones `claudep settings` can carry, followed by the commands that share it or keep it.
- `claudep doctor` reads the `env` in managed settings (`managed-settings.json`, then `managed-settings.d/*.json` in sorted order) as the strongest source when it decides whether the auto-updater runs. Server-managed settings, the macOS plist and the Windows registry are not read. `CLAUDEP_MANAGED_DIR` points it at another folder.

### Changed

- `claudep <name>`, `claudep run` and alias commands now create symlinks inside the profile: before starting claude they link any file in `SHARED_FILES` or directory in `SHARED_DIRS` that the base has and the profile lacks, and print `claudep: linked CLAUDE.md into work` to stderr. So a `CLAUDE.md` added to `~/.claude` after `init` now reaches every profile. Other top-level `*.md` files still wait for `claudep init`, a real file or directory is never replaced, a failed link never stops the launch, and neither a shell with a custom `CLAUDE_CONFIG_DIR` nor a profile built on another base gets new links. `claudep doctor` says `not linked yet; the next claudep run links it`.
- `claudep init <name>` on a profile that already has a login no longer starts one, so the `claudep init` that `doctor` suggests is safe to run. Pass `--sso`, `--console` or `--email` to log in again.
- `claudep init` saves its login flags in `<profile>/claudep.login`, even with `--no-login`, and a later plain `init` logs in with them. The `Next:` line, `claudep status` and `claudep doctor` print the full command, such as `claudep work auth login --sso --email you@company.com`.
- `claudep alias <name> <command>` rewrites a shim claudep wrote, in the directory it already sits in, instead of refusing it. A file claudep did not write is still left alone.

### Fixed

- `claudep alias` no longer writes through a symlink. `claudep alias work claudep` used to overwrite `claudep.ts` itself, and any existing symlink's target could be replaced the same way. A symlink is now left alone like any other file claudep did not write, the names `claude` and `claudep` are refused, and a file it cannot write is a message rather than a stack trace.
- An empty `CLAUDE_CONFIG_DIR` no longer makes claudep treat the current directory as the base. `claudep current`, `claudep run default` and `claudep doctor` stop on it with the fix, `unset CLAUDE_CONFIG_DIR`, because Claude Code would use the current directory as its config dir ([anthropics/claude-code#104629](https://github.com/anthropics/claude-code/issues/104629)).

### Security

- **Breaking:** `claudep vars`, `claudep init --env` and every shell hook refuse more of the credential variables Claude Code 2.1.318 reads, such as `CLAUDE_CODE_OAUTH_REFRESH_TOKEN`, `ANTHROPIC_CUSTOM_HEADERS`, `MCP_CLIENT_SECRET`, `AWS_SECRET_ACCESS_KEY` and `AWS_BEARER_TOKEN_BEDROCK`. An existing `claudep.env` line with one is skipped, and `claudep <name>`, `claudep env` and `claudep doctor` name the line. Names that hold a path or a file descriptor stay allowed.
- **Breaking:** `claudep.env` refuses `CLAUDE_SECURESTORAGE_CONFIG_DIR`, which moves a profile's login out of the profile. `claudep <name>`, `claudep run`, alias commands and `claudep doctor` warn when the variable is inherited and names another directory.

## [0.7.1] - 2026-10-28

### Changed

- Caught up with Claude Code 2.1.311. `remote-settings.json.synced-at`, `ccr-home-seed.json`, `remote-control/` and `.device-keys.json` are known-private, and so is any top-level name ending in `.lock` or `.lock.owner`, such as the `*.signature-iat.json.lock` directories and `.update.lock`. `claudep doctor` stops calling them unclassified in the base or unexpected in a profile.
- `claudep doctor` compares the running Claude Code with each config dir's last update record. When it is newer, the line says whether another config dir updated it or something outside Claude Code did (npm, a package manager): `; running 2.1.311, updated outside Claude Code since`. When it is older than the last successful update, it says so. A failed update is measured from the version it started on, and it is shown even when Claude Code recorded no target.
- `claudep doctor` counts `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` as switching the auto-updater off when it is set to anything, even `0`, as Claude Code 2.1.311 does. `DISABLE_UPDATES` and `DISABLE_AUTOUPDATER` still need 1, true, yes or on.

### Fixed

- `claudep doctor` decides each auto-update variable from the first place that sets it, the way Claude Code does: a config dir's `settings.json` `env`, then the `env` block in its `.claude.json`, then your shell, then `claudep.env`. A `DISABLE_AUTOUPDATER=0` in `settings.json` used to lose to a `1` in the shell, so doctor said the updater was off when it ran. Managed settings are not read yet.

## [0.7.0] - 2026-10-17

### Added

- `claudep doctor` names how Claude Code is installed (native, npm, bun or Homebrew) and warns on an npm or bun install, where every profile's auto-updater reinstalls the one shared package and `claude` is missing while it does ([anthropics/claude-code#93197](https://github.com/anthropics/claude-code/issues/93197)). The native installer avoids that: `claude install`. It also warns when more than one `claude` is on PATH, shows whether each config dir runs the auto-updater and why, shows each one's last update, and warns when more than one config dir updates the same npm or bun install.
- `claudep handoff <name> [session-id]` resumes this directory's newest session under another profile, as a fork with a new session id, so the work goes on when one account hits its limit. Arguments after `--` go to claude.
- `claudep usage [name…] [--json]` shows each profile's five-hour and weekly usage and when each window resets. From Claude Code 2.1.301 it asks every profile with `claude -p /usage --no-session-persistence`; on older versions, or with `--cached`, it shows the numbers last seen. claudep reads no token.
- `claudep statusline` reads the statusline JSON on stdin and prints `work · 5h 23% · 7d 41%` from its `rate_limits`, and remembers the numbers in `~/.claudep/.usage/` for `claudep usage`. Pipe your `statusline-command.sh` input to it.
- `claudep settings <name> [key=value…]` gives one profile its own settings on top of the shared `settings.json`, such as a different `model` or `syncClaudeAiSkills=false`. They live in `claudep.settings.json` in the profile, and `claudep <name>`, `claudep run` and alias commands pass them with `--settings`. `--unset` and `--json` work as in `claudep vars`; `env` is refused. `claudep doctor` lists the keys and fails on a broken file.
- `claudep list --live` and `claudep status --live` ask Claude Code for the login even on a version that can sign a profile out (see Changed).

### Changed

- **Breaking:** `handoff`, `usage`, `statusline` and `settings` are now reserved words. A profile with one of those names stops resolving; recreate it under another name.
- Below Claude Code 2.1.301, `claudep list`, `status` and `doctor` no longer run `claude auth status`, which there can spend a profile's refresh token and sign it out ([anthropics/claude-code#95822](https://github.com/anthropics/claude-code/issues/95822)). They show the account recorded in the profile's `.claude.json` instead, marked `*` in the table and `"cached": true` in JSON, and `doctor` says to update Claude Code.
- `claudep init` no longer copies `autoUpdates` into a new profile. Claude Code moves `autoUpdates: false` into `env.DISABLE_AUTOUPDATER` in the user `settings.json`, which in a profile is the shared file, so one new profile could switch updates off for all of them.

### Fixed

- `claudep <name>`, `claudep run` and alias commands no longer fail with "`claude` not found" while Claude Code is updating itself. When `claude` is missing they wait while any config dir holds a fresh `.update.lock`, up to five minutes, and otherwise for five seconds ([#7](https://github.com/bordoni/claudep/issues/7)).

## [0.6.0] - 2026-10-16

### Added

- `claudep completion powershell` completes subcommands, flags, the values `--shell`, `shell-init` and `completion` take, and your profile names in pwsh and Windows PowerShell 5.1, with each command's description as the tooltip. Load it from your `$PROFILE` with `claudep completion powershell | Out-String | Invoke-Expression`. In Windows PowerShell 5.1 a flag completes from its first letter (`--e<Tab>`), because 5.1 never hands a bare `--` to a completer. A bare `claudep completion` in PowerShell on Windows now prints the script instead of refusing. Profile names are read from `~/.claudep` when you press Tab, so the completer never runs claudep.

## [0.5.0] - 2026-10-06

### Added

- Per-profile variables. `claudep vars <name> KEY=VALUE…` sets them, `claudep vars <name>` lists them (`--json` too), and `--unset KEY…` removes them; `claudep init --env KEY=VALUE` sets them at creation. They live in `~/.claudep/<name>/claudep.env`. `claudep <name>`, alias commands, `claudep env <name>` and the zsh, bash, fish and PowerShell hooks export them with the profile, and the hooks clear them when you leave a pinned tree. The file is read as data, never run. A variable you set yourself always wins. Use it for `CLAUDE_CODE_USE_BEDROCK`, `AWS_PROFILE`, or `ANTHROPIC_PROFILE` to give each profile its own Console sign-in. `CLAUDE_CONFIG_DIR`, `CLAUDEP_*` and credential variables are refused.
- `claudep doctor` fails when Claude Code reports a config dir other than the profile's (`configDirectory` in `claude auth status --json`), names the API key source Claude Code reports, lists each profile's variable names, and fails on `claudep.env` lines nothing reads.
- `claudep status --json` and `claudep list --json` include `apiProvider`, `apiKeySource` and `configDirectory` when Claude Code reports them.

### Changed

- **Breaking:** `vars` is now a reserved word. A profile named `vars` stops resolving; recreate it under another name.
- `claudep env --unset`, `claudep default` and `claudep run` clear the variables a `claudep.env` put in the shell (listed in `CLAUDEP_ENV_KEYS`), so one profile's variables never reach another profile or the base.

## [0.4.2] - 2026-10-02

### Fixed

- `claudep <name>`, `claudep run` and alias commands no longer ask for approval on every auto-memory write ([anthropics/claude-code#98044](https://github.com/anthropics/claude-code/issues/98044)). They start Claude Code with `--settings '{"autoMemoryDirectory":"<path>"}'`, where the path is the profile's memory directory with the shared `projects/` symlink resolved. They leave the arguments alone when you pass your own `--settings`. Plain `claude` in a shell the hook set up still asks until the upstream fix.

## [0.4.1] - 2026-10-01

### Added

- `claudep doctor` warns when your Claude Code asks for approval on every auto-memory write in a profile. Since 2.1.280 a write through the shared `projects/` symlink is judged at `~/.claude/projects`, which auto mode cannot approve ([anthropics/claude-code#98044](https://github.com/anthropics/claude-code/issues/98044)). The README explains it.

### Changed

- Caught up with Claude Code 2.1.280, whose list of per-instance files grew. `state/`, `policy-limits.json.stamp.json`, the `.signature.json` files next to `policy-limits.json` and `remote-settings.json`, `daemon.lock`, `shares/`, `storage-v2/` and about twenty-five caches and locks are known-private, so `doctor` stops calling them unclassified.

### Fixed

- `loop.md`, which Claude Code keeps per instance, is no longer shared by the rule that links every top-level `*.md`. `claudep doctor` names any `loop.md` symlink an older claudep left in a profile and tells you to remove it.
- `claudep doctor` on Linux and Windows no longer calls a profile "not logged in yet" when it has no `.credentials.json` but Claude Code reports it logged in. Claude Code can keep the login elsewhere, such as Windows Credential Manager behind a feature flag.

## [0.4.0] - 2026-09-14

### Added

- `claudep completion zsh|bash|fish` prints tab completions for every subcommand, its flags, the values `--shell`, `shell-init` and `completion` take, and your profile names. Load it with `eval "$(claudep completion zsh)"` after `compinit`, `eval "$(claudep completion bash)"`, or `claudep completion fish | source`. Profile names are read from `~/.claudep` when you press Tab, so the script never runs claudep.

### Changed

- **Breaking:** `completion` is now a reserved word. A profile named `completion` stops resolving; recreate it under another name. Reserved words, flag parsing and the completion scripts now come from one command table, so they cannot drift apart.

## [0.3.0] - 2026-09-10

### Added

- fish support: `claudep shell-init fish` prints a hook for `config.fish` that follows `.claudep` pins on `cd` using builtins only, and `claudep env` prints `set -gx` and `set -e` lines when run from fish. Load both with `| source`. Needs fish 3.0 or later.
- `claudep env` looks at the shell it runs in (fish, pwsh, or an sh-like shell) before falling back to `$SHELL`, and `--shell sh|zsh|bash|fish|powershell` overrides both. `claudep env <name> | Invoke-Expression` works in pwsh on macOS and Linux as a result.
- `claudep current --name` prints only the profile name (`default` for `~/.claude`, `custom` for a config dir outside the profiles root), for prompts, scripts and the statusline.
- `claudep list --json` prints the same flat objects as `claudep status --json`, one per profile.
- `claudep doctor` fails when the shared `settings.json` sets `env.CLAUDE_CONFIG_DIR`, and on macOS when Claude Code is older than 2.1.144, the first build whose Keychain item is namespaced per config dir.
- `claudep doctor` and `claudep <name>` warn when `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `CLAUDE_CODE_OAUTH_TOKEN` is set, because Claude Code uses it instead of the profile's login. The variable is left alone.
- `claudep rm` says when the shell is on the profile being removed or the current directory pins it, and names the command that clears each.
- CI runs the shell hook in fish on macOS and Linux.

## [0.2.1] - 2026-09-08

### Changed

- `rules/`, `output-styles/`, `themes/` and `workflows/` are shared with every profile, matching what Claude Code 2.1.263 reads from the user config directory. A custom theme named in the shared `settings.json` now resolves inside a profile. Existing profiles pick the links up on their next `claudep init <name>`.
- `teams/`, `uploads/`, `usage-data/`, `mcp-discovery-cache/`, `mcp-skill-archives/`, `daemon.json`, `launch.json`, `scheduled_tasks.json` and `seed-admin` are known-private, so `claudep doctor` no longer reports them as unclassified.
- The README notes that `claude --bg` sessions and `claude daemon install` do not work under a profile in Claude Code 2.1.263.

## [0.2.0] - 2026-09-07

### Added

- Windows support, from PowerShell 5.1, PowerShell 7 and Git Bash, with a native `claude.exe` or an npm-installed `claude.cmd`. Install with `bun add -g @bordoni/claudep`. cmd.exe is not a target. The README has a Windows section.
- `claudep init` on Windows stops with instructions to turn on Developer Mode when Windows refuses to create a symlink, and finishes the profile on the next run. Symlinks are always created with their kind, which Windows needs and other systems ignore.
- `claudep shell-init powershell` prints a hook for `$PROFILE` that follows `.claudep` pins by wrapping `prompt`. `shell-init` with no argument picks the shell from `$SHELL`, or PowerShell on Windows outside Git Bash.
- `claudep env` prints `$env:` syntax when run from PowerShell, so `claudep env work | Invoke-Expression` works there and `eval "$(claudep env work)"` keeps working in Git Bash and elsewhere.
- `claudep alias` on Windows writes `<command>.cmd`, which PowerShell finds through `PATHEXT`, next to the sh shim Git Bash runs.
- An npm-installed `claude.cmd` is launched through cmd.exe; `claude.exe` is preferred when both are on PATH, and `claudep doctor` says which one it found.
- `claudep current` and `claudep doctor` warn on Windows when `CLAUDE_CONFIG_DIR` is a POSIX-style path that `claude.exe` cannot read.
- CI runs the suite on Windows as well as macOS and Linux, including the shell hook under Git Bash, `pwsh` and Windows PowerShell 5.1.

### Changed

- `claudep doctor` on Linux and Windows checks that the profile has a `.credentials.json` instead of printing `keychain check skipped`. `Thumbs.db` and `desktop.ini` are known-private.
- Path comparisons for pins, the `claudep rm` safety check and `~` shortening accept `~\`, drive letters and MSYS `/c/` paths, and are case-insensitive on Windows only. No behaviour change on macOS or Linux.
- `claudep rm` unlinks the shared items itself before deleting the profile directory.
- The bash hook under Git Bash exports the native `C:\` path for the pinned profile while still walking the POSIX `$PWD`.

### Fixed

- The shell hook reads `.claudep` pin files with CRLF line endings. The `\r` used to become part of the profile name.

## [0.1.1] - 2026-09-03

### Fixed

- The 0.1.0 tarball on npm was published by hand from a commit that predates the notice that claudep is independent and not affiliated with Anthropic. This release is the same code with the notice in the README, in `claudep help` and in the package description.

## [0.1.0] - 2026-09-03

### Added

- Profiles under `~/.claudep/<name>`, each a thin directory Claude Code is pointed at through `CLAUDE_CONFIG_DIR`. `~/.claude` stays untouched and remains the default.
- Shared configuration through a symlink allowlist: `CLAUDE.md` and other top-level `*.md`, `settings.json`, `keybindings.json`, `statusline-command.sh`, `hooks/`, `skills/`, `commands/`, `agents/`, `plugins/`, `plans/` and `projects/`. Login identity, `.claude.json`, org-pushed settings and runtime state stay per profile.
- `claudep init <name>` with `--sso`, `--email`, `--console`, `--copy-mcp`, `--alias`, `--no-login` and `--force`. Seeds `.claude.json` so first-run onboarding does not repeat.
- `claudep <name> [args]` and `claudep run` to launch Claude Code under a profile, `claudep list`, `claudep status --json`, `claudep env <name>` and `claudep env --unset`.
- `claudep alias <name> <command>` writes a shim such as `eclaude` next to the `claudep` on PATH.
- `claudep doctor` checks every symlink, reports base files that are neither shared nor known-private, and confirms the macOS Keychain item for each profile.
- `claudep rm` logs out first so the token is revoked and the Keychain item removed, then deletes only what lives under the profiles root.
- `claudep current` reports which profile the shell is on and how it was set.
- Directory pins: a `.claudep` file names the profile for a directory tree. `claudep local`, `claudep resolve` and `claudep shell-init zsh|bash` manage and apply pins; the hook only touches a `CLAUDE_CONFIG_DIR` it set itself.
- `claudep --version`.
- Published as `@bordoni/claudep` on npm and GitHub Packages; the installed command is `claudep`.
- A clear notice in the README, in `claudep help` and in the package description that this is an independent tool with no affiliation to Anthropic.
- Keychain isolation per config dir verified against Claude Code 2.1.259: the service name is `Claude Code-credentials-<sha256(dir)[0:8]>`.
- Test suite with `bun test`, a sandboxed `$HOME`, a fake `claude` and `security` on PATH, and a real-shell test for the hook. CI runs typecheck, lint and tests on macOS and Linux.

[Unreleased]: https://github.com/bordoni/claudep/compare/0.9.3...HEAD
[0.9.3]: https://github.com/bordoni/claudep/compare/0.9.2...0.9.3
[0.9.2]: https://github.com/bordoni/claudep/compare/0.9.1...0.9.2
[0.9.1]: https://github.com/bordoni/claudep/compare/0.9.0...0.9.1
[0.9.0]: https://github.com/bordoni/claudep/compare/0.8.0...0.9.0
[0.8.0]: https://github.com/bordoni/claudep/compare/0.7.1...0.8.0
[0.7.1]: https://github.com/bordoni/claudep/compare/0.7.0...0.7.1
[0.7.0]: https://github.com/bordoni/claudep/compare/0.6.0...0.7.0
[0.6.0]: https://github.com/bordoni/claudep/compare/0.5.0...0.6.0
[0.5.0]: https://github.com/bordoni/claudep/compare/0.4.2...0.5.0
[0.4.2]: https://github.com/bordoni/claudep/compare/0.4.1...0.4.2
[0.4.1]: https://github.com/bordoni/claudep/compare/0.4.0...0.4.1
[0.4.0]: https://github.com/bordoni/claudep/compare/0.3.0...0.4.0
[0.3.0]: https://github.com/bordoni/claudep/compare/0.2.1...0.3.0
[0.2.1]: https://github.com/bordoni/claudep/compare/0.2.0...0.2.1
[0.2.0]: https://github.com/bordoni/claudep/compare/0.1.1...0.2.0
[0.1.1]: https://github.com/bordoni/claudep/compare/0.1.0...0.1.1
[0.1.0]: https://github.com/bordoni/claudep/releases/tag/0.1.0
