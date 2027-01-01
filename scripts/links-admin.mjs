// Operator's tool for request links. REDIS_URL only from the environment; never .env.local by habit.
//
//   REDIS_URL=... node scripts/links-admin.mjs <command>
//
// Without arguments it prints the commands.
import { createClient } from "redis";
import { HELP, parseAdmin, runAdmin } from "../lib/links/admin.ts";
import { within } from "../lib/links/deadline.ts";

const CONNECT_MS = 5_000;
const args = process.argv.slice(2);

// Errors can carry the URL and its password: only their code or name is shown.
const fail = (message, error) => {
  console.error(error ? `${message} (${error.code ?? error.name})` : message);
  process.exitCode = 1;
};

async function main() {
  if (!parseAdmin(args)) {
    console.log(HELP);
    if (args.length > 0 && args[0] !== "help") process.exitCode = 1;
    return;
  }
  const url = process.env.REDIS_URL;
  if (!url) return fail("REDIS_URL must be set.");

  let client;
  try {
    console.log(`Redis: ${new URL(url).host}`);
    client = createClient({ url, socket: { connectTimeout: CONNECT_MS, reconnectStrategy: false } });
    client.on("error", () => {}); // The failing call reports it.
    await within(CONNECT_MS, client.connect());
  } catch (error) {
    client?.destroy();
    return fail("Couldn't connect to Redis.", error);
  }

  try {
    const { text, ok } = await runAdmin(args, client, { now: Date.now, fetcher: fetch, progress: console.error });
    console.log(text);
    if (!ok) process.exitCode = 1;
  } catch (error) {
    fail("Failed; it may be half done. Check, then run it again.", error);
  } finally {
    client.destroy();
  }
}

await main();
