import { encodeAbiParameters, encodeEventTopics, erc20Abi, type Address, type Hex, type Log } from "viem";
import { USDC_ADDRESS_BASE } from "../usdc";
import { AUTHORIZATION_USED, type LinkChain } from "./chain";
import { linkNonce } from "./fingerprint";
import type { LinkAttempt } from "./store";

export type Expected = { id: string; address: Address; units: bigint };
type Paid = { kind: "paid"; txHash: Hex; paidAt: number };
export type AttemptResult = Paid | { kind: "pending" } | { kind: "dead" };

/** 10 days at 5 blocks per second; a link lives 7. */
const LOOK_BACK_BLOCKS = 4_320_000n;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function isUsdcLog(log: Log | undefined, topics: readonly unknown[], data: Hex): boolean {
  return (
    log !== undefined &&
    same(log.address, USDC_ADDRESS_BASE) &&
    log.topics.length === topics.length &&
    log.topics.every((topic, i) => same(topic, String(topics[i]))) &&
    same(log.data, data)
  );
}

/** USDC logs the Transfer right after its AuthorizationUsed, so one transfer can't count for two links. */
function paidBy(wallet: Address, link: Expected, logs: Log[]): boolean {
  const authorization = encodeEventTopics({
    abi: [AUTHORIZATION_USED],
    eventName: "AuthorizationUsed",
    args: { authorizer: wallet, nonce: linkNonce(link.id) },
  });
  const transfer = encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from: wallet, to: link.address } });
  const amount = encodeAbiParameters([{ type: "uint256" }], [link.units]);
  return logs.some((log, i) => isUsdcLog(log, authorization, "0x") && isUsdcLog(logs[i + 1], transfer, amount));
}

/** Whether this transaction is the link's exact transfer, from one of the wallets that tried. */
export async function checkHash(
  chain: LinkChain,
  link: Expected,
  wallets: Address[],
  hash: Hex,
): Promise<Paid | { kind: "unseen" } | { kind: "mismatch" }> {
  const receipt = await chain.receipt(hash);
  if (!receipt) return { kind: "unseen" };
  if (receipt.status !== "success" || !wallets.some((wallet) => paidBy(wallet, link, receipt.logs))) return { kind: "mismatch" };
  return { kind: "paid", txHash: hash, paidAt: await chain.timestampOf(receipt.blockNumber) };
}

/** The first block in the range where the authorization is used; it must be used at `to`. */
async function firstUsedBlock(chain: LinkChain, wallet: Address, nonce: Hex, from: bigint, to: bigint): Promise<bigint> {
  while (from < to) {
    const middle = (from + to) / 2n;
    if (await chain.authorizationUsed(wallet, nonce, middle)) to = middle;
    else from = middle + 1n;
  }
  return to;
}

/** "dead" means it can never complete the link: unused and expired, or its use was seen and doesn't match. A network failure throws: we don't know. */
export async function resolveAttempt(
  chain: LinkChain,
  link: Expected,
  { wallet, fromBlock, validBefore }: Pick<LinkAttempt, "wallet" | "fromBlock" | "validBefore">,
): Promise<AttemptResult> {
  const nonce = linkNonce(link.id);
  const head = await chain.head();
  const unpaid = { kind: head.timestamp > validBefore ? "dead" : "pending" } as const;
  if (!(await chain.authorizationUsed(wallet, nonce, head.number))) return unpaid;
  if (fromBlock > head.number) return { kind: "pending" };

  const block = await firstUsedBlock(chain, wallet, nonce, fromBlock, head.number);
  let logs = await chain.usedLogs(wallet, nonce, block);
  if (logs.length === 0 && block === fromBlock) {
    // Used before this attempt: an earlier one may have paid.
    const floor = fromBlock > LOOK_BACK_BLOCKS ? fromBlock - LOOK_BACK_BLOCKS : 0n;
    if (await chain.authorizationUsed(wallet, nonce, floor)) throw new Error("The authorization was used too long ago to find its event");
    logs = await chain.usedLogs(wallet, nonce, await firstUsedBlock(chain, wallet, nonce, floor, fromBlock));
  }
  if (logs.length === 0) throw new Error("The authorization was used, but its event is missing");

  for (const { txHash } of logs) {
    const result = await checkHash(chain, link, [wallet], txHash);
    if (result.kind === "paid") return result;
    if (result.kind === "unseen") return { kind: "pending" };
  }
  return unpaid;
}
