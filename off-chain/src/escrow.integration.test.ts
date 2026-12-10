import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import { MilestoneEscrowContract, parseEscrowUtxo } from "./escrow.js";
import { resolveNetwork } from "./node.js";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function poll<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  tries = 60,
  ms = 1000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for devnet state");
}

async function topupWithRetry(
  provider: YaciProvider,
  address: string,
  ada: string,
  tries = 15,
): Promise<void> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      await provider.addressTopup(address, ada);
      return;
    } catch (err) {
      lastErr = err;
      await wait(1500);
    }
  }
  throw lastErr;
}

async function confirmed(provider: YaciProvider, txHash: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      const utxos = await provider.fetchUTxOs(txHash);
      if (utxos.length > 0) return;
    } catch {
      // not indexed yet
    }
    await wait(1000);
  }
  throw new Error(`tx ${txHash} was not confirmed on devnet in time`);
}

async function makeWallet(
  provider: YaciProvider,
): Promise<{ wallet: MeshWallet; words: string[]; address: string }> {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  return { wallet, words, address };
}

(canRun ? describe : describe.skip)(
  "ThinkConnect MilestoneEscrow E2E on Yaci devnet",
  () => {
    it("locks 2 milestones with Blake2b-256 hash-lock, releases #1 (continuing UTxO), and releases #2", async () => {
      const provider = new YaciProvider(indexerUrl, adminUrl);
      const buyer = await makeWallet(provider);
      const seller = await makeWallet(provider);

      await topupWithRetry(provider, buyer.address, "10");
      await topupWithRetry(provider, buyer.address, "10000");
      await poll(
        () => provider.fetchAddressUTxOs(buyer.address),
        (u) => u.length >= 2,
      );

      const network = await resolveNetwork(
        {
          network: "preview",
          networkId: 0,
          provider: { kind: "yaci", url: indexerUrl, adminUrl },
          mnemonic: buyer.words,
        },
        provider,
      );

      const contract = new MilestoneEscrowContract({
        provider,
        wallet: buyer.wallet,
        network,
      });

      const secret = "thinkconnect-e2e-delivery-proof-001";
      const created = await contract.createEscrow({
        sellerAddress: seller.address,
        milestoneAmountUnits: 5_000_000n,
        milestonesCount: 2,
        deadlineMs: Date.now() + 3_600_000,
        invoiceRef: "INV-E2E-001",
        deliverySecret: secret,
      });
      await confirmed(provider, created.txHash);

      const utxos1 = await provider.fetchUTxOs(created.txHash);
      const locked1 = utxos1.find((u) => u.output.plutusData !== undefined);
      expect(locked1).toBeDefined();

      const rel1 = await contract.releaseMilestone({
        utxo: locked1!,
        sellerAddress: seller.address,
        preimage: secret,
      });
      await confirmed(provider, rel1.txHash);

      const utxos2 = await provider.fetchUTxOs(rel1.txHash);
      const locked2 = utxos2.find((u) => u.output.plutusData !== undefined);
      expect(locked2).toBeDefined();
      expect(parseEscrowUtxo(locked2!)?.milestonesRemaining).toBe(1);

      const rel2 = await contract.releaseMilestone({
        utxo: locked2!,
        sellerAddress: seller.address,
        preimage: secret,
      });
      await confirmed(provider, rel2.txHash);
      expect(rel2.txHash).toMatch(/^[0-9a-f]{64}$/);
    }, 180_000);
  },
);
