use aiken/collection/list
use aiken/crypto.{VerificationKeyHash, blake2b_256}
use aiken/interval
use aiken/primitive/bytearray
use cardano/address.{Credential, VerificationKey, from_verification_key}
use cardano/assets.{PolicyId, ada_asset_name, ada_policy_id, lovelace_of, quantity_of}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
  find_input, placeholder,
}
use helpers.{mock_output_reference}

/// Datum stored at the B2B Milestone Escrow script address.
/// Supports both ADA (`asset_policy = #""`, `asset_name = #""`) and
/// Cardano native stablecoins (e.g. USDM, DJED, USDA).
pub type EscrowDatum {
  buyer: VerificationKeyHash,
  seller: VerificationKeyHash,
  arbiter: VerificationKeyHash,
  asset_policy: PolicyId,
  asset_name: ByteArray,
  milestone_amount: Int,
  milestones_remaining: Int,
  deadline: Int,
  invoice_ref: ByteArray,
  /// Blake2b-256 commitment of the milestone delivery preimage (quantum-resistant hash-lock).
  delivery_hash: ByteArray,
}

/// Actions supported by the B2B Milestone Escrow validator.
pub type EscrowAction {
  /// Approve and release one milestone (`milestone_amount` of the configured asset)
  /// to `seller`, requiring both an authorized Ed25519 signature and the valid
  /// `preimage` whose `blake2b_256` digest matches `datum.delivery_hash`.
  ReleaseMilestone { preimage: ByteArray }
  /// Reclaim remaining locked funds by `buyer` after `deadline`.
  RefundExpired
  /// Arbiter-mediated resolution splitting locked asset by `buyer_bps` (0..10000).
  DisputeResolve { buyer_bps: Int }
}

fn asset_quantity(val, policy: PolicyId, name: ByteArray) -> Int {
  if policy == ada_policy_id && name == ada_asset_name {
    lovelace_of(val)
  } else {
    quantity_of(val, policy, name)
  }
}

fn asset_paid_to(
  outputs: List<Output>,
  pkh: VerificationKeyHash,
  policy: PolicyId,
  name: ByteArray,
) -> Int {
  let target_cred = VerificationKey(pkh)
  list.foldl(
    outputs,
    0,
    fn(out, acc) {
      if out.address.payment_credential == target_cred {
        acc + asset_quantity(out.value, policy, name)
      } else {
        acc
      }
    },
  )
}

fn count_script_inputs(
  inputs: List<Input>,
  own_address_credential: Credential,
) -> Int {
  list.foldl(
    inputs,
    0,
    fn(inp, acc) {
      if inp.output.address.payment_credential == own_address_credential {
        acc + 1
      } else {
        acc
      }
    },
  )
}

fn find_continuing_output(
  outputs: List<Output>,
  own_address_credential: Credential,
) -> Option<Output> {
  list.find(
    outputs,
    fn(out) { out.address.payment_credential == own_address_credential },
  )
}

