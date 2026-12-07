# Commercial offer engine (Phase 7)

The module is an internal, versioned simulation and audit layer. It does not create an `Offer`, and every result has `commercialOfferEligible: false`. The existing pricing service and customer offer guard are unchanged.

## Evidence and price layers

- The existing ML output and its SHA-256 are recorded as a separate model layer; ML output is not used as a sale price.
- Active asking listings are recorded as asking-price comparables only.
- Expected sale prices come only from the existing verified realized-sale analysis: P75 (optimistic), weighted P50 (expected), and P25 (pessimistic). Insufficient realized-sale support blocks all numeric scenarios.
- The pessimistic scenario applies only the versioned policy's explicit sale decline, additional inventory days, and incremental repair assumption. No default coefficients are supplied.
- Sales velocity, liquidity score, and risk percentages remain unavailable until verified transaction-time data supports them.

## Calculation model

All monetary inputs are decimal strings. `Prisma.Decimal` computes without binary floating-point money arithmetic. Persisted money is rounded to two decimals with half-up rounding; a maximum purchase amount is rounded down to cents.

Let `S` be scenario sale price, `s` total sale-basis cost rate, `p` purchase-basis cost rate plus capital cost for the holding period, `F` fixed and per-day costs including an explicit stress increment, `N` the greater of target and minimum profit, `m` the target profit margin on revenue, and `r` target return on total cost:

```text
net-profit limit:  (S × (1 − s) − F − N) / (1 + p)
margin limit:      (S × (1 − s − m) − F) / (1 + p)
cost-return limit: (S × (1 − s − r × s) − F × (1 + r)) / ((1 + p) × (1 + r))
maximum safe buy:  minimum of those three limits, floored to kuruş
break-even sale:  (purchase × (1 + p) + F) / (1 − s)
```

Profit margin is `net profit / sale revenue`; cost return (markup/ROI basis) is `net profit / total cost`. They are reported separately. A missing cost is represented as `unknown`; it blocks computation instead of being treated as zero. Duplicate cost categories and repeated expense identity keys are rejected.

## Policy and activation

Policy versions are append-only snapshots with audit events. New policy versions begin as `draft` and `unverified`. Approval requires server-recorded calibration evidence; the public API cannot mark evidence as verified. Activation also requires the explicit `COMMERCIAL_OFFER_ENGINE_ENABLED=true` switch. The switch is false in `.env.example`; model verification is an additional independent blocker. Until real internal transaction data and an independent calibration report are available, no policy can produce a numeric customer offer.

Manager and Owner routes are under `/api/commercial-offers`. Drafts can be created only for a canonical combination. Every calculation stores the model hash, source-separated market analysis, exact policy snapshot, input fingerprint, results, and review reasons; it never writes to `Offer`.
