import { blake2b } from "@noble/hashes/blake2b";

const ESCROW_PREPROD_ADDRESS =
  "addr_test1wrdf2x86l3nfe0eaxnduumleef0muqvh8y6w9exhexh0ddsmrfrzt";
const ESCROW_SCRIPT_HASH =
  "da9518fafc669cbf3d34dbce6ff9ca5fbe01973934e2e4d7c9aef6b6";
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
  const hashOutput = el("hashOutput");
  const updateHash = () => {
    hashOutput.textContent = computeBlake2bHex(secretInput.value);
  };
  el("hashBtn").addEventListener("click", updateHash);
  secretInput.addEventListener("input", updateHash);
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
