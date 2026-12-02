/**
 * Usage limits without a token: the statusline's rate_limits, the text of
 * `claude -p /usage`, the per-profile cache under the profiles root, and the
 * table `claudep usage` prints. The /usage text is the one Claude Code
 * 2.1.286 printed for a Max subscription, with nothing changed.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ageText,
  type Failure,
  formatUsageTable,
  layout,
  limitOf,
  parseUsageOutput,
  parseUsageText,
  readFailure,
  readUsageCache,
  resetAt,
  shownFailure,
  statuslineUsage,
  type Usage,
  usageCachePath,
  usageSegment,
  writeUsageCache,
} from "../claudep.ts";
import { fakeHome } from "./lib/home.ts";

const USAGE_2_1_286 = `You are currently using your subscription to power your Claude Code usage

Current session: 2% used · resets Oct 17 at 1:59pm (America/New_York)
Current week (all models): 2% used · resets Oct 23 at 10:59pm (America/New_York)
Current week (Fable): 0% used · resets Oct 23 at 11pm (America/New_York)

What's contributing to your limits usage?
Approximate, based on local sessions on this machine — does not include other devices or claude.ai. Behaviors are independent characteristics, not a breakdown.

Last 24h · 809 requests · 3 sessions
  100% of your usage came from subagent-heavy sessions`;

/** The window lines are 2.1.311's exact format on Linux, where the reset
 *  text has a comma; the behaviour lines come from the server. */
const USAGE_2_1_311 = `You are currently using your subscription to power your Claude Code usage

Current session: 7% used · resets Oct 27, 5:59pm (America/New_York)
Current week (all models): 23% used · resets Oct 30, 10:59pm (America/New_York)
Current week (Sonnet only): 4% used · resets Oct 30, 11pm (America/New_York)
Current week (Fable): 0% used · resets Oct 30, 11pm (America/New_York)

What's contributing to your limits usage?
Approximate · sessions on this machine only · shares overlap

Last 24h · 412 requests · 5 sessions
  64%  Subagent-heavy sessions · 3 sessions ran 10+ subagents
  Top skills: /fetch 40%, /hourly 22%

Last 7d · 2931 requests · 31 sessions
  51%  Subagent-heavy sessions`;

describe("parseUsageText", () => {
  test("reads the session, the week and each model's week", () => {
    expect(parseUsageText(USAGE_2_1_286, 100)).toEqual({
      fiveHour: { usedPercentage: 2, resets: "Oct 17 at 1:59pm (America/New_York)" },
      sevenDay: { usedPercentage: 2, resets: "Oct 23 at 10:59pm (America/New_York)" },
      models: { Fable: { usedPercentage: 0, resets: "Oct 23 at 11pm (America/New_York)" } },
      at: 100,
      source: "usage",
    });
  });

  test("reads 2.1.311, with the Sonnet-only week as a model and the behaviour lines ignored", () => {
    expect(parseUsageText(USAGE_2_1_311, 100)).toEqual({
      fiveHour: { usedPercentage: 7, resets: "Oct 27, 5:59pm (America/New_York)" },
      sevenDay: { usedPercentage: 23, resets: "Oct 30, 10:59pm (America/New_York)" },
      models: {
        "Sonnet only": { usedPercentage: 4, resets: "Oct 30, 11pm (America/New_York)" },
        Fable: { usedPercentage: 0, resets: "Oct 30, 11pm (America/New_York)" },
      },
      at: 100,
      source: "usage",
    });
  });

  test("takes decimals and a window with no reset, and nothing from other text", () => {
    expect(parseUsageText("Current session: 12.5% used", 1)?.fiveHour).toEqual({ usedPercentage: 12.5 });
    expect(parseUsageText("You are using an API key", 1)).toBeUndefined();
  });

  test("parseUsageOutput reads the result of the JSON document", () => {
    const out = JSON.stringify({ type: "result", num_turns: 0, result: USAGE_2_1_286 });
    expect(parseUsageOutput(out, 5)?.sevenDay?.usedPercentage).toBe(2);
    expect(parseUsageOutput("not json", 5)).toBeUndefined();
    expect(parseUsageOutput(JSON.stringify({ result: 3 }), 5)).toBeUndefined();
  });
});

