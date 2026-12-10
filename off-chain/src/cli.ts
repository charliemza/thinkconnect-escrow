import { getBundledValidators, hasBundledBlueprint } from "./contract.js";
import {
  getContractsLibraryInfo,
  getEscrowScriptDetails,
} from "./escrow.js";
import {
  createGiftCardContractFromEnv,
  createMilestoneEscrowContractFromEnv,
  loadEnv,
  topupOnDevnet,
} from "./node.js";

// Runnable entry point for `just dev` / `npm start` and giftcard + escrow
// commands. It submits real transactions when the blueprint is bundled and the
// required environment variables are present, and degrades to guidance
// otherwise. The blueprint is bundled from ../blueprint/plutus.json before this
// runs (the npm "pre" hooks call scripts/bundle-blueprint.mjs).
//
//   npm start                       # status: blueprint + env readiness
//   npx tsx src/cli.ts create <name> <lovelace>
//   npx tsx src/cli.ts redeem <createTxHash>
//   npx tsx src/cli.ts escrow-status
//   npx tsx src/cli.ts escrow-create <seller> <arbiter> <milestoneLovelace> <milestonesCount> <deadlineMs> <invoiceRef> <deliverySecret>
//   npx tsx src/cli.ts escrow-release <txHash> <outputIndex> <sellerAddress> <preimage>

function printStatus(): void {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled.");
    console.log(
      "Build the on-chain component first:  just -f ../on-chain/Justfile build",
    );
    return;
  }

  const { giftCard, redeem } = getBundledValidators();
  console.log("Bundled on-chain blueprint:");
  console.log(`  gift_card (mint):  ${giftCard.length} hex chars`);
  console.log(`  redeem    (spend): ${redeem.length} hex chars`);
  try {
    const escrow = getEscrowScriptDetails(0);
    console.log(`  milestone_escrow:  ${escrow.scriptCbor.length} hex chars`);
    console.log(`  escrow script hash: ${escrow.scriptHash}`);
    console.log(`  escrow address:     ${escrow.scriptAddress}`);
  } catch (err) {
    console.log(
      `  milestone_escrow: unavailable (${err instanceof Error ? err.message : err})`,
    );
  }
  console.log("");

  const env = loadEnv();
  if (env.ok) {
    console.log("Environment ready.");
    console.log("Giftcard commands:");
    console.log("  npx tsx src/cli.ts create <tokenName> <lovelace>");
    console.log("  npx tsx src/cli.ts redeem <createTxHash>");
    console.log("Escrow commands:");
    console.log("  npx tsx src/cli.ts escrow-status");
    console.log(
      "  npx tsx src/cli.ts escrow-create <sellerAddress> <arbiterAddress> <milestoneLovelace> <milestonesCount> <deadlineMs> <invoiceRef> <deliverySecret>",
    );
    console.log(
      "  npx tsx src/cli.ts escrow-release <txHash> <outputIndex> <sellerAddress> <preimage>",
    );
  } else {
    console.log("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    console.log("Read-only escrow status still works: npx tsx src/cli.ts escrow-status");
  }
}

function requireEnv() {
  if (!hasBundledBlueprint()) {
    throw new Error(
      "No blueprint bundled. Build on-chain first: " +
        "just -f ../on-chain/Justfile build",
    );
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(
      `Missing required configuration: ${env.missing.join(", ")}. ` +
        "See .env.example.",
    );
  }
  return env.env;
}

async function create(tokenName: string, lovelace: string): Promise<void> {
  const env = requireEnv();
  const { contract, wallet, provider } = await createGiftCardContractFromEnv({ env });

  // On a local devnet, top the wallet up from the faucet so a fresh wallet has
  // funds + collateral. Amount is in ADA. No-op (and not needed) on Blockfrost.
  const address = await wallet.getChangeAddress();
  const topped = await topupOnDevnet(provider, address, "10000"); // 10,000 ADA
  if (topped) console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);

  const built = await contract.createGiftCard(tokenName, { lovelace: BigInt(lovelace) });
  await built.sign(); // the wallet signs
  await built.submit();
  const { txHash } = built;

  console.log(`Gift card "${tokenName}" created.`);
  console.log(`  tx: ${txHash}`);
  console.log("Once it is confirmed on chain, redeem it with:");
  console.log(`  npx tsx src/cli.ts redeem ${txHash}`);
}

async function redeem(createTxHash: string): Promise<void> {
  const env = requireEnv();
  const { contract } = await createGiftCardContractFromEnv({ env });

  const giftCardUtxo = await contract.getGiftCardUtxo(createTxHash);
  if (giftCardUtxo === undefined) {
    throw new Error(
      `No gift-card UTxO (output with an inline datum) found in tx ${createTxHash}.`,
    );
  }

  const built = await contract.redeemGiftCard(giftCardUtxo);
  await built.sign();
  await built.submit();
  const { txHash } = built;

  console.log("Gift card redeemed; assets released to your wallet.");
  console.log(`  tx: ${txHash}`);
}

