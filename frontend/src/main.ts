import { Buffer } from "buffer";
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;

import { blake2b } from "@noble/hashes/blake2b";
import { BlockfrostProvider, BrowserWallet } from "@meshsdk/core";
import {
  MilestoneEscrowContract,
  computeDeliveryHash,
  getEscrowScriptDetails,
} from "thinkconnect-escrow-off-chain";

const FALLBACK_ESCROW_ADDRESS =
  "addr_test1wpf2c3qjcxqgqm0pfqfu2jvy5cgjf72rrgqa7a7349wxskq4nlm4p";
const FALLBACK_ESCROW_HASH =
  "52ac4412c180806de14813c54984a61124f9431a01df77d1a95c6858";
const VESTING_PREPROD_ADDRESS =
  "addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq";
const SETTINGS_PREPROD_ADDRESS =
  "addr_test1wzexk6sw4l4ufwjx42jr85wsn07fe845gqj0f2zmwnx08qc9fms54";
const FEECAP_SCRIPT_HASH =
  "cf6683e8be03f636831f487c33ca448abc8ce8528a2aea433d1692d5";

type Cip30WalletApi = {
  getNetworkId(): Promise<number>;
  getUsedAddresses(): Promise<string[]>;
  getBalance(): Promise<string>;
};

type WindowWithCardano = Window & {
  cardano?: Record<
    string,
    { name?: string; enable: () => Promise<Cip30WalletApi> }
  >;
  __thinkconnectLockEscrow?: (params: Record<string, unknown>) => Promise<unknown>;
};

let connectedWalletName: string | null = null;
let connectedApi: Cip30WalletApi | null = null;
let meshWallet: BrowserWallet | null = null;

let escrowAddress =
  (import.meta.env.VITE_ESCROW_SCRIPT_ADDRESS as string | undefined)?.trim() ||
  FALLBACK_ESCROW_ADDRESS;
let escrowHash = FALLBACK_ESCROW_HASH;

try {
  const details = getEscrowScriptDetails(0);
  escrowAddress =
    (import.meta.env.VITE_ESCROW_SCRIPT_ADDRESS as string | undefined)?.trim() ||
    details.scriptAddress;
  escrowHash = details.scriptHash;
} catch {
  // Blueprint may be missing in a partial frontend-only checkout; keep fallbacks.
}

