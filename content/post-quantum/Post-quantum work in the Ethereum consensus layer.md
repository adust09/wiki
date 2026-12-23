---
date: 2026-12-04
title: Post-quantum work in the Ethereum consensus layer
description: "An introduction to my consensus-layer post-quantum work: an inventory of PQ P2P migrations, formalization findings around XMSS keys in leanSpec, and talks at the EF GPS event in Cambridge and BSAQ2026."
socialDescription: "A short introduction to post-quantum work on Ethereum's consensus layer: P2P inventory, XMSS-related formalization, and recent talks."
---

This note collects the post-quantum work I have been doing on Ethereum's consensus layer, with Nyx Foundation.

Replacing validator BLS signatures with a hash-based scheme such as leanXMSS does not, by itself, update the networking identities and handshakes used by ENRs, Discovery v5, libp2p Peer IDs, or QUIC/TLS. That gap is what the inventory below is about. A separate line of work looks at signatures and the specification: formalizing leanSpec, proving properties of a hash-based encoding, and building an experimental consensus client that already uses XMSS.

# The networking inventory

On 27 October 2026 I posted [Inventory of PQ P2P Migrations in the Consensus Layer](https://ethresear.ch/t/inventory-of-pq-p2p-migrations-in-the-consensus-layer/26183) on ethresear.ch.

Ethereum consensus-layer networking has no adopted post-quantum migration profile. The post maps three linked targets, without selecting an algorithm, encoding, or activation schedule:

1. Discovery: ENR signatures, Discovery identity proofs, and Discovery key exchange.
2. Connection key exchange: TLS 1.3 key agreement inside QUIC.
3. Connection authentication: libp2p TLS identity binding and TLS `CertificateVerify`.

The main constraints are structural. An ENR is limited to 300 bytes. A Discovery v5 packet is limited to 1,280 bytes. The current secp256k1 ENR signature is 64 bytes; a compressed public key is 33 bytes. ML-DSA-44, used only as a size example, already has a 1,312-byte public key and a 2,420-byte signature, so it cannot be dropped into the current record. Hybrid key exchange can protect session secrets earlier, but it does not authenticate the peer.

The inventory is scoped to consensus-layer networking over libp2p and QUIC. The execution layer, which uses devp2p, and the TCP/Noise fallback are outside the handshake analysis. They still need compatible migration work; a QUIC-only scope is an analytical boundary, not a deployment proposal.

Hash-based signatures are being promoted for consensus signatures, but the P2P size limits make lattice-based schemes the practical candidates discussed for networking. That is a tendency in the inventory, not a selection.

The post said a concrete Discovery v5 migration plan would come next. I have not published that follow-up yet.

# Signatures, the specification, and a client

[leanSpec](https://github.com/leanEthereum/leanSpec) is the Python reference for Lean Consensus. While writing a Lean 4 model of it in [formal-leanSpec](https://github.com/NyxFoundation/formal-leanSpec), I found that the registry documented distinct attestation and proposal keys — so one validator can sign both in the same slot without reusing XMSS one-time state — but `from_yaml` never compared the two keys. I filed this as [leanSpec#1184](https://github.com/leanEthereum/leanSpec/issues/1184) and added the check in [pull request #1185](https://github.com/leanEthereum/leanSpec/pull/1185). A same-key manifest is an operator misconfiguration, not a remote attack. I wrote up this issue, and several others, in [Bugs found while formalizing leanSpec](/formal-verification/Bugs-found-while-formalizing-leanSpec).

[Verity](https://github.com/NyxFoundation/verity) is Nyx Foundation's experimental Lean Consensus client. It is not ready for production. The current path is Rust-first, checked against leanSpec fixtures. It includes post-quantum XMSS signing and verification through [leanSig](https://github.com/leanEthereum/leanSig), and aggregate proofs through [leanVM](https://github.com/leanEthereum/leanVM). leanSig itself is Lean Ethereum work, not a Nyx project.

Separately, [tsl-formal-verification](https://github.com/NyxFoundation/tsl-formal-verification) is a Lean 4 formalization of the Top Single Layer encoding from the paper “[At the Top of the Hypercube](https://eprint.iacr.org/2025/889)”, used in hash-based signatures. The proof that the encoding is incomparable is done; the target-collision-resistance statement is still in progress. Nyx also described this work, and a CANS 2025 poster, in a [4 November 2025 press release](https://prtimes.jp/main/html/rd/p/000000005.000170100.html).

I also published [leansig-zkvm-bench](https://github.com/adust09/leansig-zkvm-bench), which compares zkVM proving times for leanSig XMSS verification across several systems. The configuration recorded in the repository is tree height 18, Poseidon2 over KoalaBear, and TargetSum W=1.

# Talks

On 9 October 2026 I gave the talk “Definition and Standardization of Post-Quantum (PQ) Cryptography Readiness in Blockchain” at Operational Resilience and Network Security of Layer 1 Networks, an Ethereum Foundation Global Policy Strategy event, in the Beves Room at King’s College, Cambridge. A fireside chat on PQ cryptography followed, with Mitchell Travers (Soulbis) and Prof. Shinichiro Matsuo (Georgetown University), then a roundtable on PQ and decentralization for layer-1 networks.

On 30 November 2026 I spoke at BSAQ2026, a workshop on securing blockchain systems in the age of quantum computers, co-organized by the University of Tokyo’s Institute of Industrial Science and BGIN, at the Komaba Research Campus. The talk was an overview of where Ethereum stands on post-quantum migration, and a proposal on how PQ readiness could be evaluated.

On 21 December 2026 I will give a lecture, 「Ethereumにおける耐量子移行と形式検証」, in Kindai University’s Faculty of Informatics “Blockchain” course (13:15–14:45, Asia/Tokyo). The [slides](https://docs.google.com/presentation/d/1MonvAjmy6SLv2IvdudW6Za2VDC5UhQbY_BtE-mNES-8/edit) are a teaching overview, based on public material and our research. They are not an official Ethereum Foundation presentation.

At Devcon 8 in Mumbai I also gave “Building Resilient Ethereum: Networking, PQ Security & Verified Consensus”, a Resilient Networking Hub workshop with Manu Sheel Gupta, and a lightning talk on [hs-libp2p](https://github.com/adust09/hs-libp2p), a Haskell implementation of libp2p. hs-libp2p is not Ethereum-only. I have not published a post-quantum profile for it.

# Related notes

An earlier page, [Post-Quantum Cryptography in Ethereum](/PQC/pq-eth), is a 2025 reading note on deployment options discussed at the time, including Falcon as a candidate for transaction signatures. It is not an account of the work above.

[libp2p-fv](https://github.com/NyxFoundation/libp2p-fv) and [p2p-asm](https://github.com/NyxFoundation/p2p-asm) are related formal-verification work on consensus-layer networking (GossipSub over QUIC, and a Lean 4 formalization of libp2p over QUIC). They are not a post-quantum migration profile.
