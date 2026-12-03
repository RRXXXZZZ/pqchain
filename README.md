# PQChain: A Post-Quantum Cryptocurrency Prototype

PQChain is an open-source **post-quantum cryptography (PQC) cryptocurrency prototype**. Its independent UTXO ledger authorizes native payments with **ML-DSA-44**, the module-lattice digital signature scheme specified in NIST FIPS 204. It uses double SHA-256 proof of work to link blocks. It is not a Bitcoin fork and does not connect to the Bitcoin network.

**Founder:** [@RRXXXZZZ](https://github.com/RRXXXZZZ)

- **Whitepaper:** [PDF](./WHITEPAPER.pdf) · [Markdown](./WHITEPAPER.md) · [LaTeX source](./WHITEPAPER.tex)
- **Proposed issuance:** [Supply and founder lockup](./TOKENOMICS.md)

## Quick start

Use a Node.js release that supports `ml-dsa-44`. Tested with Node.js 25.8.0. No third-party dependencies are needed.

```sh
node pqchain.mjs demo
node --test
```

The in-memory demo creates two wallets, mines 100 blocks, and submits a 1.25 PQ payment with a 0.001 PQ fee. Block 101 confirms the payment, and replaying the ledger verifies the recipient's balance. The demo leaves no wallet or ledger files behind.

## Make a local payment

Run this from the project directory. The example switches to a temporary directory so that test keys and state stay outside the repository.

```sh
CLI="$PWD/pqchain.mjs"
cd "$(mktemp -d)"
node "$CLI" init
ALICE=$(node "$CLI" wallet-new alice.json | node -pe 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).address')
BOB=$(node "$CLI" wallet-new bob.json | node -pe 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).address')
node "$CLI" mine "$ALICE" 100
node "$CLI" send alice.json "$BOB" 1.25 0.001
node "$CLI" mine "$ALICE"
node "$CLI" balance "$BOB"
node "$CLI" verify
```

`send` queues a transaction; `mine` confirms it in a block. The default ledger path is `./pqchain-local.json`; set `PQCHAIN_STATE` to override it. Wallet files contain unencrypted test private keys. Do not share or commit them.

## Implementation status

The prototype implements UTXO accounting, ML-DSA-44 signing and verification, block construction, and full ledger replay. It uses a deliberately easy fixed proof-of-work target and an empty genesis. Networking, fork choice, reorganizations, and the proposed founder allocation and ten-year lockup are not implemented. There is no mainnet or public sale, and demo coins have no value.

The code is available under the [MIT License](./LICENSE).