describe("statuslineUsage", () => {
  test("reads both windows, and either one alone", () => {
    const both = JSON.stringify({
      rate_limits: {
        five_hour: { used_percentage: 23.5, resets_at: 1_797_500_000 },
        seven_day: { used_percentage: 41, resets_at: 1_797_900_000 },
      },
    });
    expect(statuslineUsage(both, 9)).toEqual({
      fiveHour: { usedPercentage: 23.5, resetsAt: 1_797_500_000 },
      sevenDay: { usedPercentage: 41, resetsAt: 1_797_900_000 },
      at: 9,
      source: "statusline",
    });
    const week = JSON.stringify({ rate_limits: { seven_day: { used_percentage: 7, resets_at: 1 } } });
    expect(statuslineUsage(week, 9)?.fiveHour).toBeUndefined();
  });

  test("is undefined without rate_limits, as for an API-key session", () => {
    expect(statuslineUsage(JSON.stringify({ session_id: "s" }), 9)).toBeUndefined();
    expect(statuslineUsage("", 9)).toBeUndefined();
    expect(
      statuslineUsage(JSON.stringify({ rate_limits: { five_hour: { used_percentage: "x" } } }), 9),
    ).toBeUndefined();
  });

  test("usageSegment rounds and leaves out a missing window", () => {
    const u: Usage = { fiveHour: { usedPercentage: 23.5, resetsAt: 1 }, at: 0, source: "statusline" };
    expect(usageSegment("work", u)).toBe("work · 5h 24%");
    expect(usageSegment("work", undefined)).toBe("work");
  });
});

describe("the usage cache", () => {
  test("lives under the profiles root and is written only when the numbers change", async () => {
    using h = fakeHome();
    const L = layout({ HOME: h.home, USERPROFILE: h.home });
    const u: Usage = { fiveHour: { usedPercentage: 10, resetsAt: 5 }, at: 1, source: "statusline" };
    expect(usageCachePath(L, "work")).toBe(join(h.profilesRoot, ".usage", "work.json"));
    expect(writeUsageCache(L, "work", u, undefined)).toBe(true);
    const read = await readUsageCache(L, "work");
    expect(read).toEqual({
      fiveHour: { usedPercentage: 10, resetsAt: 5 },
      sevenDay: undefined,
      at: 1,
      source: "statusline",
    });
    expect(writeUsageCache(L, "work", { ...u, at: 2 }, read)).toBe(false);
    expect(JSON.parse(readFileSync(usageCachePath(L, "work"), "utf8")).at).toBe(1);
    expect(writeUsageCache(L, "work", { ...u, fiveHour: { usedPercentage: 11, resetsAt: 5 } }, read)).toBe(true);
    expect(existsSync(join(h.base, ".usage"))).toBe(false);
  });

  test("a /usage reading is always written, so a model that filled up and the time seen are current", async () => {
    using h = fakeHome();
    const L = layout({ HOME: h.home, USERPROFILE: h.home });
    const week = { usedPercentage: 68, resets: "Nov 17, 11pm (UTC)" };
    const u: Usage = {
      sevenDay: week,
      models: { Fable: { ...week, usedPercentage: 90 } },
      at: SEEN,
      source: "usage",
    };
    writeUsageCache(L, "work", u, undefined);
    const full = { ...u, models: { Fable: { ...week, usedPercentage: 100 } }, at: SEEN + 60 };
    expect(writeUsageCache(L, "work", full, u)).toBe(true);
    expect(await readUsageCache(L, "work")).toEqual(full);
  });

  test("the statusline keeps the model windows /usage reported until five hours after they reset", async () => {
    using h = fakeHome();
    const L = layout({ HOME: h.home, USERPROFILE: h.home });
    const fable = { usedPercentage: 100, resets: "Nov 17, 11pm (UTC)" };
    const old: Usage = {
      models: { Fable: fable, Odd: { usedPercentage: 100, resets: "on Tuesday" } },
      at: SEEN,
      source: "usage",
    };
    const u: Usage = { sevenDay: { usedPercentage: 10, resetsAt: RESET + 9000 }, at: SEEN + 60, source: "statusline" };
    const render = async (at: number) => writeUsageCache(L, "work", { ...u, at }, await readUsageCache(L, "work"));
    writeUsageCache(L, "work", old, undefined);
    expect(await render(SEEN + 60)).toBe(true);
    const kept = { Fable: { ...fable, resetsAt: RESET } };
    expect((await readUsageCache(L, "work"))?.models).toEqual(kept);
    // The same numbers are written again only once the last write is an hour old.
    expect(await render(SEEN + HOUR)).toBe(false);
    expect(await render(SEEN + HOUR + 60)).toBe(true);
    // A marker from an hour before Fable's reset stays over while a generic limit could still show.
    const f: Failure = { error: "rate_limit", at: RESET - HOUR };
    await render(RESET + HOUR);
    expect(limitOf(f, await readUsageCache(L, "work"), RESET + HOUR).until).toBe(RESET);
    expect((await readUsageCache(L, "work"))?.models).toEqual(kept);
    await render(RESET + 5 * HOUR);
    expect((await readUsageCache(L, "work"))?.models).toBeUndefined();
  });
});

