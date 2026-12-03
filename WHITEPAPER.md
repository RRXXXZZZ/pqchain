---
title: "PQChain: A Peer-to-Peer Electronic Cash System with Post-Quantum Signatures"
author: "PQChain Project"
date: "December 2026"
---

**Abstract.** We propose a peer-to-peer electronic cash system in which one party can pay another directly. Transactions use ML-DSA-44, a module-lattice digital signature scheme, to prove that the payer is authorized to spend earlier outputs. Signatures cannot resolve conflicting payments, so nodes order transactions in blocks linked by proof of work and treat the valid chain with the most cumulative work as their common history. Rewriting that history requires redoing the work of the affected block and its successors. This paper describes the proposed protocol. The accompanying single-machine prototype implements transaction signing, block production, and ledger replay.

## Introduction

In a payment system run by an intermediary, the recipient relies on that intermediary's ledger to decide whether a payment has settled. A peer-to-peer system gives participants another way to verify payment: the payer supplies a verifiable authorization, and every node can apply the same rules to a public transaction history.

Bitcoin separates authorization from ordering by combining digital signatures with proof of work [1]. PQChain keeps that separation and uses ML-DSA-44, standardized in NIST FIPS 204 [2], for transaction authorization. A sufficiently capable quantum computer could use Shor's algorithm to solve the elliptic-curve discrete logarithm problem [3]. ML-DSA relies on different mathematical problems. It replaces the signature scheme, not the hash function used for mining, and does not encrypt transactions.

## Transactions

An unspent output specifies an amount and a destination. A new transaction references one or more previous outputs and assigns their value to new outputs. To spend an output, a payer provides a public key and a signature. A node checks that the public key corresponds to the address on the old output, then verifies the signature.

PQChain uses one **ML-DSA-44 signature** per ordinary input. Let $U$ be the transaction without public keys or signatures, and let $i$ be the input index. The wallet signs a message encoding the network identifier, a purpose tag, $U$, and $i$. The signature commits to every input reference and every output, so changing a payee, amount, or input invalidates it. An ordinary transaction ID is derived from the unsigned contents; the block commits to the contents, public keys, and signatures.

$$
\underbrace{\text{Previous output}}_{\text{address and value}}
\longrightarrow
\underbrace{\text{Spending input}}_{\text{public key and signature}}
\longrightarrow
\underbrace{\text{New outputs}}_{\text{recipient and change}}
$$

The same owner may sign two payments spending one output. Both signatures can verify, but only one spend can appear in the same valid history. The recipient must therefore verify both authorization and inclusion in that history.

## Ordering and Hash Commitments

A block producer places a set of transactions in a block and constructs a Merkle tree that commits to them and their authorization data. The block hash commits to the Merkle root and the previous block hash. Each additional block extends one particular history. These commitments establish relative order, not the exact time a payment was made.

## Proof of Work

A producer varies a nonce and hashes the block header with double SHA-256 until the result meets the target. Under a uniform hash model, a smaller target requires more trials on average, while verifying the result requires only recomputing the hash and comparing it with the target.

Nodes select the valid branch with the most cumulative work. Altering an earlier transaction changes its block hash and requires redoing the work on the blocks that follow it. In the proposed public network the target adjusts to regulate the block production rate; the prototype uses a fixed demonstration target.

## Network

1. Wallets sign transactions locally and send them to peers.
2. Block producers assemble candidate blocks from valid unconfirmed transactions.
3. A producer broadcasts a block after finding a hash that meets its target.
4. Nodes check proof of work, transaction signatures, unspent outputs, and the block reward before accepting a block.
5. Nodes adopt the valid branch with the greatest cumulative work and continue from its tip.

If two valid blocks arrive at nearly the same time, nodes can retain both branches. When one branch gains more work, a node switching to it reverses the affected output changes and applies the new branch. A node that reconnects can request missing blocks and validate them locally.

## Incentives and Issuance

A block reward consists of the subsidy and the transaction fees in that block. Fees are the difference between transaction inputs and outputs. They transfer existing units rather than create new ones. As the subsidy falls, fees can account for a larger share of block producer revenue.

