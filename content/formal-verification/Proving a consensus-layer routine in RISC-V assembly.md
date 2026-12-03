---
date: 2026-12-03
title: Proving a consensus-layer routine in RISC-V assembly
---

The Ethereum consensus layer runs `state_transition` on every block and `process_epoch` once per epoch (every 32 slots, 6.4 minutes). Correctness today rests on several independent client implementations reaching the same result. A participant that cannot run a node — a light client, a bridge, a rollup contract — cannot check that result and instead trusts a sync committee's signatures.

[cl-asm](https://github.com/NyxFoundation/cl-asm) is an attempt at a different split. A zkVM proves that a particular RISC-V program ran. Lean proves that this program implements a specified transition. Neither claim then depends on a client implementation. The first target is `weigh_justification_and_finalization`: it is the consensus conclusion (which checkpoint is final) and it contains no hashing and no signature checks, so the whole pipeline can be exercised end to end.

The typed assembly, machine semantics, encoding and source emission live in a separate library, [LeanAsm](https://github.com/NyxFoundation/LeanAsm). `cl-asm` and [ssz-asm](https://github.com/NyxFoundation/ssz-asm) are consumers of that foundation. The design follows the verified macro-assembly approach of [evm-asm](https://github.com/Verified-zkEVM/evm-asm), without taking on EVM programs or a zkVM execution environment as part of the portable core.

# What the `weigh` routine does

In the beacon state transition, vote counting and finality sit inside epoch processing:

```text
process_epoch
  process_justification_and_finalization
    total / previous-target / current-target balances
      aggregated from participation flags
    weigh_justification_and_finalization(state, total, prev, cur)   ◄── cl-asm
```

The routine receives three balances and a compact state, reads at most two entries of `block_roots`, and writes `justification_bits`, the two justified checkpoints, and `finalized_checkpoint`. Signature verification happens earlier, in `process_attestation` and at block entry. Balance aggregation happens in the caller. The routine itself performs no cryptography: roots are copied as opaque 32-byte values.

The internal state region is 136 bytes. It is an ABI layout, not the SSZ layout of the full `BeaconState`. The arguments arrive in `a0`–`a5` (state pointer, read-only `block_roots` pointer, the three balances, and scratch). Results are written in place. The mainnet preset is fixed at build time: $S = 32$ slots per epoch and $N = 8192$ historical roots.

# What is proved, and what is only tested

The v0 `weigh` routine is 175 RV64 instructions (700 bytes). Its Lean contract proves the specified state transition, resource preservation, and return within 175 steps. The same bytes run as a ZisK zkVM guest.

A standalone `aggregate` routine computes the caller's three balances in 78 RV64 instructions (312 bytes), with a proved bound of $52N + 24$ steps. Its generated ELF is checked against the pinned official reference. Its ZisK integration is not yet included.

The Lean proofs cover the modeled instruction sequence. ELF generation, loading, the interpreter conversion, and the ZisK wrapper are checked by tests, not proved. The accurate description of the artifact is an ELF generated from instruction sequences proved in the model and validated through tests, not an ELF whose correctness is formally proved. The correspondence between the official Python operation and the Lean conditions is also not claimed to be machine-proved; that translation is validated by a mapping to the reference, review of the conditions, and comparison tests.

The reference function is pinned to the Phase 0 specification at [consensus-specs `530cf56`](https://github.com/ethereum/consensus-specs/blob/530cf56a3920dc048900b4b7a408b3acd71331fa/specs/phase0/beacon-chain.md#justification-and-finalization). Referencing this function does not mean implementing all of Phase 0 or the entire current consensus layer.

# A small piece of real code

Epoch-from-slot is a two-instruction helper. Because $S = 32$ is a fixed positive constant, the quotient is a right shift by 5. This is real code from [`ClAsm/EpochAtSlot.lean`](https://github.com/NyxFoundation/cl-asm/blob/main/ClAsm/EpochAtSlot.lean):

```lean
def program (state dst : Reg) : Program :=
  [.LD dst state 0, .SRLI dst dst 5]

def epoch (slot : Word) : Word := slot >>> (5 : Nat)

theorem epoch_toNat (slot : Word) :
    (epoch slot).toNat = slot.toNat / Layout.slotsPerEpoch := by
  simp [epoch, Layout.slotsPerEpoch, BitVec.toNat_ushiftRight, Nat.shiftRight_eq_div_pow]
```

The layout constants that this theorem refers to are also real code, from [`ClAsm/Layout.lean`](https://github.com/NyxFoundation/cl-asm/blob/main/ClAsm/Layout.lean):

```lean
def slotsPerEpoch : Nat := 32
def slotsPerHistoricalRoot : Nat := 8192
def stateBytes : Nat := 136
```

The same file records that the state, root array and scratch regions are pairwise disjoint and 8-byte aligned, and that executable code sits outside the model's writable data windows.

# Why this shape, and what is next

`weigh` was a good first target because the pipeline could be closed without waiting on hash precompiles or signature verification. The next cost driver, recorded in the repository roadmap, is loops over the validator set. `aggregate` already has a Lean proof and an ELF runner; integrating that proved routine into the zkVM guest is the first recommended step.

The longer lean Ethereum direction, as the same roadmap states it, changes two of the remaining obstacles. The execution layer would be proved by a zkEVM, so the consensus client verifies a proof instead of executing the payload. BLS would be replaced by hash-based XMSS signatures whose verification is aggregated in a minimal zkVM. What an attester would still perform unproven is the consensus-layer state transition itself: counting votes, justifying, finalizing, and updating the validator set, together with recursive verification of the other proofs. That is a statement of direction in the repository, not a claim that this work is done.

[ssz-asm](https://github.com/NyxFoundation/ssz-asm) is the sibling consumer that emits `serialize`, `deserialize` and `hash_tree_root` on RV64. It is experimental and unproved: its execution tests are not Lean correctness proofs.

To build and check `cl-asm` locally, the repository README lists the commands (`lake` build, axiom check, official-reference tests). Lean 4.33.0 is pinned, and GNU RISC-V binutils plus a RISC-V `clang` are required for the ZisK guest.