/** 2026-11-14 04:43 UTC, when the cache in these tests was read. */
const SEEN = Date.UTC(2026, 10, 14, 4, 43) / 1000;
/** Nov 17, 11pm UTC. */
const RESET = Date.UTC(2026, 10, 17, 23) / 1000;
const HOUR = 3600;

describe("resetAt", () => {
  const at = (resets: string, seen = SEEN) => resetAt({ usedPercentage: 1, resets }, seen);

  test("reads both forms of /usage's text, with the zone and daylight saving", () => {
    expect(at("Nov 17, 11pm (UTC)")).toBe(RESET);
    expect(at("Nov 17, 6pm (America/New_York)")).toBe(RESET);
    expect(at("Oct 17 at 1:59pm (America/New_York)", Date.UTC(2026, 9, 17) / 1000)).toBe(
      Date.UTC(2026, 9, 17, 17, 59) / 1000,
    );
    expect(at("Nov 15, 12am (UTC)")).toBe(Date.UTC(2026, 10, 15) / 1000);
    expect(at("Nov 15, 12:30pm (UTC)")).toBe(Date.UTC(2026, 10, 15, 12, 30) / 1000);
  });

  test("uses the offset at the reset itself on the days the clocks change", () => {
    const utc = (month: number, day: number, hour: number) => Date.UTC(2026, month, day, hour) / 1000;
    expect(at("Mar 8, 3am (America/New_York)", utc(2, 7, 0))).toBe(utc(2, 8, 7));
    expect(at("Mar 8, 1am (America/New_York)", utc(2, 7, 0))).toBe(utc(2, 8, 6));
    expect(at("Nov 1, 3am (America/New_York)", utc(9, 31, 0))).toBe(utc(10, 1, 8));
    // 1:30 comes twice on Nov 1: the next one after the reading.
    expect(at("Nov 1, 1:30am (America/New_York)", utc(10, 1, 5))).toBe(utc(10, 1, 5) + 1800);
    expect(at("Nov 1, 1:30am (America/New_York)", utc(10, 1, 5) + 2700)).toBe(utc(10, 1, 6) + 1800);
    expect(at("Oct 3, 11pm (Australia/Sydney)", utc(9, 2, 0))).toBe(utc(9, 3, 13));
  });

  test("takes the year from the text, or the first date after the reading", () => {
    const eve = Date.UTC(2026, 11, 31, 20) / 1000;
    expect(at("Jan 2, 2027, 11pm (UTC)", eve)).toBe(Date.UTC(2027, 0, 2, 23) / 1000);
    expect(at("Jan 2, 11pm (UTC)", eve)).toBe(Date.UTC(2027, 0, 2, 23) / 1000);
    // Already 2027 in UTC, still Dec 31 in New York.
    expect(at("Dec 31, 11pm (America/New_York)", Date.UTC(2027, 0, 1, 2) / 1000)).toBe(Date.UTC(2027, 0, 1, 4) / 1000);
  });

  test("gives up on any other wording, and prefers the statusline's number", () => {
    for (const s of [
      "in 3 hours",
      "11pm (UTC)",
      "Nov 17, 23:00 (UTC)",
      "Nov 17, 13pm (UTC)",
      "Nov 17, 11pm",
      "Nov 17, 11pm (Mars/Base)",
    ])
      expect(at(s)).toBeUndefined();
    expect(resetAt({ usedPercentage: 1 }, SEEN)).toBeUndefined();
    expect(resetAt({ usedPercentage: 1, resetsAt: 5, resets: "Nov 17, 11pm (UTC)" }, SEEN)).toBe(5);
  });
});

