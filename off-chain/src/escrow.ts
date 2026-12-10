import { blake2b } from "@noble/hashes/blake2b";
import {
  applyParamsToScript,
  BuiltinByteString,
  deserializeDatum,
  guard,
  IFetcher,
  Integer,
  ISubmitter,
  mConStr0,
  mConStr1,
  mConStr2,
  NetworkInput,
  output,
  resolvePaymentKeyHash,
  resolveScriptHash,
  serializePlutusScript,
  spend,
  stringToHex,
  TxBuilder,
  TxWallet,
  UTxO,
  validity,
} from "@meshsdk/core";
import {
  claimParts,
  feeCapScript,
  lockParts,
  SETTINGS_TOKEN_NAME,
  settingsScript,
  settingsScriptAddress,
  vestingScript,
  vestingScriptAddress,
  type VestingDatum,
} from "@contracts-library/meshjs";

import { bundledBlueprint } from "./blueprint.generated.js";
import { Blueprint, findValidator } from "./contract.js";

export type EscrowProvider = IFetcher & ISubmitter;

export type EscrowDatumInput = {
  buyerPkh: string;
  sellerPkh: string;
  arbiterPkh: string;
  /** Empty string for ADA, or 56-hex-char PolicyId for stablecoins (USDM/DJED/USDA). */
  assetPolicy: string;
  /** Empty string for ADA, or hex-encoded asset name. */
  assetNameHex: string;
  milestoneAmount: bigint;
  milestonesRemaining: number;
  deadlineMs: number;
  invoiceRef: string;
  deliveryHashHex: string;
};

export type EscrowState = EscrowDatumInput & {
  txHash: string;
  outputIndex: number;
  lockedLovelace: bigint;
  lockedAssetQty: bigint;
};

export type ContractsLibraryInfo = {
  vestingScriptAddress: string;
  vestingScriptHash: string;
  settingsScriptAddress: string;
  settingsScriptHash: string;
  feeCapScriptHash: string;
};

