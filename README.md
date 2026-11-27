[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/thiagognecco/fathom-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/thiagognecco/fathom-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Fathom

A token-launch radar for the sealed DefiLlama snapshot. It ranks protocols that record no token and keeps protocols that already have a ticker or a market cap on a separate list.

## Value model

Implied value is the protocol's TVL, in whole dollars, times three factors, rounded to the dollar.

- **Peer multiple.** The median market-cap / TVL of tokenized protocols in the same category, when that category has at least four. Otherwise the median of every tokenized protocol in the snapshot. Clamped to 0.08–1.25. No name has its own multiple.
- **Growth.** Forty percent of the seven-day TVL change, after clamping that change to −50% through +80%. A missing change counts as 0%.
- **Tenure.** How long the protocol has been listed with no token: 0.70 under 90 days, rising to 1.22 after 1,200 days. A missing list date uses 0.85.

Wrapped, staked, bridged and exchange products stay off the ranking, except a watchlist slug, which is always kept. The watchlist is the floor, not the whole board.

## Farm plans

Each ranked protocol gets six steps. The ticket is $500 at $1B TVL and above, $250 at $250M, $150 at $50M, $75 at $10M, otherwise $40. A seven-day drop of 15% or worse halves it, to a $25 floor, and shortens the hold to 14 days. Gas in the plan is $14 on Ethereum, $4 on Bitcoin, $1 on Solana, Sui, Aptos, Near and Ton, and $2 on any other first chain. The action follows the category (supply for lending, liquidity for a dex, a vault for a curator) and names the protocol, the chain and the dollars.

## Run

Node.js 22.18 or newer. Nothing to install.

```powershell
node main.ts --input ..\token-radar-01-kit\input\snapshot.json --output out
```

The grader passes no flags: the program reads `/input/snapshot.json` and writes `/output`. Outside the sandbox, `MAKEFUN_OUTPUT_DIR` is the output directory if `--output` is omitted.

Open `out/dashboard/index.html` from the file system. The page reads `data.js` beside it and does not use the network.

Two runs write the same bytes. The clock and `Math.random` are not used.

---

<sub>Entered on [make.fun](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
