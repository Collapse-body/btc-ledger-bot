# Strategy: BTC Ledger — selective trend-following with a wide trailing stop

## The bot

`main.ts` (Node 22, no dependencies) reads one BTC-quoted 15-minute candle
per line on stdin and answers each line with exactly one JSON decision
(`hold`, `buy`, `sell`) before the next line is sent.

## Rules of the game (as implemented)

- Start: 1 BTC of paper money. Trade ETH, SOL, RAY against BTC.
- A buy/sell of N% spends/sells N% of **total holdings** E (BTC balance +
  positions at latest closes), fills at the asset's **next candle open**,
  pays a 0.3% fee. Minimum trade 20% of holdings.
- Score = final BTC × (1 − worst drawdown). An entry needs at least one
  filled trade to be prize-eligible.

## Decisions

- **Enter** — buy 30% of total holdings when, for that asset, the fast MA
  (6 closes = 1.5h) is above the slow MA (24 closes = 6h) **and** the
  12-candle (3h) momentum is above +0.5%. One position per asset, so at
  most 90% is ever invested.
- **Exit** — sell 100% when the price falls 5% below its peak since entry
  (trailing stop). No MA-cross or momentum exits: in chop those fire
  constantly, and each round trip costs 0.6% in fees.
- **No entries in the final 8 steps (2h)**: a fill that close to the end
  cannot outrun the entry + closing fees.
- **Eligibility fallback**: if no trade has filled by step 200, take one
  small (20%) position in the strongest asset showing any uptrend
  (fast MA above slow MA, 3h momentum above +0.1%), so the entry clears
  the one-trade bar.

## Why this shape

The kit's 1-candle momentum baseline whipsaws: on the practice window
(Dec 1–4, 2026) it made 440 trades, paid ~23% of starting capital in
fees, and finished at 0.79 BTC (score 0.62). Holding cash scores 1.00 but
is not prize-eligible. This bot made 3 trades on the same window, paid
0.57% in fees, finished at 1.0798 BTC with a 2.25% worst drawdown —
score 1.0555, verified twice with identical results
(`grade-local --driver process`).

## Bookkeeping

The bot tracks its own BTC balance and per-asset quantities in exact
`BigInt`, replicating the replay's fill rules (spend = floor(E·N/100),
fill at next open with the 0.3% fee, rejected fills on gaps), so it never
sends a buy it cannot afford or a sell of a position it does not hold.
Signals use float log-prices only; money is always `BigInt`. Fully
deterministic: no randomness, no clock, no network.
