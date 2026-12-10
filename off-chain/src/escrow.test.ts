import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import {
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

  it("encodes EscrowDatum with 8 Plutus constructor fields", () => {
    const datum = buildEscrowDatum({
      buyerPkh: "11".repeat(28),
      sellerPkh: "22".repeat(28),
      arbiterPkh: "33".repeat(28),
      milestoneAmountLovelace: 50_000_000n,
      milestonesRemaining: 2,
      deadlineMs: 1_797_000_000_000,
      invoiceRef: "INV-TC-2026-001",
      deliveryHashHex: computeDeliveryHash("secret-1"),
    });
    expect(datum.alternative).toBe(0);
    expect(datum.fields).toHaveLength(8);
  });

  it("integrates ContractsLibrary Linear Vesting module", () => {
    const info = getContractsLibraryInfo(0);
    expect(info.vestingScriptAddress.startsWith("addr_test1")).toBe(true);
    expect(info.vestingScriptHash).toMatch(/^[0-9a-f]{56}$/);
  });
});
