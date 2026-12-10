import { blake2b } from "@noble/hashes/blake2b";

const ESCROW_PREPROD_ADDRESS =
  "addr_test1wqst2dw2grtnh8yehs2xj2uj0uwzv6cp4xlv3stev3u6dsc3a2t74";
const ESCROW_SCRIPT_HASH =
  "20b535ca40d73b9c99bc14692b927f1c266b01a9bec8c1796479a6c3";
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
};

function computeBlake2bHex(secret: string): string {
  const bytes = blake2b(new TextEncoder().encode(secret), { dkLen: 32 });
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

function init(): void {
  el("escrowAddress").textContent = ESCROW_PREPROD_ADDRESS;
  el("escrowHash").textContent = ESCROW_SCRIPT_HASH;
  el("vestingAddress").textContent = VESTING_PREPROD_ADDRESS;
  el("settingsAddress").textContent = SETTINGS_PREPROD_ADDRESS;
  el("feeCapHash").textContent = FEECAP_SCRIPT_HASH;

  const secretInput = el<HTMLInputElement>("secretInput");
  const assetTypeInput = el<HTMLSelectElement>("assetTypeInput");
  const milestoneAmtInput = el<HTMLInputElement>("milestoneAmtInput");
  const milestonesCountInput = el<HTMLInputElement>("milestonesCountInput");
  const invoiceInput = el<HTMLInputElement>("invoiceInput");
  const hashOutput = el("hashOutput");
  const datumPreview = el("datumPreview");

  const updateHash = () => {
    const digest = computeBlake2bHex(secretInput.value);
    hashOutput.textContent = digest;
    const isStable = assetTypeInput.value === "USDM";
    const datumObj = {
      constructor: 0,
      fields: {
        asset_policy: isStable ? "<USDM_POLICY_ID_56_HEX>" : "",
        asset_name: isStable ? "5553444d (USDM)" : "",
        milestone_amount: Number(milestoneAmtInput.value || 0) * 1_000_000,
        milestones_remaining: Number(milestonesCountInput.value || 1),
        invoice_ref: invoiceInput.value || "INV-TC-2026-001",
        delivery_hash: digest,
      },
    };
    datumPreview.textContent = JSON.stringify(datumObj, null, 2);
  };
  el("hashBtn").addEventListener("click", updateHash);
  secretInput.addEventListener("input", updateHash);
  assetTypeInput.addEventListener("change", updateHash);
  milestoneAmtInput.addEventListener("input", updateHash);
  milestonesCountInput.addEventListener("input", updateHash);
  invoiceInput.addEventListener("input", updateHash);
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
    const baseUrl = providerUrlInput.value
      .trim()
      .replace(/\/+$/, "");
    utxoOutput.textContent = `Querying ${baseUrl}...`;
    try {
      const headers: Record<string, string> = key.startsWith("dmtr_")
        ? { "dmtr-api-key": key, project_id: key }
        : { project_id: key };
      const res = await fetch(
        `${baseUrl}/addresses/${ESCROW_PREPROD_ADDRESS}/utxos`,
        { headers },
      );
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
      const netId = await api.getNetworkId();
      walletStatus.textContent =
        netId === 0
          ? `Connected (${selected} · Testnet/Preprod)`
          : `Connected (${selected} · Switch to Preprod!)`;
      walletStatus.classList.toggle("ok", netId === 0);
    } catch (err) {
      walletStatus.textContent = `Connection cancelled: ${String(err)}`;
    }
  });
}

init();