describe("shownFailure", () => {
  test("a limit ends at its time to the second, a login error never does, and the marker stays on disk", async () => {
    using h = fakeHome();
    const L = layout({ HOME: h.home, USERPROFILE: h.home });
    const file = join(h.profilesRoot, ".health", "work");
    mkdirSync(join(h.profilesRoot, ".health"), { recursive: true });
    const write = (error: string) => {
      writeFileSync(file, error);
      utimesSync(file, SEEN, SEEN);
    };
    write("rate_limit");
    expect(await shownFailure(L, "work", SEEN + 5 * HOUR - 1)).toEqual({ error: "rate_limit", at: SEEN });
    expect(await shownFailure(L, "work", SEEN + 5 * HOUR)).toBeUndefined();
    expect(readFailure(L, "work")).toEqual({ error: "rate_limit", at: SEEN });
    write("authentication_failed");
    expect(await shownFailure(L, "work", SEEN + 1000 * HOUR)).toEqual({ error: "authentication_failed", at: SEEN });
  });
});

describe("limitOf", () => {
  const f: Failure = { error: "rate_limit", at: SEEN };
  const limit = (m: Failure, u: Usage | undefined, now = SEEN) => limitOf(m, u, now);
  const line = (u: Partial<Usage>): Usage => ({ at: SEEN, source: "statusline", ...u });
  const w = (usedPercentage: number, resetsAt: number) => ({ usedPercentage, resetsAt });
  const fable = { Fable: { usedPercentage: 100, resets: "Nov 17, 11pm (UTC)" } };

  test("without a cache, or with one that says nothing, a marker lasts five hours", () => {
    const five = { until: SEEN + 5 * HOUR };
    expect(limit(f, undefined)).toEqual(five);
    expect(limit(f, line({}))).toEqual(five);
    expect(limit(f, line({ sevenDay: w(95, RESET) }))).toEqual(five);
    const undated = { usedPercentage: 100, resets: "on Tuesday" };
    expect(limit(f, line({ sevenDay: undated }))).toEqual(five);
    expect(limit(f, line({ fiveHour: w(100, SEEN + HOUR), sevenDay: undated, models: fable }))).toEqual(five);
  });

  test("a full window the marker fell in lasts until it resets, from either source", () => {
    expect(limit(f, line({ fiveHour: w(100, SEEN + HOUR), sevenDay: w(60, RESET) })).until).toBe(SEEN + HOUR);
    expect(limit(f, line({ fiveHour: w(100, SEEN + HOUR), sevenDay: w(100, RESET) })).until).toBe(RESET);
    expect(
      limit({ ...f, error: "billing_error" }, line({ sevenDay: { usedPercentage: 100, resets: "Nov 17, 11pm (UTC)" } }))
        .until,
    ).toBe(RESET);
    // Not full when the cache was written, so it may have filled since: its reset still ends the marker.
    expect(limit(f, line({ at: SEEN - HOUR, fiveHour: w(80, SEEN + HOUR) })).until).toBe(SEEN + HOUR);
  });

  test("a cache older than the marker, whose windows had already reset, says nothing about it", () => {
    const old = line({ at: SEEN - 8 * 24 * HOUR, fiveHour: w(100, SEEN - HOUR), sevenDay: w(100, SEEN - 60) });
    expect(limit(f, old)).toEqual({ until: SEEN + 5 * HOUR });
  });

  test("a cache refreshed after the reset ends the marker, though its resetsAt is ahead", () => {
    const now = SEEN + 2 * HOUR;
    const next = line({ at: now, fiveHour: w(3, now - 60 + 5 * HOUR), sevenDay: w(70, RESET) });
    expect(limit(f, next).until).toBe(now - 60);
    const week = line({ at: now, fiveHour: w(3, SEEN + 4 * HOUR), sevenDay: w(1, SEEN + HOUR + 7 * 24 * HOUR) });
    expect(limit(f, week).until).toBe(SEEN + HOUR);
  });

  test("names the model when only its week is full, until that resets", () => {
    const u: Usage = {
      sevenDay: { usedPercentage: 68, resets: "Nov 17, 11pm (UTC)" },
      models: { ...fable, "Sonnet only": { usedPercentage: 20, resets: "Nov 17, 11pm (UTC)" } },
      at: SEEN + HOUR,
      source: "usage",
    };
    expect(limit(f, u)).toMatchObject({ until: RESET, model: "Fable" });
    expect(limit(f, u).resets).toMatch(/^Nov 1[78], \d+:\d\d [AP]M \S+$/);
    expect(limit(f, { ...u, at: SEEN - HOUR }).model).toBe("Fable");
    const both = { ...fable, "Sonnet only": { usedPercentage: 100, resets: "Nov 16, 11pm (UTC)" } };
    expect(limit(f, { ...u, models: both })).toMatchObject({ until: RESET, model: "Fable, Sonnet" });
    // Once Sonnet's week has reset only Fable is left; once both have, the marker is over.
    expect(limit(f, { ...u, models: both }, RESET - HOUR)).toMatchObject({ until: RESET, model: "Fable" });
    expect(limit(f, { ...u, models: both }, RESET).until).toBe(RESET);
    // A reset it cannot read is shown as Claude Code wrote it, for five hours.
    const odd = { Fable: { usedPercentage: 100, resets: "on Tuesday" } };
    const undated = { until: SEEN + 5 * HOUR, model: "Fable", resets: "on Tuesday" };
    expect(limit(f, { ...u, models: odd })).toEqual(undated);
    // Neither the account's five-hour window nor another model's reset shortens or stretches that.
    expect(limit(f, { ...u, fiveHour: w(20, SEEN + HOUR), models: odd })).toEqual(undated);
    const soon = { ...odd, Opus: w(100, SEEN + HOUR) };
    expect(limit(f, { ...u, models: soon }, SEEN + 2 * HOUR)).toEqual(undated);
    const late = { ...odd, Opus: w(100, RESET) };
    expect(limit(f, { ...u, models: late }, SEEN + 6 * HOUR)).toMatchObject({ until: RESET, model: "Opus" });
  });

  test("blames the whole account when a window is full, the error is billing or the cache is too old to tell", () => {
    const u = line({ sevenDay: w(68, RESET), models: fable });
    expect(limit(f, { ...u, sevenDay: w(100, RESET) })).toEqual({ until: RESET });
    // A full five-hour window comes first. Once it has reset, the model is what is left.
    const both = { ...u, fiveHour: w(100, SEEN + HOUR) };
    expect(limit(f, both)).toEqual({ until: SEEN + HOUR });
    expect(limit(f, both, SEEN + HOUR)).toMatchObject({ until: RESET, model: "Fable" });
    expect(limit(f, { ...both, models: {} }, SEEN + HOUR)).toEqual({ until: SEEN + HOUR });
    expect(limit({ ...f, error: "billing_error" }, u).model).toBeUndefined();
    expect(limit(f, { ...u, at: SEEN - 6 * HOUR }).model).toBeUndefined();
    // A five-hour window that was full but ended before the marker does not hide the model.
    expect(limit(f, { ...u, at: SEEN - HOUR, fiveHour: w(100, SEEN - 60) }).model).toBe("Fable");
    // Nor does one that filled up after the marker.
    const later = { ...u, at: SEEN + 8 * HOUR, fiveHour: w(100, SEEN + 12 * HOUR) };
    expect(limit(f, later, later.at)).toMatchObject({ until: RESET, model: "Fable" });
    // The model's week began after the marker: a new limit, not the one the marker saw.
    const next = { Fable: w(100, SEEN + HOUR + 7 * 24 * HOUR) };
    expect(limit(f, { ...u, at: SEEN + 2 * HOUR, models: next }).model).toBeUndefined();
  });
});

