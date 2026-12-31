import { execFile } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { HELP, runAdmin, type AdminRedis } from "./admin";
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
const run = (redis: AdminRedis, args: string[], fetcher = noFetch) => runAdmin(args, redis, { now: () => NOW, fetcher });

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
    expect(await run(db.redis, [command, ID, ...WHY])).toMatch(/not found/i);
    expect(db.data.size).toBe(0);
  });

  it("never creates a hash for a link that vanished after the check", async () => {
    const db = fakeRedis();
    db.redis.exists = async () => 1;
    expect(await run(db.redis, ["block", ID, ...WHY])).toMatch(/not found/i);
    expect(db.data.has(linkKey(ID))).toBe(false);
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
    db.addLink(ID);
    db.addAttempt(ID);
    const out = await run(db.redis, ["show", ID]);
    expect(out).toContain("open");
    expect(out).toContain("20.05");
    expect(out).toContain(USER);
    expect(out).toContain(WALLET);
    expect(out).toContain(new Date(NOW + 6 * DAY).toISOString());
    expect(out).toContain(new Date(NOW + 600_000).toISOString());
    expect(out).toMatch(/link blocked:\s+no/);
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

  it("still shows a link whose data is damaged", async () => {
    const db = fakeRedis();
    db.addLink(ID, { units: "x", createdAt: "y" });
    expect(await run(db.redis, ["show", ID])).toContain("unreadable");
  });

  it("says when there is no such link", async () => {
    expect(await run(fakeRedis().redis, ["show", ID])).toMatch(/not found/i);
  });
});

describe("recheck", () => {
  const answering = (...replies: (Response | Error)[]) =>
    vi.fn(async () => {
      const reply = replies.shift()!;
      if (reply instanceof Error) throw reply;
      return reply;
    });
  const link = (status: string) => Response.json({ link: { status } });

  it("verifies each link with attempts and goes on after a failure", async () => {
    const db = fakeRedis();
    const ids = ["5", "6", "7", "8"].map((digit) => digit.repeat(22));
    for (const id of ids) {
      db.addLink(id);
      db.addAttempt(id);
    }
    db.addLink(OTHER);
    const fetcher = answering(link("completed"), new Error("down"), new Response("no", { status: 503 }), link("open"));
    const out = await run(db.redis, ["recheck", "--url", "https://ruma.example/"], fetcher as typeof fetch);
    expect((fetcher.mock.calls as unknown as [string, RequestInit][]).map(([url]) => url)).toEqual(
      ids.map((id) => `https://ruma.example/api/links/${id}/verify`),
    );
    expect(fetcher).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ method: "POST", body: "{}" }));
    expect(out).toContain("1 completed, 1 pending, 2 failed");
    expect(db.writes).toEqual([]);
  }, 10_000);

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
    expect(out).not.toContain("s3cret");
    expect(out).not.toContain("user:");
  }, 20_000);
});
