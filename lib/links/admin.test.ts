import { execFile } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { HELP, runAdmin, type AdminRedis } from "./admin";
import { DeadlineError } from "./deadline";
import { LINKS_AUDIT_KEY, LINKS_DISABLED_KEY, linkAttemptsKey, linkBlockedKey, linkKey, linkVerifyKey, linksKey } from "./keys";

const NOW = Date.UTC(2026, 11, 31, 12);
const DAY = 86_400_000;
const USER = "did:privy:abc123";
const ID = "2".repeat(22);
const OTHER = "3".repeat(22);
const WALLET = "0xb84639552171E6F30c7a1f0F0E337dE57B31422C";
const WHY = ["--by", "ana", "--reason", "fraud report"];

type Value = string | string[] | Map<string, string>;

/** Just enough Redis. A sorted set is a list in score order. */
function fakeRedis() {
  const data = new Map<string, Value>();
  /** Every write, in order. */
  const writes: string[] = [];
  const hash = (key: string) => data.get(key) as Map<string, string> | undefined;
  const list = (key: string) => (data.get(key) ?? []) as string[];
  const redis: AdminRedis = {
    async hGetAll(key) {
      return Object.fromEntries(hash(key) ?? []);
    },
    async hDel(key, field) {
      writes.push(`hDel ${key}`);
      hash(key)?.delete(field);
    },
    async exists(key) {
      return data.has(key) ? 1 : 0;
    },
    async set(key, value) {
      writes.push(`set ${key}`);
      data.set(key, value);
    },
    async del(key) {
      writes.push(`del ${key}`);
      return data.delete(key) ? 1 : 0;
    },
    async rPush(key, value) {
      writes.push(`rPush ${key}`);
      data.set(key, [...list(key), value]);
    },
    async zRange(key, start, stop) {
      return list(key).slice(start, stop + 1);
    },
    async zRem(key, members) {
      writes.push(`zRem ${key}`);
      const left = list(key).filter((each) => !members.includes(each));
      if (left.length) data.set(key, left);
      else data.delete(key);
    },
    async zCard(key) {
      return list(key).length;
    },
    async scan(cursor, { MATCH }) {
      const pattern = new RegExp(`^${MATCH.replace("*", ".*")}$`);
      const found = [...data.keys()].filter((key) => pattern.test(key));
      // One key per page, so callers must follow the cursor.
      const at = Number(cursor);
      return { cursor: at + 1 < found.length ? String(at + 1) : "0", keys: found.slice(at, at + 1) };
    },
    async eval(script, { keys, arguments: args }) {
      // Stands in for the one script: set a field only on a hash that exists.
      expect(script).toContain("EXISTS");
      const target = hash(keys[0]);
      if (!target) return 0;
      writes.push(`hSet ${keys[0]}`);
      target.set(args[0], args[1]);
      return 1;
    },
  };
  const addLink = (id: string, fields: Record<string, string> = {}) => {
    data.set(
      linkKey(id),
      new Map(
        Object.entries({
          id, userId: USER, address: WALLET, units: "20050000", name: "Mario Secret", salt: "0x00", language: "es",
          createdAt: String(NOW - DAY), expiresAt: String(NOW + 6 * DAY), status: "open", ...fields,
        }),
      ),
    );
    data.set(linksKey(USER), [...list(linksKey(USER)), id]);
  };
  const addAttempt = (id: string) =>
    data.set(linkAttemptsKey(id), new Map([[WALLET, `100:${NOW / 1000 + 600}:${NOW / 1000}`]]));
  const audit = () => list(LINKS_AUDIT_KEY).map((entry) => JSON.parse(entry));
  return { redis, data, writes, addLink, addAttempt, audit, hash };
}

const noFetch = vi.fn(async () => {
  throw new Error("no network");
}) as unknown as typeof fetch;
const exec = (redis: AdminRedis, args: string[], fetcher = noFetch, progress: (line: string) => void = () => {}) =>
  runAdmin(args, redis, { now: () => NOW, fetcher, progress });
