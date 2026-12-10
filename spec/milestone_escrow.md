# Protocol Specification â€” ThinkConnect B2B Milestone Escrow

## 1. Purpose
`milestone_escrow.ak` is a Plutus V3 spending validator for B2B commercial supply contracts on Cardano. It locks ADA or Cardano Native Stablecoins (`USDM`, `DJED`, `USDA`) across multiple delivery milestones, secured by a **Blake2b-256 commit-reveal hash-lock** and composed with **ContractsLibrary** (`linear_vesting`, `settings`, `fee_cap`).

## 2. On-Chain Data Types

### `EscrowDatum`
| Field | Type | Description |
| :--- | :--- | :--- |
| `buyer` | `VerificationKeyHash` | Buyer key hash authorized to release milestones and claim expired refunds. |
| `seller` | `VerificationKeyHash` | Supplier key hash receiving milestone payouts (`buyer != seller`). |
| `arbiter` | `VerificationKeyHash` | Dispute arbiter key hash authorized to release milestones or split funds. |
| `asset_policy` | `PolicyId` | `#""` for ADA, or 28-byte Policy ID for native stablecoins. |
| `asset_name` | `ByteArray` | `#""` for ADA, or native asset name. |
| `milestone_amount` | `Int` | Quantity of the configured asset released per milestone (`> 0`). |
| `milestones_remaining` | `Int` | Remaining unreleased milestones (`>= 1`). |
| `deadline` | `Int` | POSIX time (ms) after which `buyer` may execute `RefundExpired`. |
| `invoice_ref` | `ByteArray` | B2B invoice / purchase order reference. |
| `delivery_hash` | `ByteArray` | 32-byte `blake2b_256(preimage)` commitment (quantum-resistant hash-lock). |

### `EscrowAction` (Redeemer)
1. **`ReleaseMilestone { preimage: ByteArray }`**
   - Signed by `buyer` OR `arbiter` (`extra_signatories` / Conway required signer).
   - `blake2b_256(preimage) == datum.delivery_hash`.
   - `seller` receives at least `datum.milestone_amount` of `(asset_policy, asset_name)`.
   - If `milestones_remaining == 1` (final), `seller` must receive at least the full `locked_qty` (no overfund siphon).
   - If `milestones_remaining > 1`, a continuing output at the same script credential must carry the exact updated inline datum (`milestones_remaining - 1`, all other fields immutable), conserve `paid_to_seller + cont_qty == locked_qty`, keep at least `(milestones_remaining - 1) * milestone_amount` of the asset, and at least `1,500,000` lovelace.
2. **`RefundExpired`**
   - Signed by `buyer` (`extra_signatories`).
   - Transaction validity range is strictly after `datum.deadline`.
   - `buyer` receives at least the full `locked_qty` of `(asset_policy, asset_name)`.
3. **`DisputeResolve { buyer_bps: Int }`**
   - Signed by `arbiter` (`extra_signatories`).
   - `0 <= buyer_bps <= 10_000`.
   - Pays `buyer` at least `locked_qty * buyer_bps / 10_000` and `seller` at least `locked_qty - buyer_share`.
   - Exact conservation: `buyer_got + seller_got == locked_qty`.

## 3. Security Invariants
- **Distinct Parties:** `buyer != seller != arbiter` (all three roles are pairwise distinct).
- **Anti-Double-Satisfaction:** Every spend enforces `count_script_inputs(tx.inputs, own_cred) == 1`, preventing two escrow UTxOs from being satisfied by a single payout output.
- **Quantum-Resistant Commit-Reveal:** Release requires both Ed25519 signature and 32-byte `Blake2b-256` preimage disclosure.
- **Immutable Continuing Terms:** Continuing UTxO datum equality prevents tampering with `seller`, `arbiter`, `milestone_amount`, `asset_policy`, or `delivery_hash`.
- **Value Conservation on Release:**
  - Final release pays the seller the full `locked_qty`.
  - Partial release conserves value: `paid_to_seller + continuing_locked == locked_qty`.
- **Refund Conservation:** `RefundExpired` pays the buyer at least `locked_qty` of the escrowed asset.
- **Dispute Conservation:** On `DisputeResolve`, `buyer_got + seller_got == locked_qty`.

## 4. `ContractsLibrary` Composition
- **`linear_vesting` (`lockParts` / `claimParts`):** Locks post-delivery warranty retention funds for B2B suppliers.
- **`settings` (`settingsScript`):** Protocol governance parameter registry.
- **`fee_cap` (`feeCapScript`):** Treasury withdrawal fee ceiling guard.
