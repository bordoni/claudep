# Testing claudep

`bun run check` is the gate: typecheck, lint, then the suite. CI runs the same three steps on every push and pull request (`.github/workflows/ci.yml`), with the tests on macOS, Linux and Windows. The suite takes about six seconds locally.

```bash
bun install              # dev tooling only: typescript, @types/bun, @biomejs/biome
bun run check            # what CI runs
bun test --watch         # while editing
bun run test:coverage    # text table plus coverage/lcov.info
bun run lint:fix         # let Biome format and fix what it can
```

## How the suite is built

| Piece | Job |
|---|---|
| `bunfig.toml` | Points `bun test` at `test/preload.ts` and configures coverage. |
| `test/preload.ts` | Runs before any test file. Moves `HOME`, `USERPROFILE` and the XDG dirs to a throwaway directory, sets `NO_COLOR=1`, deletes every `ANTHROPIC_*` and `CLAUDE_*` variable from the shell, and points `CLAUDEP_MANAGED_DIR` at a folder that does not exist. Nothing under test can reach the real `~/.claude`, `~/.claudep`, keychain or managed settings. |
| `test/lib/home.ts` | `using h = fakeHome()` builds a realistic `~/.claude` (shared files, private files, a `.claude.json` with seedable keys and identity that must never be copied) and removes it when the block ends. |
| `test/lib/cli.ts` | `runCli(args, { home })` spawns the real `claudep.ts` with a fake `$HOME` and a bin dir prepended to PATH, and returns `{ exitCode, stdout, stderr }`. The fake `claude` is an sh shim on POSIX and a `claude.cmd` on Windows, so the Windows job goes through claudep's cmd.exe launcher the way an npm install does. It drops any PATH directory holding real claudep shims, so `alias` and `doctor` only see the ones a test wrote. A test that needs an exact PATH passes it in `env`. |
| `test/lib/paths.ts` | `norm()` for readlink results, `tilde()` for `~` output with the native separator, `rx()` for regexes, `msys()` for the `/c/` spelling Git Bash prints. |
| `test/lib/fake-claude.ts` | Stands in for `claude`. Reads and writes `<config dir>/.fake-login.json` for `auth status/login/logout`, prints a fake `--version` (`FAKE_CLAUDE_VERSION` overrides it, which is how the doctor version floor is tested), and logs any other invocation to `$FAKE_CLAUDE_LOG` with the `CLAUDE_CONFIG_DIR` it saw. `FAKE_CLAUDE_EXIT` sets its exit code. `auth status` adds `apiProvider` and `configDirectory` (`FAKE_CLAUDE_CONFIG_DIRECTORY` overrides it, for the doctor mismatch case), and `apiKeySource` when `ANTHROPIC_API_KEY` is set, as 2.1.286 does. `FAKE_CLAUDE_LOG_ENV=A,B` adds the values of those variables to the log entry, which is how the tests see what `run` exported. |
| `test/lib/fake-security.ts` | Stands in for macOS `security`. Exits 0 when the requested service is listed in `$FAKE_KEYCHAIN`. |

Test files:

- `test/unit.test.ts`: pure helpers imported from `claudep.ts` (`canon`, `layout`, `keychainService`, `parseFlags`, `formatTable`, `parseAuthStatus`, name rules). Path helpers are called with an explicit platform: the POSIX cases pass `"linux"` so they hold on a Windows runner, and the `"win32"` cases run on every host.
- `test/fs.test.ts`: `sharedItems`, `link`, `linkState`, `seedGlobalJson` against a fake home, in process. The `EPERM` branch uses an injected `symlink`, because the Windows runner is elevated and never hits it for real.
- `test/spawn.test.ts`: `findClaude`, cmd.exe quoting, `claudeSpawn`, `wrapperSignals`, the Developer Mode hint, `credentialsFileHas` and the alias shim text. Pure functions with injected deps, so the win32 shapes run on every host.
- `test/keychain.test.ts`: `keychainHas` with an injected spawner, plus one real `security` call gated on macOS.
- `test/cli.test.ts`: every command as a subprocess. This is where behaviour lives; add a case here when you change a command. `which`, `shim` and `hook` are the exception: their cases live in `test/sessions.test.ts`.
- `test/completion.test.ts`: the scripts from `claudep completion` in real shells, each case gated on the shell being installed. `-n` parse checks for zsh, bash and fish; bash, fish and PowerShell are driven to produce candidates (commands, profile names from a fake root, flags, `--shell` values), PowerShell through `TabExpansion2`; zsh is loaded under `compinit -u -D` and checked to register `_claudep`, because `_arguments` cannot run outside a completion widget. On Windows only the PowerShell cases run, under pwsh and Windows PowerShell 5.1.
- `test/sessions.test.ts`: session records, the resolver, resume argv parsing, and `which`, `shim` and `hook` as subprocesses. The shim cases run the generated sh shim for real with a PATH made only of test directories (`runCommand` in `test/lib/cli.ts` gives any command runCli's sandboxed environment). POSIX only.
- `test/changelog.test.ts`: the Keep a Changelog helpers in `scripts/changelog.ts` (`extract`, `promote`, link rewriting) plus one run of the CLI, and a check that the real `CHANGELOG.md` parses.
- `test/shell.test.ts`: runs the hook printed by `shell-init` in a real `bash`, in `zsh` when `Bun.which("zsh")` finds one (macOS runners have it, Ubuntu runners do not), in `fish` when it is installed (`ci.yml` installs it with apt on Ubuntu and Homebrew on macOS; not a Windows target), and in `pwsh` and Windows PowerShell where present. On Windows the bash is Git for Windows' `bash.exe`, found under `%ProgramFiles%\Git`, never `Bun.which("bash")`, which can answer the WSL stub in System32. Checks entering and leaving pinned trees, the manual-pin rule, the empty-pin cancel, CRLF pin files, a pin file with no trailing newline, the missing-profile warning, and that the hook and `claudep resolve` agree.

A `.gitattributes` with `* text=auto eol=lf` keeps the Windows checkout on LF; `test/changelog.test.ts` parses the real `CHANGELOG.md` by `\n`.

`claudep.ts` exports its helpers and guards the entrypoint with `import.meta.main`, so importing it in a test runs nothing.

## What the fake claude proves and what it cannot

It proves that claudep passes the right `CLAUDE_CONFIG_DIR` and arguments, reads `auth status --json` correctly, and calls `auth logout` before deleting a profile. It cannot prove that the real Claude Code isolates logins per config dir. That fact was verified against the binary (see `claude-code-internals.md`) and is re-checked by hand:

```bash
claudep init smoke --no-login
claudep smoke auth login                  # any account, in the browser
claudep list                              # two rows, different logins
security find-generic-password -s "Claude Code-credentials-$(printf '%s' "$HOME/.claudep/smoke" | shasum -a 256 | cut -c1-8)" -a "$USER" >/dev/null && echo isolated-keychain-item
claudep smoke -p "reply with ok"
claudep rm smoke --yes                    # logs out first; the keychain item disappears
```

Run that after a Claude Code major update. The `shasum` line matches only for ASCII paths; `claudep doctor` prints the exact service name it expects.

## Coverage

Coverage counts only code that ran in the test process. The subprocess tests exercise most of `claudep.ts` but do not show up in the table, so the reported line coverage understates the real number. There is no threshold gate.

## Install check

```bash
S=$(mktemp -d) && BUN_INSTALL="$S" bun install -g github:bordoni/claudep && "$S/bin/claudep" list; rm -rf "$S"
```

Do not run the plain `bun install -g` on the author's machine: `~/.bun/bin` precedes `~/.dotfiles/bin` on PATH and would shadow the symlink.

## Gotcha log

Environment-level gotchas (shell, GitHub access, bun, npm) moved to `tooling-gotchas.md`. What stays here is specific to the tests.

- Column padding: the table pads every cell, including the last column, so assert on `line.trimEnd()`.
