// One-off: creates Ruma's fee wallet as a Privy server wallet, locked by a
// policy to zero-value calls on Base's USDC (submitting users' signed buy
// fee authorizations). It only spends ETH on gas.
//
//   node --env-file=.env.local scripts/create-fee-wallet.mjs
//
// Prints RUMA_FEE_WALLET_ID for .env.local / Vercel and the address to fund
// with a little ETH on Base. Never run in CI or the build.
import { PrivyClient } from "@privy-io/node";

const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
const appSecret = process.env.PRIVY_APP_SECRET;
if (!appId || !appSecret) {
  console.error("NEXT_PUBLIC_PRIVY_APP_ID and PRIVY_APP_SECRET must be set.");
  process.exit(1);
}

const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const privy = new PrivyClient({ appId, appSecret });

const policy = await privy.policies().create({
  chain_type: "ethereum",
  name: "Ruma fee collection",
  version: "1.0",
  rules: [
    {
      name: "USDC calls on Base, no value",
      method: "eth_sendTransaction",
      action: "ALLOW",
      conditions: [
        { field_source: "ethereum_transaction", field: "chain_id", operator: "eq", value: "8453" },
        { field_source: "ethereum_transaction", field: "to", operator: "eq", value: USDC_BASE },
        { field_source: "ethereum_transaction", field: "value", operator: "eq", value: "0" },
      ],
    },
  ],
});

const wallet = await privy.wallets().create({ chain_type: "ethereum", policy_ids: [policy.id] });

console.log(`Policy:  ${policy.id}`);
console.log(`Address: ${wallet.address}  (send a little ETH on Base here)`);
console.log(`RUMA_FEE_WALLET_ID=${wallet.id}`);
