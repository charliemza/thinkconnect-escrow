# ThinkConnect Escrow â€” Multi-Asset B2B Milestone Escrow Vault on Cardano

**Team:** ThinkConnect IA  
**Member:** Carlos Ferro (`carlos@thinkconnect.com.ar`)  
**Repository:** https://github.com/charliemza/thinkconnect-escrow  

---

## Overview

**ThinkConnect Escrow** is a multi-asset B2B milestone-based escrow and warranty-retention protocol built on Cardano (Plutus V3) for commercial supply contracts:

- **Multi-Asset Milestone Escrow Validator (`on-chain/validators/milestone_escrow.ak`):**
  - Supports **ADA** (`lovelace`) and **Cardano Native Stablecoins** (e.g., `USDM`, `DJED`, `USDA`) via `asset_policy` + `asset_name` in `EscrowDatum`.
  - **Quantum-Resistant Commit-Reveal Hash-Lock:** Every `ReleaseMilestone` requires **both** an authorized Ed25519 signature (`buyer` or `arbiter`) **and** the secret delivery `preimage` whose `blake2b_256` digest matches the on-chain `delivery_hash`.
  - **Continuing UTxO State Machine & Anti-Tamper Enforcement:** Partial releases decrement `milestones_remaining`, preserve all immutable terms (`buyer`, `seller`, `arbiter`, `asset_policy`, `delivery_hash`), and enforce minimum remaining collateral + min-UTxO ADA.
  - **Refund & Dispute Resolution:** Supports `RefundExpired` after `deadline` and `DisputeResolve { buyer_bps }` arbiter split.
- **Multi-Module `ContractsLibrary` Composition (`@contracts-library/meshjs`):**
  1. **`linear_vesting`:** Post-delivery B2B warranty retention vault (`lockParts`, `vestingScriptAddress`).
  2. **`settings`:** Protocol governance parameter registry (`settingsScript`, `settingsScriptAddress`).
  3. **`fee_cap`:** Treasury withdrawal fee ceiling protection (`feeCapScript`).
- **Preprod Web Frontend (`frontend/`):**
  - Connects CIP-30 browser wallets (Lace / Eternl / Vespr), queries live UTxOs on Cardano **Preprod** via Blockfrost/Demeter API keys (`.env.example`), and computes/verifies Blake2b-256 hash-locks in-browser.

---

## Cardano Preprod Script Addresses & Hashes

> **Note — post-hardening (P0) rebuild:** `milestone_escrow` hash/address below were re-derived with MeshJS after value-conservation hardening (`just build`). Previous pre-hardening values: `20b535ca40d73b9c99bc14692b927f1c266b01a9bec8c1796479a6c3` / `addr_test1wqst2dw2grtnh8yehs2xj2uj0uwzv6cp4xlv3stev3u6dsc3a2t74`.

| Component | Purpose | Script Hash (Plutus V3) | Cardano Preprod Address |
| :--- | :--- | :--- | :--- |
| **`milestone_escrow.spend`** | Multi-Asset B2B Milestone Escrow (Hash-Locked) | `52ac4412c180806de14813c54984a61124f9431a01df77d1a95c6858` | `addr_test1wpf2c3qjcxqgqm0pfqfu2jvy5cgjf72rrgqa7a7349wxskq4nlm4p` |
| **`ContractsLibrary` `linear_vesting`** | Post-Delivery Warranty Retention | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` | `addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq` |
| **`ContractsLibrary` `settings`** | Protocol Governance Registry | `b26b6a0eafebc4ba46aaa433d1d09bfc9c9eb44024f4a85b74ccf383` | `addr_test1wzexk6sw4l4ufwjx42jr85wsn07fe845gqj0f2zmwnx08qc9fms54` |
| **`ContractsLibrary` `fee_cap`** | Treasury Fee Ceiling Guard | `cf6683e8be03f636831f487c33ca448abc8ce8528a2aea433d1692d5` | *(Withdrawal script)* |

### Cardano Preprod On-Chain Evidence

| Action | Network | txHash | Explorer link |
| :--- | :--- | :--- | :--- |
| `createEscrow (lock milestones)` | preprod | `20575c005b7992be5db24609aede7c2c710682b24113bbc6b633784ec5c87374` | https://preprod.cardanoscan.io/transaction/20575c005b7992be5db24609aede7c2c710682b24113bbc6b633784ec5c87374 |
| `releaseMilestone #1` | preprod | `ccc4f0fedb4a225334e831ec766598e9dbd6fd2a59cd8f78ed1798389409cf45` | https://preprod.cardanoscan.io/transaction/ccc4f0fedb4a225334e831ec766598e9dbd6fd2a59cd8f78ed1798389409cf45 |
| `releaseMilestone final` OR `refundExpired` | preprod | `89c22ee7bae4c02f1890eccfc5db058a5d1879ab51191e382521037ef510582f` | https://preprod.cardanoscan.io/transaction/89c22ee7bae4c02f1890eccfc5db058a5d1879ab51191e382521037ef510582f |

Replace `PENDING_*` after submitting real MeshJS txs on preprod; do not invent hashes. Submit via the off-chain SDK (`@contracts-library/meshjs` / escrow helpers) or the upcoming Preprod frontend (`just frontend` with `frontend/.env` from `.env.example`).

---

## Quick Start

### 1. Build all components (on-chain + off-chain + frontend)
```bash
just build
```

### 2. Run all tests (16 Aiken tests + 6 MeshJS unit tests + devnet suite)
```bash
just test
```

### 3. Run the frontend against Cardano Preprod
Copy `frontend/.env.example` to `frontend/.env` and set your Preprod Blockfrost/Demeter API key (`VITE_BLOCKFROST_API_KEY`):
```bash
cp frontend/.env.example frontend/.env
just frontend
```
Then open `http://localhost:5173`.