const run = async (...params: Parameters<typeof exec>) => (await exec(...params)).text;

const CHANGES = [
  { args: ["block", ID], action: "block", target: ID },
  { args: ["unblock", ID], action: "unblock", target: ID },
  { args: ["block-user", USER], action: "block-user", target: USER },
  { args: ["unblock-user", USER], action: "unblock-user", target: USER },
  { args: ["delete-user", USER, "--yes"], action: "delete-user", target: USER },
  { args: ["disable"], action: "disable", target: "all" },
  { args: ["enable"], action: "enable", target: "all" },
];

describe("changes", () => {
  it.each(CHANGES)("$action is audited before it changes anything", async ({ args, action, target }) => {
    const db = fakeRedis();
    db.addLink(ID);
    await run(db.redis, [...args, ...WHY]);
    expect(db.audit()).toEqual([{ at: new Date(NOW).toISOString(), by: "ana", reason: "fraud report", action, target }]);
    expect(db.writes[0]).toBe(`rPush ${LINKS_AUDIT_KEY}`);
  });

  it.each(CHANGES)("$action needs --by and --reason", async ({ args }) => {
    const db = fakeRedis();
    db.addLink(ID);
    for (const flags of [[], ["--by", "ana"], ["--reason", "x"], ["--by", " ", "--reason", "x"], ["--by", "--reason", "x"]]) {
      expect(await run(db.redis, [...args, ...flags])).toContain(HELP);
    }
    expect(db.writes).toEqual([]);
  });

  it("changes nothing if the audit entry can't be written", async () => {
    const db = fakeRedis();
    db.addLink(ID);
    db.redis.rPush = async () => {
      throw new Error("read only");
    };
    await expect(run(db.redis, ["block", ID, ...WHY])).rejects.toThrow();
    expect(db.writes).toEqual([]);
  });

  it("blocks and unblocks a link", async () => {
    const db = fakeRedis();
    db.addLink(ID);
    await run(db.redis, ["block", ID, ...WHY]);
    expect(db.hash(linkKey(ID))?.get("blocked")).toBe("1");
    await run(db.redis, ["unblock", ID, ...WHY]);
    expect(db.hash(linkKey(ID))?.has("blocked")).toBe(false);
  });

  it.each(["block", "unblock"])("%s of a missing link creates nothing", async (command) => {
    const db = fakeRedis();
    const result = await exec(db.redis, [command, ID, ...WHY]);
    expect(result).toEqual({ ok: false, text: expect.stringMatching(/not found.*nothing changed/i) });
    expect(db.data.size).toBe(0);
  });

  it("never creates a hash for a link that vanished after the check", async () => {
    const db = fakeRedis();
    db.redis.exists = async () => 1;
    const result = await exec(db.redis, ["block", ID, ...WHY]);
    expect(result).toEqual({ ok: false, text: expect.stringMatching(/not found.*audit entry was already written/i) });
    expect(result.text).not.toMatch(/nothing changed/i);
    expect(db.data.has(linkKey(ID))).toBe(false);
  });

  it.each(["block-user", "unblock-user", "delete-user"])("%s acts on a person without links, with a warning", async (command) => {
    const db = fakeRedis();
    const args = [command, USER, ...(command === "delete-user" ? ["--yes"] : []), ...WHY];
    const result = await exec(db.redis, args);
    expect(result).toEqual({ ok: true, text: expect.stringMatching(/WARNING: .*no links.*check the id/i) });
    expect(db.audit()).toHaveLength(1);
    db.addLink(ID);
    expect(await run(db.redis, args)).not.toContain("WARNING");
  });

  it.each([["show", ID], ["block", ID, ...WHY]])("gives each Redis command its own time limit: %s", async (...args) => {
    vi.useFakeTimers();
    try {
      const db = fakeRedis();
      db.addLink(ID);
      const never = () => new Promise<never>(() => {});
      db.redis.hGetAll = never;
      db.redis.rPush = never;
      const failed = expect(run(db.redis, args)).rejects.toThrow(expect.objectContaining({ name: "DeadlineError" }));
      await vi.advanceTimersByTimeAsync(5_000);
      await failed;
      expect(db.writes).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("blocks and unblocks a person, and switches links off and on", async () => {
    const db = fakeRedis();
    await run(db.redis, ["block-user", USER, ...WHY]);
    await run(db.redis, ["disable", ...WHY]);
    expect(db.data.get(linkBlockedKey(USER))).toBe("1");
    expect(db.data.get(LINKS_DISABLED_KEY)).toBe("1");
    await run(db.redis, ["unblock-user", USER, ...WHY]);
    await run(db.redis, ["enable", ...WHY]);
    expect(db.data.has(linkBlockedKey(USER))).toBe(false);
    expect(db.data.has(LINKS_DISABLED_KEY)).toBe(false);
  });
});

describe("delete-user", () => {
  it("needs --yes", async () => {
    const db = fakeRedis();
    db.addLink(ID);
    expect(await run(db.redis, ["delete-user", USER, ...WHY])).toContain(HELP);
    expect(db.writes).toEqual([]);
  });

  it("deletes every page of links, their attempts and claims, and the list, but not the block", async () => {
    const db = fakeRedis();
    const ids = Array.from({ length: 250 }, (_, i) => `${"4".repeat(19)}${111 + i}`);
    for (const id of ids) {
      db.addLink(id);
      db.addAttempt(id);
      db.data.set(linkVerifyKey(id), "1");
    }
    db.data.set(linkBlockedKey(USER), "1");
    const out = await run(db.redis, ["delete-user", USER, "--yes", ...WHY]);
    expect(out).toContain("250");
    expect([...db.data.keys()].sort()).toEqual([LINKS_AUDIT_KEY, linkBlockedKey(USER)].sort());
  });
});

describe("show", () => {
  it("prints the link without the owner's name and writes nothing", async () => {
    const db = fakeRedis();
    const recipient = "0x4F2A00000000000000000000000000000000091B";
    db.addLink(ID, { address: recipient });
    db.addAttempt(ID);
    const out = await run(db.redis, ["show", ID]);
    expect(out).toMatch(new RegExp(`recipient: +${recipient}\\n`));
    expect(out).toContain("open");
    expect(out).toContain("20.05");
    expect(out).toContain(USER);
    expect(out).toContain(WALLET);
    expect(out).toContain(new Date(NOW + 6 * DAY).toISOString());
    expect(out).toContain(new Date(NOW + 600_000).toISOString());
    expect(out).toMatch(/link blocked:\s+no/);
    expect(out).not.toContain("tx:");
    expect(out).not.toContain("Mario Secret");
    expect(db.writes).toEqual([]);
  });

  it("shows expiry and both blocks", async () => {
    const db = fakeRedis();
    db.addLink(ID, { expiresAt: String(NOW - 1), blocked: "1" });
    db.data.set(linkBlockedKey(USER), "1");
    const out = await run(db.redis, ["show", ID]);
    expect(out).toContain("expired");
    expect(out).toMatch(/link blocked:\s+yes/);
    expect(out).toMatch(/owner blocked:\s+yes/);
  });

  it("shows the transaction of a completed link", async () => {
    const db = fakeRedis();
    const txHash = `0x${"ab".repeat(32)}`;
    db.addLink(ID, { status: "completed", completedAt: String(NOW), txHash });
    expect(await run(db.redis, ["show", ID])).toContain(txHash);
  });

  it("still shows a link whose data is damaged", async () => {
    const db = fakeRedis();
    db.addLink(ID, { units: "x", createdAt: "y" });
    expect(await run(db.redis, ["show", ID])).toContain("unreadable");
  });

  it("says when there is no such link", async () => {
    expect(await exec(fakeRedis().redis, ["show", ID])).toEqual({ ok: false, text: expect.stringMatching(/not found/i) });
  });
});

describe("recheck", () => {
  const answering = (...replies: (Response | Error)[]) =>
    vi.fn(async () => {
      const reply = replies.shift()!;
      if (reply instanceof Error) throw reply;
      return reply;
    });
  /** As publicLink answers: completed has no `pending`, blocked has neither. */
  const link = (status: "open" | "expired" | "cancelled" | "completed" | "blocked", pending = false) => {
    const basics = { name: "Mario", units: "20050000", serverNow: NOW };
    if (status === "blocked") return Response.json({ link: { status, serverNow: NOW } });
    if (status === "completed") return Response.json({ link: { ...basics, status, completedAt: NOW } });
    return Response.json({ link: { ...basics, status, pending } });
  };
  const seed = (digits: string[]) => {
    const db = fakeRedis();
    const ids = digits.map((digit) => digit.repeat(22));
    for (const id of ids) {
      db.addLink(id);
      db.addAttempt(id);
    }
    return { db, ids };
  };
  const recheck = ["recheck", "--url", "https://ruma.example/"];

  it("verifies each link with attempts, goes on after a failure and counts what it learned", async () => {
    const { db, ids } = seed(["5", "6", "7", "8", "9"]);
    db.addLink(OTHER);
    const fetcher = answering(link("completed"), new Error("down"), new Response("no", { status: 503 }), link("open", true), link("expired"));
    const progress: string[] = [];
    const result = await exec(db.redis, recheck, fetcher as typeof fetch, (line) => progress.push(line));
    expect((fetcher.mock.calls as unknown as [string, RequestInit][]).map(([url]) => url)).toEqual(
      ids.map((id) => `https://ruma.example/api/links/${id}/verify`),
    );
    expect(fetcher).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ method: "POST", body: "{}" }));
    expect(result.ok).toBe(false);
    expect(result.text).toContain("1 completed, 1 not paid, 1 still unknown, 2 failed");
    expect(result.text).toMatch(/run it again/i);
    expect(progress).toEqual([
      `1/5 ${ids[0]}  completed`,
      `2/5 ${ids[1]}  failed: down`,
      `3/5 ${ids[2]}  failed: HTTP 503`,
      `4/5 ${ids[3]}  still unknown`,
      `5/5 ${ids[4]}  not paid`,
    ]);
    expect(db.writes).toEqual([]);
  }, 10_000);

  it("says why when a check runs out of time", async () => {
    const { db, ids } = seed(["5", "6"]);
    const fetcher = answering(new DOMException("aborted", "TimeoutError"), link("blocked"));
    const { hGetAll } = db.redis;
    db.redis.hGetAll = (key) => (key === linkKey(ids[1]) ? Promise.reject(new DeadlineError()) : hGetAll(key));
    const progress: string[] = [];
    await exec(db.redis, recheck, fetcher as typeof fetch, (line) => progress.push(line));
    expect(progress).toEqual([
      `1/2 ${ids[0]}  failed: the server didn't answer in 70 seconds`,
      `2/2 ${ids[1]}  failed: Redis didn't answer in 4 seconds`,
    ]);
  });

  it("succeeds when nothing is left to check", async () => {
    const { db } = seed(["5", "6"]);
    const result = await exec(db.redis, recheck, answering(link("completed"), link("cancelled")) as typeof fetch);
    expect(result).toEqual({ ok: true, text: "1 completed, 1 not paid, 0 still unknown, 0 failed" });
  });

  it("reports each link as it goes, before the next call", async () => {
    const { db } = seed(["5", "6"]);
    const events: string[] = [];
    const fetcher = vi.fn(async () => {
      events.push("call");
      return link("completed");
    });
    await exec(db.redis, recheck, fetcher as typeof fetch, () => events.push("line"));
    expect(events).toEqual(["call", "line", "call", "line"]);
  });

  it("reads a blocked link from Redis after the call", async () => {
    const { db, ids } = seed(["5", "6", "7"]);
    // What the server saved while checking: a payment, a dead attempt, nothing.
    const saved = [
      () => db.hash(linkKey(ids[0]))!.set("status", "completed"),
      () => db.data.delete(linkAttemptsKey(ids[1])),
      () => {},
    ];
    const fetcher = vi.fn(async () => {
      saved.shift()!();
      return link("blocked");
    });
    const progress: string[] = [];
    const result = await exec(db.redis, recheck, fetcher as typeof fetch, (line) => progress.push(line));
    expect(result.text).toContain("1 completed, 1 not paid, 1 still unknown, 0 failed");
    expect(progress[0]).toContain("completed (blocked)");
  }, 10_000);

  it.each([{}, { link: { status: "open" } }, { link: { pending: false } }])("counts an answer it can't read as failed: %j", async (body) => {
    const { db } = seed(["5"]);
    const result = await exec(db.redis, recheck, answering(Response.json(body)) as typeof fetch);
    expect(result).toEqual({ ok: false, text: expect.stringContaining("1 failed") });
  });

  it.each(["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"])("accepts %s", async (origin) => {
    expect(await run(fakeRedis().redis, ["recheck", "--url", origin])).toContain("0 completed");
  });

  it.each(["http://ruma.example", "ruma.example", "https://ruma.example/path", "https://u:p@ruma.example", "https://ruma.example?a=1", "ftp://localhost"])(
    "refuses %s",
    async (origin) => {
      expect(await run(fakeRedis().redis, ["recheck", "--url", origin])).toContain(HELP);
    },
  );
});

