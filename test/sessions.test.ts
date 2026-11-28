/**
 * Session records, the resolver, and the claude shim that puts a bare
 * `claude --resume <id>` back under the profile that started the session.
 */
import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import {
  backfillSessions,
  claudeShim,
  flagValue,
  historySessions,
  launchSessionId,
  mergeSession,
  type ProfileHistory,
  pruneSessions,
  readSessionRecord,
  resolveSession,
  resumeId,
  type SessionRecord,
  sessionsDir,
  shimDir,
  withoutDir,
  writeSessionRecord,
} from "../claudep.ts";
import { fakeBin, runCli, runCommand, SCRIPT } from "./lib/cli.ts";
import { fakeHome } from "./lib/home.ts";

const WIN = process.platform === "win32";
const A = "afa75726-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";

const hist = (profile: string, entries: [string, number][]): ProfileHistory => ({
  profile,
  first: new Map(entries.map(([id, at]) => [id, { at }])),
});
const dirs: Record<string, string> = { default: "/b", c1: "/p/c1", c2: "/p/c2" };
const dirOf = (n: string) => dirs[n];
const rec = (profile: string, at: number, extra: Partial<SessionRecord> = {}): SessionRecord => ({
  profile,
  configDir: dirs[profile] ?? `/p/${profile}`,
  at,
  ...extra,
});

describe("resume argv", () => {
  test("finds the id in every resume form and nothing else", () => {
    expect(resumeId(["--resume", A])).toBe(A);
    expect(resumeId(["-r", A])).toBe(A);
    expect(resumeId([`--resume=${A}`])).toBe(A);
    expect(resumeId(["--plugin-dir", "/x", "--effort", "high", "--resume", A.toUpperCase()])).toBe(A);
    expect(resumeId(["--resume"])).toBeUndefined();
    expect(resumeId(["--resume", "auth bug"])).toBeUndefined();
    expect(resumeId(["--continue"])).toBeUndefined();
    expect(resumeId(["-p", "hi"])).toBeUndefined();
    expect(resumeId(["--", "--resume", A])).toBeUndefined();
    expect(flagValue(["-r=x"], ["-r"])).toBeUndefined();
  });

  test("a launch knows its session id unless it forks", () => {
    expect(launchSessionId(["--session-id", B])).toBe(B);
    expect(launchSessionId(["--resume", A])).toBe(A);
    expect(launchSessionId(["--resume", A, "--fork-session"])).toBeUndefined();
    expect(launchSessionId(["--resume", A, "--fork-session", "--session-id", B])).toBe(B);
    expect(launchSessionId(["x"])).toBeUndefined();
  });
});

describe("resolveSession", () => {
  test("a named record wins over history", () => {
    expect(resolveSession(A, rec("c2", 5, { cwd: "/w" }), [hist("c1", [[A, 1]])], dirOf, "linux")).toEqual({
      profile: "c2",
      via: "record",
      at: 5,
      cwd: "/w",
      configDir: "/p/c2",
    });
  });

  test("history falls back to the earliest prompt and never to default when a named profile matches", () => {
    const h = [hist("default", [[A, 1]]), hist("c2", [[A, 30]]), hist("c1", [[A, 20]])];
    expect(resolveSession(A, undefined, h, dirOf, "linux")).toMatchObject({ profile: "c1", via: "history", at: 20 });
    expect(resolveSession(A, rec("default", 99), h, dirOf, "linux")).toMatchObject({ profile: "c1", via: "history" });
  });

  test("default from a record or the base history, and none when nothing knows it", () => {
    expect(resolveSession(A, rec("default", 9), [], dirOf, "linux")).toMatchObject({
      profile: "default",
      via: "record",
    });
    expect(resolveSession(A, undefined, [hist("default", [[A, 1]])], dirOf, "linux")).toMatchObject({
      profile: "default",
      via: "history",
    });
    expect(resolveSession(B, undefined, [hist("c1", [[A, 1]])], dirOf, "linux")).toEqual({
      profile: "default",
      via: "none",
    });
  });

  test("a record of a deleted profile or of another profiles root does not count", () => {
    expect(resolveSession(A, rec("gone", 1), [hist("c1", [[A, 3]])], dirOf, "linux")).toMatchObject({
      profile: "c1",
    });
    expect(resolveSession(A, rec("gone", 1), [], dirOf, "linux")).toEqual({ profile: "default", via: "none" });
    const otherRoot = rec("c2", 1, { configDir: "/elsewhere/c2" });
    expect(resolveSession(A, otherRoot, [], dirOf, "linux")).toEqual({ profile: "default", via: "none" });
  });
});