The proposed mainnet cap is **21,000,000 PQ**. A **6,930,000 PQ founder allocation (33% of maximum supply)** is assigned at genesis, and the remaining **14,070,000 PQ (67%)** is reserved for block subsidies. The entire founder allocation is locked until **ten years after mainnet genesis**, when it becomes spendable all at once. Before the boundary, consensus rules reject any transaction that spends these outputs. The mainnet parameters must specify the founder addresses, the chain-time rule for determining the unlock, and the exact subsidy schedule. The local prototype contains no founder allocation.

## Reclaiming Disk Space

The Merkle root remains committed in the block header. A membership proof needs only the path from a leaf to the root, not the whole tree. After validating history, a node can retain the headers and current unspent output set and prune old block data it no longer needs. A node syncing from genesis still needs a source for those blocks.

ML-DSA-44 has a 1,312-byte raw public key and a 2,420-byte signature [2]. An input carrying both adds **3,732 bytes** before other fields. At one single-input transaction per second for 365 days, these authorization fields alone would occupy about 118 GB. The number of inputs, encoding, and any reuse of public keys affect the storage and network costs.

## Simplified Payment Verification

A light client can obtain block headers and a Merkle path to verify that a transaction is included in the highest-work header chain it has seen. In PQChain the leaf also commits to the authorization data, so an ordinary transaction ID alone is insufficient for the proof. Inclusion does not independently establish that the rest of the block follows the spending rules. A recipient who wants to check those rules can run a full node.

## Combining and Splitting Value

A transaction can combine several small inputs or split a large input into a payment and change. Spending a 50 PQ output to pay 1.25 PQ with a 0.001 PQ fee can create one output of 1.25 PQ and another of 48.749 PQ. Amounts are integers in the smallest unit: one PQ equals 100,000,000 units.

## Privacy

The ledger records amounts and relationships between outputs, not account holders' legal names. When an output is spent, its public key is also revealed. Different receiving addresses can reduce direct linking through address reuse, but common inputs, change outputs, and off-chain information can still connect activity. Post-quantum signatures authorize spending; they do not hide it.

## Calculations

Let $p$ be the probability that honest producers find the next block and $q=1-p$ the probability that an adversary finds it. Under an independent, fixed-difficulty model, each honest block increases the gap by one, and each adversarial block decreases it by one. Let $R_z$ be the probability that an adversary already $z$ blocks behind ever draws even. Then

$$R_z=pR_{z+1}+qR_{z-1},\qquad R_0=1.$$

For $q<p$, the solution that tends to zero as the gap grows gives the first case below. In the other case the adversary eventually draws even with probability one:

$$
R_z=\begin{cases}
(q/p)^z, & q<p,\\
1, & q\geq p.
\end{cases}
$$

For instance, if $q=0.1$ and the adversary is already three blocks behind, the probability is about $0.137\%$. This is not the probability of reversing a payment after three confirmations: the adversary may have mined a private branch while the recipient waited. This model concerns competing histories, not forging a signature or stealing a private key.

## Conclusion

PQChain combines module-lattice signatures with proof of work. ML-DSA-44 allows nodes to check who may spend an output; block validation and chain selection determine which authorized spend belongs to the common history. The prototype confirmed a 1.25 PQ payment in block 101 and reproduced the recipient's balance by replaying the ledger. Peer-to-peer propagation, fork choice, and reorganizations are specified here as protocol design rather than implemented prototype features.

## References {.unnumbered}

1. Satoshi Nakamoto. [Bitcoin: A Peer-to-Peer Electronic Cash System](https://bitcoin.org/bitcoin.pdf). 2008.
2. NIST. [FIPS 204: Module-Lattice-Based Digital Signature Standard](https://doi.org/10.6028/NIST.FIPS.204). 2024.
3. Peter W. Shor. [Polynomial-Time Algorithms for Prime Factorization and Discrete Logarithms on a Quantum Computer](https://doi.org/10.1137/S0097539795293172). 1997.
