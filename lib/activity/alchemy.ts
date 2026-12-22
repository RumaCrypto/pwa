import { createPublicClient, http, toHex, type Address, type PublicClient } from "viem";
import { base } from "viem/chains";
import { USDC_ADDRESS_BASE, erc20BalanceOfAbi } from "@/lib/usdc";
import type { ActivityEntry, ActivityProvider } from "./activity";
import { usdcUnitsToMoney } from "./units";
import { balancesAfter, reliableFromOf } from "./running-balance";
import { foldNetworkCosts } from "./network-cost";

/** Alchemy's page size per direction; a full page may leave older transfers out. */
const PAGE = 25;
/** Read a few blocks back so the transfer index has caught up with the balance. */
const SETTLE_BLOCKS = 2n;

interface AssetTransfer {
  uniqueId: string;
  hash: string;
  blockNum: string;
  from: string;
  to: string | null;
  rawContract?: { value?: string | null };
  metadata?: { blockTimestamp?: string };
}

function endpoint(): string {
  const key = process.env.NEXT_PUBLIC_ALCHEMY_API_KEY;
  if (!key) {
    throw new Error("NEXT_PUBLIC_ALCHEMY_API_KEY is not set");
  }
  return `https://base-mainnet.g.alchemy.com/v2/${key}`;
}

let client: PublicClient | null = null;
/** Same node as the transfers, so the balance and the list describe the same block. */
function alchemyClient(): PublicClient {
  client ??= createPublicClient({ chain: base, transport: http(endpoint()) }) as PublicClient;
  return client;
}

async function getAssetTransfers(address: string, direction: "from" | "to", toBlock: bigint): Promise<AssetTransfer[]> {
  const response = await fetch(endpoint(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: 1,
      jsonrpc: "2.0",
      method: "alchemy_getAssetTransfers",
      params: [
        {
          fromBlock: "0x0",
          toBlock: toHex(toBlock),
          category: ["erc20"],
          contractAddresses: [USDC_ADDRESS_BASE],
          withMetadata: true,
          excludeZeroValue: true,
          maxCount: toHex(PAGE),
          order: "desc",
          [direction === "from" ? "fromAddress" : "toAddress"]: address,
        },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`Alchemy responded ${response.status}`);
  }

  const body = await response.json();
  if (body.error) {
    throw new Error(`Alchemy: ${body.error.message}`);
  }

  return body.result?.transfers ?? [];
}

/** `uniqueId` is `<hash>:log:<index>`. */
function logIndexOf(uniqueId: string): number {
  const index = Number(uniqueId.split(":").at(-1));
  return Number.isFinite(index) ? index : 0;
}

function toMove(transfer: AssetTransfer, outgoing: boolean, self: boolean) {
  const raw = BigInt(transfer.rawContract?.value ?? "0x0");
  const logIndex = logIndexOf(transfer.uniqueId);
  return {
    transfer,
    outgoing,
    block: BigInt(transfer.blockNum),
    logIndex,
    // Money sent to yourself leaves the balance where it was.
    units: self ? 0n : outgoing ? -raw : raw,
    raw,
  };
}

/**
 * Reads settled USDC transfers on Base, with the balance after each one.
 * It knows nothing about p2p.me order states — a send in progress is
 * tracked by that flow until it lands here.
 */
export const alchemyActivityProvider: ActivityProvider = {
  async list(address: string): Promise<ActivityEntry[]> {
    const own = address.toLowerCase();
    const toBlock = (await alchemyClient().getBlockNumber()) - SETTLE_BLOCKS;
    const [sent, received, balance] = await Promise.all([
      getAssetTransfers(address, "from", toBlock),
      getAssetTransfers(address, "to", toBlock),
      alchemyClient().readContract({
        address: USDC_ADDRESS_BASE,
        abi: erc20BalanceOfAbi,
        functionName: "balanceOf",
        args: [address as Address],
        blockNumber: toBlock,
      }),
    ]);

    const sentMoves = sent.map((t) => toMove(t, true, t.to?.toLowerCase() === own));
    // A transfer to yourself shows up in both lists; keep it once.
    const receivedMoves = received.filter((t) => t.from.toLowerCase() !== own).map((t) => toMove(t, false, false));
    const reliableFrom = reliableFromOf([
      { positions: sentMoves, capped: sent.length >= PAGE },
      { positions: receivedMoves, capped: received.length >= PAGE },
    ]);

    const entries = balancesAfter([...sentMoves, ...receivedMoves], balance, reliableFrom).map(
      ({ transfer, outgoing, raw, logIndex, balanceAfter }): ActivityEntry => ({
        id: `${transfer.hash}-${logIndex}`,
        hash: transfer.hash,
        kind: outgoing ? "sent" : "received",
        counterparty: (outgoing ? transfer.to : transfer.from) ?? "",
        amount: usdcUnitsToMoney(outgoing ? -raw : raw),
        // A transfer that made it on-chain is settled; pending states live in the
        // p2p.me order flow, not here.
        status: "delivered",
        occurredAt: new Date(transfer.metadata?.blockTimestamp ?? Date.now()),
        balanceAfter,
        units: outgoing ? -raw : raw,
      }),
    );
    return foldNetworkCosts(entries);
  },
};