describe("bad input", () => {
  it.each([
    [],
    ["help"],
    ["destroy", ID],
    ["show"],
    ["show", "short"],
    ["show", ID, "extra"],
    ["show", ID, "--by", "ana"],
    ["block", "0".repeat(22), ...WHY],
    ["block", ID, "--force", ...WHY],
    ["block", ID, "--yes", ...WHY],
    ["block", ID, "--by", "bob", ...WHY],
    ["block-user", ...WHY],
    ...["block-user", "unblock-user", "delete-user"].flatMap((command) =>
      [ID, WALLET, "ana@example.com", "", "did:privy:", "did:privy:a b", `https://ruma.example/p/${ID}`].map((target) => [
        command,
        target,
        ...(command === "delete-user" ? ["--yes"] : []),
        ...WHY,
      ]),
    ),
    ["disable", ID, ...WHY],
    ["recheck"],
    ["toString"],
  ])("shows the help and touches nothing: %j", async (...args) => {
    const db = fakeRedis();
    db.addLink(ID);
    expect(await run(db.redis, args)).toContain(HELP);
    expect(db.writes).toEqual([]);
  });
});

describe("the script", () => {
  const SCRIPT = fileURLToPath(new URL("../../scripts/links-admin.mjs", import.meta.url));

  /** A server that hangs up at once, standing in for Redis. Never a real one. */
  async function node(args: string[]) {
    let connections = 0;
    const server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    const result = await new Promise<{ code: number; out: string }>((resolve) => {
      execFile(
        process.execPath,
        [SCRIPT, ...args],
        { env: { PATH: process.env.PATH, REDIS_URL: `redis://user:s3cret@${host}` } as unknown as NodeJS.ProcessEnv, timeout: 15_000 },
        (error, stdout, stderr) => resolve({ code: error ? Number(error.code ?? -1) : 0, out: stdout + stderr }),
      );
    });
    server.close();
    return { ...result, connections, host };
  }

  it("prints the help without connecting", async () => {
    const { code, out, connections } = await node([]);
    expect(code).toBe(0);
    expect(out).toContain(HELP);
    expect(connections).toBe(0);
  }, 20_000);

  it("rejects a bad flag without connecting", async () => {
    const { code, connections } = await node(["disable", "--force"]);
    expect(code).toBe(1);
    expect(connections).toBe(0);
  }, 20_000);

  it("gives up on a broken server, showing only its host", async () => {
    const { code, out, connections, host } = await node(["disable", ...WHY]);
    expect(code).toBe(1);
    expect(connections).toBe(1);
    expect(out).toContain(host);
    expect(out).toContain("Couldn't connect to Redis.");
    expect(out).not.toContain("s3cret");
    expect(out).not.toContain("user:");
  }, 20_000);
});