describe("records", () => {
  test("a named profile is never replaced and default gives way to one", () => {
    let r = mergeSession(undefined, rec("default", 1));
    r = mergeSession(r, rec("c1", 2));
    r = mergeSession(r, rec("default", 3));
    r = mergeSession(r, rec("c2", 4));
    expect(r).toEqual(rec("c1", 4));
    // A named record that no longer fits the layout (profile deleted, other root) gives way.
    expect(mergeSession(rec("gone", 1), rec("c2", 2), (x) => x.profile !== "gone")).toEqual(rec("c2", 2));
  });

  test("one file per session, written whole, and the oldest pruned", () => {
    using h = fakeHome();
    const dir = sessionsDir(h.home);
    expect(writeSessionRecord(dir, A, rec("c1", 1))).toBe(true);
    expect(writeSessionRecord(dir, A, rec("c2", 2))).toBe(true);
    expect(readSessionRecord(dir, A)).toEqual(rec("c1", 1));
    // Keeping the owner only moves the mtime, the record's recency.
    writeSessionRecord(dir, A, rec("default", 5000));
    expect(readSessionRecord(dir, A)).toEqual(rec("c1", 1));
    expect(statSync(join(dir, `${A}.json`)).mtimeMs).toBe(5000);
    expect(writeSessionRecord(dir, "../x", rec("c1", 1))).toBe(false);
    expect(readSessionRecord(dir, "../x")).toBeUndefined();
    expect(writeSessionRecord(join(h.home, ".claude.json", "nope"), A, rec("c1", 1))).toBe(false);
    writeFileSync(join(dir, `${B}.json`), "null\n");
    expect(readSessionRecord(dir, B)).toBeUndefined();
    const old = join(h.home, "old");
    for (let i = 0; i < 5; i++) {
      const id = `eeeeeeee-0000-4000-8000-00000000000${i}`;
      writeSessionRecord(old, id, rec("c1", i));
      utimesSync(join(old, `${id}.json`), i + 1, i + 1);
    }
    pruneSessions(old, 3);
    expect(readdirSync(old).sort()).toEqual([2, 3, 4].map((i) => `eeeeeeee-0000-4000-8000-00000000000${i}.json`));
  });

  test("history keeps the earliest prompt, any case, and skips lines it cannot read", () => {
    using h = fakeHome();
    const file = join(h.home, "history.jsonl");
    writeFileSync(
      file,
      [
        JSON.stringify({ display: "b", timestamp: 20, project: "/late", sessionId: A }),
        "not json",
        "null",
        JSON.stringify({ display: "a", timestamp: 10, project: "/early", sessionId: A.toUpperCase() }),
        JSON.stringify({ display: "c", timestamp: 5, sessionId: B }),
        JSON.stringify({ display: "d", timestamp: 1, sessionId: "" }),
        JSON.stringify({ display: "e", timestamp: 1, sessionId: "../x" }),
      ].join("\n"),
    );
    expect(historySessions(file).get(A)).toEqual({ at: 10, last: 20, cwd: "/early" });
    expect([...historySessions(file).keys()].sort()).toEqual([A, B].sort());
    expect([...historySessions(file, B.toUpperCase()).keys()]).toEqual([B]);
    expect(historySessions(join(h.home, "missing")).size).toBe(0);
  });

  test("backfill: the profile with the earliest prompt wins, and a record on disk keeps its profile", () => {
    using h = fakeHome();
    const dir = sessionsDir(h.home);
    writeSessionRecord(dir, B, rec("c2", 50));
    const out = backfillSessions(
      dir,
      [
        hist("c2", [[A, 20]]),
        hist("c1", [
          [A, 10],
          [B, 1],
        ]),
        hist("default", [[A, 5]]),
      ],
      (n) => dirs[n] as string,
    );
    expect(out).toEqual({ added: 1, failed: 0 });
    expect(readSessionRecord(dir, A)).toMatchObject({ profile: "c1", at: 5, source: "history" });
    expect(statSync(join(dir, `${A}.json`)).mtimeMs).toBe(20);
    expect(readSessionRecord(dir, B)).toMatchObject({ profile: "c2", at: 50 });
  });
});

