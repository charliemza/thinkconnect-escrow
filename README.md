# ThinkConnect Escrow — Multi-Asset B2B Milestone Escrow on Cardano

**Team:** ThinkConnect IA  
**Member:** Carlos Ferro (`carlos@thinkconnect.com.ar`)  
**Repository:** https://github.com/charliemza/thinkconnect-escrow  
**Pitch deck:** [`PITCH.pdf`](./PITCH.pdf) (7 slides, 16:9)

---

## Overview

**ThinkConnect Escrow** is a multi-asset B2B milestone escrow and warranty-retention protocol on Cardano (**Plutus V3 / Aiken**), built for commercial supply contracts:

- **Milestone escrow (`on-chain/validators/milestone_escrow.ak`)**
  - Locks **ADA** or **Cardano native stablecoins** (`USDM`, `DJED`, `USDA`) via `asset_policy` + `asset_name`.
  - **Blake2b-256 commit-reveal:** every `ReleaseMilestone` needs an authorized Ed25519 signer (`buyer` or `arbiter`) **and** `blake2b_256(preimage) == delivery_hash`.
  - **Continuing UTxO state machine** with **strict value conservation** (`paid + continuing == locked` on partial release; full `locked_qty` on final release).
  - **RefundExpired** (buyer, after deadline) and **DisputeResolve { buyer_bps }** (arbiter split `0..10000`).
  - **Role separation:** `buyer != seller != arbiter`.
- **ContractsLibrary composition (`@contracts-library/meshjs`)**
  1. `linear_vesting` — post-delivery warranty retention
  2. `settings` — governance parameter registry
  3. `fee_cap` — treasury fee ceiling
- **Preprod demo surface**
  - CIP-30 frontend (`just frontend`) with MeshJS lock flow
  - Off-chain SDK + CLI: `escrow-status` / `escrow-create` / `escrow-release`

---

## Cardano Preprod — Script Addresses

| Component | Purpose | Script Hash (Plutus V3) | Preprod Address |
| :--- | :--- | :--- | :--- |
| **`milestone_escrow.spend`** | Multi-asset milestone escrow | `29c9fef6d1daaa4e291cf5277604f34b5fb98e6a266b14bea096b5d4` | `addr_test1wq5unlhk68d25n3frn6jwasy7d94lwvwdgnxk9975zttt4q706zm3` |
| **`linear_vesting`** | Warranty retention | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` | `addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq` |
| **`settings`** | Governance registry | `b26b6a0eafebc4ba46aaa433d1d09bfc9c9eb44024f4a85b74ccf383` | `addr_test1wzexk6sw4l4ufwjx42jr85wsn07fe845gqj0f2zmwnx08qc9fms54` |
| **`fee_cap`** | Treasury fee ceiling | `cf6683e8be03f636831f487c33ca448abc8ce8528a2aea433d1692d5` | *(withdrawal script)* |

### Live Preprod Evidence (verified on Cardanoscan)

| Action | Network | txHash | Explorer |
| :--- | :--- | :--- | :--- |
**Note:** Preprod txs below were submitted against the prior script hash 52ac4412… (pre-exact-conservation hardening). On-chain unit tests cover the current 29c9fef6… rules; re-demo on preprod is optional before code freeze.

| `createEscrow` (lock 2×5 ADA) | preprod | `20575c005b7992be5db24609aede7c2c710682b24113bbc6b633784ec5c87374` | [view](https://preprod.cardanoscan.io/transaction/20575c005b7992be5db24609aede7c2c710682b24113bbc6b633784ec5c87374) |
| `releaseMilestone #1` | preprod | `ccc4f0fedb4a225334e831ec766598e9dbd6fd2a59cd8f78ed1798389409cf45` | [view](https://preprod.cardanoscan.io/transaction/ccc4f0fedb4a225334e831ec766598e9dbd6fd2a59cd8f78ed1798389409cf45) |
| `releaseMilestone` final | preprod | `89c22ee7bae4c02f1890eccfc5db058a5d1879ab51191e382521037ef510582f` | [view](https://preprod.cardanoscan.io/transaction/89c22ee7bae4c02f1890eccfc5db058a5d1879ab51191e382521037ef510582f) |

---

## Quick Start

```bash
just build
just test
cp frontend/.env.example frontend/.env   # set VITE_BLOCKFROST_API_KEY (Blockfrost or Demeter)
just frontend                            # http://localhost:5173
```

**Tests:** 26 Aiken checks (21 `milestone_escrow` + 5 scaffold `giftcard`) and 10 MeshJS unit tests. Yaci DevKit E2E runs when `yaci-devkit` + `INDEXER_URL` are available; otherwise the suite skips cleanly.

**CLI (off-chain):**

```bash
cd off-chain
npx tsx src/cli.ts escrow-status
npx tsx src/cli.ts escrow-create <seller> <arbiter> <milestoneLovelace> <count> <deadlineMs> <invoice> <secret>
npx tsx src/cli.ts escrow-release <txHash> <outputIndex> <seller> <preimage>
```

---

## Security highlights (P0)

- Value conservation on release / refund / dispute
- Distinct parties (`buyer != seller != arbiter`)
- Single script input per tx (anti double-satisfaction)
- Immutable continuing datum terms + 32-byte `delivery_hash`

See [`spec/milestone_escrow.md`](./spec/milestone_escrow.md) for the protocol specification.