function escrowStatus(): void {
  if (!hasBundledBlueprint()) {
    throw new Error(
      "No blueprint bundled. Build on-chain first: just -f ../on-chain/Justfile build",
    );
  }
  const details = getEscrowScriptDetails(0);
  const library = getContractsLibraryInfo(0);
  console.log("Milestone escrow (networkId=0 / preprod|preview):");
  console.log(`  scriptHash:    ${details.scriptHash}`);
  console.log(`  scriptAddress: ${details.scriptAddress}`);
  console.log(`  scriptCbor:    ${details.scriptCbor.length} hex chars`);
  console.log("");
  console.log("ContractsLibrary:");
  console.log(`  vestingAddress:  ${library.vestingScriptAddress}`);
  console.log(`  vestingHash:     ${library.vestingScriptHash}`);
  console.log(`  settingsAddress: ${library.settingsScriptAddress}`);
  console.log(`  settingsHash:    ${library.settingsScriptHash}`);
  console.log(`  feeCapHash:      ${library.feeCapScriptHash}`);
}

async function escrowCreate(args: string[]): Promise<void> {
  if (args.length < 7) {
    throw new Error(
      "usage: escrow-create <sellerAddress> <arbiterAddress> <milestoneLovelace> <milestonesCount> <deadlineMs> <invoiceRef> <deliverySecret>",
    );
  }
  const [
    sellerAddress,
    arbiterAddress,
    milestoneLovelace,
    milestonesCount,
    deadlineMs,
    invoiceRef,
    deliverySecret,
  ] = args as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];

  const env = requireEnv();
  const { contract, wallet, provider } = await createMilestoneEscrowContractFromEnv({
    env,
  });

  const address = await wallet.getChangeAddress();
  const topped = await topupOnDevnet(provider, address, "10000");
  if (topped) console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);

  // CLI v1: ADA only (empty assetPolicy / assetNameHex).
  const result = await contract.createEscrow({
    sellerAddress,
    arbiterAddress,
    assetPolicy: "",
    assetNameHex: "",
    milestoneAmountUnits: BigInt(milestoneLovelace),
    milestonesCount: Number(milestonesCount),
    deadlineMs: Number(deadlineMs),
    invoiceRef,
    deliverySecret,
  });

  console.log("Milestone escrow locked (ADA).");
  console.log(`  buyer:         ${address}`);
  console.log(`  seller:        ${sellerAddress}`);
  console.log(`  arbiter:       ${arbiterAddress}`);
  console.log(`  scriptAddress: ${result.scriptAddress}`);
  console.log(`  deliveryHash:  ${result.deliveryHashHex}`);
  console.log(`  tx:            ${result.txHash}`);
  console.log("Release a milestone with:");
  console.log(
    `  npx tsx src/cli.ts escrow-release ${result.txHash} 0 ${sellerAddress} <preimage>`,
  );
}

async function escrowRelease(args: string[]): Promise<void> {
  if (args.length < 4) {
    throw new Error(
      "usage: escrow-release <txHash> <outputIndex> <sellerAddress> <preimage>",
    );
  }
  const [txHash, outputIndexRaw, sellerAddress, preimage] = args as [
    string,
    string,
    string,
    string,
  ];
  const outputIndex = Number(outputIndexRaw);
  if (!Number.isInteger(outputIndex) || outputIndex < 0) {
    throw new Error(`Invalid outputIndex: ${outputIndexRaw}`);
  }

  const env = requireEnv();
  const { contract, provider } = await createMilestoneEscrowContractFromEnv({ env });

  const utxos = await provider.fetchUTxOs(txHash);
  const utxo = utxos.find((u) => u.input.outputIndex === outputIndex);
  if (!utxo) {
    throw new Error(
      `No UTxO found at ${txHash}#${outputIndex}. Got ${utxos.length} output(s) from provider.`,
    );
  }

  const result = await contract.releaseMilestone({
    utxo,
    sellerAddress,
    preimage,
  });

  console.log("Milestone released to seller.");
  console.log(`  utxo: ${txHash}#${outputIndex}`);
  console.log(`  tx:   ${result.txHash}`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  switch (command) {
    case undefined:
    case "status":
      printStatus();
      break;
    case "create":
      if (args.length < 2) {
        throw new Error("usage: create <tokenName> <lovelace>");
      }
      await create(args[0]!, args[1]!);
      break;
    case "redeem":
      if (args.length < 1) {
        throw new Error("usage: redeem <createTxHash>");
      }
      await redeem(args[0]!);
      break;
    case "escrow-status":
      escrowStatus();
      break;
    case "escrow-create":
      await escrowCreate(args);
      break;
    case "escrow-release":
      await escrowRelease(args);
      break;
    default:
      throw new Error(
        `Unknown command "${command}". Use: status | create | redeem | escrow-status | escrow-create | escrow-release`,
      );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
