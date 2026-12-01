# mayalab-source/token-radar-1130

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mayalab-source/token-radar-1130/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mayalab-source/token-radar-1130/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for the **token-radar-01** bounty: it reads one sealed DefiLlama snapshot of 758
protocols, scores the ones that record no token, and hands in a ranked board, a static dashboard, three
screenshots of that dashboard and a dossier. Bounty page: <https://make.fun/bounty/token-radar-01>.

The snapshot is the only input. Nothing is fetched at run time, no protocol name is special-cased, and
every number on the board can be recomputed from the row it sits on.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Node 22 or later, no install: the program is standard library only. The dashboard is plain HTML, CSS
and JavaScript, and every byte it shows comes from a local file.

Screenshots are rendered from the page with Playwright when an install is reachable; on a machine
without one the program copies the screenshots committed in `screenshots/`, so two graded runs still
write the same bytes. Useful flags:

| flag | what it does |
| --- | --- |
| `--input <file\|dir>` | the sealed snapshot, or a directory holding `snapshot.json` |
| `--output <dir>` | where to write, in place of `MAKEFUN_OUTPUT_DIR` |
| `--viewport <WxH>` | screenshot size, `1280x800` by default (the gate refuses a short side under 800) |
| `--no-shots` | never start a browser; copy the committed screenshots |
| `--shot-module <dir>` | where to look for `node_modules/playwright` |

Outputs:

| file | what it holds |
| --- | --- |
| `out/board.json` | the ranking: 200 rows, rank 1..200, every watchlist slug present |
| `out/data.js` | the same rows plus the live-token protocols and the model constants, for the page |
| `out/dashboard/` | `index.html`, `app.css`, `app.js` — static, no network, no CDN, no library |
| `out/screenshots/` | the board, one detail view, one filtered view |
| `out/dossier.json` | the entry digest, built by `vendor/makefun-board.ts` |

## How a row is scored

```
implied = round( tvl_usd
               × multiple(category)
               × turnover(volume)
               × (1 + clamp(change_7d, -60, 120) / 100 × 0.5)
               × (0.6 + min(age_days, 1095) / 1095 × 0.4) )
```

`multiple(category)` is the part that carries the argument. For every protocol in that category whose
token already trades, take `mcap_usd / tvl_usd` and take the median. A category with fewer than three
such protocols cannot speak for itself, so it uses the whole market's median instead. Every answer is
clipped to `0.05 .. 1.5`, the band a launch of a protocol this size can plausibly carry. A record that
carries its own market cap blends that ratio into the multiple at half weight; a pre-token record
carries none, so on the board the sector speaks alone.

`turnover(volume)` is volume against TVL, worth at most six per cent either way and exactly neutral on
a record that carries no volume, which is every record in this snapshot. Seven-day growth is the
momentum term, clamped so one spike cannot invent a valuation. Age is the days DefiLlama has tracked
the protocol, curving from 0.6 at launch to 1.0 after three years; a record with no listing date counts
as one year.

The dashboard prints the calibration table it used, with each category's sample count, median and the
multiple applied, so a reader can check the multiples rather than trust them.

## What the board covers

- every slug on the 40-protocol watchlist (the floor: at least $50M of TVL and no token on record);
- plus 160 pre-token protocols below that floor, ranked by the same function;
- protocols whose token already trades carry their market cap as a fact and are set aside, never ranked.

A row says a protocol records no token. It never says a protocol cannot have one.

## The dashboard

One page, three views: the ranked table with readable money columns and growth arrows, a detail panel
per protocol (its figures, the arithmetic repeated in the page, and its farm plan), and the model panel
with the sector calibration table. Filters are the category select, the search box and a pre-token /
live-token tab; the state lives in the URL hash, which is how the screenshots are taken.

## Farm plan

Each row ships seven steps: a fresh wallet, the category's own qualifying action with a capital and gas
estimate, a weekly qualifying action, a holding period, the category's failure mode to check before
sizing in, a claim step that never pays to claim, and a log step. A protocol younger than 120 days gets
the size-in-slowly warning appended to its risk step.

## Layout

```
main.ts               read the snapshot, write the output, render and dossier it
lib/model.ts          the value model: calibration, multipliers, board, farm plans
vendor/makefun-board.ts  the gate's own dossier builder, byte for byte
dashboard/            index.html, app.css, app.js
screenshots/          the three views, rendered from dashboard/
```

MIT licensed. The snapshot is DefiLlama's record, fetched once by the house; the implied values are
this entry's own claim, never a price and never a promise.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