describe("no-recursion lookup", () => {
  test("PATH without the shim dir, in any spelling", () => {
    expect(withoutDir("/s/bin:/usr/bin:/s/bin/:/x", "/s/bin", (p) => p, "linux")).toBe("/usr/bin:/x");
    expect(withoutDir("C:\\S\\bin;C:\\x", "c:\\s\\bin", (p) => p, "win32")).toBe("C:\\x");
    expect(shimDir("/h", "linux")).toBe("/h/.local/share/claudep/bin");
  });

  test.skipIf(WIN)("and through a symlink to it", () => {
    using h = fakeHome();
    const real = join(h.home, "real-bin");
    mkdirSync(real);
    symlinkSync(real, join(h.home, "alias-bin"));
    expect(withoutDir(`${join(h.home, "alias-bin")}:/usr/bin`, real)).toBe("/usr/bin");
  });
});

describe.skipIf(WIN)("the claude shim", () => {
  /** The shim installed in a fake home, ahead of the fake claude on PATH. */
  async function setup() {
    const h = fakeHome();
    await runCli(["init", "c1", "--no-login"], { home: h.home });
    await runCli(["init", "c2", "--no-login"], { home: h.home });
    const bin = fakeBin(h.home);
    const shim = shimDir(h.home);
    const records = sessionsDir(h.home);
    const log = join(h.home, "claude.log");
    const path = `${shim}${delimiter}${bin}`;
    const claude = async (args: string[], extra: Record<string, string> = {}) => {
      const r = await runCommand([join(shim, "claude"), ...args], {
        home: h.home,
        bin,
        env: { FAKE_CLAUDE_LOG: log, PATH: path, ...extra },
      });
      let lines: string[] = [];
      try {
        lines = readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
      } catch {}
      writeFileSync(log, "");
      return { ...r, calls: lines.map((l) => JSON.parse(l)) };
    };
    return { h, shim, bin, path, log, records, claude, [Symbol.dispose]: () => h[Symbol.dispose]() };
  }

  test("install is idempotent, backfills from history and refuses what it did not write", async () => {
    using s = await setup();
    writeFileSync(
      join(s.h.profilesRoot, "c1", "history.jsonl"),
      `${JSON.stringify({ display: "x", timestamp: 2, project: "/w", sessionId: A })}\n`,
    );
    writeFileSync(join(s.h.base, "history.jsonl"), `${JSON.stringify({ display: "x", timestamp: 1, sessionId: A })}\n`);
    const first = await runCli(["shim", "install"], { home: s.h.home });
    expect(first.exitCode).toBe(0);
    expect(first.stdout).toContain("recorded 1 session from history.jsonl");
    expect(first.stdout).toContain("is not on PATH");
    expect(readFileSync(join(s.shim, "claude"), "utf8")).toBe(claudeShim(process.execPath, realpathSync(SCRIPT)));
    expect(readSessionRecord(s.records, A)).toMatchObject({ profile: "c1", cwd: "/w", source: "history" });
    const again = await runCli(["shim", "install"], { home: s.h.home, env: { PATH: s.path } });
    expect(again.stdout).toContain("already installed");
    expect(again.stdout).toContain("recorded 0 sessions");
    expect(again.stdout).not.toContain("PATH");
    const behind = await runCli(["shim", "install"], {
      home: s.h.home,
      env: { PATH: `${s.bin}${delimiter}${s.shim}` },
    });
    expect(behind.stdout).toContain("so the shim never runs");
    writeFileSync(join(s.shim, "claude"), "#!/bin/sh\necho mine\n");
    const refused = await runCli(["shim", "install"], { home: s.h.home });
    expect(refused.exitCode).toBe(1);
    expect(readFileSync(join(s.shim, "claude"), "utf8")).toBe("#!/bin/sh\necho mine\n");
  });

  test("refuses a symlink at the shim path", async () => {
    using s = await setup();
    mkdirSync(s.shim, { recursive: true });
    symlinkSync(join(s.bin, "claude"), join(s.shim, "claude"));
    const r = await runCli(["shim", "install"], { home: s.h.home });
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain("is not claudep's shim");
  });

  test("a bare resume, in each form, runs under the recorded profile with claudep's settings", async () => {
    using s = await setup();
    await runCli(["shim", "install"], { home: s.h.home });
    writeSessionRecord(s.records, A, rec("c2", 1, { configDir: join(s.h.profilesRoot, "c2") }));
    for (const args of [["--effort", "high", "--resume", A], ["-r", A], [`--resume=${A}`]]) {
      const r = await s.claude(args);
      expect(r.exitCode).toBe(0);
      expect(r.calls).toHaveLength(1);
      expect(r.calls[0].configDir).toBe(join(s.h.profilesRoot, "c2"));
      expect(r.calls[0].argv[0]).toBe("--settings");
      expect(r.calls[0].argv.slice(2)).toEqual(args);
    }
    const which = await runCli(["which", A], { home: s.h.home });
    expect(which.stdout).toMatch(/^c2 \(recorded /);
  });

  test("passes through untouched: CLAUDE_CONFIG_DIR set, unknown id, no resume; exit codes too", async () => {
    using s = await setup();
    await runCli(["shim", "install"], { home: s.h.home });
    writeSessionRecord(s.records, A, rec("c2", 1, { configDir: join(s.h.profilesRoot, "c2") }));
    const pinned = await s.claude(["--resume", A], { CLAUDE_CONFIG_DIR: join(s.h.profilesRoot, "c1") });
    expect(pinned.calls).toEqual([{ argv: ["--resume", A], configDir: join(s.h.profilesRoot, "c1") }]);
    const unknown = await s.claude(["-r", B]);
    expect(unknown.calls).toEqual([{ argv: ["-r", B], configDir: null }]);
    expect(unknown.stderr).toBe("");
    const plain = await s.claude(["-p", "hi"], { FAKE_CLAUDE_EXIT: "3" });
    expect(plain.exitCode).toBe(3);
    expect(plain.calls).toEqual([{ argv: ["-p", "hi"], configDir: null }]);
  });

  test("says so and passes through when claudep cannot answer", async () => {
    using s = await setup();
    mkdirSync(s.shim, { recursive: true });
    writeFileSync(join(s.shim, "claude"), claudeShim(process.execPath, join(s.h.home, "moved", "claudep.ts")), {
      mode: 0o755,
    });
    const r = await s.claude(["--resume", A]);
    expect(r.calls).toEqual([{ argv: ["--resume", A], configDir: null }]);
    expect(r.stderr).toContain("claudep could not say which profile");
  });

  test("never runs itself: copies on PATH are skipped and no real claude is exit 127", async () => {
    using s = await setup();
    await runCli(["shim", "install"], { home: s.h.home });
    const empty = join(s.h.home, "empty");
    mkdirSync(empty);
    const alone = await runCommand([join(s.shim, "claude"), "-p", "x"], {
      home: s.h.home,
      env: { PATH: `${s.shim}${delimiter}${s.shim}/${delimiter}${empty}` },
    });
    expect(alone.exitCode).toBe(127);
    expect(alone.stderr).toContain("no claude on PATH besides the claudep shim");
    // A second copy of the shim: each execs the claude after itself, never the other.
    const copy = join(s.h.home, "copy");
    mkdirSync(copy);
    writeFileSync(join(copy, "claude"), readFileSync(join(s.shim, "claude")), { mode: 0o755 });
    const r = await s.claude(["-p", "x"], { PATH: `${s.shim}${delimiter}${copy}${delimiter}${s.bin}` });
    expect(r.calls).toEqual([{ argv: ["-p", "x"], configDir: null }]);
    const copies = await runCommand([join(s.shim, "claude"), "-p", "x"], {
      home: s.h.home,
      env: { PATH: `${s.shim}${delimiter}${copy}${delimiter}${empty}` },
    });
    expect(copies.exitCode).toBe(127);
    const repeated = await runCommand([join(s.shim, "claude"), "-p", "x"], {
      home: s.h.home,
      env: { PATH: [s.shim, copy, `${s.shim}/`, empty].join(delimiter) },
    });
    expect(repeated.exitCode).toBe(127);
    expect(repeated.stderr).toContain("keeps finding copies of itself");
    // claudep skips a copy of the shim too, so an explicit default stays default.
    await runCli(["run", "default", "--", "--resume", A], {
      home: s.h.home,
      env: { FAKE_CLAUDE_LOG: s.log, PATH: [copy, s.bin].join(delimiter) },
    });
    expect(JSON.parse(readFileSync(s.log, "utf8").trim().split("\n").at(-1) as string).configDir).toBeNull();
    writeFileSync(s.log, "");
    // claudep itself skips the shim dir, so `claudep run default --resume` stays on default.
    writeSessionRecord(s.records, A, rec("c2", 1, { configDir: join(s.h.profilesRoot, "c2") }));
    await runCli(["run", "default", "--", "--resume", A], {
      home: s.h.home,
      env: { FAKE_CLAUDE_LOG: s.log, PATH: s.path },
    });
    expect(JSON.parse(readFileSync(s.log, "utf8").trim()).configDir).toBeNull();
  });
});

test.if(WIN)("shim install refuses on Windows", async () => {
  using h = fakeHome();
  const r = await runCli(["shim", "install"], { home: h.home });
  expect(r.exitCode).toBe(64);
  expect(r.stderr).toContain("not written on Windows");
});

describe("recording", () => {
  test("concurrent hooks for one session: a named profile always ends up owning it", async () => {
    using h = fakeHome();
    await runCli(["init", "c1", "--no-login"], { home: h.home });
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        runCli(["hook", "session-start"], {
          home: h.home,
          stdin: JSON.stringify({ session_id: A, cwd: "/w" }),
          env: i % 2 ? { CLAUDE_CONFIG_DIR: join(h.profilesRoot, "c1") } : {},
        }),
      ),
    );
    expect(readSessionRecord(sessionsDir(h.home), A)).toMatchObject({ profile: "c1" });
    expect(readdirSync(sessionsDir(h.home))).toEqual([`${A}.json`]);
  });

  test("the hook: a usage error, and a custom base recorded as default with its dir", async () => {
    using h = fakeHome();
    expect((await runCli(["hook", "nope"], { home: h.home })).exitCode).toBe(64);
    const base = join(h.home, "my-base");
    mkdirSync(base);
    const r = await runCli(["hook", "session-start"], {
      home: h.home,
      stdin: JSON.stringify({ session_id: A, cwd: "/w" }),
      env: { CLAUDE_CONFIG_DIR: base },
    });
    expect(r.exitCode).toBe(0);
    expect(readSessionRecord(sessionsDir(h.home), A)).toMatchObject({ profile: "default", configDir: base });
  });

  test("the SessionStart hook records every session under its profile, concurrently", async () => {
    using h = fakeHome();
    await runCli(["init", "c1", "--no-login"], { home: h.home });
    const ids = Array.from({ length: 12 }, (_, i) => `cccccccc-0000-4000-8000-${String(i).padStart(12, "0")}`);
    const results = await Promise.all(
      ids.map((id, i) =>
        runCli(["hook", "session-start"], {
          home: h.home,
          stdin: JSON.stringify({ session_id: id, cwd: "/w", source: "startup" }),
          env: i % 2 ? { CLAUDE_CONFIG_DIR: join(h.profilesRoot, "c1") } : {},
        }),
      ),
    );
    for (const r of results) expect({ code: r.exitCode, out: r.stdout }).toEqual({ code: 0, out: "" });
    const dir = sessionsDir(h.home);
    expect(readdirSync(dir).sort()).toEqual(ids.map((id) => `${id}.json`));
    ids.forEach((id, i) => {
      expect(readSessionRecord(dir, id)).toMatchObject({
        profile: i % 2 ? "c1" : "default",
        cwd: "/w",
        source: "startup",
      });
    });
    const junk = await runCli(["hook", "session-start"], { home: h.home, stdin: "null" });
    expect({ code: junk.exitCode, out: junk.stdout, err: junk.stderr }).toEqual({ code: 0, out: "", err: "" });
  });

  test("`run` records a resume at launch, also with its own --settings", async () => {
    using h = fakeHome();
    await runCli(["init", "c1", "--no-login"], { home: h.home });
    await runCli(["c1", "--resume", A], { home: h.home });
    await runCli(["c1", "--settings", "{}", "--session-id", B], { home: h.home });
    const dir = sessionsDir(h.home);
    expect(readSessionRecord(dir, A)).toMatchObject({ profile: "c1", source: "launch" });
    expect(readSessionRecord(dir, B)).toMatchObject({ profile: "c1", configDir: join(h.profilesRoot, "c1") });
  });

  test("which reports history, none, and a usage error", async () => {
    using h = fakeHome();
    await runCli(["init", "c1", "--no-login"], { home: h.home });
    writeFileSync(join(h.profilesRoot, "c1", "history.jsonl"), `${JSON.stringify({ timestamp: 1, sessionId: B })}\n`);
    expect((await runCli(["which", "--name", B], { home: h.home })).stdout).toBe("c1\n");
    const json = JSON.parse((await runCli(["which", "--json", B], { home: h.home })).stdout);
    expect(json).toEqual({ sessionId: B, profile: "c1", via: "history", at: 1 });
    const none = await runCli(["which", "dddddddd-0000-4000-8000-000000000000"], { home: h.home });
    expect(none.stdout).toContain("default (no record and no history");
    expect((await runCli(["which", "nope"], { home: h.home })).exitCode).toBe(64);
  });
});
