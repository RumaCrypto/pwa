import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Address } from "viem";
import { NotEnoughUsdcForGas } from "../gas/pimlico/sender";
import type { DeviceStorage } from "./pending-send";
import type { OpenLink } from "./screen-state";
import { startSend, type StartDeps } from "./start-send";

const MARIO = "0x1111111111111111111111111111111111111111" as Address;
const ANA = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd" as Address;
const link: OpenLink = { status: "open", name: "Mario", units: "20000000", address: MARIO, salt: "0x", expiresAt: 1, pending: false, serverNow: 0 };
const PAID = { kind: "paid", txHash: "0xab", paidAt: 2 } as const;
const storage = {} as DeviceStorage;

function setup() {
  const signer = {
    address: ANA,
    gasCharges: vi.fn(() => [{ kind: "paid" as const, usdc: 900n }]),
    checkGas: vi.fn(async (_tx: { to?: unknown }): Promise<void> => {}),
  };
  const deps = {
    wallet: ANA as Address | null,
    storage: storage as DeviceStorage | null,
    balance: vi.fn(async (): Promise<bigint | null> => 20_000_000n),
    getWallet: vi.fn(async () => signer),
    send: vi.fn<StartDeps<typeof signer>["send"]>(async () => PAID),
  };
  return { deps, signer };
}
const code = (run: Promise<unknown>) => run.then(() => "sent", (e: { code?: string }) => e.code);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("startSend", () => {
  it("sends with the exact balance and adds what the network cost", async () => {
    const { deps, signer } = setup();
    expect(await startSend(link, deps)).toEqual({ ...PAID, networkCost: "paid:900" });
    expect(deps.send).toHaveBeenCalledExactlyOnceWith(signer, storage);
  });

  it("is short one unit below, before opening the wallet", async () => {
    const { deps } = setup();
    deps.balance.mockResolvedValue(19_999_999n);
    expect(await startSend(link, deps)).toEqual({ kind: "short" });
    expect(deps.getWallet).not.toHaveBeenCalled();
  });

  it.each<[string, (s: ReturnType<typeof setup>) => void]>([
    ["the balance can't be read", ({ deps }) => void deps.balance.mockResolvedValue(null)],
    ["storage is blocked", ({ deps }) => void (deps.storage = null)],
    ["the wallet is another one", ({ signer }) => void (signer.address = MARIO)],
    ["there is no wallet", ({ deps }) => void (deps.wallet = null)],
  ])("doesn't start when %s", async (_, given) => {
    const all = setup();
    given(all);
    expect(await code(startSend(link, all.deps))).toBe("not-started");
    expect(all.deps.send).not.toHaveBeenCalled();
  });

  it("doesn't mind the address's case", async () => {
    const { deps, signer } = setup();
    signer.address = `0x${ANA.slice(2).toUpperCase()}`;
    expect(await startSend(link, deps)).toMatchObject({ kind: "paid" });
  });

  it("gives up on a wallet that never answers", async () => {
    const { deps } = setup();
    deps.getWallet.mockReturnValue(new Promise(() => {}));
    const run = startSend(link, deps).catch((e: Error) => e.name);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await run).toBe("DeadlineError");
    expect(deps.send).not.toHaveBeenCalled();
  });

  it("stops when the gas doesn't fit, keeping the cause", async () => {
    const { deps, signer } = setup();
    const cause = new Error("wrapped", { cause: new NotEnoughUsdcForGas(5n) });
    signer.checkGas.mockRejectedValue(cause);
    await expect(startSend(link, deps)).rejects.toMatchObject({ code: "uncovered", cause });
    expect(deps.send).not.toHaveBeenCalled();
  });

  it("goes on when the gas can't be checked", async () => {
    const { deps, signer } = setup();
    signer.checkGas.mockRejectedValue(new Error("offline"));
    expect(await startSend(link, deps)).toMatchObject({ kind: "paid" });
    signer.checkGas.mockReturnValue(new Promise(() => {}));
    const run = startSend(link, deps);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await run).toMatchObject({ kind: "paid" });
  });

  it("stays paid when the network cost can't be read", async () => {
    const { deps, signer } = setup();
    signer.gasCharges.mockImplementation(() => {
      throw new Error("boom");
    });
    expect(await startSend(link, deps)).toEqual({ ...PAID, networkCost: undefined });
  });
});
