use aiken/collection/list
use aiken/crypto.{VerificationKeyHash, blake2b_256}
use aiken/interval
use aiken/primitive/bytearray
use cardano/address.{Credential, from_verification_key}
use cardano/assets.{lovelace_of}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
  find_input, placeholder,
}
use helpers.{mock_output_reference}

/// Datum stored at the B2B Milestone Escrow script address.
pub type EscrowDatum {
  buyer: VerificationKeyHash,
  seller: VerificationKeyHash,
  arbiter: VerificationKeyHash,
  milestone_amount: Int,
  milestones_remaining: Int,
  deadline: Int,
  invoice_ref: ByteArray,
  /// Blake2b-256 commitment of the milestone delivery preimage (quantum-resistant hash-lock).
  delivery_hash: ByteArray,
}

/// Actions supported by the B2B Milestone Escrow validator.
pub type EscrowAction {
  /// Approve and release one milestone (`milestone_amount` lovelace) to `seller`,
  /// requiring both an authorized Ed25519 signature and the valid `preimage`
  /// whose `blake2b_256` digest matches `datum.delivery_hash`.
  ReleaseMilestone { preimage: ByteArray }
  /// Reclaim remaining locked funds by `buyer` after `deadline`.
  RefundExpired
  /// Arbiter-mediated resolution splitting locked funds by `buyer_bps` (0..10000).
  DisputeResolve { buyer_bps: Int }
}

fn lovelace_paid_to(
  outputs: List<Output>,
  pkh: VerificationKeyHash,
) -> Int {
  let target = from_verification_key(pkh)
  list.foldl(
    outputs,
    0,
    fn(out, acc) {
      if out.address == target {
        acc + lovelace_of(out.value)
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
    let locked_lovelace = lovelace_of(own_input.output.value)

    expect datum.milestone_amount > 0
    expect datum.milestones_remaining >= 1
    expect datum.buyer != datum.seller
    expect bytearray.length(datum.delivery_hash) == 32

    when redeemer is {
      ReleaseMilestone { preimage } -> {
        let authorized =
          list.has(tx.extra_signatories, datum.buyer) || list.has(
            tx.extra_signatories,
            datum.arbiter,
          )
        let hash_lock_ok = blake2b_256(preimage) == datum.delivery_hash
        let paid_to_seller = lovelace_paid_to(tx.outputs, datum.seller)
        let seller_paid = paid_to_seller >= datum.milestone_amount

        if datum.milestones_remaining == 1 {
          authorized && hash_lock_ok && seller_paid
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
          let enough_locked = lovelace_of(cont_out.value) >= min_remaining
          authorized && hash_lock_ok && seller_paid && next_datum == expected_next && enough_locked
        }
      }

      RefundExpired -> {
        let signed_by_buyer = list.has(tx.extra_signatories, datum.buyer)
        let after_deadline =
          interval.is_entirely_after(tx.validity_range, datum.deadline)
        signed_by_buyer && after_deadline
      }

      DisputeResolve { buyer_bps } -> {
        let signed_by_arbiter = list.has(tx.extra_signatories, datum.arbiter)
        let valid_bps = buyer_bps >= 0 && buyer_bps <= 10_000
        let buyer_share = locked_lovelace * buyer_bps / 10_000
        let seller_share = locked_lovelace - buyer_share
        let buyer_ok =
          buyer_share == 0 || lovelace_paid_to(tx.outputs, datum.buyer) >= buyer_share
        let seller_ok =
          seller_share == 0 || lovelace_paid_to(tx.outputs, datum.seller) >= seller_share
        signed_by_arbiter && valid_bps && buyer_ok && seller_ok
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

const test_preimage = "thinkconnect-delivery-proof-001"

fn make_datum(remaining: Int) -> EscrowDatum {
  EscrowDatum {
    buyer: buyer_pkh,
    seller: seller_pkh,
    arbiter: arbiter_pkh,
    milestone_amount: 50_000_000,
    milestones_remaining: remaining,
    deadline: 1_797_000_000_000,
    invoice_ref: "INV-TC-2026-001",
    delivery_hash: blake2b_256(test_preimage),
  }
}

fn script_input(ref: OutputReference, datum: EscrowDatum, lovelace: Int) -> Input {
  Input {
    output_reference: ref,
    output: Output {
      address: address.from_script(script_hash),
      value: assets.from_lovelace(lovelace),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn pkh_output(pkh: VerificationKeyHash, lovelace: Int) -> Output {
  Output {
    address: from_verification_key(pkh),
    value: assets.from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

test success_release_partial_milestone() {
  let ref = mock_output_reference(0)
  let d0 = make_datum(2)
  let d1 = make_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input(ref, d0, 100_000_000)],
      outputs: [
        pkh_output(seller_pkh, 50_000_000),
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

test success_release_final_milestone() {
  let ref = mock_output_reference(0)
  let d0 = make_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input(ref, d0, 50_000_000)],
      outputs: [pkh_output(seller_pkh, 50_000_000)],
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
  let d0 = make_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input(ref, d0, 50_000_000)],
      outputs: [pkh_output(seller_pkh, 50_000_000)],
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
  let d0 = make_datum(1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input(ref, d0, 50_000_000)],
      outputs: [pkh_output(seller_pkh, 50_000_000)],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(
    Some(d0),
    ReleaseMilestone { preimage: "wrong-secret" },
    ref,
    tx,
  )
}

test success_refund_after_deadline() {
  let ref = mock_output_reference(0)
  let d0 = make_datum(2)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input(ref, d0, 100_000_000)],
      outputs: [pkh_output(buyer_pkh, 98_000_000)],
      extra_signatories: [buyer_pkh],
      validity_range: interval.after(1_797_000_000_001),
    }
  milestone_escrow.spend(Some(d0), RefundExpired, ref, tx)
}

test fail_refund_before_deadline() fail {
  let ref = mock_output_reference(0)
  let d0 = make_datum(2)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input(ref, d0, 100_000_000)],
      outputs: [pkh_output(buyer_pkh, 98_000_000)],
      extra_signatories: [buyer_pkh],
      validity_range: interval.after(1_796_999_000_000),
    }
  milestone_escrow.spend(Some(d0), RefundExpired, ref, tx)
}

test success_dispute_resolve_arbiter_split() {
  let ref = mock_output_reference(0)
  let d0 = make_datum(2)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input(ref, d0, 100_000_000)],
      outputs: [
        pkh_output(buyer_pkh, 40_000_000),
        pkh_output(seller_pkh, 60_000_000),
      ],
      extra_signatories: [arbiter_pkh],
    }
  milestone_escrow.spend(Some(d0), DisputeResolve { buyer_bps: 4000 }, ref, tx)
}

test fail_dispute_resolve_without_arbiter() fail {
  let ref = mock_output_reference(0)
  let d0 = make_datum(2)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [script_input(ref, d0, 100_000_000)],
      outputs: [
        pkh_output(buyer_pkh, 40_000_000),
        pkh_output(seller_pkh, 60_000_000),
      ],
      extra_signatories: [buyer_pkh],
    }
  milestone_escrow.spend(Some(d0), DisputeResolve { buyer_bps: 4000 }, ref, tx)
}
