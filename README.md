# ThinkConnect Escrow — B2B Milestone Escrow Vault on Cardano

**Team:** ThinkConnect IA  
**Member:** Carlos Ferro (`carlos@thinkconnect.com.ar`)  
**Repository:** https://github.com/charliemza/thinkconnect-escrow  

---

## Overview

**ThinkConnect Escrow** is a B2B milestone-based escrow and warranty-retention protocol built on Cardano (Plutus V3) for commercial supply contracts:

- **Milestone Escrow Validator (`on-chain/validators/milestone_escrow.ak`):**
  - Locks funds in ADA for multi-milestone B2B deliveries (`ReleaseMilestone`, `RefundExpired`, `DisputeResolve`).
  - **Quantum-Resistant Commit-Reveal Hash-Lock:** Every milestone release requires **both** an authorized Ed25519 signature (`buyer` or `arbiter`) **and** the secret delivery `preimage` whose `blake2b_256` digest matches the on-chain `delivery_hash`.
  - **Continuing UTxO State Machine:** Partial releases automatically decrement `milestones_remaining` and preserve remaining locked funds at the script address.
- **ContractsLibrary Composition (`@contracts-library/meshjs`):**
  - Composes `ContractsLibrary` `linear_vesting` (`lockParts`, `vestingScriptAddress`) for post-delivery B2B warranty retention.
- **Preprod Web Frontend (`frontend/`):**
  - Connects CIP-30 browser wallets (Lace / Eternl / Vespr), queries live UTxOs on Cardano **Preprod** via Blockfrost/Demeter API keys (`.env.example`), and computes/verifies Blake2b-256 hash-locks in-browser.

---

## Cardano Preprod Script Addresses & Hashes

| Component | Purpose | Script Hash (Plutus V3) | Cardano Preprod Address |
| :--- | :--- | :--- | :--- |
| **`milestone_escrow.spend`** | B2B Milestone Escrow (Hash-Locked) | `8f98eb9919bad25b7ce3a1fc895614a231ffcf590dd7ec1b8540e921` | `addr_test1wz8e36uerxadykmuuwslez2kzj3rrl70tyxa0mqms4qwjgg7p5unj` |
| **`ContractsLibrary` `linear_vesting`** | Post-Delivery Warranty Retention | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` | `addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq` |

---

## Quick Start

### 1. Build all components (on-chain + off-chain + frontend)
```bash
just build
```

### 2. Run all tests (Aiken unit tests + MeshJS tests + devnet suite)
```bash
just test
```

### 3. Run the frontend against Cardano Preprod
Copy `.env.example` to `frontend/.env` and set your Preprod Blockfrost/Demeter API key (`VITE_BLOCKFROST_API_KEY`):
```bash
cp frontend/.env.example frontend/.env
just frontend
```
Then open `http://localhost:5173`.
