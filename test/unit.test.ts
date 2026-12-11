import { describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import {
  AUTH_ENV,
  aliasShim,
  authEnvOverrides,
  authStatusSafe,
  awaitWithDeadline,
  baseEnv,
  COMMANDS,
  COMPLETION_SHELLS,
  CREDENTIAL_ENV,
  cachedAuthStatus,
  cachedMcp,
  canon,
  claudeTimeoutMs,
  commandWords,
  completionHint,
  completionScript,
  currentLabel,
  currentProfile,
  DEFAULT_TIMEOUT_S,
  defaultShell,
  deleteEnv,
  ENV_KEYS_VAR,
  ENV_SHELLS,
  type Env,
  editEnvText,
  envFileText,
  envFor,
  envPlan,
  envScript,
  envSyntaxOf,
  exitAfterRun,
  exportedEnvKeys,
  failureKind,
  fishQuote,
  flagSpec,
  formatTable,
  helpText,
  homeDir,
  hookHint,
  isInside,
  isKnownPrivate,
  isMsysPath,
  keychainService,
  layout,
  loginCommand,
  type McpState,
  MEMORY_SYMLINK_PROMPT_FROM,
  MIN_CLAUDE_VERSION,
  managedSettingsDir,
  memoryWritesPrompt,
  NAME_RE,
  onPath,
  PIN_FILE,
  parentProcessName,
  parseAuthStatus,
  parseEnvFile,
  parseFailure,
  parseFlags,
  parseLoginFlags,
  parseMcpLine,
  parseSettingEntry,
  parseShim,
  parseVersion,
  pathKey,
  printMode,
  procStartOf,
  projectSlug,
  RESERVED,
  readSessions,
  refusedEnvCase,
  refusedEnvKey,
  refusedEnvRegex,
  refusedSettingKey,
  resolvePin,
  runMarkers,
  runSettings,
  type SessionDeps,
  SHELLS,
  type Shell,
  type Shim,
  type ShimDeps,
  STOP_FAILURES,
  samePath,
  secureStorageOverride,
  sessionStartHooks,
  settingsEnvConfigDir,
  settingsKeyDiff,
  shareFixCommand,
  shellInit,
  shellNameOf,
  shellSyntax,
  shimState,
  shortHome,
  splitPathVar,
  stopFailureHooks,
  toNativePath,
  validateEnvEntry,
  version,
  versionBelow,
  withProfileVars,
} from "../claudep.ts";
import { fakeHome } from "./lib/home.ts";

describe("canon", () => {
  test("expands ~/ against the given home", () => {
    expect(canon("~/x/y", "/home/me", "linux")).toBe("/home/me/x/y");
  });

  test("drops trailing slashes", () => {
    expect(canon("/a/b///", "/h", "linux")).toBe("/a/b");
  });

  test("keeps the root itself", () => {
    expect(canon("/", "/h", "linux")).toBe("/");
  });

  test("normalizes to NFC so the keychain hash is stable", () => {
    const decomposed = "/a/café";
    expect(canon(decomposed, "/h", "linux")).toBe("/a/café");
  });

  test("resolves relative paths against cwd", () => {
    expect(canon("rel", "/h")).toBe(resolve("rel"));
  });
});

describe("canon on win32", () => {
  const home = "C:\\Users\\me";

  test("expands ~/ and ~\\ against the given home", () => {
    expect(canon("~/x", home, "win32")).toBe("C:\\Users\\me\\x");
    expect(canon("~\\x", home, "win32")).toBe("C:\\Users\\me\\x");
  });

  test("drops trailing separators of either kind", () => {
    expect(canon("C:\\Users\\me\\.claudep\\", home, "win32")).toBe("C:\\Users\\me\\.claudep");
    expect(canon("C:/Users/me/.claudep/", home, "win32")).toBe("C:\\Users\\me\\.claudep");
  });

  test("rewrites an MSYS /c/ path to a native one", () => {
    expect(canon("/c/Users/me/.claudep/", home, "win32")).toBe("C:\\Users\\me\\.claudep");
    expect(canon("/d", home, "win32")).toBe("D:\\");
  });

  test("upper-cases the drive letter and keeps the rest as spelled", () => {
    expect(canon("c:/users/ME/x", home, "win32")).toBe("C:\\users\\ME\\x");
  });

  test("strips the \\\\?\\ prefix", () => {
    expect(canon("\\\\?\\C:\\a\\b", home, "win32")).toBe("C:\\a\\b");
    expect(canon("\\\\?\\UNC\\srv\\share\\x", home, "win32")).toBe("\\\\srv\\share\\x");
  });

  test("still applies NFC", () => {
    expect(canon("C:\\a\\café", home, "win32")).toBe("C:\\a\\café");
  });
});

describe("path helpers", () => {
  test("toNativePath only touches win32", () => {
    expect(toNativePath("/c/x", "linux")).toBe("/c/x");
    expect(toNativePath("/c/x", "win32")).toBe("C:/x");
    expect(toNativePath("\\\\?\\C:\\x", "win32")).toBe("C:\\x");
    expect(toNativePath("C:\\x", "win32")).toBe("C:\\x");
  });

  test("isMsysPath", () => {
    expect(isMsysPath("/c/Users/me")).toBe(true);
    expect(isMsysPath("/c")).toBe(true);
    expect(isMsysPath("/cygdrive/c")).toBe(false);
    expect(isMsysPath("/home/me")).toBe(false);
    expect(isMsysPath("C:\\Users")).toBe(false);
  });

  test("pathKey is identity on POSIX and folds case, slashes and prefixes on win32", () => {
    expect(pathKey("/A/b", "linux")).toBe("/A/b");
    expect(pathKey("\\\\?\\C:/A/b\\", "win32")).toBe("c:\\a\\b");
  });

  test("samePath is exact on POSIX and case-insensitive on win32", () => {
    expect(samePath("/a/b", "/A/B", "linux")).toBe(false);
    expect(samePath("C:\\A\\b", "c:/a/B", "win32")).toBe(true);
    expect(samePath("C:\\A\\b", "C:\\A\\b\\c", "win32")).toBe(false);
  });

  test("isInside needs a separator boundary and respects the platform's case rule", () => {
    expect(isInside("/r", "/r/x", "linux")).toBe(true);
    expect(isInside("/r", "/rx", "linux")).toBe(false);
    expect(isInside("/r", "/r", "linux")).toBe(false);
    expect(isInside("/", "/x", "linux")).toBe(true);
    expect(isInside("C:\\r", "c:\\R\\work", "win32")).toBe(true);
    expect(isInside("C:\\r", "C:\\rx", "win32")).toBe(false);
    expect(isInside("C:\\", "C:\\x", "win32")).toBe(true);
  });

  test("shortHome", () => {
    expect(shortHome("/home/me/.claude", "/home/me", "linux")).toBe("~/.claude");
    expect(shortHome("/home/me", "/home/me", "linux")).toBe("~");
    expect(shortHome("/home/me2/x", "/home/me", "linux")).toBe("/home/me2/x");
    expect(shortHome("/opt/cfg", "/home/me", "linux")).toBe("/opt/cfg");
    expect(shortHome("C:\\Users\\ME\\.claudep\\x", "C:\\Users\\me", "win32")).toBe("~\\.claudep\\x");
    expect(shortHome("D:\\other", "C:\\Users\\me", "win32")).toBe("D:\\other");
  });

  test("deleteEnv removes every spelling on win32 and only the exact one elsewhere", () => {
    const a: Env = { Claude_Config_Dir: "x", CLAUDE_CONFIG_DIR: "y", PATH: "p" };
    deleteEnv(a, "CLAUDE_CONFIG_DIR", "win32");
    expect(a).toEqual({ PATH: "p" });
    const b: Env = { Claude_Config_Dir: "x", CLAUDE_CONFIG_DIR: "y" };
    deleteEnv(b, "CLAUDE_CONFIG_DIR", "linux");
    expect(b).toEqual({ Claude_Config_Dir: "x" });
  });

  test("splitPathVar uses the platform delimiter and never splits a drive letter", () => {
    expect(splitPathVar("/a:/b::", "linux")).toEqual(["/a", "/b"]);
    expect(splitPathVar("C:\\a;C:\\b;", "win32")).toEqual(["C:\\a", "C:\\b"]);
  });

  test("onPath finds a directory through the native delimiter", () => {
    using h = fakeHome();
    const dir = join(h.home, "bin");
    const other = join(h.home, "other");
    mkdirSync(dir);
    mkdirSync(other);
    expect(onPath(dir, [other, dir].join(delimiter))).toBe(true);
    expect(onPath(dir, other)).toBe(false);
    expect(onPath(dir, [other, join(h.home, "missing")].join(delimiter))).toBe(false);
    expect(onPath(realpathSync(dir), dir)).toBe(true);
  });
});

describe("homeDir", () => {
  test("HOME first on POSIX", () => {
    expect(homeDir({ HOME: "/home/me", USERPROFILE: "C:\\Users\\me" }, "linux")).toBe("/home/me");
  });

  test("USERPROFILE first on win32, then a HOME converted from MSYS form", () => {
    expect(homeDir({ HOME: "/c/Users/me", USERPROFILE: "C:\\Users\\me" }, "win32")).toBe("C:\\Users\\me");
    expect(homeDir({ HOME: "/c/Users/me" }, "win32")).toBe("C:/Users/me");
  });
});

describe("keychainService", () => {
  test("matches Claude Code's naming: prefix + first 8 hex of sha256(dir)", () => {
    // sha256("abc") = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
    expect(keychainService("abc")).toBe("Claude Code-credentials-ba7816bf");
  });

  test("different strings for the same dir with and without a trailing slash", () => {
    expect(keychainService("/x/y")).not.toBe(keychainService("/x/y/"));
    const h = createHash("sha256").update("/x/y").digest("hex").slice(0, 8);
    expect(keychainService("/x/y")).toBe(`Claude Code-credentials-${h}`);
  });
});

describe("layout", () => {
  test("defaults everything under HOME", () => {
    const L = layout({ HOME: "/home/me" }, "linux");
    expect(L).toEqual({
      emptyConfigDir: false,
      managedDir: "/etc/claude-code",
      platform: "linux",
      home: "/home/me",
      callerConfigDir: undefined,
      managed: false,
      activeProfile: undefined,
      base: "/home/me/.claude",
      baseGlobalJson: "/home/me/.claude.json",
      profilesRoot: "/home/me/.claudep",
    });
  });

  test("honours CLAUDE_CONFIG_DIR from the caller's shell and moves .claude.json inside it", () => {
    const L = layout({ HOME: "/home/me", CLAUDE_CONFIG_DIR: "/cfg/" }, "linux");
    expect(L.callerConfigDir).toBe("/cfg/");
    expect(L.base).toBe("/cfg");
    expect(L.baseGlobalJson).toBe("/cfg/.claude.json");
  });

  test("treats a CLAUDE_CONFIG_DIR inside the profiles root as an active profile, not a base", () => {
    const L = layout({ HOME: "/home/me", CLAUDE_CONFIG_DIR: "/home/me/.claudep/work/" }, "linux");
    expect(L.managed).toBe(true);
    expect(L.activeProfile).toBe("work");
    expect(L.base).toBe("/home/me/.claude");
    expect(L.baseGlobalJson).toBe("/home/me/.claude.json");
  });

  test("a nested or invalid dir under the root is managed but names no profile", () => {
    const L = layout({ HOME: "/home/me", CLAUDE_CONFIG_DIR: "/home/me/.claudep/work/sub" }, "linux");
    expect(L.managed).toBe(true);
    expect(L.activeProfile).toBeUndefined();
  });

  test("a sibling of the root with the same prefix is not managed", () => {
    const L = layout({ HOME: "/home/me", CLAUDE_CONFIG_DIR: "/home/me/.claudep-other/work" }, "linux");
    expect(L.managed).toBe(false);
    expect(L.base).toBe("/home/me/.claudep-other/work");
  });

  test("honours CLAUDE_PROFILES_DIR with ~ expansion", () => {
    const L = layout({ HOME: "/home/me", CLAUDE_PROFILES_DIR: "~/profiles/" }, "linux");
    expect(L.profilesRoot).toBe("/home/me/profiles");
  });
});

describe("layout on win32", () => {
  test("defaults everything under USERPROFILE with backslashes", () => {
    const L = layout({ USERPROFILE: "C:\\Users\\me" }, "win32");
    expect(L).toEqual({
      emptyConfigDir: false,
      managedDir: "C:\\Program Files\\ClaudeCode",
      platform: "win32",
      home: "C:\\Users\\me",
      callerConfigDir: undefined,
      managed: false,
      activeProfile: undefined,
      base: "C:\\Users\\me\\.claude",
      baseGlobalJson: "C:\\Users\\me\\.claude.json",
      profilesRoot: "C:\\Users\\me\\.claudep",
    });
  });

  test("recognises an active profile spelled with any case, slashes or trailing separator", () => {
    const L = layout({ USERPROFILE: "C:\\Users\\me", CLAUDE_CONFIG_DIR: "c:/users/me/.claudep/work/" }, "win32");
    expect(L.managed).toBe(true);
    expect(L.activeProfile).toBe("work");
    expect(L.base).toBe("C:\\Users\\me\\.claude");
  });

  test("recognises an active profile from a Git Bash shell", () => {
    const env = {
      HOME: "/c/Users/me",
      USERPROFILE: "C:\\Users\\me",
      MSYSTEM: "MINGW64",
      CLAUDE_CONFIG_DIR: "/c/Users/me/.claudep/work",
    };
    const L = layout(env, "win32");
    expect(L.home).toBe("C:\\Users\\me");
    expect(L.managed).toBe(true);
    expect(L.activeProfile).toBe("work");
    expect(L.profilesRoot).toBe("C:\\Users\\me\\.claudep");
  });

  test("a custom dir outside the root is the base and gets .claude.json inside it", () => {
    const L = layout({ USERPROFILE: "C:\\Users\\me", CLAUDE_CONFIG_DIR: "D:\\cfg\\" }, "win32");
    expect(L.base).toBe("D:\\cfg");
    expect(L.baseGlobalJson).toBe("D:\\cfg\\.claude.json");
  });
});

describe("envFor", () => {
  test("sets CLAUDE_CONFIG_DIR for a profile without mutating the input", () => {
    const env = { PATH: "/bin" };
    const out = envFor("/p", env);
    expect(out).toEqual({ PATH: "/bin", CLAUDE_CONFIG_DIR: "/p" });
    expect(env).toEqual({ PATH: "/bin" });
  });

  test("leaves the caller's CLAUDE_CONFIG_DIR alone for the base", () => {
    expect(envFor(undefined, { CLAUDE_CONFIG_DIR: "/keep" })).toEqual({ CLAUDE_CONFIG_DIR: "/keep" });
    expect(envFor(undefined, {})).toEqual({});
  });

  test("replaces every spelling of CLAUDE_CONFIG_DIR on win32", () => {
    const env = { claude_config_dir: "C:\\old", PATH: "C:\\bin" };
    expect(envFor("C:\\p", env, "win32")).toEqual({ PATH: "C:\\bin", CLAUDE_CONFIG_DIR: "C:\\p" });
    expect(envFor("/p", env, "linux")).toEqual({ ...env, CLAUDE_CONFIG_DIR: "/p" });
  });
});

describe("profile variables", () => {
  test("validateEnvEntry takes KEY=VALUE and splits on the first =", () => {
    expect(validateEnvEntry("ANTHROPIC_PROFILE=work")).toEqual(["ANTHROPIC_PROFILE", "work"]);
    expect(validateEnvEntry("_X1=a=b c")).toEqual(["_X1", "a=b c"]);
  });

  test("validateEnvEntry refuses bad names, claudep's own and credential variables, in any case", () => {
    expect(validateEnvEntry("NOEQUALS")).toContain("is not KEY=VALUE");
    expect(validateEnvEntry("1X=y")).toContain("is not a variable name");
    expect(validateEnvEntry("A-B=y")).toContain("is not a variable name");
    expect(validateEnvEntry("=y")).toContain("is not a variable name");
    for (const k of ["CLAUDE_CONFIG_DIR", "claude_config_dir", "CLAUDEP_AUTO", "CLAUDEP_ENV_KEYS", ...AUTH_ENV])
      expect(validateEnvEntry(`${k}=x`)).toContain("is not allowed");
    expect(validateEnvEntry("anthropic_api_key=x")).toContain("never stores credentials");
  });

  test("validateEnvEntry refuses empty, multi-line and padded values", () => {
    expect(validateEnvEntry("A=")).toContain("the value is empty");
    expect(validateEnvEntry("A=x\ny")).toContain("one line");
    expect(validateEnvEntry("A=x\ry")).toContain("one line");
    expect(validateEnvEntry("A= x")).toContain("whitespace");
    expect(validateEnvEntry("A=x\t")).toContain("whitespace");
  });

  test("the hooks' refused-key patterns agree with refusedEnvKey", () => {
    const re = new RegExp(refusedEnvRegex(), "i");
    const samples = [
      "CLAUDE_CONFIG_DIR",
      "Claude_Config_Dir",
      "CLAUDEP_X",
      "claudep_",
      "CLAUDEP",
      "XCLAUDEP_A",
      "CLAUDE_CONFIG_DIRX",
      ...AUTH_ENV,
      "ANTHROPIC_API_KEY2",
      "ANTHROPIC_PROFILE",
      "AWS_PROFILE",
    ];
    for (const k of samples) expect([k, re.test(k)]).toEqual([k, refusedEnvKey(k) !== undefined]);
    expect(refusedEnvCase()).toContain("[Cc][Ll][Aa][Uu][Dd][Ee][Pp]_*");
    expect(refusedEnvRegex()).not.toContain("(");
  });

  test("parseEnvFile trims lines, skips comments, keeps the first of a key, and numbers the skipped lines", () => {
    const text = "# c\r\n  A=1  \r\nB=x=y\n\nA=2\nbad line\nCLAUDEP_AUTO=z\nE=\n1A=x\n";
    expect(parseEnvFile(text)).toEqual({
      vars: [
        ["A", "1"],
        ["B", "x=y"],
      ],
      skipped: [6, 7, 8, 9],
    });
    expect(parseEnvFile("")).toEqual({ vars: [], skipped: [] });
  });

  test("editEnvText updates in place, appends new keys, removes unset ones and keeps comments", () => {
    const start = editEnvText(undefined, "work", [["A", "1"]], []);
    expect(start).toBe(`${envFileText("work", [])}A=1\n`);
    const hand = "# mine\nA=1\nweird\nB=2\nA=3\n";
    expect(
      editEnvText(
        hand,
        "work",
        [
          ["A", "9"],
          ["C", "3"],
        ],
        [],
      ),
    ).toBe("# mine\nA=9\nweird\nB=2\nC=3\n");
    expect(editEnvText(hand, "work", [], ["A"])).toBe("# mine\nweird\nB=2\n");
    expect(editEnvText("B=2", "work", [], ["B"])).toBe("\n");
  });

  test("envPlan clears what claudep exported and fills only what the user has not set", () => {
    const vars: [string, string][] = [
      ["A", "1"],
      ["B", "2"],
      ["C", "3"],
    ];
    const env = { B: "mine", C: "old", [ENV_KEYS_VAR]: "C X bad-name CLAUDEP_AUTO" };
    expect(exportedEnvKeys(env)).toEqual(["C", "X"]);
    expect(envPlan(vars, env, "linux")).toEqual({
      clear: ["C", "X"],
      set: [
        ["A", "1"],
        ["C", "3"],
      ],
    });
    expect(envPlan(vars, { b: "mine" }, "win32").set).toEqual([
      ["A", "1"],
      ["C", "3"],
    ]);
    expect(envPlan(vars, { b: "mine" }, "linux").set).toEqual(vars);
  });

  test("withProfileVars applies the plan and drops CLAUDEP_ENV_KEYS", () => {
    const out = withProfileVars(
      [
        ["A", "1"],
        ["B", "2"],
      ],
      { B: "mine", OLD: "x", [ENV_KEYS_VAR]: "OLD" },
      "linux",
    );
    expect(out).toEqual({ A: "1", B: "mine" });
  });

  test("baseEnv drops the variables a profile's claudep.env put in the shell", () => {
    const L = layout({ HOME: "/home/me" }, "linux");
    expect(baseEnv(L, { A: "1", KEEP: "y", [ENV_KEYS_VAR]: "A" })).toEqual({ KEEP: "y" });
  });

  test("envScript exports the plan and records CLAUDEP_ENV_KEYS in every syntax", () => {
    const plan = {
      clear: ["OLD"],
      set: [
        ["A", "1"],
        ["B", "it's"],
      ] as [string, string][],
    };
    expect(envScript("/p/w", "sh", plan)).toBe(
      "unset OLD\nexport CLAUDE_CONFIG_DIR='/p/w'\nunset CLAUDEP_AUTO\nexport A='1'\nexport B='it'\\''s'\nexport CLAUDEP_ENV_KEYS='A B'\n",
    );
    expect(envScript("/p/w", "fish", plan)).toBe(
      "not set -q OLD; or set -e OLD\nset -gx CLAUDE_CONFIG_DIR '/p/w'\nnot set -q CLAUDEP_AUTO; or set -e CLAUDEP_AUTO\nset -gx A '1'\nset -gx B 'it\\'s'\nset -gx CLAUDEP_ENV_KEYS 'A B'\n",
    );
    expect(envScript("/p/w", "powershell", plan)).toBe(
      "Remove-Item Env:OLD -ErrorAction SilentlyContinue\n$env:CLAUDE_CONFIG_DIR = '/p/w'\nRemove-Item Env:CLAUDEP_AUTO -ErrorAction SilentlyContinue\n$env:A = '1'\n$env:B = 'it''s'\n$env:CLAUDEP_ENV_KEYS = 'A B'\n",
    );
  });

  test("envScript clears exported variables on --unset and when the new profile has none", () => {
    expect(envScript(undefined, "sh", { clear: ["A", "B"], set: [] })).toBe(
      "unset A B\nunset CLAUDE_CONFIG_DIR CLAUDEP_AUTO\nunset CLAUDEP_ENV_KEYS\n",
    );
    expect(envScript("/p/w", "sh", { clear: ["A"], set: [] })).toBe(
      "unset A\nexport CLAUDE_CONFIG_DIR='/p/w'\nunset CLAUDEP_AUTO\nunset CLAUDEP_ENV_KEYS\n",
    );
    expect(envScript(undefined, "fish", { clear: ["A"], set: [] })).toBe(
      "not set -q A; or set -e A\nnot set -q CLAUDE_CONFIG_DIR; or set -e CLAUDE_CONFIG_DIR\nnot set -q CLAUDEP_AUTO; or set -e CLAUDEP_AUTO\nnot set -q CLAUDEP_ENV_KEYS; or set -e CLAUDEP_ENV_KEYS\n",
    );
    expect(envScript(undefined, "powershell", { clear: ["A", "B"], set: [] })).toBe(
      "Remove-Item Env:A, Env:B -ErrorAction SilentlyContinue\nRemove-Item Env:CLAUDE_CONFIG_DIR, Env:CLAUDEP_AUTO -ErrorAction SilentlyContinue\nRemove-Item Env:CLAUDEP_ENV_KEYS -ErrorAction SilentlyContinue\n",
    );
  });
});

describe("parseFlags", () => {
  test("keeps every value of a repeated value flag, and the last in strs", () => {
    const f = parseFlags(["w", "--env", "A=1", "--env=B=2"], [], ["--env"]);
    expect(f.lists.get("--env")).toEqual(["A=1", "B=2"]);
    expect(f.strs.get("--env")).toBe("B=2");
    expect(f.rest).toEqual(["w"]);
  });

  test("separates booleans, string flags and positionals", () => {
    const f = parseFlags(["smoke", "--sso", "--email", "a@b.c", "extra"], ["--sso"], ["--email"]);
    expect([...f.bools]).toEqual(["--sso"]);
    expect(f.strs.get("--email")).toBe("a@b.c");
    expect(f.rest).toEqual(["smoke", "extra"]);
  });

  test("accepts --key=value, keeping any later = in the value", () => {
    const f = parseFlags(["--email=a=b"], [], ["--email"]);
    expect(f.strs.get("--email")).toBe("a=b");
  });

  test("dies on an unknown flag", () => {
    const exit = spyOn(process, "exit").mockImplementation(((code: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const err = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => parseFlags(["--nope"], [], [])).toThrow("exit 1");
      expect(err.mock.calls[0]?.[0]).toContain("unknown flag --nope");
    } finally {
      exit.mockRestore();
      err.mockRestore();
    }
  });

  test("dies when a string flag has no value", () => {
    const exit = spyOn(process, "exit").mockImplementation(((code: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const err = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => parseFlags(["--email"], [], ["--email"])).toThrow("exit 1");
    } finally {
      exit.mockRestore();
      err.mockRestore();
    }
  });
});

describe("profile names", () => {
  test.each([
    ["enterprise", true],
    ["work-2", true],
    ["a_b", true],
    ["9lives", true],
    ["Enterprise", false],
    ["-lead", false],
    ["has space", false],
    ["dots.no", false],
    ["", false],
  ])("NAME_RE %p -> %p", (name, valid) => {
    expect(NAME_RE.test(name)).toBe(valid);
  });

  test("every subcommand word is reserved", () => {
    for (const w of [
      "init",
      "run",
      "list",
      "ls",
      "status",
      "env",
      "doctor",
      "rm",
      "remove",
      "alias",
      "help",
      "default",
      "base",
    ])
      expect(RESERVED.has(w)).toBe(true);
  });
});

describe("the auth status guard (anthropics/claude-code#95822)", () => {
  test("asks Claude Code 2.1.301 and later, never an older or unknown version", () => {
    expect(authStatusSafe([2, 1, 301])).toBe(true);
    expect(authStatusSafe([2, 2, 0])).toBe(true);
    expect(authStatusSafe([2, 1, 300])).toBe(false);
    expect(authStatusSafe(undefined)).toBe(false);
  });

  test("reads the account name and organisation from .claude.json, and nothing else", () => {
    const json = {
      oauthAccount: { emailAddress: "a@b.c", organizationName: "Org", accountUuid: "u", billingType: "x" },
      userID: "id",
    };
    expect(cachedAuthStatus(json)).toEqual({ loggedIn: true, email: "a@b.c", orgName: "Org", cached: true });
    expect(cachedAuthStatus({})).toEqual({ loggedIn: false, cached: true });
    expect(cachedAuthStatus(undefined)).toEqual({ loggedIn: false, cached: true });
  });
});

describe("parseAuthStatus", () => {
  test("extracts the fields claudep shows", () => {
    const s = parseAuthStatus(
      JSON.stringify({
        loggedIn: true,
        email: "a@b.c",
        orgName: "Org",
        subscriptionType: "max",
        authMethod: "claude.ai",
        orgId: "x",
        apiProvider: "bedrock",
        apiKeySource: "ANTHROPIC_API_KEY",
        configDirectory: "/home/me/.claudep/w",
      }),
    );
    expect(s).toEqual({
      loggedIn: true,
      email: "a@b.c",
      orgName: "Org",
      subscriptionType: "max",
      authMethod: "claude.ai",
      apiProvider: "bedrock",
      apiKeySource: "ANTHROPIC_API_KEY",
      configDirectory: "/home/me/.claudep/w",
    });
  });

  test("treats garbage or non-objects as logged out", () => {
    expect(parseAuthStatus("not json")).toEqual({ loggedIn: false });
    expect(parseAuthStatus("42")).toEqual({ loggedIn: false });
    expect(parseAuthStatus("")).toEqual({ loggedIn: false });
  });
});

describe("formatTable", () => {
  test("aligns columns and shortens the home dir to ~", () => {
    const lines = formatTable(
      [
        {
          name: "default",
          dir: "/home/me/.claude",
          status: { loggedIn: true, email: "me@x.io", orgName: "Org", subscriptionType: "max" },
        },
        { name: "work", dir: "/home/me/.claudep/work", status: { loggedIn: false } },
      ],
      "/home/me",
      "linux",
    );
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^PROFILE {2}LOGIN {2}EMAIL {4}ORG {2}PLAN {2}DIR/);
    expect(lines[1]).toContain("~/.claude ");
    expect(lines[2]).toContain("~/.claudep/work");
    expect(lines[2]?.trimEnd()).toMatch(/^work\s+no\s+-\s+-\s+-\s+~\/\.claudep\/work$/);
    const [h, a, b] = lines as [string, string, string];
    expect(a.indexOf("~/")).toBe(h.indexOf("DIR"));
    expect(b.indexOf("~/")).toBe(h.indexOf("DIR"));
  });

  test("leaves dirs outside home untouched", () => {
    const [, line] = formatTable([{ name: "x", dir: "/opt/cfg", status: { loggedIn: false } }], "/home/me", "linux");
    expect(line).toContain("/opt/cfg");
    expect(line).not.toContain("~");
  });

  test("shortens a Windows home regardless of case", () => {
    const [, line] = formatTable(
      [{ name: "work", dir: "c:\\users\\me\\.claudep\\work", status: { loggedIn: false } }],
      "C:\\Users\\me",
      "win32",
    );
    expect(line).toContain("~\\.claudep\\work");
  });
});

describe("baseEnv", () => {
  test("strips a hook or manual claudep pin so the base really is the base", () => {
    const env = { CLAUDE_CONFIG_DIR: "/home/me/.claudep/work", CLAUDEP_AUTO: "/home/me/.claudep/work", PATH: "/bin" };
    const L = layout({ HOME: "/home/me", ...env }, "linux");
    expect(baseEnv(L, env)).toEqual({ PATH: "/bin" });
  });

  test("keeps a custom CLAUDE_CONFIG_DIR that lives outside the profiles root", () => {
    const env = { CLAUDE_CONFIG_DIR: "/opt/cfg" };
    expect(baseEnv(layout({ HOME: "/home/me", ...env }, "linux"), env)).toEqual(env);
  });

  test("strips every spelling of the pin variables on win32", () => {
    const env = {
      CLAUDE_CONFIG_DIR: "C:\\Users\\me\\.claudep\\work",
      claudep_auto: "C:\\Users\\me\\.claudep\\work",
      PATH: "C:\\bin",
    };
    const L = layout({ USERPROFILE: "C:\\Users\\me", ...env }, "win32");
    expect(baseEnv(L, env)).toEqual({ PATH: "C:\\bin" });
  });
});

describe("currentProfile", () => {
  test("base when nothing is set", () => {
    const L = layout({ HOME: "/home/me" }, "linux");
    expect(currentProfile(L, {})).toEqual({ kind: "base", name: undefined, dir: "/home/me/.claude", setBy: "none" });
  });

  test("profile set by the hook when CLAUDEP_AUTO matches", () => {
    const env = { CLAUDE_CONFIG_DIR: "/home/me/.claudep/work", CLAUDEP_AUTO: "/home/me/.claudep/work/" };
    const cur = currentProfile(layout({ HOME: "/home/me", ...env }, "linux"), env);
    expect(cur).toEqual({ kind: "profile", name: "work", dir: "/home/me/.claudep/work", setBy: "hook" });
  });

  test("manual pin when CLAUDEP_AUTO is absent or points elsewhere", () => {
    const a = { CLAUDE_CONFIG_DIR: "/home/me/.claudep/work" };
    expect(currentProfile(layout({ HOME: "/home/me", ...a }, "linux"), a).setBy).toBe("manual");
    const b = { CLAUDE_CONFIG_DIR: "/home/me/.claudep/work", CLAUDEP_AUTO: "/home/me/.claudep/other" };
    expect(currentProfile(layout({ HOME: "/home/me", ...b }, "linux"), b).setBy).toBe("manual");
  });

  test("custom for a dir outside the profiles root", () => {
    const env = { CLAUDE_CONFIG_DIR: "/opt/cfg" };
    expect(currentProfile(layout({ HOME: "/home/me", ...env }, "linux"), env)).toEqual({
      kind: "custom",
      name: undefined,
      dir: "/opt/cfg",
      setBy: "manual",
    });
  });

  test("hook pin on win32 matches across case and separators", () => {
    const env = { CLAUDE_CONFIG_DIR: "C:\\Users\\me\\.claudep\\work", CLAUDEP_AUTO: "c:/users/me/.claudep/work/" };
    const cur = currentProfile(layout({ USERPROFILE: "C:\\Users\\me", ...env }, "win32"), env);
    expect(cur).toEqual({ kind: "profile", name: "work", dir: "C:\\Users\\me\\.claudep\\work", setBy: "hook" });
  });
});

describe("resolvePin", () => {
  test("nearest file wins and reports where it was found", () => {
    using h = fakeHome();
    const tree = join(h.home, "repo", "a", "b");
    mkdirSync(tree, { recursive: true });
    writeFileSync(join(h.home, "repo", PIN_FILE), "outer\n");
    writeFileSync(join(h.home, "repo", "a", PIN_FILE), "# comment\n\n  inner  \n");
    expect(resolvePin(tree)).toEqual({
      name: "inner",
      file: join(h.home, "repo", "a", PIN_FILE),
      dir: join(h.home, "repo", "a"),
    });
    expect(resolvePin(join(h.home, "repo"))?.name).toBe("outer");
  });

  test("an empty pin cancels a parent pin", () => {
    using h = fakeHome();
    const tree = join(h.home, "repo", "sub");
    mkdirSync(tree, { recursive: true });
    writeFileSync(join(h.home, "repo", PIN_FILE), "outer\n");
    writeFileSync(join(tree, PIN_FILE), "# nothing here\n");
    expect(resolvePin(tree)?.name).toBe("");
  });

  test("reads a pin file with CRLF line endings", () => {
    using h = fakeHome();
    const repo = join(h.home, "repo");
    mkdirSync(repo);
    writeFileSync(join(repo, PIN_FILE), "# from Windows\r\nwork\r\n");
    expect(resolvePin(repo)?.name).toBe("work");
  });

  test("skips a directory named like the pin file, such as ~/.claudep itself", () => {
    using h = fakeHome();
    mkdirSync(join(h.home, PIN_FILE, "work"), { recursive: true });
    const tree = join(h.home, "somewhere");
    mkdirSync(tree);
    expect(resolvePin(tree)).toBeUndefined();
  });

  test("returns undefined at the filesystem root", () => {
    expect(resolvePin(join(resolve("/"), `claudep-does-not-exist-${Date.now()}`))).toBeUndefined();
  });
});

describe("version", () => {
  test("reads package.json", async () => {
    const pkg = (await Bun.file(join(import.meta.dir, "..", "package.json")).json()) as { version: string };
    expect(version()).toBe(pkg.version);
  });
});

describe("shellInit", () => {
  test.each([...SHELLS])("%s hook has no subprocess and embeds the profiles root", (shell: Shell) => {
    const out = shellInit(shell, "/home/me/.claudep", "linux");
    expect(out).toContain("_claudep_root");
    expect(out).toContain("'/home/me/.claudep'");
    const body = out
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .join("\n");
    // $( and backticks are subshells in sh; a backtick is PowerShell's escape and must not appear either.
    expect(body).not.toMatch(/\$\(|`/);
    if (shell === "powershell") {
      expect(out).toContain("function global:prompt");
      expect(out).toContain("function global:_claudep_auto");
      // Only the saved prompt is ever invoked with &; no external command runs on every prompt.
      expect(body.match(/&\s*\S+/g)).toEqual(["& $global:_claudep_prompt_orig"]);
      expect(body).not.toMatch(/Start-Process|Invoke-Expression|cygpath/);
      expect([...out].every((ch) => ch.charCodeAt(0) < 128)).toBe(true);
    } else if (shell === "fish") {
      expect(out).toContain("function _claudep_auto --on-variable PWD");
      expect(out).toContain("set -g _claudep_root '/home/me/.claudep'");
      // Every command substitution is a `string` builtin; nothing else is spawned.
      expect(body.match(/\((?!string )/g)).toBeNull();
    } else {
      expect(out).toContain(shell === "zsh" ? "add-zsh-hook chpwd _claudep_auto" : "PROMPT_COMMAND");
    }
  });

  test("strips a carriage return from the pin line", () => {
    expect(shellInit("bash", "/home/me/.claudep")).toContain(`_claudep_line="\${_claudep_line%$'\\r'}"`);
  });

  test("embeds the native separator so Git Bash exports a path claude.exe reads", () => {
    expect(shellInit("bash", "/home/me/.claudep", "linux")).toContain("_claudep_sep='/'");
    const win = shellInit("bash", "C:\\Users\\me\\.claudep", "win32");
    expect(win).toContain("_claudep_root='C:\\Users\\me\\.claudep'");
    expect(win).toContain("_claudep_sep='\\'");
    expect(win).toContain('export CLAUDE_CONFIG_DIR="$_claudep_root$_claudep_sep$_claudep_name"');
  });

  test("single-quotes a root with an apostrophe safely", () => {
    expect(shellInit("bash", "/home/o'brien/.claudep")).toContain(`_claudep_root='/home/o'\\''brien/.claudep'`);
    expect(shellInit("powershell", "C:\\Users\\o'brien\\.claudep")).toContain(
      "$global:_claudep_root = 'C:\\Users\\o''brien\\.claudep'",
    );
    expect(shellInit("fish", "/home/o'brien/.claudep")).toContain("set -g _claudep_root '/home/o\\'brien/.claudep'");
  });

  test("fishQuote escapes only backslashes and apostrophes", () => {
    expect(fishQuote("/p/work")).toBe("'/p/work'");
    expect(fishQuote("a\\b'c")).toBe("'a\\\\b\\'c'");
    expect(fishQuote("$PWD")).toBe("'$PWD'");
  });
});

describe("shell selection", () => {
  test("defaultShell follows $SHELL on POSIX and MSYSTEM on Windows", () => {
    expect(defaultShell({ SHELL: "/bin/zsh" }, "linux")).toBe("zsh");
    expect(defaultShell({ SHELL: "/usr/local/bin/bash" }, "darwin")).toBe("bash");
    expect(defaultShell({ SHELL: "/usr/bin/fish" }, "darwin")).toBe("fish");
    expect(defaultShell({ SHELL: "/opt/homebrew/bin/fish" }, "linux")).toBe("fish");
    expect(defaultShell({ SHELL: "/usr/bin/tcsh" }, "darwin")).toBe("zsh");
    expect(defaultShell({}, "linux")).toBe("bash");
    expect(defaultShell({}, "win32")).toBe("powershell");
    expect(defaultShell({ SHELL: "/usr/bin/fish" }, "win32")).toBe("powershell");
    expect(defaultShell({ MSYSTEM: "MINGW64" }, "win32")).toBe("bash");
  });

  test("hookHint is the one rc-file line per shell", () => {
    expect(hookHint("zsh")).toBe('eval "$(claudep shell-init zsh)"');
    expect(hookHint("bash")).toBe('eval "$(claudep shell-init bash)"');
    expect(hookHint("fish")).toBe("claudep shell-init fish | source");
    expect(hookHint("powershell")).toBe("claudep shell-init powershell | Out-String | Invoke-Expression");
  });

  test("shellSyntax: PowerShell on Windows outside Git Bash, fish when $SHELL is fish, sh otherwise", () => {
    expect(shellSyntax({}, "darwin")).toBe("sh");
    expect(shellSyntax({ SHELL: "/bin/zsh" }, "linux")).toBe("sh");
    expect(shellSyntax({ SHELL: "/usr/local/bin/fish" }, "darwin")).toBe("fish");
    expect(shellSyntax({}, "win32")).toBe("powershell");
    expect(shellSyntax({ SHELL: "/usr/bin/fish" }, "win32")).toBe("powershell");
    expect(shellSyntax({ MSYSTEM: "MINGW64" }, "win32")).toBe("sh");
    expect(shellSyntax({ SHELL: "/usr/bin/fish", MSYSTEM: "MINGW64" }, "win32")).toBe("fish");
  });

  test("envSyntaxOf maps --shell values to a syntax", () => {
    expect(envSyntaxOf("sh")).toBe("sh");
    expect(envSyntaxOf("zsh")).toBe("sh");
    expect(envSyntaxOf("bash")).toBe("sh");
    expect(envSyntaxOf("fish")).toBe("fish");
    expect(envSyntaxOf("powershell")).toBe("powershell");
    expect(envSyntaxOf("tcsh")).toBeUndefined();
  });

  test("envScript in fish syntax keeps $status at 0 and quotes for fish", () => {
    expect(envScript("/p/work", "fish")).toBe(
      "set -gx CLAUDE_CONFIG_DIR '/p/work'\nnot set -q CLAUDEP_AUTO; or set -e CLAUDEP_AUTO\n",
    );
    expect(envScript("/o'brien", "fish")).toContain("'/o\\'brien'");
    expect(envScript(undefined, "fish")).toBe(
      "not set -q CLAUDE_CONFIG_DIR; or set -e CLAUDE_CONFIG_DIR\nnot set -q CLAUDEP_AUTO; or set -e CLAUDEP_AUTO\n",
    );
  });

  test("envScript in both syntaxes, with the value quoted for that shell", () => {
    expect(envScript("/p/work", "sh")).toBe("export CLAUDE_CONFIG_DIR='/p/work'\nunset CLAUDEP_AUTO\n");
    expect(envScript("/o'brien", "sh")).toBe(`export CLAUDE_CONFIG_DIR='/o'\\''brien'\nunset CLAUDEP_AUTO\n`);
    expect(envScript(undefined, "sh")).toBe("unset CLAUDE_CONFIG_DIR CLAUDEP_AUTO\n");
    expect(envScript("C:\\p\\work", "powershell")).toBe(
      "$env:CLAUDE_CONFIG_DIR = 'C:\\p\\work'\nRemove-Item Env:CLAUDEP_AUTO -ErrorAction SilentlyContinue\n",
    );
    expect(envScript("C:\\o'brien", "powershell")).toContain("'C:\\o''brien'");
    expect(envScript(undefined, "powershell")).toBe(
      "Remove-Item Env:CLAUDE_CONFIG_DIR, Env:CLAUDEP_AUTO -ErrorAction SilentlyContinue\n",
    );
  });
});

describe("doctor and run hardening helpers", () => {
  test("parseVersion takes the first x.y.z and ignores the rest", () => {
    expect(parseVersion("2.1.263 (Claude Code)")).toEqual([2, 1, 263]);
    expect(parseVersion("9.9.9 (fake claude)")).toEqual([9, 9, 9]);
    expect(parseVersion("version unknown")).toBeUndefined();
    expect(parseVersion(MIN_CLAUDE_VERSION)).toEqual([2, 1, 144]);
  });

  test("versionBelow compares numerically, not lexically", () => {
    expect(versionBelow([2, 1, 100], [2, 1, 144])).toBe(true);
    expect(versionBelow([2, 1, 144], [2, 1, 144])).toBe(false);
    expect(versionBelow([2, 1, 263], [2, 1, 144])).toBe(false);
    expect(versionBelow([2, 0, 999], [2, 1, 0])).toBe(true);
    expect(versionBelow([10, 0, 0], [9, 9, 9])).toBe(false);
  });

  test("memoryWritesPrompt needs 2.1.280 or later and a shared projects/", () => {
    const projects = [{ name: "projects", kind: "dir" as const }];
    const skills = [{ name: "skills", kind: "dir" as const }];
    expect(parseVersion(MEMORY_SYMLINK_PROMPT_FROM)).toEqual([2, 1, 280]);
    expect(memoryWritesPrompt([2, 1, 279], projects)).toBe(false);
    expect(memoryWritesPrompt([2, 1, 280], projects)).toBe(true);
    expect(memoryWritesPrompt([2, 1, 285], projects)).toBe(true);
    expect(memoryWritesPrompt([2, 1, 285], skills)).toBe(false);
    expect(memoryWritesPrompt(undefined, projects)).toBe(false);
  });

  test("projectSlug turns every character outside [a-zA-Z0-9] into a dash", () => {
    expect(projectSlug("/Users/me/work/my_repo.v2", {})).toBe("-Users-me-work-my-repo-v2");
    expect(projectSlug("C:\\Users\\me\\repo", {})).toBe("C--Users-me-repo");
    expect(projectSlug("/tmp/café", {})).toBe("-tmp-caf-");
  });

  test("projectSlug cuts a long name at 200 and adds the base-36 Java hash of the path", () => {
    const root = `/${"a".repeat(250)}`;
    // The hash exactly as Claude Code 2.1.286 spells it.
    let h = 0;
    for (let i = 0; i < root.length; i++) h = ((h << 5) - h + root.charCodeAt(i)) | 0;
    const slug = projectSlug(root, {});
    expect(slug).toBe(`-${"a".repeat(199)}-${Math.abs(h).toString(36)}`);
    expect(projectSlug(`/${"a".repeat(199)}`, {})).toBe(`-${"a".repeat(199)}`);
  });

  test("projectSlug takes CLAUDE_CODE_PROJECT_DIR_NAME only when it is a plain name", () => {
    expect(projectSlug("/r", { CLAUDE_CODE_PROJECT_DIR_NAME: "my-proj_1" })).toBe("my-proj_1");
    expect(projectSlug("/r", { CLAUDE_CODE_PROJECT_DIR_NAME: "a/b" })).toBe("-r");
    expect(projectSlug("/r", { CLAUDE_CODE_PROJECT_DIR_NAME: "x".repeat(65) })).toBe("-r");
    expect(projectSlug("/r", { CLAUDE_CODE_PROJECT_DIR_NAME: "NUL" })).toBe("-r");
    expect(projectSlug("/r", { CLAUDE_CODE_PROJECT_DIR_NAME: "" })).toBe("-r");
  });

  test("authEnvOverrides lists set, non-empty credential variables", () => {
    expect(authEnvOverrides({}, "linux")).toEqual([]);
    expect(authEnvOverrides({ ANTHROPIC_API_KEY: "" }, "linux")).toEqual([]);
    expect(authEnvOverrides({ ANTHROPIC_API_KEY: "k", CLAUDE_CODE_OAUTH_TOKEN: "t" }, "linux")).toEqual([
      "ANTHROPIC_API_KEY",
      "CLAUDE_CODE_OAUTH_TOKEN",
    ]);
    // Names are case-sensitive on POSIX and folded on Windows.
    expect(authEnvOverrides({ anthropic_api_key: "k" }, "linux")).toEqual([]);
    expect(authEnvOverrides({ anthropic_api_key: "k" }, "win32")).toEqual(["ANTHROPIC_API_KEY"]);
  });

  test("settingsEnvConfigDir reads only a string env.CLAUDE_CONFIG_DIR", async () => {
    using h = fakeHome();
    const file = join(h.base, "settings.json");
    expect(await settingsEnvConfigDir(file)).toBeUndefined();
    writeFileSync(file, JSON.stringify({ env: { CLAUDE_CONFIG_DIR: "/x" } }));
    expect(await settingsEnvConfigDir(file)).toBe("/x");
    writeFileSync(file, JSON.stringify({ env: { CLAUDE_CONFIG_DIR: 1 } }));
    expect(await settingsEnvConfigDir(file)).toBeUndefined();
    writeFileSync(file, JSON.stringify({ env: [] }));
    expect(await settingsEnvConfigDir(file)).toBeUndefined();
    writeFileSync(file, "not json");
    expect(await settingsEnvConfigDir(file)).toBeUndefined();
    expect(await settingsEnvConfigDir(join(h.base, "missing.json"))).toBeUndefined();
  });

  test("currentLabel is the profile name, default or custom", () => {
    expect(currentLabel({ kind: "base", name: undefined, dir: "/h/.claude", setBy: "none" })).toBe("default");
    expect(currentLabel({ kind: "profile", name: "work", dir: "/h/.claudep/work", setBy: "hook" })).toBe("work");
    expect(currentLabel({ kind: "custom", name: undefined, dir: "/elsewhere", setBy: "manual" })).toBe("custom");
  });
});

describe("shell detection from the parent process", () => {
  test("shellNameOf strips the path and the login dash", () => {
    expect(shellNameOf("fish")).toBe("fish");
    expect(shellNameOf("-zsh")).toBe("zsh");
    expect(shellNameOf("/usr/local/bin/fish\n")).toBe("fish");
    expect(shellNameOf("/bin/bash")).toBe("bash");
  });

  test("the parent wins when it is a known shell, $SHELL otherwise, Windows never looks", () => {
    expect(shellSyntax({ SHELL: "/bin/zsh" }, "darwin", "fish")).toBe("fish");
    expect(shellSyntax({ SHELL: "/bin/zsh" }, "darwin", "/usr/local/bin/fish")).toBe("fish");
    expect(shellSyntax({ SHELL: "/usr/bin/fish" }, "linux", "zsh")).toBe("sh");
    expect(shellSyntax({ SHELL: "/usr/bin/fish" }, "linux", "-bash")).toBe("sh");
    expect(shellSyntax({ SHELL: "/bin/zsh" }, "linux", "pwsh")).toBe("powershell");
    expect(shellSyntax({ SHELL: "/usr/bin/fish" }, "linux", "bun")).toBe("fish");
    expect(shellSyntax({ SHELL: "/bin/zsh" }, "linux", "make")).toBe("sh");
    expect(shellSyntax({}, "win32", "fish")).toBe("powershell");
    expect(shellSyntax({ MSYSTEM: "MINGW64" }, "win32", "fish")).toBe("fish");
  });

  test("parentProcessName answers only on Linux and macOS and never throws", () => {
    expect(parentProcessName("win32")).toBeUndefined();
    expect(parentProcessName("linux", 999999999)).toBeUndefined();
    const here = parentProcessName();
    if (process.platform === "darwin" || process.platform === "linux") expect(typeof here).toBe("string");
    else expect(here).toBeUndefined();
  });
});

describe("fish hook on a Windows path", () => {
  test("doubles the backslashes inside the single-quoted root, which fish unquotes back", () => {
    expect(shellInit("fish", "C:\\Users\\me\\.claudep", "win32")).toContain(
      "set -g _claudep_root 'C:\\\\Users\\\\me\\\\.claudep'",
    );
  });
});

describe("the command table", () => {
  test("every command word that could be a profile name is reserved, plus the two base names", () => {
    for (const c of COMMANDS)
      for (const w of [c.name, ...(c.aliases ?? [])]) if (NAME_RE.test(w)) expect(RESERVED.has(w)).toBe(true);
    expect(RESERVED.has("default")).toBe(true);
    expect(RESERVED.has("base")).toBe(true);
    expect(RESERVED.has("completion")).toBe(true);
    expect(RESERVED.has("--version")).toBe(false);
  });

  test("commandWords drops flag-shaped aliases", () => {
    const version = COMMANDS.find((c) => c.name === "version");
    if (!version) throw new Error("no version command");
    expect(commandWords(version)).toEqual(["version"]);
    const rm = COMMANDS.find((c) => c.name === "rm");
    if (!rm) throw new Error("no rm command");
    expect(commandWords(rm)).toEqual(["rm", "remove"]);
  });

  test("flagSpec returns the booleans and the value flags, or nothing for an unknown name", () => {
    expect(flagSpec("init")).toEqual([
      ["--sso", "--console", "--copy-mcp", "--no-login", "--force"],
      ["--email", "--alias", "--env"],
    ]);
    expect(flagSpec("env")).toEqual([["--unset"], ["--shell"]]);
    expect(flagSpec("nope")).toEqual([[], []]);
  });

  test("descriptions carry no colon, which zsh _describe would read as a separator", () => {
    for (const c of COMMANDS) expect(c.desc).not.toContain(":");
  });

  test("helpText names every visible command", () => {
    const text = helpText(layout({ HOME: "/home/me" }, "linux"));
    for (const c of COMMANDS) {
      if (c.hidden) continue;
      const shown = [c.name, ...(c.aliases ?? [])].some((w) => text.includes(`claudep ${w}`));
      expect(shown).toBe(true);
    }
    expect(text).toContain("claudep completion [zsh|bash|fish|powershell]");
  });
});

describe("completionScript", () => {
  const root = "/home/me/.claudep";
  const every = (script: string) => {
    for (const c of COMMANDS) {
      for (const w of commandWords(c)) if (!c.hidden) expect(script).toContain(w);
      // fish spells a long flag as `-l name`; the others keep the dashes.
      for (const f of c.flags ?? []) expect(script.includes(f) || script.includes(`-l ${f.slice(2)}`)).toBe(true);
      for (const v of c.valueFlags ?? []) {
        expect(script.includes(v.name) || script.includes(`-l ${v.name.slice(2)}`)).toBe(true);
        for (const val of v.values ?? []) expect(script).toContain(val);
      }
    }
    for (const s of SHELLS) expect(script).toContain(s);
    for (const s of COMPLETION_SHELLS) expect(script).toContain(s);
    for (const s of ENV_SHELLS) expect(script).toContain(s);
    // Names come from a glob at completion time; the script never runs claudep.
    const body = script
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .join("\n");
    expect(body).not.toMatch(/claudep\s+(list|ls|resolve|status)/);
  };

  test("zsh", () => {
    const s = completionScript("zsh", root);
    expect(s.startsWith("#compdef claudep\n")).toBe(true);
    expect(s).toContain("names=(default '/home/me/.claudep'/*(N/:t))");
    expect(s).toContain("compdef _claudep claudep");
    expect(s).toContain("'--shell=-:shell:(sh zsh bash fish powershell)'");
    every(s);
    expect(completionScript("zsh", "/o'brien")).toContain(`'/o'\\''brien'/*(N/:t)`);
  });

  test("bash", () => {
    const s = completionScript("bash", root);
    expect(s).toContain("local root='/home/me/.claudep' d");
    expect(s).toContain("complete -F _claudep claudep");
    expect(s).toContain('[ "$prev" = "--shell" ]');
    expect(s).not.toMatch(/mapfile|compopt/);
    every(s);
  });

  test("fish", () => {
    const s = completionScript("fish", root);
    expect(s).toContain("complete -c claudep -f");
    expect(s).toContain("for d in '/home/me/.claudep'/*/");
    expect(s).toContain("-l shell -x -a 'sh zsh bash fish powershell'");
    every(s);
    expect(completionScript("fish", "/o'brien")).toContain("for d in '/o\\'brien'/*/");
  });

  test("powershell", () => {
    const s = completionScript("powershell", root);
    expect(s).toContain("Register-ArgumentCompleter -Native -CommandName claudep -ScriptBlock {");
    expect(s).toContain("$root = '/home/me/.claudep'");
    expect(s).toContain("Get-ChildItem -LiteralPath $root -Directory");
    expect(s).toContain("'env --shell' = @('sh', 'zsh', 'bash', 'fish', 'powershell')");
    expect(s).toContain("'ls' = @('--json', '--live')");
    every(s);
    expect(completionScript("powershell", "C:\\Users\\o'brien\\.claudep")).toContain(
      "$root = 'C:\\Users\\o''brien\\.claudep'",
    );
  });

  test("completionHint is the rc-file line per shell", () => {
    expect(completionHint("zsh")).toBe('eval "$(claudep completion zsh)"');
    expect(completionHint("bash")).toBe('eval "$(claudep completion bash)"');
    expect(completionHint("fish")).toBe("claudep completion fish | source");
    expect(completionHint("powershell")).toBe("claudep completion powershell | Out-String | Invoke-Expression");
  });
});

describe("settings overlay helpers", () => {
  test("parseSettingEntry reads JSON values and keeps anything else as a string", () => {
    expect(parseSettingEntry("model=opus")).toEqual(["model", "opus"]);
    expect(parseSettingEntry("cleanupPeriodDays=30")).toEqual(["cleanupPeriodDays", 30]);
    expect(parseSettingEntry('statusLine={"type":"command"}')).toEqual(["statusLine", { type: "command" }]);
    expect(parseSettingEntry("x=a=b")).toEqual(["x", "a=b"]);
  });

  test("runSettings lets the profile override the auto-memory path, and is empty without either", () => {
    expect(runSettings("/m", { model: "opus" })).toEqual({ autoMemoryDirectory: "/m", model: "opus" });
    expect(runSettings("/m", { autoMemoryDirectory: "/mine" })).toEqual({ autoMemoryDirectory: "/mine" });
    expect(runSettings(undefined, {})).toBeUndefined();
  });

  test("refusedSettingKey", () => {
    expect(refusedSettingKey("model")).toBeUndefined();
    expect(refusedSettingKey("env")).toContain("claudep vars");
    expect(refusedSettingKey("1x")).toContain("not a settings key");
  });
});

describe("login flags", () => {
  test("parseLoginFlags keeps only what claudep writes", () => {
    expect(parseLoginFlags("--sso --email me@corp.example\n")).toEqual(["--sso", "--email", "me@corp.example"]);
    expect(parseLoginFlags("--console")).toEqual(["--console"]);
    expect(parseLoginFlags("")).toEqual([]);
    expect(parseLoginFlags("--email $(rm) --force; --sso")).toEqual(["--sso"]);
    expect(parseLoginFlags("--email")).toEqual([]);
  });

  test("loginCommand prints the full command", () => {
    expect(loginCommand("work", [])).toBe("claudep work auth login");
    expect(loginCommand("work", ["--sso", "--email", "a@b.c"])).toBe("claudep work auth login --sso --email a@b.c");
  });

  test("claudep's files are private", () => {
    for (const f of ["claudep.login", "claudep.doctor", "claudep.env", "claudep.settings.json"])
      expect(isKnownPrivate(f)).toBe(true);
  });
});

describe("credential variables", () => {
  test("every one is refused, in any case, and paths and file descriptors are not", () => {
    for (const k of CREDENTIAL_ENV) {
      expect(refusedEnvKey(k)).toContain("never stores credentials");
      expect(refusedEnvKey(k.toLowerCase())).toContain("never stores credentials");
    }
    expect(CREDENTIAL_ENV).toContain("CLAUDE_CODE_OAUTH_REFRESH_TOKEN");
    expect(CREDENTIAL_ENV).toContain("MCP_CLIENT_SECRET");
    expect(refusedEnvKey("CLAUDE_SECURESTORAGE_CONFIG_DIR")).toContain("moves the profile's login");
    for (const k of ["ANTHROPIC_IDENTITY_TOKEN_FILE", "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR", "AWS_PROFILE"])
      expect(refusedEnvKey(k)).toBeUndefined();
  });

  test("the hook patterns cover the whole list", () => {
    const re = new RegExp(refusedEnvRegex(), "i");
    for (const k of [...CREDENTIAL_ENV, "CLAUDE_SECURESTORAGE_CONFIG_DIR"]) {
      expect(re.test(k)).toBe(true);
      expect(refusedEnvCase()).toContain(k.replace(/[A-Za-z]/g, (ch) => `[${ch.toUpperCase()}${ch.toLowerCase()}]`));
    }
    expect(refusedEnvRegex()).not.toContain("(");
  });

  test("AUTH_ENV stays the list that overrides the login", () => {
    expect(authEnvOverrides({ CLAUDE_CODE_OAUTH_REFRESH_TOKEN: "x" }, "linux")).toEqual([]);
    expect(authEnvOverrides({ ANTHROPIC_API_KEY: "x" }, "linux")).toEqual(["ANTHROPIC_API_KEY"]);
  });

  test("secureStorageOverride names where the login went", () => {
    const f = (env: Record<string, string>, platform: NodeJS.Platform = "linux") =>
      secureStorageOverride(
        platform === "win32" ? "C:\\p\\work" : "/p/work",
        env,
        platform === "win32" ? "C:\\h" : "/h",
        platform,
      );
    expect(f({})).toBeUndefined();
    expect(f({ CLAUDE_SECURESTORAGE_CONFIG_DIR: "/p/work" })).toBeUndefined();
    expect(f({ CLAUDE_SECURESTORAGE_CONFIG_DIR: "/p/work/" })).toBeUndefined();
    expect(f({ CLAUDE_SECURESTORAGE_CONFIG_DIR: "/other" })).toBe("/other");
    expect(f({ CLAUDE_SECURESTORAGE_CONFIG_DIR: "" })).toBe("/h/.claude");
    expect(f({ claude_securestorage_config_dir: "/other" })).toBeUndefined();
    expect(f({ claude_securestorage_config_dir: "D:\\x" }, "win32")).toBe("D:\\x");
    expect(f({ CLAUDE_SECURESTORAGE_CONFIG_DIR: "c:\\P\\WORK" }, "win32")).toBeUndefined();
  });
});

describe("an empty CLAUDE_CONFIG_DIR", () => {
  test("is its own state in layout, never the current directory", () => {
    const L = layout({ HOME: "/home/me", CLAUDE_CONFIG_DIR: "" }, "linux");
    expect(L.emptyConfigDir).toBe(true);
    expect(L.callerConfigDir).toBeUndefined();
    expect(L.base).toBe("/home/me/.claude");
    expect(L.baseGlobalJson).toBe("/home/me/.claude.json");
    expect(L.managed).toBe(false);
    expect(layout({ HOME: "/home/me" }, "linux").emptyConfigDir).toBe(false);
  });

  test("baseEnv drops it so a base call means the base", () => {
    const L = layout({ HOME: "/home/me", CLAUDE_CONFIG_DIR: "" }, "linux");
    expect(baseEnv(L, { HOME: "/home/me", CLAUDE_CONFIG_DIR: "" }).CLAUDE_CONFIG_DIR).toBeUndefined();
  });
});

describe("managed settings location", () => {
  test("is fixed per platform and redirected only by CLAUDEP_MANAGED_DIR", () => {
    expect(managedSettingsDir("linux")).toBe("/etc/claude-code");
    expect(managedSettingsDir("darwin")).toBe("/Library/Application Support/ClaudeCode");
    expect(managedSettingsDir("win32")).toBe("C:\\Program Files\\ClaudeCode");
    expect(layout({ HOME: "/h" }, "linux").managedDir).toBe("/etc/claude-code");
    expect(layout({ HOME: "/h", CLAUDEP_MANAGED_DIR: "/t/m" }, "linux").managedDir).toBe("/t/m");
  });
});

describe("shims", () => {
  test("parseShim reads both shim kinds and refuses other files", () => {
    expect(parseShim(aliasShim("sh", "/x/claudep.ts", "work"))).toEqual({ target: "/x/claudep.ts", profile: "work" });
    expect(parseShim(aliasShim("cmd", "C:\\x\\claudep.ts", "work"))).toEqual({
      target: "C:\\x\\claudep.ts",
      profile: "work",
    });
    expect(parseShim('#!/bin/sh\nexec bun "/x" run work -- "$@"\n')).toBeUndefined();
    expect(parseShim("# generated by claudep, edited by hand\n")).toBeUndefined();
  });

  const shim: Shim = { command: "ew", profile: "work", target: "/x/claudep.ts", path: "/b/ew", dir: "/b", kind: "sh" };
  const deps = (over: Partial<ShimDeps> = {}): ShimDeps => ({
    dirs: ["/a", "/b"],
    self: "/x/claudep.ts",
    platform: "linux",
    exists: (p) => p === "/x/claudep.ts" || p === "/b/ew",
    profileExists: () => true,
    realpath: (p) => p,
    ...over,
  });

  test("shimState names the worst thing first", () => {
    expect(shimState(shim, deps())).toBe("ok");
    expect(shimState(shim, deps({ exists: () => false }))).toBe("missing-target");
    expect(shimState(shim, deps({ profileExists: () => false }))).toBe("missing-profile");
    expect(shimState(shim, deps({ self: "/y/claudep.ts" }))).toBe("other-target");
    expect(shimState(shim, deps({ realpath: () => "/y/claudep.ts", self: "/y/claudep.ts" }))).toBe("ok");
    const shadow = (p: string) => p === "/x/claudep.ts" || p === "/a/ew";
    expect(shimState(shim, deps({ exists: shadow }))).toBe("shadowed");
    expect(shimState(shim, deps({ exists: shadow, dirs: ["/b", "/a"] }))).toBe("ok");
  });

  test("on win32 a .cmd or .exe earlier on PATH shadows too", () => {
    const win: Shim = { ...shim, target: "C:\\x\\claudep.ts", path: "C:\\b\\ew.cmd", dir: "C:\\b", kind: "cmd" };
    const d = (hit: string) =>
      deps({
        dirs: ["C:\\a", "C:\\b"],
        self: "c:\\X\\claudep.ts",
        platform: "win32",
        exists: (p) => p === "C:\\x\\claudep.ts" || p === hit,
      });
    expect(shimState(win, d("C:\\none"))).toBe("ok");
    expect(shimState(win, d("C:\\a\\ew.exe"))).toBe("shadowed");
    expect(shimState(win, d("C:\\a\\ew.cmd"))).toBe("shadowed");
  });
});

describe("shareFixCommand", () => {
  test("quotes only what needs it, for each shell", () => {
    expect(shareFixCommand("/h/p/skills", "work", false)).toBe(
      "mv /h/p/skills /h/p/skills.old && claudep init work --no-login",
    );
    expect(shareFixCommand("/h/my dir/it's", "work", false)).toBe(
      "mv '/h/my dir/it'\\''s' '/h/my dir/it'\\''s.old' && claudep init work --no-login",
    );
    expect(shareFixCommand("C:\\Users\\me\\p", "work", true)).toBe(
      "Move-Item 'C:\\Users\\me\\p' 'C:\\Users\\me\\p.old'; claudep init work --no-login",
    );
  });
});

describe("settingsKeyDiff", () => {
  test("names the top-level keys that differ and those claudep settings can carry", () => {
    const base = JSON.stringify({ model: "a", env: { A: "1" }, gone: true, same: { x: [1] } });
    const mine = JSON.stringify({ model: "b", env: { A: "2" }, extra: 1, same: { x: [1] } });
    expect(settingsKeyDiff(base, mine)).toEqual({
      differ: ["env", "extra", "gone", "model"],
      carry: ["extra", "model"],
    });
    expect(settingsKeyDiff("{}", "{}")).toEqual({ differ: [], carry: [] });
    expect(settingsKeyDiff("{not", "{}")).toBeUndefined();
    expect(settingsKeyDiff("[]", "{}")).toBeUndefined();
    expect(settingsKeyDiff(undefined, "{}")).toBeUndefined();
  });
});

describe("child deadlines", () => {
  test("CLAUDEP_TIMEOUT is seconds, 0 or more than setTimeout can hold turns it off, junk keeps the default", () => {
    expect(claudeTimeoutMs({ CLAUDEP_TIMEOUT: "3000000" })).toEqual({ ms: undefined });
    expect(claudeTimeoutMs({ CLAUDEP_TIMEOUT: "2147483" })).toEqual({ ms: 2_147_483_000 });
    expect(claudeTimeoutMs({})).toEqual({ ms: DEFAULT_TIMEOUT_S * 1000 });
    expect(claudeTimeoutMs({ CLAUDEP_TIMEOUT: "2.5" })).toEqual({ ms: 2500 });
    expect(claudeTimeoutMs({ CLAUDEP_TIMEOUT: "0" })).toEqual({ ms: undefined });
    expect(claudeTimeoutMs({ CLAUDEP_TIMEOUT: "-1" })).toEqual({ ms: DEFAULT_TIMEOUT_S * 1000, bad: "-1" });
    expect(claudeTimeoutMs({ CLAUDEP_TIMEOUT: "x" })).toEqual({ ms: DEFAULT_TIMEOUT_S * 1000, bad: "x" });
  });

  /** A clock the test advances by hand. */
  function fakeTimers() {
    let now = 0;
    const timers: { at: number; fn: () => void; id: number }[] = [];
    let next = 1;
    return {
      setTimer: (fn: () => void, ms: number) => {
        const id = next++;
        timers.push({ at: now + ms, fn, id });
        return id;
      },
      clearTimer: (id: unknown) => {
        const i = timers.findIndex((t) => t.id === id);
        if (i >= 0) timers.splice(i, 1);
      },
      advance(ms: number) {
        now += ms;
        for (const t of [...timers].sort((a, b) => a.at - b.at))
          if (t.at <= now) {
            timers.splice(timers.indexOf(t), 1);
            t.fn();
          }
      },
      pending: () => timers.length,
    };
  }

  test("a child that exits in time is never signalled and leaves no timer", async () => {
    const t = fakeTimers();
    const kills: string[] = [];
    const r = await awaitWithDeadline(Promise.resolve(3), 1000, 200, { ...t, kill: (s) => kills.push(s) });
    expect(r).toEqual({ code: 3, timedOut: false });
    expect(kills).toEqual([]);
    expect(t.pending()).toBe(0);
  });

  test("a stuck child gets SIGTERM at the deadline and SIGKILL after the grace", async () => {
    const t = fakeTimers();
    const kills: string[] = [];
    let exit: (code: number) => void = () => {};
    const exited = new Promise<number>((r) => {
      exit = r;
    });
    const p = awaitWithDeadline(exited, 1000, 200, { ...t, kill: (s) => kills.push(s) });
    t.advance(999);
    expect(kills).toEqual([]);
    t.advance(1);
    expect(kills).toEqual(["SIGTERM"]);
    t.advance(199);
    expect(kills).toEqual(["SIGTERM"]);
    t.advance(1);
    expect(kills).toEqual(["SIGTERM", "SIGKILL"]);
    exit(137);
    expect(await p).toEqual({ code: 137, timedOut: true });
    expect(t.pending()).toBe(0);
  });

  test("a child that stops on SIGTERM is not killed", async () => {
    const t = fakeTimers();
    const kills: string[] = [];
    let exit: (code: number) => void = () => {};
    const exited = new Promise<number>((r) => {
      exit = r;
    });
    const p = awaitWithDeadline(exited, 1000, 200, {
      ...t,
      kill: (s) => {
        kills.push(s);
        if (s === "SIGTERM") exit(143);
      },
    });
    t.advance(1000);
    expect(await p).toEqual({ code: 143, timedOut: true });
    t.advance(1000);
    expect(kills).toEqual(["SIGTERM"]);
  });

  test("no deadline waits for the child however long it takes", async () => {
    const kills: string[] = [];
    const r = await awaitWithDeadline(Promise.resolve(0), undefined, 200, {
      setTimer: () => {
        throw new Error("no timer expected");
      },
      clearTimer: () => {},
      kill: (s) => kills.push(s),
    });
    expect(r).toEqual({ code: 0, timedOut: false });
  });
});

describe("runMarkers", () => {
  test("names the profile, sets the nonce and drops hook and stale markers", () => {
    const env: Env = { CLAUDEP_AUTO: "/a", CLAUDEP_RUN: "/old", CLAUDEP_RUN_ID: "old", PATH: "/bin" };
    expect(runMarkers(env, "/p/work", "n1", "linux")).toEqual({
      PATH: "/bin",
      CLAUDEP_RUN: "/p/work",
      CLAUDEP_RUN_ID: "n1",
    });
    expect(runMarkers(env, undefined, "n2", "linux")).toEqual({ PATH: "/bin", CLAUDEP_RUN_ID: "n2" });
    expect(env.CLAUDEP_AUTO).toBe("/a");
  });

  test("drops every spelling on win32", () => {
    expect(runMarkers({ ClaudeP_Auto: "x", Path: "p" }, "C:\\p\\w", "n", "win32")).toEqual({
      Path: "p",
      CLAUDEP_RUN: "C:\\p\\w",
      CLAUDEP_RUN_ID: "n",
    });
  });
});

describe("StopFailure markers", () => {
  const f = { error: "authentication_failed", at: 1, run: "n1" };

  test("login errors map to 77 and limits to 75, only for this run in print mode", () => {
    expect(exitAfterRun(f, "n1", 1, ["-p", "x"])).toEqual({ code: 77, clear: false, failure: f });
    expect(exitAfterRun({ ...f, error: "rate_limit" }, "n1", 1, ["-p"]).code).toBe(75);
    expect(exitAfterRun({ ...f, error: "billing_error" }, "n1", 1, ["-p"]).code).toBe(75);
    expect(exitAfterRun(f, "n2", 1, ["-p"])).toEqual({ code: 1, clear: false });
    expect(exitAfterRun(f, "n1", 1, ["x"])).toEqual({ code: 1, clear: false });
  });

  test("a clean exit clears an older marker only from print mode or a login, never its own", () => {
    expect(exitAfterRun(f, "n2", 0, ["-p", "x"]).clear).toBe(true);
    expect(exitAfterRun(f, "n2", 0, ["auth", "login", "--sso"]).clear).toBe(true);
    expect(exitAfterRun(f, "n2", 0, ["auth", "status"]).clear).toBe(false);
    expect(exitAfterRun(f, "n2", 0, ["--version"]).clear).toBe(false);
    expect(exitAfterRun(f, "n1", 0, ["-p", "x"]).clear).toBe(false);
    expect(exitAfterRun(undefined, "n1", 0, ["-p"]).clear).toBe(false);
  });

  test("every hooked error has a kind", () => {
    for (const e of STOP_FAILURES) expect(failureKind(e)).toBeDefined();
    expect(failureKind("server_error")).toBeUndefined();
  });

  test("print mode is -p or --print before a --", () => {
    expect(printMode(["--settings", "{}", "-p", "x"])).toBe(true);
    expect(printMode(["--print"])).toBe(true);
    expect(printMode(["x", "--", "-p"])).toBe(false);
    expect(printMode(["--resume", "id"])).toBe(false);
  });

  test("each hook is one printf into a single-quoted path, with slashes on win32", () => {
    const [first] = stopFailureHooks("/r/.health/it's", "linux");
    expect(first).toEqual({
      matcher: "authentication_failed",
      hooks: [
        {
          type: "command",
          command: `printf '%s %s\\n' authentication_failed "$CLAUDEP_RUN_ID" > '/r/.health/it'\\''s'`,
        },
      ],
    });
    expect(stopFailureHooks("C:\\r\\.health\\w", "win32")[0]?.hooks).toEqual([
      { type: "command", command: `printf '%s %s\\n' authentication_failed "$CLAUDEP_RUN_ID" > 'C:/r/.health/w'` },
    ]);
    expect(stopFailureHooks("/x").map((e) => e.matcher)).toEqual([...STOP_FAILURES]);
  });

  test("the marker text is an error claudep hooks and an optional run id", () => {
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect(parseFailure(`rate_limit ${id}\n`, 5000)).toEqual({ error: "rate_limit", at: 5, run: id });
    expect(parseFailure("rate_limit \n", 5000)).toEqual({ error: "rate_limit", at: 5 });
    expect(parseFailure("rate_limit; rm -rf /", 0)).toBeUndefined();
    expect(parseFailure("server_error x", 0)).toBeUndefined();
  });

  test("runSettings adds the hooks after the overlay's own StopFailure hooks and leaves a broken hooks value alone", () => {
    const own = { matcher: "x", hooks: [{ type: "command", command: "mine" }] };
    const ours = stopFailureHooks("/f", "linux");
    const start = sessionStartHooks("/bun", "/c.ts", "linux");
    expect(
      runSettings(undefined, { hooks: { StopFailure: [own], Stop: [] } }, { StopFailure: ours, SessionStart: start }),
    ).toEqual({
      hooks: { Stop: [], StopFailure: [own, ...ours], SessionStart: start },
    });
    expect(runSettings(undefined, { hooks: "nope" }, { StopFailure: ours })).toEqual({ hooks: "nope" });
    expect(runSettings(undefined, {})).toBeUndefined();
  });
});

describe("readSessions", () => {
  function deps(files: Record<string, string>, over: Partial<SessionDeps> = {}) {
    const read: string[] = [];
    const d: SessionDeps = {
      list: () => Object.keys(files),
      read: (f) => {
        read.push(f);
        return files[f.split("/").pop() as string];
      },
      alive: () => true,
      procStart: () => undefined,
      domain: undefined,
      ...over,
    };
    return { d, read };
  }

  test("reads only <pid>.json, never a .key file, and keeps only the allowlisted fields", () => {
    const { d, read } = deps({
      "42.json": JSON.stringify({
        pid: 42,
        name: "a",
        status: "idle",
        messagingSocketPath: "/s",
        peerFeatures: {},
        cwd: "/w",
        updatedAt: 5,
      }),
      "42.deadbeef.key": "token",
      "x.json": "{}",
      "1.json": "{}",
    });
    const rows = readSessions("work", "/c", d, "linux");
    expect(read).toEqual(["/c/sessions/42.json"]);
    expect(rows).toEqual([
      {
        profile: "work",
        pid: 42,
        name: "a",
        status: "idle",
        kind: undefined,
        entrypoint: undefined,
        cwd: "/w",
        version: undefined,
        startedAt: undefined,
        statusSince: 5,
      },
    ]);
  });

  test("skips a dead pid, a reused pid and another pid domain", () => {
    const f = { "7.json": JSON.stringify({ procStart: "100", pidDomain: "linux:a:pid:[1]" }) };
    expect(readSessions("w", "/c", deps(f, { alive: () => false }).d, "linux")).toEqual([]);
    expect(readSessions("w", "/c", deps(f, { procStart: () => "101" }).d, "linux")).toEqual([]);
    expect(readSessions("w", "/c", deps(f, { domain: "linux:b:pid:[1]" }).d, "linux")).toEqual([]);
    expect(
      readSessions("w", "/c", deps(f, { procStart: () => "100", domain: "linux:a:pid:[1]" }).d, "linux"),
    ).toHaveLength(1);
  });

  test("a missing sessions dir is no sessions", () => {
    const d = deps(
      {},
      {
        list: () => {
          throw new Error("ENOENT");
        },
      },
    ).d;
    expect(readSessions("w", "/c", d, "linux")).toEqual([]);
  });

  test("procStartOf counts from the last parenthesis", () => {
    const fields = Array.from({ length: 30 }, (_, i) => String(i + 3)).join(" ");
    expect(procStartOf(`123 (a) b) ${fields}`)).toBe("22");
  });
});

describe("mcp list parsing", () => {
  test("each 2.1.322 status maps to a state", () => {
    const cases: [string, string][] = [
      ["a: https://x/mcp (HTTP) - \u2713 Connected", "connected"],
      ["a: https://x/mcp (HTTP) - ! Connected \u00b7 tools fetch failed \u2014 boom", "failed"],
      ["a: https://x/mcp - ! Needs authentication", "needs-auth"],
      ["a: cmd --x - - Not configured", "off"],
      ["a: cmd --x - - Not checked (folder not trusted; run `claude` here)", "unknown"],
      ["a: cmd - \u2718 Failed to connect \u2014 HTTP 405: <html> - \u2713 Connected", "failed"],
      ["a: cmd - \u23F8 Pending approval (run `claude` to approve)", "off"],
      ["a: cmd - \u2718 Rejected (see disabledMcpjsonServers in settings)", "off"],
      ["a: cmd - \u2298 Disabled for this project (re-enable via /mcp)", "off"],
    ];
    for (const [line, state] of cases) expect(parseMcpLine(line)).toEqual({ name: "a", state: state as McpState });
    expect(parseMcpLine("a: cat - - \u2713 Connected")).toEqual({ name: "a", state: "connected" });
    expect(parseMcpLine("<p>x: y - \u2713 Connected")).toBeUndefined();
    expect(parseMcpLine("plugin:p:srv: cmd - \u2713 Connected")).toEqual({ name: "plugin:p:srv", state: "connected" });
    expect(parseMcpLine("no colon here")).toBeUndefined();
    expect(parseMcpLine("a: b c")).toBeUndefined();
  });

  test("cached names come from key names only", () => {
    const m = cachedMcp({ mcpServers: { x: { env: { T: "s" } } } }, { "claude.ai Y": { timestamp: 1 }, x: {} });
    expect([...m]).toEqual([
      ["x", "needs-auth"],
      ["claude.ai Y", "needs-auth"],
    ]);
    expect([...cachedMcp(undefined, undefined)]).toEqual([]);
  });
});
