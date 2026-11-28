/**
 * Session records, the resolver, and the claude shim that puts a bare
 * `claude --resume <id>` back under the profile that started the session.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import {
  claudeShim,
  flagValue,
  historySessions,
  launchSessionId,
  MAX_SESSION_RECORDS,
  mergeSession,
  type ProfileHistory,
  pruneSessions,
  readSessionRecords,
  resolveSession,
  resumeId,
  type SessionRecords,
  sessionsFile,
  shimDir,
  updateSessions,
  withoutDir,
} from "../claudep.ts";
import { fakeBin, runCli, SCRIPT } from "./lib/cli.ts";
import { fakeHome } from "./lib/home.ts";

const WIN = process.platform === "win32";
const A = "afa75726-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";

const hist = (profile: string, entries: [string, number][]): ProfileHistory => ({
  profile,
  first: new Map(entries.map(([id, at]) => [id, { at }])),
});
const all = () => true;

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
    const records: SessionRecords = { [A]: { profile: "c2", configDir: "/p/c2", at: 5, cwd: "/w" } };
    expect(resolveSession(A, records, [hist("c1", [[A, 1]])], all)).toEqual({
      profile: "c2",
      via: "record",
      at: 5,
      cwd: "/w",
      configDir: "/p/c2",
    });
  });

  test("history falls back to the earliest prompt and never to default when a named profile matches", () => {
    const h = [hist("default", [[A, 1]]), hist("c2", [[A, 30]]), hist("c1", [[A, 20]])];
    expect(resolveSession(A, {}, h, all)).toMatchObject({ profile: "c1", via: "history", at: 20 });
    const rec: SessionRecords = { [A]: { profile: "default", configDir: "/b", at: 99 } };
    expect(resolveSession(A, rec, h, all)).toMatchObject({ profile: "c1", via: "history" });
  });

  test("default from a record or the base history, and none when nothing knows it", () => {
    const rec: SessionRecords = { [A]: { profile: "default", configDir: "/b", at: 9 } };
    expect(resolveSession(A, rec, [], all)).toMatchObject({ profile: "default", via: "record" });
    expect(resolveSession(A, {}, [hist("default", [[A, 1]])], all)).toMatchObject({
      profile: "default",
      via: "history",
    });
    expect(resolveSession(B, rec, [hist("c1", [[A, 1]])], all)).toEqual({ profile: "default", via: "none" });
  });

  test("a profile that no longer exists is skipped", () => {
    const rec: SessionRecords = { [A]: { profile: "gone", configDir: "/p/gone", at: 1 } };
    const exists = (n: string) => n !== "gone";
    expect(resolveSession(A, rec, [hist("c1", [[A, 3]])], exists)).toMatchObject({ profile: "c1" });
    expect(resolveSession(A, rec, [], exists)).toEqual({ profile: "default", via: "none" });
  });
});

describe("records", () => {
  test("a named profile is never replaced and default gives way to one", () => {
    const r: SessionRecords = {};
    mergeSession(r, A, { profile: "default", configDir: "/b", at: 1 });
    mergeSession(r, A, { profile: "c1", configDir: "/p/c1", at: 2 });
    mergeSession(r, A, { profile: "default", configDir: "/b", at: 3 });
    mergeSession(r, A, { profile: "c2", configDir: "/p/c2", at: 4 });
    expect(r[A]).toEqual({ profile: "c1", configDir: "/p/c1", at: 4 });
  });

  test("prunes the oldest", () => {
    const r: SessionRecords = {};
    for (let i = 0; i < MAX_SESSION_RECORDS + 3; i++) r[`id${i}`] = { profile: "c1", configDir: "/p", at: i };
    pruneSessions(r);
    expect(Object.keys(r)).toHaveLength(MAX_SESSION_RECORDS);
    expect(r.id0).toBeUndefined();
    expect(r[`id${MAX_SESSION_RECORDS + 2}`]).toBeDefined();
  });

  test("history keeps the earliest prompt and skips lines it cannot read", () => {
    using h = fakeHome();
    const file = join(h.home, "history.jsonl");
    writeFileSync(
      file,
      [
        JSON.stringify({ display: "b", timestamp: 20, project: "/late", sessionId: A }),
        "not json",
        JSON.stringify({ display: "a", timestamp: 10, project: "/early", sessionId: A }),
        JSON.stringify({ display: "c", timestamp: 5, sessionId: B }),
      ].join("\n"),
    );
    expect(historySessions(file).get(A)).toEqual({ at: 10, cwd: "/early" });
    expect([...historySessions(file, B).keys()]).toEqual([B]);
    expect(historySessions(join(h.home, "missing")).size).toBe(0);
  });

  test("updateSessions writes through the lock and leaves no lock behind", () => {
    using h = fakeHome();
    const file = sessionsFile(h.home);
    expect(updateSessions(file, (r) => mergeSession(r, A, { profile: "c1", configDir: "/p", at: 1 }))).toBe(true);
    expect(readSessionRecords(file)[A]?.profile).toBe("c1");
    mkdirSync(`${file}.lock`);
    expect(updateSessions(file, () => {}, 30)).toBe(false);
  });
});

describe("no-recursion lookup", () => {
  test("PATH without the shim dir, in any spelling", () => {
    expect(withoutDir("/s/bin:/usr/bin:/s/bin/:/x", "/s/bin", "linux")).toBe("/usr/bin:/x");
    expect(withoutDir("C:\\S\\bin;C:\\x", "c:\\s\\bin", "win32")).toBe("C:\\x");
    expect(shimDir("/h", "linux")).toBe("/h/.local/share/claudep/bin");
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
    const log = join(h.home, "claude.log");
    const env = { FAKE_CLAUDE_LOG: log, PATH: `${shim}${delimiter}${bin}${delimiter}${process.env.PATH}` };
    const claude = async (args: string[], extra: Record<string, string> = {}) => {
      const proc = Bun.spawn([join(shim, "claude"), ...args], {
        env: { ...process.env, HOME: h.home, NO_COLOR: "1", ...env, ...extra },
        stdout: "pipe",
        stderr: "pipe",
      });
      const code = await proc.exited;
      const lines = (() => {
        try {
          return readFileSync(log, "utf8").trim().split("\n");
        } catch {
          return [];
        }
      })();
      writeFileSync(log, "");
      return {
        code,
        stderr: await new Response(proc.stderr).text(),
        calls: lines.filter(Boolean).map((l) => JSON.parse(l)),
      };
    };
    return { h, shim, env, claude, [Symbol.dispose]: () => h[Symbol.dispose]() };
  }

  test("install is idempotent, backfills from history and refuses a file it did not write", async () => {
    using s = await setup();
    writeFileSync(
      join(s.h.profilesRoot, "c1", "history.jsonl"),
      `${JSON.stringify({ display: "x", timestamp: 2, project: "/w", sessionId: A })}\n`,
    );
    writeFileSync(join(s.h.base, "history.jsonl"), `${JSON.stringify({ display: "x", timestamp: 1, sessionId: A })}\n`);
    const first = await runCli(["shim", "install"], { home: s.h.home });
    expect(first.exitCode).toBe(0);
    expect(first.stdout).toContain("recorded 1 session from history.jsonl");
    const text = readFileSync(join(s.shim, "claude"), "utf8");
    expect(text).toBe(claudeShim(process.execPath, realpathSync(SCRIPT)));
    expect(readSessionRecords(sessionsFile(s.h.home))[A]).toMatchObject({
      profile: "c1",
      cwd: "/w",
      source: "history",
    });
    const again = await runCli(["shim", "install"], { home: s.h.home });
    expect(again.stdout).toContain("already installed");
    expect(again.stdout).toContain("recorded 0 sessions");
    writeFileSync(join(s.shim, "claude"), "#!/bin/sh\necho mine\n");
    const refused = await runCli(["shim", "install"], { home: s.h.home });
    expect(refused.exitCode).toBe(1);
    expect(readFileSync(join(s.shim, "claude"), "utf8")).toBe("#!/bin/sh\necho mine\n");
  });

  test("a bare resume runs under the recorded profile with claudep's settings", async () => {
    using s = await setup();
    await runCli(["shim", "install"], { home: s.h.home });
    updateSessions(sessionsFile(s.h.home), (r) => mergeSession(r, A, { profile: "c2", configDir: "/x", at: 1 }));
    const r = await s.claude(["--effort", "high", "--resume", A]);
    expect(r.code).toBe(0);
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0].configDir).toBe(join(s.h.profilesRoot, "c2"));
    expect(r.calls[0].argv.slice(-3)).toEqual(["high", "--resume", A]);
    expect(r.calls[0].argv[0]).toBe("--settings");
    const which = await runCli(["which", A], { home: s.h.home });
    expect(which.stdout).toMatch(/^c2 \(recorded /);
  });

  test("passes through untouched: CLAUDE_CONFIG_DIR set, unknown id, no resume; exit codes too", async () => {
    using s = await setup();
    await runCli(["shim", "install"], { home: s.h.home });
    updateSessions(sessionsFile(s.h.home), (r) => mergeSession(r, A, { profile: "c2", configDir: "/x", at: 1 }));
    const pinned = await s.claude(["--resume", A], { CLAUDE_CONFIG_DIR: join(s.h.profilesRoot, "c1") });
    expect(pinned.calls).toEqual([{ argv: ["--resume", A], configDir: join(s.h.profilesRoot, "c1") }]);
    const unknown = await s.claude(["-r", B]);
    expect(unknown.calls).toEqual([{ argv: ["-r", B], configDir: null }]);
    const plain = await s.claude(["-p", "hi"], { FAKE_CLAUDE_EXIT: "3" });
    expect(plain.code).toBe(3);
    expect(plain.calls).toEqual([{ argv: ["-p", "hi"], configDir: null }]);
  });

  test("never runs itself: a second copy on PATH is skipped and no real claude is exit 127", async () => {
    using s = await setup();
    await runCli(["shim", "install"], { home: s.h.home });
    const self = join(s.shim, "claude");
    const twice = Bun.spawn([self, "-p", "x"], {
      env: { ...process.env, HOME: s.h.home, PATH: `${s.shim}${delimiter}${s.shim}/${delimiter}/usr/bin:/bin` },
      stderr: "pipe",
    });
    expect(await twice.exited).toBe(127);
    expect(await new Response(twice.stderr).text()).toContain("no claude on PATH besides the claudep shim");
    // claudep itself skips the shim dir, so `claudep run default --resume` stays on default.
    updateSessions(sessionsFile(s.h.home), (r) => mergeSession(r, A, { profile: "c2", configDir: "/x", at: 1 }));
    const log = s.env.FAKE_CLAUDE_LOG;
    await runCli(["run", "default", "--", "--resume", A], {
      home: s.h.home,
      env: { FAKE_CLAUDE_LOG: log, PATH: s.env.PATH },
    });
    expect(JSON.parse(readFileSync(log, "utf8").trim()).configDir).toBeNull();
  });
});

describe("recording", () => {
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
    const records = readSessionRecords(sessionsFile(h.home));
    expect(Object.keys(records).sort()).toEqual(ids);
    ids.forEach((id, i) => {
      expect(records[id]).toMatchObject({ profile: i % 2 ? "c1" : "default", cwd: "/w", source: "startup" });
    });
  });

  test("`run` records a resume at launch, and which reports history and none", async () => {
    using h = fakeHome();
    await runCli(["init", "c1", "--no-login"], { home: h.home });
    await runCli(["c1", "--resume", A], { home: h.home });
    expect(readSessionRecords(sessionsFile(h.home))[A]).toMatchObject({ profile: "c1", source: "launch" });
    writeFileSync(join(h.profilesRoot, "c1", "history.jsonl"), `${JSON.stringify({ timestamp: 1, sessionId: B })}\n`);
    expect((await runCli(["which", "--name", B], { home: h.home })).stdout).toBe("c1\n");
    const json = JSON.parse((await runCli(["which", "--json", B], { home: h.home })).stdout);
    expect(json).toEqual({ sessionId: B, profile: "c1", via: "history", at: 1 });
    const none = await runCli(["which", "dddddddd-0000-4000-8000-000000000000"], { home: h.home });
    expect(none.stdout).toContain("default (no record and no history");
    expect((await runCli(["which", "nope"], { home: h.home })).exitCode).toBe(64);
  });
});