describe("formatUsageTable", () => {
  test("shows live rows as now, cached rows with their age and source, and unknown ones as never", () => {
    const now = 10_000;
    const live = parseUsageText(USAGE_2_1_286, now);
    const cached: Usage = { sevenDay: { usedPercentage: 41.2 }, at: now - 600, source: "statusline" };
    const lines = formatUsageTable(
      [
        { name: "default", usage: live, live: true },
        { name: "work", usage: cached, live: false },
        { name: "api", live: false },
      ],
      now,
    );
    expect(lines[0]).toMatch(/^PROFILE\s+5H\s+RESETS\s+7D\s+RESETS\s+SEEN$/);
    expect(lines[1]).toMatch(
      /^default\s+2%\s+Oct 1[78], \d+:\d\d [AP]M \S+\s+2%\s+Oct 2[34], \d+:\d\d [AP]M \S+\s+now$/,
    );
    expect(lines[2]).toMatch(/^work\s+-\s+-\s+41%\s+-\s+10 min ago \(statusline\)$/);
    expect(lines[3]).toMatch(/^api\s+-\s+-\s+-\s+-\s+never$/);
  });

  test("ageText", () => {
    expect(ageText(100, 130)).toBe("now");
    expect(ageText(0, 3599)).toBe("59 min ago");
    expect(ageText(0, 7200)).toBe("2 h ago");
    expect(ageText(0, 200_000)).toBe("2 d ago");
  });
});