validator milestone_escrow {
  spend(
    datum_opt: Option<EscrowDatum>,
    redeemer: EscrowAction,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum_opt
    expect Some(own_input) = find_input(tx.inputs, own_ref)
    let own_cred = own_input.output.address.payment_credential
    let locked_qty =
      asset_quantity(
        own_input.output.value,
        datum.asset_policy,
        datum.asset_name,
      )

    expect datum.milestone_amount > 0
    expect datum.milestones_remaining >= 1
    expect datum.buyer != datum.seller
    expect datum.buyer != datum.arbiter
    expect datum.seller != datum.arbiter
    expect bytearray.length(datum.delivery_hash) == 32
    // Prevent Double Satisfaction: only one escrow UTxO from this validator per tx.
    expect count_script_inputs(tx.inputs, own_cred) == 1

    when redeemer is {
      ReleaseMilestone { preimage } -> {
        let authorized =
          list.has(tx.extra_signatories, datum.buyer) || list.has(
            tx.extra_signatories,
            datum.arbiter,
          )
        let hash_lock_ok = blake2b_256(preimage) == datum.delivery_hash
        let paid_to_seller =
          asset_paid_to(
            tx.outputs,
            datum.seller,
            datum.asset_policy,
            datum.asset_name,
          )
        let seller_paid = paid_to_seller >= datum.milestone_amount

        if datum.milestones_remaining == 1 {
          // Final release: all locked asset must go to seller (blocks overfund siphon).
          authorized && hash_lock_ok && paid_to_seller >= locked_qty
        } else {
          expect Some(cont_out) = find_continuing_output(tx.outputs, own_cred)
          expect InlineDatum(raw_next) = cont_out.datum
          expect next_datum: EscrowDatum = raw_next
          let expected_next =
            EscrowDatum {
              ..datum,
              milestones_remaining: datum.milestones_remaining - 1,
            }
          let min_remaining =
            ( datum.milestones_remaining - 1 ) * datum.milestone_amount
          let cont_qty =
            asset_quantity(
              cont_out.value,
              datum.asset_policy,
              datum.asset_name,
            )
          let conserved = paid_to_seller + cont_qty == locked_qty
          let enough_locked =
            cont_qty >= min_remaining && lovelace_of(cont_out.value) >= 1_500_000
          authorized && hash_lock_ok && seller_paid && conserved && next_datum == expected_next && enough_locked
        }
      }

      RefundExpired -> {
        let signed_by_buyer = list.has(tx.extra_signatories, datum.buyer)
        let after_deadline =
          interval.is_entirely_after(tx.validity_range, datum.deadline)
        let buyer_refunded =
          asset_paid_to(
            tx.outputs,
            datum.buyer,
            datum.asset_policy,
            datum.asset_name,
          ) >= locked_qty
        signed_by_buyer && after_deadline && buyer_refunded
      }

      DisputeResolve { buyer_bps } -> {
        let signed_by_arbiter = list.has(tx.extra_signatories, datum.arbiter)
        let valid_bps = buyer_bps >= 0 && buyer_bps <= 10_000
        let buyer_share = locked_qty * buyer_bps / 10_000
        let seller_share = locked_qty - buyer_share
        let buyer_got =
          asset_paid_to(
            tx.outputs,
            datum.buyer,
            datum.asset_policy,
            datum.asset_name,
          )
        let seller_got =
          asset_paid_to(
            tx.outputs,
            datum.seller,
            datum.asset_policy,
            datum.asset_name,
          )
        let buyer_ok = buyer_share == 0 || buyer_got >= buyer_share
        let seller_ok = seller_share == 0 || seller_got >= seller_share
        let conserved = buyer_got + seller_got == locked_qty
        signed_by_arbiter && valid_bps && buyer_ok && seller_ok && conserved
      }
    }
  }

  else(_) {
    fail
  }
}

// -------------------------------- TESTS ---------------------------------------

const buyer_pkh = #"11111111111111111111111111111111111111111111111111111111"

const seller_pkh = #"22222222222222222222222222222222222222222222222222222222"

const arbiter_pkh = #"33333333333333333333333333333333333333333333333333333333"

const script_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const usdm_policy = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const usdm_name = "USDM"

const test_preimage = "thinkconnect-delivery-proof-001"

fn make_ada_datum(remaining: Int) -> EscrowDatum {
  EscrowDatum {
    buyer: buyer_pkh,
    seller: seller_pkh,
    arbiter: arbiter_pkh,
    asset_policy: ada_policy_id,
    asset_name: ada_asset_name,
    milestone_amount: 50_000_000,
    milestones_remaining: remaining,
    deadline: 1_797_000_000_000,
    invoice_ref: "INV-TC-2026-001",
    delivery_hash: blake2b_256(test_preimage),
  }
}

fn make_usdm_datum(remaining: Int) -> EscrowDatum {
  EscrowDatum {
    buyer: buyer_pkh,
    seller: seller_pkh,
    arbiter: arbiter_pkh,
    asset_policy: usdm_policy,
    asset_name: usdm_name,
    milestone_amount: 1_000_000_000,
    milestones_remaining: remaining,
    deadline: 1_797_000_000_000,
    invoice_ref: "INV-TC-USDM-001",
    delivery_hash: blake2b_256(test_preimage),
  }
}

