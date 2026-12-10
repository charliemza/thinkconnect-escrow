import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import {
  assertBuyerBps,
  assertDistinctParties,
  buildEscrowDatum,
  computeDeliveryHash,
  getContractsLibraryInfo,
  getEscrowScriptDetails,
} from "./escrow.js";

const bundled = hasBundledBlueprint();

describe("ThinkConnect B2B Milestone Escrow off-chain", () => {
  it.runIf(bundled)(
    "derives milestone_escrow Plutus V3 script hash and preprod address",
    () => {
      const details = getEscrowScriptDetails(0);
      expect(details.scriptCbor.length).toBeGreaterThan(0);
      expect(details.scriptHash).toMatch(/^[0-9a-f]{56}$/);
      expect(details.scriptAddress.startsWith("addr_test1")).toBe(true);
    },
  );

  it("computes deterministic 32-byte Blake2b-256 hash-lock digests", () => {
    const h1 = computeDeliveryHash("thinkconnect-delivery-proof-001");
    const h2 = computeDeliveryHash("thinkconnect-delivery-proof-001");
    const h3 = computeDeliveryHash("different-secret");
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it("encodes multi-asset EscrowDatum (ADA & Stablecoin USDM) with 10 fields", () => {
    const adaDatum = buildEscrowDatum({
      buyerPkh: "11".repeat(28),
      sellerPkh: "22".repeat(28),
      arbiterPkh: "33".repeat(28),
      assetPolicy: "",
      assetNameHex: "",
      milestoneAmount: 50_000_000n,
      milestonesRemaining: 2,
      deadlineMs: 1_797_000_000_000,
      invoiceRef: "INV-TC-2026-001",
      deliveryHashHex: computeDeliveryHash("secret-1"),
    });
    expect(adaDatum.alternative).toBe(0);
    expect(adaDatum.fields).toHaveLength(10);

    const usdmDatum = buildEscrowDatum({
      buyerPkh: "11".repeat(28),
      sellerPkh: "22".repeat(28),
      arbiterPkh: "33".repeat(28),
      assetPolicy: "cc".repeat(28),
      assetNameHex: "5553444d",
      milestoneAmount: 1_000_000_000n,
      milestonesRemaining: 3,
      deadlineMs: 1_797_000_000_000,
      invoiceRef: "INV-TC-USDM-001",
      deliveryHashHex: computeDeliveryHash("secret-usdm"),
    });
    expect(usdmDatum.alternative).toBe(0);
    expect(usdmDatum.fields).toHaveLength(10);
  });

  it("assertDistinctParties accepts three distinct pkhs", () => {
    expect(() =>
      assertDistinctParties("11".repeat(28), "22".repeat(28), "33".repeat(28)),
    ).not.toThrow();
  });

  it("assertDistinctParties rejects any overlapping party pair", () => {
    const a = "aa".repeat(28);
    const b = "bb".repeat(28);
    expect(() => assertDistinctParties(a, a, b)).toThrow(/buyerPkh and sellerPkh/);
    expect(() => assertDistinctParties(a, b, a)).toThrow(/buyerPkh and arbiterPkh/);
    expect(() => assertDistinctParties(a, b, b)).toThrow(/sellerPkh and arbiterPkh/);
  });

  it("assertBuyerBps accepts integers in [0, 10000]", () => {
    expect(() => assertBuyerBps(0)).not.toThrow();
    expect(() => assertBuyerBps(5000)).not.toThrow();
    expect(() => assertBuyerBps(10_000)).not.toThrow();
  });

  it("assertBuyerBps rejects non-integers and out-of-range values", () => {
    expect(() => assertBuyerBps(-1)).toThrow(/buyerBps/);
    expect(() => assertBuyerBps(10_001)).toThrow(/buyerBps/);
    expect(() => assertBuyerBps(12.5)).toThrow(/buyerBps/);
    expect(() => assertBuyerBps(NaN)).toThrow(/buyerBps/);
  });

  it("composes 3 ContractsLibrary modules (linear_vesting, settings, fee_cap)", () => {
    const info = getContractsLibraryInfo(0);
    expect(info.vestingScriptAddress.startsWith("addr_test1")).toBe(true);
    expect(info.vestingScriptHash).toMatch(/^[0-9a-f]{56}$/);
    expect(info.settingsScriptAddress.startsWith("addr_test1")).toBe(true);
    expect(info.settingsScriptHash).toMatch(/^[0-9a-f]{56}$/);
    expect(info.feeCapScriptHash).toMatch(/^[0-9a-f]{56}$/);
  });
});