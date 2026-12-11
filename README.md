# BTC Ledger — selective trend-following bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Collapse-body/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Collapse-body/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trading bot for [BTC Ledger: Trade 14 Assets, Keep the Most BTC on make.fun](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4). It starts with 1 BTC of paper money, trades ETH, SOL and RAY against BTC on 15-minute candles, and is scored on final BTC × (1 − worst drawdown).

## Run

```sh
node main.ts
```

`main.ts` (Node 22, no dependencies) reads one BTC-quoted 15-minute candle per line on stdin and answers each line with exactly one JSON decision (`hold`, `buy`, `sell`) before the next line is sent.

## Strategy

Selective trend-following with a wide trailing stop — see `STRATEGY.md`:

- **Enter** — buy 30% of total holdings when the fast MA (6 closes = 1.5h) is above the slow MA (24 closes = 6h) and 12-candle (3h) momentum is above +0.5%. One position per asset.
- **Exit** — sell 100% when the price falls 5% below its peak since entry (trailing stop).
- **No entries in the final 8 steps (2h)** and an eligibility fallback trade if nothing has filled by step 200, so the entry clears the one-trade bar.
- Fully deterministic: no randomness, no clock, no network. Money is tracked in exact `BigInt`.