fn script_input_val(ref: OutputReference, datum: EscrowDatum, val) -> Input {
  Input {
    output_reference: ref,
    output: Output {
      address: address.from_script(script_hash),
      value: val,
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn pkh_output_val(pkh: VerificationKeyHash, val) -> Output {
  Output {
    address: from_verification_key(pkh),
    value: val,
    datum: NoDatum,
    reference_script: None,
  }
}

test success_release_partial_milestone_ada() {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(2)
  let d1 = make_ada_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [
        pkh_output_val(seller_pkh, assets.from_lovelace(50_000_000)),
        Output {
          address: address.from_script(script_hash),
          value: assets.from_lovelace(50_000_000),
          datum: InlineDatum(d1),
          reference_script: None,
        },
      ],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(
    Some(d0),
    ReleaseMilestone { preimage: test_preimage },
    ref,
    tx,
  )
}

test success_release_partial_milestone_stablecoin() {
  let ref = mock_output_reference(0)
  let d0 = make_usdm_datum(2)
  let d1 = make_usdm_datum(1)
  let locked_val =
    assets.merge(
      assets.from_lovelace(2_000_000),
      assets.from_asset(usdm_policy, usdm_name, 2_000_000_000),
    )
  let paid_val =
    assets.merge(
      assets.from_lovelace(1_500_000),
      assets.from_asset(usdm_policy, usdm_name, 1_000_000_000),
    )
  let cont_val =
    assets.merge(
      assets.from_lovelace(2_000_000),
      assets.from_asset(usdm_policy, usdm_name, 1_000_000_000),
    )
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, locked_val)],
      outputs: [
        pkh_output_val(seller_pkh, paid_val),
        Output {
          address: address.from_script(script_hash),
          value: cont_val,
          datum: InlineDatum(d1),
          reference_script: None,
        },
      ],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(
    Some(d0),
    ReleaseMilestone { preimage: test_preimage },
    ref,
    tx,
  )
}

test success_release_final_milestone() {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(50_000_000))],
      outputs: [pkh_output_val(seller_pkh, assets.from_lovelace(50_000_000))],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(
    Some(d0),
    ReleaseMilestone { preimage: test_preimage },
    ref,
    tx,
  )
}

test fail_release_unauthorized_seller_only() fail {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(50_000_000))],
      outputs: [pkh_output_val(seller_pkh, assets.from_lovelace(50_000_000))],
      extra_signatories: [seller_pkh],
    }
  milestone_escrow.spend(
    Some(d0),
    ReleaseMilestone { preimage: test_preimage },
    ref,
    tx,
  )
}

test fail_release_wrong_hash_preimage() fail {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(50_000_000))],
      outputs: [pkh_output_val(seller_pkh, assets.from_lovelace(50_000_000))],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(
    Some(d0),
    ReleaseMilestone { preimage: "wrong-secret" },
    ref,
    tx,
  )
}

test fail_continuing_datum_tampered() fail {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(2)
  let tampered_d1 =
    EscrowDatum { ..make_ada_datum(1), seller: arbiter_pkh }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [
        pkh_output_val(seller_pkh, assets.from_lovelace(50_000_000)),
        Output {
          address: address.from_script(script_hash),
          value: assets.from_lovelace(50_000_000),
          datum: InlineDatum(tampered_d1),
          reference_script: None,
        },
      ],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(
    Some(d0),
    ReleaseMilestone { preimage: test_preimage },
    ref,
    tx,
  )
}

test fail_continuing_underfunded() fail {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(2)
  let d1 = make_ada_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [
        pkh_output_val(seller_pkh, assets.from_lovelace(50_000_000)),
        Output {
          address: address.from_script(script_hash),
          value: assets.from_lovelace(10_000_000),
          datum: InlineDatum(d1),
          reference_script: None,
        },
      ],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(
    Some(d0),
    ReleaseMilestone { preimage: test_preimage },
    ref,
    tx,
  )
}

test success_refund_after_deadline() {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(2)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [pkh_output_val(buyer_pkh, assets.from_lovelace(100_000_000))],
      extra_signatories: [buyer_pkh],
      validity_range: interval.after(1_797_000_000_001),
    }
  milestone_escrow.spend(Some(d0), RefundExpired, ref, tx)
}

