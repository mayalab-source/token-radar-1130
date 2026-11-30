# Token Radar — 200 pre-token protocols ranked by implied value

An entry for the **token-radar-01** campaign: read a sealed DefiLlama snapshot, score every protocol
that has no token on record, and publish the ranking as a board, a static dashboard and a dossier.

The snapshot is the only input. Nothing is fetched at run time, no protocol name is special-cased, and
every number on the board can be recomputed from the row it sits on.

## Run it

```bash
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

Node 22+, standard library only. Outputs:

| file | what it holds |
| --- | --- |
| `out/board.json` | the ranking: 200 rows, rank 1..200, every slug present in the snapshot |
| `out/data.js` | the same rows plus the live-token protocols and the model constants, for the dashboard |
| `out/dashboard/` | `index.html`, `app.css`, `app.js` — static, no network, no CDN |
| `out/screenshots/` | the board, one detail view, one filtered view |
| `out/dossier.json` | the entry digest, built by `vendor/makefun-board.ts` |

## How a row is scored

```
implied = round( tvl_usd
               × multiple(category)
               × (1 + clamp(change_7d, -60, 120)/100 × 0.5)
               × (0.6 + min(age_days, 1095)/1095 × 0.4) )
```

`multiple(category)` is the part that carries the argument. It is calibrated from the snapshot's own
traded protocols: for every protocol that already has a market cap and a TVL, take `mcap_usd / tvl_usd`,
take the median per category, shrink it toward the whole-market median (weight 6) so a category with a
handful of samples cannot outvote the market, and clip it to `0.05 .. 1.5`. A category with fewer than
three traded protocols uses the market median outright.

Seven-day growth is the momentum term, capped so one spike cannot invent a valuation. Age is the time
since the protocol was first listed — the closest thing the snapshot has to "how long has this run with
no token" — and it enters as a maturity multiplier between 0.6 and 1.0.

The dashboard shows the calibration table it used, so the reader can check the multiples rather than
trust them.

## What the board covers

- every slug on the 40-protocol watchlist (the floor: at least $50M TVL and no token on record),
- plus 160 pre-token protocols below that floor, ranked by the same function,
- protocols that already trade carry their market cap as a fact and are set aside, never ranked.

## Farm plan

Each row ships seven steps: a fresh wallet, the category's own qualifying action with a capital and gas
estimate, a weekly qualifying action, a holding period, the category's failure mode to check before
sizing in, a claim step that never pays to claim, and a log step. A protocol younger than 120 days gets
the size-in-slowly warning appended to its risk step.
