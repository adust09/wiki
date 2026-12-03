---
date: 2026-12-03
title: A catalogue of Ethereum formal-verification claims
---

[Ethereum Proof Atlas](https://github.com/NyxFoundation/ethereum-proof-atlas) is a read-only, source-pinned map of formal claims across Ethereum L1 and supporting infrastructure. It catalogues formal-verification work that already exists in public repositories. It does not derive claims from specifications, does not generate proofs, and does not promise to replay external proofs.

A claim is a coherent property about one or more subject artifacts, with assumptions, a dependency and axiom audit, applicability and limits. It is the primary unit — not a project, a paper or a repository. Claims describe specific subjects. They do not certify a whole component as safe. A panel that shows "0 claims" is a neutral count, not a judgement that something is unproved or unsafe.

# How a claim reaches the map

Every claim exists because a machine-checkable artifact already does. Ordinary tests, fuzzing runs, marketing claims, and a paper's claim of verification alone do not qualify. A formal specification or executable model is not a proof merely because it exists.

The curator pins the inspected source to an exact Git commit or SHA-256 digest and points at the precise theorem or verification location, never at a whole repository or a moving branch. The claim records its subject artifacts, the established property, assumptions, a dependency and axiom audit (including "unknown" where applicable), and limitations. It is then bound by hand to component instances in the architecture views, either as a direct subject or as a related model. Association is recorded correspondence, not something inferred from the graph.

Availability, correspondence review and replay are recorded separately as dated check records. Atlas-side replay is an observation about an entry, not a prerequisite the atlas fulfils for every entry. The initial bundle has not been used to replay the proofs it catalogues.

# What is in the catalogue

The first bundle contained three individually scoped claims, from gasper-lean4, formal-leanSpec and ArkLib. A later eight-repository audit, recorded in the repository on 2026-11-12, added eight claims and nine evidence records and brought the catalogue to 13 distinct claims. New bindings from that audit are related-model comparisons with explicit limitations, not protocol conformance or whole-component certification.

The map is organized as architecture views — Beacon Spec, Lean Spec and Execution Spec — each with its own component instances, relationships and claim bindings. Switching tabs does not leak claims or check results. Networking is recorded as view-scoped slices (transport, message domains, discovery, codec), each pinned to a specification location, not as a working protocol stack.

A deployed build is at [ethereum-proof-atlas.shoukitsuda.workers.dev](https://ethereum-proof-atlas.shoukitsuda.workers.dev). The catalogue will change as curators accept updates. The numbers above are those recorded in the repository documentation on 2026-11-12, not a promise about the live site on a later day.

# Checking the atlas locally

The atlas is an application that serves a packaged, immutable `data/atlas.json`. There is no editing API and no mutable runtime store. `datasetRevision` is the canonical SHA-256 digest of the bundle with that field itself omitted: an integrity check, not a signature.

Local verification does not need a Cloudflare account, a database, or a proof assistant. It needs Node.js 24.15+ (24.x LTS) and npm. From the repository:

```sh
npm ci
npm run verify
```

`npm run verify` runs dataset validation, unit and component tests, a coverage gate, the production build, and browser tests against the packaged Worker. These commands test the atlas. They do not execute Lean and they do not replay the external proofs.

To look at the packaged application locally:

```sh
npm run build
npm run preview
```

`npm run preview` serves the production-build Worker and browser assets on `http://127.0.0.1:4173`. Upstream proof repositories are watched hourly for new `main` heads; a change produces a draft pull request with a pinned, unpublished candidate. A curator has to inspect it, record the review, and merge. Open pull requests and human edits are not overwritten automatically.

The point of the atlas is to make existing, pinned claims inspectable — including their assumptions and limits — without turning a list of repositories into a safety guarantee.