test fail_refund_before_deadline() fail {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(2)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [pkh_output_val(buyer_pkh, assets.from_lovelace(100_000_000))],
      extra_signatories: [buyer_pkh],
      validity_range: interval.after(1_796_999_000_000),
    }
  milestone_escrow.spend(Some(d0), RefundExpired, ref, tx)
}

test success_dispute_resolve_arbiter_split() {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(2)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [
        pkh_output_val(buyer_pkh, assets.from_lovelace(40_000_000)),
        pkh_output_val(seller_pkh, assets.from_lovelace(60_000_000)),
      ],
      extra_signatories: [arbiter_pkh],
    }
  milestone_escrow.spend(Some(d0), DisputeResolve { buyer_bps: 4000 }, ref, tx)
}

test fail_dispute_resolve_without_arbiter() fail {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(2)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [
        pkh_output_val(buyer_pkh, assets.from_lovelace(40_000_000)),
        pkh_output_val(seller_pkh, assets.from_lovelace(60_000_000)),
      ],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(Some(d0), DisputeResolve { buyer_bps: 4000 }, ref, tx)
}

test fail_double_satisfaction_two_script_inputs() fail {
  let ref0 = mock_output_reference(0)
  let ref1 = mock_output_reference(1)
  let d0 = make_ada_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        script_input_val(ref0, d0, assets.from_lovelace(50_000_000)),
        script_input_val(ref1, d0, assets.from_lovelace(50_000_000)),
      ],
      outputs: [pkh_output_val(seller_pkh, assets.from_lovelace(50_000_000))],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(
    Some(d0),
    ReleaseMilestone { preimage: test_preimage },
    ref0,
    tx,
  )
}

test fail_release_final_overfund_siphon() fail {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [pkh_output_val(seller_pkh, assets.from_lovelace(50_000_000))],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(
    Some(d0),
    ReleaseMilestone { preimage: test_preimage },
    ref,
    tx,
  )
}

test fail_release_partial_overfund_not_conserved() fail {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(2)
  let d1 = make_ada_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(150_000_000))],
      outputs: [
        pkh_output_val(seller_pkh, assets.from_lovelace(50_000_000)),
        Output {
          address: address.from_script(script_hash),
          value: assets.from_lovelace(50_000_000),
          datum: InlineDatum(d1),
          reference_script: None,
        },
      ],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(
    Some(d0),
    ReleaseMilestone { preimage: test_preimage },
    ref,
    tx,
  )
}

test success_release_final_pays_full_locked() {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [pkh_output_val(seller_pkh, assets.from_lovelace(100_000_000))],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(
    Some(d0),
    ReleaseMilestone { preimage: test_preimage },
    ref,
    tx,
  )
}

test fail_dispute_bps_above_10000() fail {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(2)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [
        pkh_output_val(buyer_pkh, assets.from_lovelace(100_000_000)),
      ],
      extra_signatories: [arbiter_pkh],
    }
  milestone_escrow.spend(Some(d0), DisputeResolve { buyer_bps: 10001 }, ref, tx)
}

test fail_refund_does_not_pay_buyer() fail {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(2)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [pkh_output_val(seller_pkh, assets.from_lovelace(100_000_000))],
      extra_signatories: [buyer_pkh],
      validity_range: interval.after(1_797_000_000_001),
    }
  milestone_escrow.spend(Some(d0), RefundExpired, ref, tx)
}

test fail_dispute_not_conserved() fail {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(2)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [
        pkh_output_val(buyer_pkh, assets.from_lovelace(40_000_000)),
        pkh_output_val(seller_pkh, assets.from_lovelace(50_000_000)),
      ],
      extra_signatories: [arbiter_pkh],
    }
  milestone_escrow.spend(Some(d0), DisputeResolve { buyer_bps: 4000 }, ref, tx)
}

test success_dispute_exact_conservation() {
  let ref = mock_output_reference(0)
  let d0 = make_ada_datum(2)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input_val(ref, d0, assets.from_lovelace(100_000_000))],
      outputs: [
        pkh_output_val(buyer_pkh, assets.from_lovelace(40_000_000)),
        pkh_output_val(seller_pkh, assets.from_lovelace(60_000_000)),
      ],
      extra_signatories: [arbiter_pkh],
    }
  milestone_escrow.spend(Some(d0), DisputeResolve { buyer_bps: 4000 }, ref, tx)
}
