import { encodeAbiParameters, encodeEventTopics, erc20Abi, type Address, type Hex, type Log } from "viem";
import { USDC_ADDRESS_BASE } from "../usdc";
import { USDC_AUTHORIZATION_ABI, type LinkChain } from "./chain";
import { linkNonce } from "./fingerprint";
import type { LinkAttempt } from "./store";

export type Expected = { id: string; address: Address; units: bigint };
type Paid = { kind: "paid"; txHash: Hex; paidAt: number };
export type AttemptResult = Paid | { kind: "pending" } | { kind: "dead" };

/** The most blocks per log search that our RPC plan accepts. */
export const LOG_RANGE = 10n;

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
    abi: USDC_AUTHORIZATION_ABI,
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

/** "dead" means it can never complete the link. A network failure throws: we don't know. */
export async function resolveAttempt(
  chain: LinkChain,
  link: Expected,
  { wallet, fromBlock, validBefore }: Pick<LinkAttempt, "wallet" | "fromBlock" | "validBefore">,
): Promise<AttemptResult> {
  const nonce = linkNonce(link.id);
  const head = await chain.head();
  const expired = head.timestamp > validBefore;
  if (!(await chain.authorizationUsed(wallet, nonce, head.number))) return { kind: expired ? "dead" : "pending" };

  for (let from = fromBlock; from <= head.number; from += LOG_RANGE) {
    const end = from + LOG_RANGE - 1n;
    const to = end < head.number ? end : head.number;
    for (const { txHash } of await chain.usedLogs(wallet, nonce, from, to)) {
      const result = await checkHash(chain, link, [wallet], txHash);
      if (result.kind === "paid") return result;
      if (result.kind === "unseen") return { kind: "pending" };
    }
    // Dead only once the search has passed validBefore.
    if (expired && (to === head.number || (await chain.timestampOf(to)) > validBefore)) return { kind: "dead" };
  }
  return { kind: "pending" };
}
