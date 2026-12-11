// BTC Ledger bot: selective multi-candle trend-following on BTC-quoted 15m candles.
//
// Why this shape: the 1-candle momentum baseline whipsaws (440 trades on the
// practice window, ~23% of starting capital paid in 0.3% fees) and finishes
// far below holding cash. This bot trades rarely and only on a confirmed
// trend, then rides it with a wide trailing stop:
//   - Enter: fast MA (6 closes = 1.5h) above slow MA (24 closes = 6h) AND
//     12-candle (3h) momentum above +0.5%. One 30% position per asset, so at
//     most 90% is ever invested and at least 10% stays in BTC.
//   - Exit: price falls 5% below its peak since entry (trailing stop).
//     No MA-cross or momentum exits: in chop those fire constantly and each
//     round trip costs 0.6% in fees.
//   - No new entries in the last 8 steps (2h): a fill that close to the end
//     cannot outrun the 0.3% entry + 0.3% closing fees.
//   - Eligibility fallback: the bar needs at least one filled trade, so if
//     nothing has filled by step 200 the bot takes one small (20%) position
//     in the strongest asset showing any uptrend at all.
// Score is final BTC x (1 - worst drawdown), so small positions, quick exits
// and few trades matter more than catching every move.
//
// Bookkeeping: the bot tracks its own BTC balance and per-asset quantities
// in exact BigInt, replicating the replay's fill rules, so it never sends a
// buy it cannot afford or a sell of a position it does not hold:
//   - value(q, p) = floor(q * p / 10^12); E = BTC + sum of positions at
//     their latest closes; a buy of N spends floor(E * N / 100) and fills
//     at the next candle's open as floor(floor(spend * 9970 / 10000) * 10^12
//     / open); a sell fills at the next open for
//     floor(value(qty, open) * 9970 / 10000). A pending order fills only
//     when the asset's next line arrives exactly one step later; a gap
//     means it was rejected and nothing changed.
//
// Fully deterministic: no randomness, no wall-clock, no network. Signals
// use float log-prices only; money is always BigInt.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle per line on stdin,
// exactly one JSON decision per line on stdout, exit at end of input.

const STEP_MS = 15 * 60_000;
const TOTAL_STEPS = 288;
const FAST = 6;
const SLOW = 24;
const MOM_N = 12;
const ENTER_MOM = 0.005; // +0.5% over 3h
const FALLBACK_MOM = 0.001; // +0.1% over 3h, eligibility fallback only
const FALLBACK_STEP = 200;
const FALLBACK_PCT = 20;
const TRAIL = 0.05; // 5% below peak since entry
const BUY_PCT = 30;
const SELL_PCT = 100;
const NO_ENTER_LAST_STEPS = 8;
const HOLD = { action: 'hold' } as const;
const UNIT = 1_000_000_000_000n; // 10^12: pBTC per BTC, quantity units per whole unit

interface Pending {
  side: 'buy' | 'sell';
  t: number;
  spend: bigint; // buy: pBTC spent at fill; sell: pBTC value of qty at decision (unused at fill)
  qty: bigint; // sell: quantity to sell; buy: 0
}

interface AssetView {
  closes: number[]; // log closes, oldest first
  qty: bigint; // quantity held, in 10^-12 units
  lastClose: bigint; // latest close, pBTC per whole unit
  pending: Pending | null;
  peak: number; // highest log close while held
}

const views = new Map<string, AssetView>();
let btc = 1_000_000_000_000n; // start: 1 BTC in pBTC
let firstT = -1;
let filledTrades = 0;

function value(qty: bigint, price: bigint): bigint {
  return (qty * price) / UNIT;
}

/** Total holdings E: BTC balance plus every position at its latest close. */
function totalHoldings(): bigint {
  let e = btc;
  for (const v of views.values()) e += value(v.qty, v.lastClose);
  return e;
}

/** BTC reserved by buy orders still waiting to fill. */
function reservedBuys(): bigint {
  let r = 0n;
  for (const v of views.values()) {
    if (v.pending !== null && v.pending.side === 'buy') r += v.pending.spend;
  }
  return r;
}

function mean(xs: number[]): number {
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tt = t as number;
  const openB = BigInt(open);
  const closeB = BigInt(close);
  if (firstT < 0) firstT = tt;
  let v = views.get(asset);
  if (v === undefined) {
    views.set(asset, (v = { closes: [], qty: 0n, lastClose: closeB, pending: null, peak: -Infinity }));
  }

  // Settle this asset's pending order: it filled at this candle's open only
  // when this is the very next step; any gap means it was rejected.
  if (v.pending !== null) {
    const p = v.pending;
    v.pending = null;
    if (tt === p.t + STEP_MS) {
      if (p.side === 'buy') {
        const bought = ((p.spend * 9970n) / 10000n) * UNIT / openB;
        if (bought > 0n) {
          btc -= p.spend;
          v.qty += bought;
          filledTrades += 1;
        }
      } else {
        const proceeds = (value(p.qty, openB) * 9970n) / 10000n;
        btc += proceeds;
        v.qty -= p.qty;
        filledTrades += 1;
      }
    }
  }
  v.lastClose = closeB;

  const lc = Math.log(Number(closeB));
  v.closes.push(lc);
  if (v.closes.length > 96) v.closes.shift();
  const held = v.qty > 0n;
  if (held && lc > v.peak) v.peak = lc;

  const stepIdx = Math.round((tt - firstT) / STEP_MS);
  const stepsLeft = TOTAL_STEPS - 1 - stepIdx;
  const n = v.closes.length;
  if (n < SLOW) return HOLD;
  const fast = mean(v.closes.slice(-FAST));
  const slow = mean(v.closes.slice(-SLOW));
  const mom = lc - v.closes[n - 1 - MOM_N];

  if (held) {
    if (lc < v.peak - Math.log(1 + TRAIL)) {
      const e = totalHoldings();
      let qty = ((((e * BigInt(SELL_PCT)) / 100n) * UNIT) / v.lastClose);
      if (qty >= v.qty) qty = v.qty;
      if (qty > 0n) {
        v.pending = { side: 'sell', t: tt, spend: 0n, qty };
        return { action: 'sell', pct: SELL_PCT };
      }
    }
    return HOLD;
  }

  // Not held: enter only on a confirmed uptrend, never in the final 2h.
  if (stepsLeft <= NO_ENTER_LAST_STEPS) return HOLD;
  const confirmed = fast > slow && mom > ENTER_MOM;
  const fallback =
    filledTrades === 0 && stepIdx >= FALLBACK_STEP && fast > slow && mom > FALLBACK_MOM;
  if (confirmed || fallback) {
    const pct = fallback && !confirmed ? FALLBACK_PCT : BUY_PCT;
    const e = totalHoldings();
    const spend = (e * BigInt(pct)) / 100n;
    if (spend > 0n && spend <= btc - reservedBuys()) {
      v.pending = { side: 'buy', t: tt, spend, qty: 0n };
      return { action: 'buy', pct };
    }
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
