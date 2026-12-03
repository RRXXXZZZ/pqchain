# PQChain Issuance Proposal

This proposal describes future mainnet issuance. The current prototype starts from an empty genesis and does not implement a founder allocation or lockup. Local test PQ does not convert into mainnet PQ.

| Allocation | Amount | Share of maximum supply |
| --- | ---: | ---: |
| Proposed allocation at genesis to project founder [@RRXXXZZZ](https://github.com/RRXXXZZZ), locked for ten years | 6,930,000 PQ | 33% |
| Reserved for issuance through block subsidies | 14,070,000 PQ | 67% |
| Maximum supply | 21,000,000 PQ | 100% |

The founder allocation is 33% of maximum supply, not of circulating supply at launch. The entire allocation becomes spendable at once **ten years after mainnet genesis**. Before then, consensus rules reject transactions that spend those genesis outputs. Unlocking changes spendability; it does not create new PQ.

Adding the founder allocation without changing the prototype's block subsidy would exceed the cap. An initial subsidy of 33.5 PQ, using the prototype's existing heights and integer halving rules, would issue 14,069,966.46850000 PQ in total, leaving 33.53150000 PQ of the subsidy allowance unused. This is an example, not the final schedule. Transaction fees transfer existing PQ and are not new issuance.

Before launch, publish the genesis configuration and hash, the founder addresses and amounts, the chain-time rule that determines the unlock boundary, and the exact subsidy schedule. Independent nodes must be able to verify genesis allocations, cumulative issuance, and the unlock boundary.
