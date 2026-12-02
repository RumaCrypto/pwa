import { isOpenDepositAsset, type IntentsToken } from "./networks";

export const DEPOSIT_PAUSED = "Deposits of this asset are paused";

export interface DepositRefusal {
  status: number;
  error: string;
}

/** Null when the asset is offered on an open network; stops stale clients from depositing on a paused one. */
export async function checkDepositAsset(originAsset: string, tokens: () => Promise<IntentsToken[]>): Promise<DepositRefusal | null> {
  let list: IntentsToken[];
  try {
    list = await tokens();
  } catch {
    return { status: 502, error: "Could not verify the deposit asset" };
  }
  return isOpenDepositAsset(list, originAsset) ? null : { status: 400, error: DEPOSIT_PAUSED };
}