const MIN_TOKEN_UTXO_LOVELACE = 2_000_000n;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToUtf8(hex: string): string {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Computes the 32-byte Blake2b-256 digest used for the quantum-resistant
 * commit-reveal hash-lock in `milestone_escrow.ak`.
 */
export function computeDeliveryHash(preimage: string | Uint8Array): string {
  const input =
    typeof preimage === "string" ? new TextEncoder().encode(preimage) : preimage;
  return toHex(blake2b(input, { dkLen: 32 }));
}

/**
 * Throws if buyer, seller, and arbiter are not three distinct payment key hashes.
 * Aligns with on-chain P0: buyer != arbiter != seller.
 */
export function assertDistinctParties(
  buyerPkh: string,
  sellerPkh: string,
  arbiterPkh: string,
): void {
  if (buyerPkh === sellerPkh) {
    throw new Error("buyerPkh and sellerPkh must be distinct");
  }
  if (buyerPkh === arbiterPkh) {
    throw new Error("buyerPkh and arbiterPkh must be distinct");
  }
  if (sellerPkh === arbiterPkh) {
    throw new Error("sellerPkh and arbiterPkh must be distinct");
  }
}

/** Throws if buyerBps is not an integer in [0, 10000]. */
export function assertBuyerBps(buyerBps: number): void {
  if (!Number.isInteger(buyerBps) || buyerBps < 0 || buyerBps > 10_000) {
    throw new Error("buyerBps must be an integer in [0, 10000]");
  }
}
export function getMilestoneEscrowValidator(
  blueprint: Blueprint | null = bundledBlueprint,
): string {
  if (!blueprint) {
    throw new Error(
      "No blueprint bundled. Run `just build-on-chain` and `just build-off-chain`.",
    );
  }
  return applyParamsToScript(
    findValidator(blueprint, "milestone_escrow.spend"),
    [],
    "JSON",
  );
}

export function getEscrowScriptDetails(
  networkId: 0 | 1 = 0,
  blueprint: Blueprint | null = bundledBlueprint,
): { scriptCbor: string; scriptHash: string; scriptAddress: string } {
  const scriptCbor = getMilestoneEscrowValidator(blueprint);
  const scriptHash = resolveScriptHash(scriptCbor, "V3");
  const { address } = serializePlutusScript(
    { code: scriptCbor, version: "V3" },
    undefined,
    networkId,
  );
  return { scriptCbor, scriptHash, scriptAddress: address };
}

export function buildEscrowDatum(input: EscrowDatumInput) {
  return mConStr0([
    input.buyerPkh,
    input.sellerPkh,
    input.arbiterPkh,
    input.assetPolicy,
    input.assetNameHex,
    input.milestoneAmount,
    BigInt(input.milestonesRemaining),
    BigInt(input.deadlineMs),
    stringToHex(input.invoiceRef),
    input.deliveryHashHex,
  ]);
}

function assetValueMap(
  assetPolicy: string,
  assetNameHex: string,
  qty: bigint,
  minLovelace = MIN_TOKEN_UTXO_LOVELACE,
): { lovelace: bigint } & Record<string, bigint> {
  if (!assetPolicy && !assetNameHex) {
    return { lovelace: qty };
  }
  const unit = `${assetPolicy}${assetNameHex}`;
  return { lovelace: minLovelace, [unit]: qty };
}

export function parseEscrowUtxo(utxo: UTxO): EscrowState | null {
  if (!utxo.output.plutusData) return null;
  try {
    const parsed = deserializeDatum(utxo.output.plutusData) as {
      constructor?: number | bigint;
      fields?: Array<BuiltinByteString | Integer>;
    };
    if (
      Number(parsed.constructor ?? -1) !== 0 ||
      !parsed.fields ||
      parsed.fields.length < 10
    ) {
      return null;
    }
    const f = parsed.fields;
    const assetPolicy = (f[3] as BuiltinByteString).bytes;
    const assetNameHex = (f[4] as BuiltinByteString).bytes;
    const invoiceHex = (f[8] as BuiltinByteString).bytes;
    const invoiceRef = hexToUtf8(invoiceHex);
    const lovelaceAsset = utxo.output.amount.find((a) => a.unit === "lovelace");
    const lockedLovelace = BigInt(lovelaceAsset?.quantity ?? "0");
    const unit = assetPolicy ? `${assetPolicy}${assetNameHex}` : "lovelace";
    const targetAsset = utxo.output.amount.find((a) => a.unit === unit);
    const lockedAssetQty = BigInt(targetAsset?.quantity ?? "0");

    return {
      buyerPkh: (f[0] as BuiltinByteString).bytes,
      sellerPkh: (f[1] as BuiltinByteString).bytes,
      arbiterPkh: (f[2] as BuiltinByteString).bytes,
      assetPolicy,
      assetNameHex,
      milestoneAmount: BigInt((f[5] as Integer).int),
      milestonesRemaining: Number((f[6] as Integer).int),
      deadlineMs: Number((f[7] as Integer).int),
      invoiceRef,
      deliveryHashHex: (f[9] as BuiltinByteString).bytes,
      txHash: utxo.input.txHash,
      outputIndex: utxo.input.outputIndex,
      lockedLovelace,
      lockedAssetQty,
    };
  } catch {
    return null;
  }
}

/**
 * Derives addresses and script hashes for all 3 ContractsLibrary modules
 * composed alongside ThinkConnect Escrow:
 * 1. `linear_vesting` — post-delivery B2B warranty retention
 * 2. `settings` — protocol governance parameter registry
 * 3. `fee_cap` — treasury withdrawal fee ceiling protection
 */
export function getContractsLibraryInfo(
  networkId: 0 | 1 = 0,
  seedUtxo = { txHash: "00".repeat(32), outputIndex: 0 },
): ContractsLibraryInfo {
  const vesting = vestingScript();
  const settingsParams = {
    seedUtxo,
    proposeAuth: { kind: "key" as const, hash: "00".repeat(28) },
    applyAuth: { kind: "key" as const, hash: "00".repeat(28) },
    applyDelay: 3_600_000,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
  const settings = settingsScript(settingsParams);
  const feeCap = feeCapScript({
    wallet: { kind: "key", hash: "00".repeat(28) },
    walletTokenName: stringToHex("THINKCONNECT_TREASURY"),
    maxFee: 2_000_000,
  });

  return {
    vestingScriptAddress: vestingScriptAddress(networkId),
    vestingScriptHash: resolveScriptHash(vesting.code, vesting.version),
    settingsScriptAddress: settingsScriptAddress(settings, networkId),
    settingsScriptHash: resolveScriptHash(settings.code, settings.version),
    feeCapScriptHash: resolveScriptHash(feeCap.code, feeCap.version),
  };
}

export class MilestoneEscrowContract {
  private readonly wallet: TxWallet;
  private readonly builder: TxBuilder;
  private readonly networkId: 0 | 1;
  private readonly scriptCbor: string;
  readonly scriptAddress: string;
  readonly scriptHash: string;

  constructor(input: {
    provider: EscrowProvider;
    wallet: TxWallet;
    network: NetworkInput;
  }) {
    this.wallet = input.wallet;
    this.networkId = input.network === "mainnet" ? 1 : 0;
    this.builder = new TxBuilder({
      network: input.network,
      provider: input.provider,
    });
    const details = getEscrowScriptDetails(this.networkId);
    this.scriptCbor = details.scriptCbor;
    this.scriptAddress = details.scriptAddress;
    this.scriptHash = details.scriptHash;
  }

  async createEscrow(params: {
    sellerAddress: string;
    /** Required distinct arbiter — never defaults to buyer. */
    arbiterAddress: string;
    assetPolicy?: string;
    assetNameHex?: string;
    milestoneAmountUnits: bigint;
    milestonesCount: number;
    deadlineMs: number;
    invoiceRef: string;
    deliverySecret: string;
  }): Promise<{ txHash: string; deliveryHashHex: string; scriptAddress: string }> {
    if (!params.arbiterAddress) {
      throw new Error("arbiterAddress is required");
    }
    const buyerAddress = await this.wallet.getChangeAddress();
    const buyerPkh = resolvePaymentKeyHash(buyerAddress);
    const sellerPkh = resolvePaymentKeyHash(params.sellerAddress);
    const arbiterPkh = resolvePaymentKeyHash(params.arbiterAddress);
    assertDistinctParties(buyerPkh, sellerPkh, arbiterPkh);
    const assetPolicy = params.assetPolicy ?? "";
    const assetNameHex = params.assetNameHex ?? "";
    if (!assetPolicy && !assetNameHex && params.milestoneAmountUnits < 1_500_000n) {
      throw new Error(
        "ADA milestone amount must be at least 1,500,000 lovelace (1.5 ADA) to satisfy Cardano min-UTxO.",
      );
    }
    if (params.milestonesCount < 1) {
      throw new Error("milestonesCount must be at least 1.");
    }

    const totalQty = params.milestoneAmountUnits * BigInt(params.milestonesCount);
    const deliveryHashHex = computeDeliveryHash(params.deliverySecret);

    const datum = buildEscrowDatum({
      buyerPkh,
      sellerPkh,
      arbiterPkh,
      assetPolicy,
      assetNameHex,
      milestoneAmount: params.milestoneAmountUnits,
      milestonesRemaining: params.milestonesCount,
      deadlineMs: params.deadlineMs,
      invoiceRef: params.invoiceRef,
      deliveryHashHex,
    });

    const built = await this.builder.build(
      [
        output({
          address: this.scriptAddress,
          value: assetValueMap(assetPolicy, assetNameHex, totalQty),
          datum: { type: "inline", data: datum },
        }),
      ],
      { payer: this.wallet },
    );

    await built.sign();
    await built.submit();
    return {
      txHash: built.txHash,
      deliveryHashHex,
      scriptAddress: this.scriptAddress,
    };
  }

  async releaseMilestone(params: {
    utxo: UTxO;
    sellerAddress: string;
    preimage: string;
  }): Promise<{ txHash: string }> {
    const state = parseEscrowUtxo(params.utxo);
    if (!state) throw new Error("UTxO does not contain a valid EscrowDatum");

    const signerAddress = await this.wallet.getChangeAddress();
    const signerPkh = resolvePaymentKeyHash(signerAddress);

    // Final release: seller must receive the full remaining locked qty.
    // Partial: pay one milestoneAmount; continuing UTxO keeps locked - milestone.
    const paySellerQty =
      state.milestonesRemaining === 1
        ? state.lockedAssetQty
        : state.milestoneAmount;
    const continuingQty = state.lockedAssetQty - state.milestoneAmount;

    const baseParts = [
      spend.plutus({
        utxo: params.utxo,
        script: { code: this.scriptCbor, version: "V3" },
        redeemer: { data: mConStr0([stringToHex(params.preimage)]) },
      }),
      output({
        address: params.sellerAddress,
        value: assetValueMap(
          state.assetPolicy,
          state.assetNameHex,
          paySellerQty,
        ),
      }),
      guard.pubKey({ keyHash: signerPkh }),
    ];

    const parts =
      state.milestonesRemaining > 1
        ? [
            ...baseParts,
            output({
              address: this.scriptAddress,
              value: assetValueMap(
                state.assetPolicy,
                state.assetNameHex,
                continuingQty,
              ),
              datum: {
                type: "inline",
                data: buildEscrowDatum({
                  ...state,
                  milestonesRemaining: state.milestonesRemaining - 1,
                }),
              },
            }),
          ]
        : baseParts;

    const built = await this.builder.build(parts, { payer: this.wallet });
    await built.sign();
    await built.submit();
    return { txHash: built.txHash };
  }

  async refundExpired(params: {
    utxo: UTxO;
    invalidBeforeMs: number;
  }): Promise<{ txHash: string }> {
    const state = parseEscrowUtxo(params.utxo);
    if (!state) throw new Error("UTxO does not contain a valid EscrowDatum");

    const buyerAddress = await this.wallet.getChangeAddress();
    const buyerPkh = resolvePaymentKeyHash(buyerAddress);

    const built = await this.builder.build(
      [
        spend.plutus({
          utxo: params.utxo,
          script: { code: this.scriptCbor, version: "V3" },
          redeemer: { data: mConStr1([]) },
        }),
        // Explicit payout to buyer (do not rely only on change address).
        output({
          address: buyerAddress,
          value: assetValueMap(
            state.assetPolicy,
            state.assetNameHex,
            state.lockedAssetQty,
          ),
        }),
        guard.pubKey({ keyHash: buyerPkh }),
        validity({ from: params.invalidBeforeMs }),
      ],
      { payer: this.wallet },
    );
    await built.sign();
    await built.submit();
    return { txHash: built.txHash };
  }

  async disputeResolve(params: {
    utxo: UTxO;
    buyerAddress: string;
    sellerAddress: string;
    buyerBps: number;
  }): Promise<{ txHash: string }> {
    assertBuyerBps(params.buyerBps);

    const state = parseEscrowUtxo(params.utxo);
    if (!state) throw new Error("UTxO does not contain a valid EscrowDatum");

    const buyerShare =
      (state.lockedAssetQty * BigInt(params.buyerBps)) / 10_000n;
    const sellerShare = state.lockedAssetQty - buyerShare;

    const arbiterAddress = await this.wallet.getChangeAddress();
    const arbiterPkh = resolvePaymentKeyHash(arbiterAddress);

    const parts = [
      spend.plutus({
        utxo: params.utxo,
        script: { code: this.scriptCbor, version: "V3" },
        redeemer: { data: mConStr2([BigInt(params.buyerBps)]) },
      }),
      guard.pubKey({ keyHash: arbiterPkh }),
      ...(buyerShare > 0n
        ? [
            output({
              address: params.buyerAddress,
              value: assetValueMap(
                state.assetPolicy,
                state.assetNameHex,
                buyerShare,
              ),
            }),
          ]
        : []),
      ...(sellerShare > 0n
        ? [
            output({
              address: params.sellerAddress,
              value: assetValueMap(
                state.assetPolicy,
                state.assetNameHex,
                sellerShare,
              ),
            }),
          ]
        : []),
    ];

    const built = await this.builder.build(parts, { payer: this.wallet });
    await built.sign();
    await built.submit();
    return { txHash: built.txHash };
  }

  /**
   * Composes ContractsLibrary's audited `linear_vesting` (`lockParts`) for
   * post-delivery B2B warranty retention.
   */
  async lockRetentionWithContractsLibrary(params: {
    beneficiaryAddress: string;
    retentionAda: number;
    durationDays: number;
  }): Promise<{ txHash: string; vestingAddress: string }> {
    const lockerAddress = await this.wallet.getChangeAddress();
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const datum: VestingDatum = {
      beneficiary: {
        kind: "key",
        hash: resolvePaymentKeyHash(params.beneficiaryAddress),
      },
      locker: {
        kind: "key",
        hash: resolvePaymentKeyHash(lockerAddress),
      },
      vesting: [
        {
          policyId: "",
          assetName: "",
          total: BigInt(Math.round(params.retentionAda * 1_000_000)),
        },
      ],
      startTime: now,
      endTime: now + params.durationDays * dayMs,
      recoveryTime: now + (params.durationDays + 30) * dayMs,
    };

    const built = await this.builder.build(
      lockParts({ datum, networkId: this.networkId }),
      { payer: this.wallet },
    );
    await built.sign();
    await built.submit();
    return {
      txHash: built.txHash,
      vestingAddress: vestingScriptAddress(this.networkId),
    };
  }

  /**
   * Claims vested warranty retention from ContractsLibrary's `linear_vesting`
   * using `claimParts`.
   */
  async claimRetentionWithContractsLibrary(params: {
    utxo: UTxO;
    datum: VestingDatum;
    atTimeMs?: number;
  }): Promise<{ txHash: string }> {
    const built = await this.builder.build(
      claimParts({
        vestingUtxo: params.utxo,
        datum: params.datum,
        validFrom: params.atTimeMs ?? Date.now(),
      }),
      { payer: this.wallet },
    );
    await built.sign();
    await built.submit();
    return { txHash: built.txHash };
  }
}
