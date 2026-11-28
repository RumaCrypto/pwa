// One-off: creates the gas drip's funding wallet as a Privy server wallet the
// app controls, locked by a policy to small ETH transfers on Base mainnet and
// to calls on Base's USDC contract (collecting users' signed USDC charges for
// paid top-ups). A wallet created before that second rule needs it added with
// privy.policies().createRule(...) or a fresh wallet from this script.
//
//   node --env-file=.env.local scripts/create-gas-drip-wallet.mjs
//
// Prints GAS_DRIP_WALLET_ID for .env.local / Vercel and the address to fund.
// Never run in CI or the build.
import { PrivyClient } from "@privy-io/node";

const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
const appSecret = process.env.PRIVY_APP_SECRET;
if (!appId || !appSecret) {
  console.error("NEXT_PUBLIC_PRIVY_APP_ID and PRIVY_APP_SECRET must be set.");
  process.exit(1);
}

/** Largest single top-up the policy allows: 0.002 ETH, far above a US$0.10 drip. */
const MAX_VALUE_WEI = "2000000000000000";
/** Base's USDC: the wallet submits users' transferWithAuthorization here. */
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const privy = new PrivyClient({ appId, appSecret });

const policy = await privy.policies().create({
  chain_type: "ethereum",
  name: "Ruma gas drip",
  version: "1.0",
  rules: [
    {
      name: "Small ETH transfers on Base only",
      method: "eth_sendTransaction",
      action: "ALLOW",
      conditions: [
        { field_source: "ethereum_transaction", field: "chain_id", operator: "eq", value: "8453" },
        { field_source: "ethereum_transaction", field: "value", operator: "lte", value: MAX_VALUE_WEI },
      ],
    },
    {
      name: "USDC on Base (charge collection)",
      method: "eth_sendTransaction",
      action: "ALLOW",
      conditions: [
        { field_source: "ethereum_transaction", field: "chain_id", operator: "eq", value: "8453" },
        { field_source: "ethereum_transaction", field: "to", operator: "eq", value: USDC_BASE },
      ],
    },
  ],
});

const wallet = await privy.wallets().create({ chain_type: "ethereum", policy_ids: [policy.id] });

console.log(`Policy:  ${policy.id}`);
console.log(`Address: ${wallet.address}  (send a little ETH on Base here)`);
console.log(`GAS_DRIP_WALLET_ID=${wallet.id}`);
