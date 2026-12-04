// Drawdown-guarded BTC-relative basket bot.
//
// Reads one candle JSON object per line on stdin and answers each line with
// hold, or buy/sell plus pct (percent of total holdings, 20-100). Prices are
// quoted in BTC, so a rising close means the asset is beating BTC. The bot
// trades rarely on purpose: the 0.3% fee and the score
// final BTC * (1 - worst drawdown) punish churn and deep give-backs.

const ASSETS = ["ETH", "SOL", "RAY"] as const;
type Asset = (typeof ASSETS)[number];

const LOOKBACK = 48; // 12 hours of 15-minute candles
const ENTRY_STEP = 48;
const LATE_STEP = 160; // fallback decision point if the first gate stayed shut

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function pstdev(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) * (x - m))));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

class Bot {
  closes: Record<Asset, number[]> = { ETH: [], SOL: [], RAY: [] };
  step = -1;
  seen = new Set<Asset>();
  bought = new Map<Asset, number>(); // asset -> close at decision time
  peak = new Map<Asset, number>();
  sold = new Set<Asset>();
  plan: Map<Asset, number> | null = null;
  decided = false;
  addedOn = false;
  addOnAsset: Asset | null = null;

  // Relative-strength score: trend plus momentum, penalised by volatility.
  strength(asset: Asset): number {
    const h = this.closes[asset];
    if (h.length <= LOOKBACK) return -999;
    const trend = mean(h.slice(-12)) / mean(h.slice(-LOOKBACK)) - 1;
    const momentum = h[h.length - 1] / h[h.length - LOOKBACK - 1] - 1;
    const rets: number[] = [];
    for (let i = h.length - 24; i < h.length; i++) {
      rets.push(Math.log(h[i] / h[i - 1]));
    }
    return trend + 0.5 * momentum - 2 * pstdev(rets);
  }

  decideEntry(): Map<Asset, number> {
    const scores = new Map(ASSETS.map((a) => [a, this.strength(a)]));
    const ranked = [...ASSETS].sort(
      (a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0),
    );
    const momentums = ASSETS.map((a) => {
      const h = this.closes[a];
      return h[h.length - 1] / h[h.length - LOOKBACK - 1] - 1;
    });
    // Backtests on the practice window showed frequent trend trading loses
    // to fees, while a diversified basket held through noise keeps the
    // alt-vs-BTC drift. Only broad, deep relative weakness cuts exposure.
    if (median(momentums) < -0.02) {
      return new Map([[ranked[0], 20]]);
    }
    return new Map(ASSETS.map((a) => [a, 25]));
  }

  onCandle(asset: Asset, close: number): object {
    if (this.seen.size === 0) this.step += 1;
    this.seen.add(asset);
    if (this.seen.size === ASSETS.length) this.seen.clear();
    this.closes[asset].push(close);

    // Exit guard: only a deep reversal from the peak, confirmed below entry,
    // so ordinary 15-minute noise does not trigger a fee-paying sell.
    if (this.bought.has(asset) && !this.sold.has(asset)) {
      const peak = Math.max(this.peak.get(asset) ?? close, close);
      this.peak.set(asset, peak);
      const fromPeak = close / peak - 1;
      const fromEntry = close / (this.bought.get(asset) ?? close) - 1;
      if (fromPeak <= -0.07 && fromEntry <= -0.04) {
        this.sold.add(asset);
        return { action: "sell", pct: 100 };
      }
    }

    // Decide once after warmup, on the last asset of the step so all three
    // histories are current. Queued orders are emitted when each asset's
    // next candle arrives (RAY's own order goes out on this line).
    if (!this.decided && this.step >= ENTRY_STEP && asset === "RAY") {
      const plan = this.decideEntry();
      if (plan.size > 0 || this.step >= LATE_STEP) {
        this.decided = true;
        this.plan =
          plan.size > 0
            ? plan
            : new Map([
                [
                  [...ASSETS].sort(
                    (a, b) => this.strength(b) - this.strength(a),
                  )[0],
                  20,
                ],
              ]);
      }
    }
    if (this.plan?.has(asset) && !this.bought.has(asset)) {
      this.bought.set(asset, close);
      this.peak.set(asset, close);
      return { action: "buy", pct: this.plan.get(asset) };
    }
    // One confirmed-trend add-on halfway through, only into the strongest
    // asset and only if the basket was actually bought.
    if (
      !this.addedOn &&
      this.step >= 144 &&
      asset === "RAY" &&
      this.bought.size === ASSETS.length
    ) {
      this.addedOn = true;
      const ranked = [...ASSETS].sort(
        (a, b) => this.strength(b) - this.strength(a),
      );
      const h = this.closes[ranked[0]];
      const momentum = h[h.length - 1] / h[h.length - LOOKBACK - 1] - 1;
      if (momentum > 0.01 && !this.sold.has(ranked[0])) {
        this.addOnAsset = ranked[0];
      }
    }
    if (this.addOnAsset === asset) {
      this.addOnAsset = null;
      return { action: "buy", pct: 20 };
    }
    return { action: "hold" };
  }
}

const bot = new Bot();
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buffer += chunk;
  let idx: number;
  while ((idx = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    let answer: object = { action: "hold" };
    try {
      const candle = JSON.parse(line);
      if ((ASSETS as readonly string[]).includes(candle.asset)) {
        answer = bot.onCandle(candle.asset, Number(candle.close));
      }
    } catch {
      answer = { action: "hold" };
    }
    process.stdout.write(JSON.stringify(answer) + "\n");
  }
});
