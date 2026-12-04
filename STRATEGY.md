# Strategy

The bot trades ETH, SOL and RAY quoted in BTC on 15-minute candles. A rising
close means the asset is beating BTC. The score is final BTC multiplied by
one minus the worst drawdown, and every filled trade pays 0.3%, so the bot
trades rarely instead of chasing candle-to-candle noise.

1. Warm up for 48 candles (12 hours), tracking each asset's closes.
2. Score relative strength per asset: 12-vs-48 candle trend plus half the
   48-candle momentum, minus twice the 24-candle return volatility.
3. Enter once: normally a diversified basket of 25% of holdings into each
   asset (75% total exposure). If the median 48-candle momentum across the
   three assets is below -2% (broad relative weakness versus BTC), buy only
   20% of the strongest asset instead. This also guarantees at least one
   filled trade, which the rules require for prize eligibility.
4. Halfway through (step 144), add one 20% position into the strongest asset
   if its 48-candle momentum is above +1% and it has not been sold.
5. Exit guard per asset: sell the whole position only after a fall of at
   least 7% from its peak since entry, confirmed at least 4% below entry.
   Ordinary noise does not trigger a fee-paying sell.

Validation on the kit practice window (288 steps, 1-4 Dec 2026) with
`grade-local`: score 1.0539 BTC, final 1.0839 BTC, worst drawdown 2.76%,
4 trades, 0 rejected, reproduced across both runs. Frequent trend/momentum
variants tested locally scored below 1.0 because fees and whipsaws dominated;
a no-trade bot scores 1.0 but is prize-ineligible. Past practice performance
does not guarantee the final window.