function computeBlake2bHex(secret: string): string {
  const bytes = blake2b(new TextEncoder().encode(secret), { dkLen: 32 });
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

function defaultDeadlineLocalValue(): string {
  const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function deadlineMsFromInput(): number {
  const raw = el<HTMLInputElement>("deadlineInput").value;
  const ms = new Date(raw).getTime();
  if (!Number.isFinite(ms)) {
    throw new Error("Invalid deadline datetime");
  }
  return ms;
}

function providerEndpoint(): { baseUrl: string; projectId: string } {
  const key = el<HTMLInputElement>("apiKeyInput").value.trim();
  if (!key) {
    throw new Error("Provide a Demeter/Blockfrost Preprod API key before locking.");
  }
  const baseUrl = el<HTMLInputElement>("providerUrlInput")
    .value.trim()
    .replace(/\/+$/, "");
  // Mesh BlockfrostProvider accepts a project id OR a full custom URL.
  // Prefer Demeter-style hostname embedding when key looks like dmtr_.
  if (key.startsWith("dmtr_") && !baseUrl.includes(key)) {
    return {
      baseUrl: `https://${key}.cardano-preprod.blockfrost-m1.demeter.run/api/v0`,
      projectId: key,
    };
  }
  return { baseUrl, projectId: key };
}

function buildCliFallback(): string {
  const seller = el<HTMLInputElement>("sellerAddressInput").value.trim() || "<sellerAddress>";
  const arbiter =
    el<HTMLInputElement>("arbiterAddressInput").value.trim() || "<arbiterAddress>";
  const milestoneAda = Number(el<HTMLInputElement>("milestoneAmtInput").value || 0);
  const lovelace = Math.round(milestoneAda * 1_000_000);
  const milestones = el<HTMLInputElement>("milestonesCountInput").value || "1";
  let deadlineMs = Date.now() + 7 * 24 * 60 * 60 * 1000;
  try {
    deadlineMs = deadlineMsFromInput();
  } catch {
    /* keep default */
  }
  const invoice = el<HTMLInputElement>("invoiceInput").value || "INV-TC-2026-001";
  const secret = el<HTMLInputElement>("secretInput").value || "<deliverySecret>";
  return [
    "cd off-chain",
    `npx tsx src/cli.ts escrow-create ${seller} ${arbiter} ${lovelace} ${milestones} ${deadlineMs} ${JSON.stringify(invoice)} ${JSON.stringify(secret)}`,
  ].join("\n");
}

function init(): void {
  el("escrowAddress").textContent = escrowAddress;
  el("escrowHash").textContent = escrowHash;
  el("vestingAddress").textContent = VESTING_PREPROD_ADDRESS;
  el("settingsAddress").textContent = SETTINGS_PREPROD_ADDRESS;
  el("feeCapHash").textContent = FEECAP_SCRIPT_HASH;

  const deadlineInput = el<HTMLInputElement>("deadlineInput");
  deadlineInput.value = defaultDeadlineLocalValue();

  const secretInput = el<HTMLInputElement>("secretInput");
  const milestoneAmtInput = el<HTMLInputElement>("milestoneAmtInput");
  const milestonesCountInput = el<HTMLInputElement>("milestonesCountInput");
  const invoiceInput = el<HTMLInputElement>("invoiceInput");
  const hashOutput = el("hashOutput");
  const datumPreview = el("datumPreview");
  const cliFallback = el("cliFallback");
  const lockResult = el("lockResult");

  const updateHash = () => {
    const digest = computeBlake2bHex(secretInput.value);
    hashOutput.textContent = digest;
    let deadlineMs = Date.now() + 7 * 24 * 60 * 60 * 1000;
    try {
      deadlineMs = deadlineMsFromInput();
    } catch {
      /* preview only */
    }
    const datumObj = {
      constructor: 0,
      fields: {
        seller: el<HTMLInputElement>("sellerAddressInput").value.trim() || "<seller>",
        arbiter:
          el<HTMLInputElement>("arbiterAddressInput").value.trim() || "<arbiter>",
        asset_policy: "",
        asset_name: "",
        milestone_amount: Math.round(Number(milestoneAmtInput.value || 0) * 1_000_000),
        milestones_remaining: Number(milestonesCountInput.value || 1),
        deadline_ms: deadlineMs,
        invoice_ref: invoiceInput.value || "INV-TC-2026-001",
        delivery_hash: digest,
        note: "buyer_pkh filled from connected CIP-30 wallet at lock time",
      },
    };
    datumPreview.textContent = JSON.stringify(datumObj, null, 2);
    cliFallback.textContent = buildCliFallback();
  };

  el("hashBtn").addEventListener("click", updateHash);
  secretInput.addEventListener("input", updateHash);
  milestoneAmtInput.addEventListener("input", updateHash);
  milestonesCountInput.addEventListener("input", updateHash);
  invoiceInput.addEventListener("input", updateHash);
  deadlineInput.addEventListener("change", updateHash);
  el<HTMLInputElement>("sellerAddressInput").addEventListener("input", updateHash);
  el<HTMLInputElement>("arbiterAddressInput").addEventListener("input", updateHash);
  updateHash();

  const providerUrlInput = el<HTMLInputElement>("providerUrlInput");
  const envUrl = import.meta.env.VITE_BLOCKFROST_URL as string | undefined;
  if (envUrl) {
    providerUrlInput.value = envUrl;
  }

  const apiKeyInput = el<HTMLInputElement>("apiKeyInput");
  const envKey = import.meta.env.VITE_BLOCKFROST_API_KEY as string | undefined;
  if (envKey && envKey !== "preprodYourKeyHere") {
    apiKeyInput.value = envKey;
  }

  const utxoOutput = el("utxoOutput");
  el("refreshBtn").addEventListener("click", async () => {
    const key = apiKeyInput.value.trim();
    if (!key) {
      utxoOutput.textContent =
        "Please provide a Cardano Preprod Demeter/Blockfrost API key.";
      return;
    }
    const baseUrl = providerUrlInput.value.trim().replace(/\/+$/, "");
    utxoOutput.textContent = `Querying ${baseUrl}...`;
    try {
      const headers: Record<string, string> = key.startsWith("dmtr_")
        ? { "dmtr-api-key": key, project_id: key }
        : { project_id: key };
      const res = await fetch(`${baseUrl}/addresses/${escrowAddress}/utxos`, {
        headers,
      });
      if (res.status === 404) {
        utxoOutput.textContent =
          "Connected to Preprod! 0 UTxOs currently locked at escrow script address.";
        return;
      }
      if (!res.ok) {
        utxoOutput.textContent = `Preprod API error (${res.status}): ${await res.text()}`;
        return;
      }
      const data = await res.json();
      utxoOutput.textContent = JSON.stringify(data, null, 2);
    } catch (err) {
      utxoOutput.textContent = `Request failed: ${String(err)}`;
    }
  });

  const walletSelect = el<HTMLSelectElement>("walletSelect");
  const walletStatus = el("walletStatus");
  const cardano = (window as WindowWithCardano).cardano ?? {};
  const names = Object.keys(cardano).filter(
    (k) => typeof cardano[k]?.enable === "function",
  );
  if (names.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "No CIP-30 wallet detected";
    walletSelect.appendChild(opt);
  } else {
    for (const name of names) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = cardano[name]?.name ?? name;
      walletSelect.appendChild(opt);
    }
  }

  el("connectBtn").addEventListener("click", async () => {
    const selected = walletSelect.value;
    if (!selected || !cardano[selected]) {
      walletStatus.textContent = "Install Lace/Eternl on Preprod";
      return;
    }
    try {
      const api = await cardano[selected].enable();
      connectedApi = api;
      connectedWalletName = selected;
      meshWallet = await BrowserWallet.enable(selected);
      const netId = await api.getNetworkId();
      walletStatus.textContent =
        netId === 0
          ? `Connected (${selected} · Testnet/Preprod)`
          : `Connected (${selected} · Switch to Preprod!)`;
      walletStatus.classList.toggle("ok", netId === 0);
    } catch (err) {
      connectedApi = null;
      connectedWalletName = null;
      meshWallet = null;
      walletStatus.textContent = `Connection cancelled: ${String(err)}`;
    }
  });

  const lockEscrow = async () => {
    updateHash();
    lockResult.textContent = "Building createEscrow transaction...";
    try {
      if (!meshWallet || !connectedWalletName) {
        throw new Error("Connect a CIP-30 wallet first.");
      }
      const sellerAddress = el<HTMLInputElement>("sellerAddressInput").value.trim();
      const arbiterAddress = el<HTMLInputElement>("arbiterAddressInput").value.trim();
      if (!sellerAddress || !arbiterAddress) {
        throw new Error("Seller and arbiter addresses are required.");
      }
      const milestoneAda = Number(milestoneAmtInput.value || 0);
      if (!(milestoneAda >= 1.5)) {
        throw new Error("Milestone amount must be at least 1.5 ADA (min-UTxO).");
      }
      const milestonesCount = Number(milestonesCountInput.value || 0);
      if (!Number.isInteger(milestonesCount) || milestonesCount < 1) {
        throw new Error("milestonesCount must be an integer >= 1.");
      }
      const deadlineMs = deadlineMsFromInput();
      const invoiceRef = invoiceInput.value.trim() || "INV-TC-2026-001";
      const deliverySecret = secretInput.value;
      if (!deliverySecret) throw new Error("Delivery secret is required.");

      const { baseUrl, projectId } = providerEndpoint();
      // Prefer full custom URL so Demeter hostnames work the same as off-chain/node.
      const provider = new BlockfrostProvider(
        baseUrl.includes("demeter") || baseUrl.includes(projectId)
          ? baseUrl
          : projectId,
      );

      const contract = new MilestoneEscrowContract({
        provider,
        wallet: meshWallet,
        network: "preprod",
      });

      const result = await contract.createEscrow({
        sellerAddress,
        arbiterAddress,
        assetPolicy: "",
        assetNameHex: "",
        milestoneAmountUnits: BigInt(Math.round(milestoneAda * 1_000_000)),
        milestonesCount,
        deadlineMs,
        invoiceRef,
        deliverySecret,
      });

      const digest = computeDeliveryHash(deliverySecret);
      lockResult.textContent = [
        "SUCCESS — createEscrow submitted",
        `txHash:         ${result.txHash}`,
        `scriptAddress:  ${result.scriptAddress}`,
        `deliveryHash:   ${result.deliveryHashHex || digest}`,
        "",
        "Paste txHash into README. Release via CLI:",
        `npx tsx src/cli.ts escrow-release ${result.txHash} 0 ${sellerAddress} ${JSON.stringify(deliverySecret)}`,
      ].join("\n");
    } catch (err) {
      lockResult.textContent = [
        `LOCK FAILED: ${err instanceof Error ? err.message : String(err)}`,
        "",
        "Use CLI fallback:",
        buildCliFallback(),
      ].join("\n");
    }
  };

  el("lockBtn").addEventListener("click", () => {
    void lockEscrow();
  });

  // Optional injected hook for demos / tests.
  (window as WindowWithCardano).__thinkconnectLockEscrow = async (params) => {
    if (typeof params.sellerAddress === "string") {
      el<HTMLInputElement>("sellerAddressInput").value = params.sellerAddress;
    }
    if (typeof params.arbiterAddress === "string") {
      el<HTMLInputElement>("arbiterAddressInput").value = params.arbiterAddress;
    }
    await lockEscrow();
    return el("lockResult").textContent;
  };
}

init();
