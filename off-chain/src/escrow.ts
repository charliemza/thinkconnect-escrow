import { blake2b } from "@noble/hashes/blake2b";
import {
  applyParamsToScript,
  BuiltinByteString,
  deserializeDatum,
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
  lockParts,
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
  milestoneAmountLovelace: bigint;
  milestonesRemaining: number;
  deadlineMs: number;
  invoiceRef: string;
  deliveryHashHex: string;
};

export type EscrowState = EscrowDatumInput & {
  txHash: string;
  outputIndex: number;
  lockedLovelace: bigint;
};

export type ContractsLibraryInfo = {
  vestingScriptAddress: string;
  vestingScriptHash: string;
};

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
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
    input.milestoneAmountLovelace,
    BigInt(input.milestonesRemaining),
    BigInt(input.deadlineMs),
    stringToHex(input.invoiceRef),
    input.deliveryHashHex,
  ]);
}

export function parseEscrowUtxo(utxo: UTxO): EscrowState | null {
  if (!utxo.output.plutusData) return null;
  try {
    const parsed = deserializeDatum(utxo.output.plutusData) as {
      constructor?: number;
      fields?: Array<BuiltinByteString | Integer>;
    };
    if (parsed.constructor !== 0 || !parsed.fields || parsed.fields.length < 8) {
      return null;
    }
    const f = parsed.fields;
    const invoiceHex = (f[6] as BuiltinByteString).bytes;
    const invoiceRef = Buffer.from(invoiceHex, "hex").toString("utf8");
    const lovelaceAsset = utxo.output.amount.find((a) => a.unit === "lovelace");
    return {
      buyerPkh: (f[0] as BuiltinByteString).bytes,
      sellerPkh: (f[1] as BuiltinByteString).bytes,
      arbiterPkh: (f[2] as BuiltinByteString).bytes,
      milestoneAmountLovelace: BigInt((f[3] as Integer).int),
      milestonesRemaining: Number((f[4] as Integer).int),
      deadlineMs: Number((f[5] as Integer).int),
      invoiceRef,
      deliveryHashHex: (f[7] as BuiltinByteString).bytes,
      txHash: utxo.input.txHash,
      outputIndex: utxo.input.outputIndex,
      lockedLovelace: BigInt(lovelaceAsset?.quantity ?? "0"),
    };
  } catch {
    return null;
  }
}

/**
 * Derives address and script hash for the ContractsLibrary `linear_vesting`
 * module composed alongside ThinkConnect Escrow for B2B warranty retention.
 */
export function getContractsLibraryInfo(
  networkId: 0 | 1 = 0,
): ContractsLibraryInfo {
  const vesting = vestingScript();
  return {
    vestingScriptAddress: vestingScriptAddress(networkId),
    vestingScriptHash: resolveScriptHash(vesting.code, vesting.version),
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
    arbiterAddress?: string;
    milestoneAmountAda: number;
    milestonesCount: number;
    deadlineMs: number;
    invoiceRef: string;
    deliverySecret: string;
  }): Promise<{ txHash: string; deliveryHashHex: string; scriptAddress: string }> {
    const buyerAddress = await this.wallet.getChangeAddress();
    const buyerPkh = resolvePaymentKeyHash(buyerAddress);
    const sellerPkh = resolvePaymentKeyHash(params.sellerAddress);
    const arbiterPkh = params.arbiterAddress
      ? resolvePaymentKeyHash(params.arbiterAddress)
      : buyerPkh;

    const milestoneAmountLovelace = BigInt(
      Math.round(params.milestoneAmountAda * 1_000_000),
    );
    const totalLovelace =
      milestoneAmountLovelace * BigInt(params.milestonesCount);
    const deliveryHashHex = computeDeliveryHash(params.deliverySecret);

    const datum = buildEscrowDatum({
      buyerPkh,
      sellerPkh,
      arbiterPkh,
      milestoneAmountLovelace,
      milestonesRemaining: params.milestonesCount,
      deadlineMs: params.deadlineMs,
      invoiceRef: params.invoiceRef,
      deliveryHashHex,
    });

    const built = await this.builder.build(
      [
        output({
          address: this.scriptAddress,
          value: { lovelace: totalLovelace },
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

    const baseParts = [
      spend.plutus({
        utxo: params.utxo,
        script: { code: this.scriptCbor, version: "V3" },
        redeemer: { data: mConStr0([stringToHex(params.preimage)]) },
      }),
      output({
        address: params.sellerAddress,
        value: { lovelace: state.milestoneAmountLovelace },
      }),
    ];

    const parts =
      state.milestonesRemaining > 1
        ? [
            ...baseParts,
            output({
              address: this.scriptAddress,
              value: {
                lovelace: state.lockedLovelace - state.milestoneAmountLovelace,
              },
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
    const built = await this.builder.build(
      [
        spend.plutus({
          utxo: params.utxo,
          script: { code: this.scriptCbor, version: "V3" },
          redeemer: { data: mConStr1([]) },
        }),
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
    const state = parseEscrowUtxo(params.utxo);
    if (!state) throw new Error("UTxO does not contain a valid EscrowDatum");

    const buyerShare =
      (state.lockedLovelace * BigInt(params.buyerBps)) / 10_000n;
    const sellerShare = state.lockedLovelace - buyerShare;

    const parts = [
      spend.plutus({
        utxo: params.utxo,
        script: { code: this.scriptCbor, version: "V3" },
        redeemer: { data: mConStr2([BigInt(params.buyerBps)]) },
      }),
      ...(buyerShare > 0n
        ? [
            output({
              address: params.buyerAddress,
              value: { lovelace: buyerShare },
            }),
          ]
        : []),
      ...(sellerShare > 0n
        ? [
            output({
              address: params.sellerAddress,
              value: { lovelace: sellerShare },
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
}
