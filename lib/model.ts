// The radar's value model: one sealed snapshot in, one ranked board out.
//
// The snapshot says what DefiLlama sees and nothing else: no score, no implied value, no airdrop flag.
// So the entry has to state its own arithmetic and run every row through the same function. This model
// reads five signals off the record and gives each one the weight its reliability earns:
//
//   multiple  the category's own market. For every protocol in a category whose token already trades,
//             take market cap against TVL; the category's multiple is the median of those ratios. A
//             category with fewer than three traded members cannot speak for itself and borrows the
//             whole market's median instead. Either way the multiple is clipped to 0.05..1.5, the band
//             a launch of a protocol this size can plausibly carry.
//   mcap      a record that carries its own market cap blends that ratio into the multiple at half
//             weight, so a protocol the market already prices is pulled toward its own price instead of
//             its peers'. A pre-token record carries no market cap, so on the ranked board the category
//             speaks alone.
//   volume    turnover, seven-day volume against TVL, is the one direct sign of a book that trades. It
//             moves the value by at most six per cent either way and is neutral when the record carries
//             no volume, which the sealed snapshot never does.
//   growth    the TVL's seven-day change, clamped to -60..+120 per cent and taken at half weight, so a
//             protocol that is filling up is worth more and one draining is worth less, but neither a
//             spike nor a collapse decides a row on its own.
//   age       a maturity curve from 0.6 to 1.0 over three years: three years without a token has
//             weathered more than one month has. A record with no listing date is treated as one year.
//
//   implied = round( tvl_usd x multiple(category, own mcap) x turnover(volume) x growth(change_7d) x age(listed_at) )
//
// Every constant lives in MODEL, is stated on the page, and can be changed in one place; no protocol
// name is special-cased anywhere in this file, and the same function scores every row.

/** The snapshot's protocol entry: the ten sealed fields, plus an optional volume wherever a richer
 *  snapshot carries one. The sealed file has no volume, so the factor stays neutral there. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  volume_usd?: number | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants: the numbers the page states and the model reads. */
export interface ModelConstants {
  /** Fallback multiple when no protocol in the snapshot trades at all. */
  base_multiple: number;
  /** Weight of the clamped seven-day growth, per per cent. */
  growth_weight: number;
  /** Growth clamp, in per cent. */
  growth_floor: number;
  growth_cap: number;
  /** Maturity curve: floor at age 0, plus range at maturity_days. */
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  /** Age used when the record carries no listing date. */
  unknown_age_days: number;
  /** The band a calibrated multiple may sit in. */
  multiple_floor: number;
  multiple_cap: number;
  /** A category needs this many traded protocols before its own median is used. */
  min_category_samples: number;
  /** Weight of a record's own mcap/TVL when the record carries a market cap. */
  mcap_weight: number;
  /** Full swing of the turnover factor, split either side of 1. */
  volume_weight: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  multiple_floor: 0.05,
  multiple_cap: 1.5,
  min_category_samples: 3,
  mcap_weight: 0.5,
  volume_weight: 0.12,
};

/** The model's version label: the page names it and the board's rows are scored by it. */
export const MODEL_VERSION = 'radar-3-signals';

/** One calibration cell: what the protocols of one category, already trading, say a multiple is. */
export interface CategoryMultiple {
  category: string;
  samples: number;
  median: number;
  multiple: number;
}

/** The market-wide answer, and one cell per category that has any traded protocol. */
export interface Calibration {
  overall: number;
  cells: CategoryMultiple[];
}

/** How many pre-token protocols below the watchlist floor the early radar adds, by TVL. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A number in [lo, hi]. */
function clip(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Median of a numeric list; 0 when the list is empty. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/**
 * Calibrates the multiple each category supports, from the snapshot's own traded protocols: market cap
 * against TVL, per category. A category with fewer than `min_category_samples` traded protocols uses
 * the whole market's median, because two names are an anecdote and not a sector. Every answer, the
 * market's included, is clipped to `multiple_floor..multiple_cap` so one outlier cannot price a sector.
 */
export function calibrate(snapshot: Snapshot, model: ModelConstants = MODEL): Calibration {
  const byCategory = new Map<string, number[]>();
  const market: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || !Number.isFinite(p.mcap_usd) || p.mcap_usd <= 0) continue;
    if (!(p.tvl_usd > 0)) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    market.push(ratio);
    const key = p.category ?? 'unknown';
    const list = byCategory.get(key);
    if (list === undefined) byCategory.set(key, [ratio]);
    else list.push(ratio);
  }
  const overall = market.length > 0 ? clip(median(market), model.multiple_floor, model.multiple_cap) : model.base_multiple;
  const cells: CategoryMultiple[] = [];
  for (const [category, list] of byCategory) {
    const med = median(list);
    const multiple = list.length < model.min_category_samples ? overall : clip(med, model.multiple_floor, model.multiple_cap);
    cells.push({ category, samples: list.length, median: round4(med), multiple: round4(multiple) });
  }
  cells.sort((a, b) => b.multiple - a.multiple || (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  return { overall: round4(overall), cells };
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    /** The one multiple this row was scored with: category (or own mcap blend) times turnover. */
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    volume_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact row: the same figures, nothing the page has to recompute. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  base_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  volume_multiplier: number;
  /** The same multiple under the key the page's own recomputation reads. */
  model: { base_multiple: number };
  /** The row's plan, carried verbatim so the page shows board.json's steps, not a second copy of them. */
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the page shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** The headline sentence's figures. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** Everything the page needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  calibration?: Calibration;
}

/** Why a snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** Whole days from `listedAt` to `asOf`, never negative; null when either date is missing or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

/** The seven-day volume a record carries, or null when it carries none. */
export function volumeUsd(p: SnapshotProtocol): number | null {
  const v = p.volume_usd;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
  return v;
}

/**
 * Turnover's vote: volume against TVL, clamped to a full single turn, mapped to +/- half the model's
 * volume weight around 1. No volume on record is not evidence of no trading, so it stays exactly 1.
 */
export function volumeMultiplier(p: SnapshotProtocol, model: ModelConstants = MODEL): number {
  const volume = volumeUsd(p);
  if (volume === null || !(p.tvl_usd > 0)) return 1;
  const turnover = clip(volume / p.tvl_usd, 0, 1);
  return 1 - model.volume_weight / 2 + model.volume_weight * turnover;
}

/**
 * One protocol's numbers under `model`: the multiple it was scored with (name kept as `base_multiple`
 * for the page's own recomputation), the growth and maturity multipliers, its age, and the implied
 * value. `multiple` is the category's calibrated multiple; without one the model falls back to the
 * protocol's own mcap/TVL, then to the house base multiple.
 */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  multiple?: number,
): {
  implied: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
  baseMultiple: number;
  volumeMult: number;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const growthPct = clip(finite(protocol.change_7d, 0), model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;

  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor +
    (clip(ageForModel, 0, model.maturity_days) / model.maturity_days) * model.maturity_range;

  const peer = multiple !== undefined && Number.isFinite(multiple) && multiple > 0 ? multiple : model.base_multiple;
  const own =
    protocol.mcap_usd !== null && Number.isFinite(protocol.mcap_usd) && protocol.mcap_usd > 0 && protocol.tvl_usd > 0
      ? protocol.mcap_usd / protocol.tvl_usd
      : null;
  const ownWeight = own === null ? 0 : clip(model.mcap_weight, 0, 1);
  const blended = (1 - ownWeight) * peer + ownWeight * (own ?? peer);
  const volumeMult = volumeMultiplier(protocol, model);
  const baseMultiple = clip(blended, model.multiple_floor, model.multiple_cap) * volumeMult;

  const base = protocol.tvl_usd * baseMultiple;
  const implied = Math.max(1, Math.min(100_000_000_000_000, Math.round(base * growthMult * maturityMult)));
  return { implied, growthPct, growthMult, maturityMult, age, baseMultiple, volumeMult };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether the board may rank a protocol: pre-token, not a centralised exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocols by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/**
 * The ranked board: every watchlist slug (the floor, never a ceiling), plus the pre-token protocols
 * below the floor with the most TVL, each scored by one function and sorted strongest first.
 */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const calibration = calibrate(snapshot, model);
  const multipleOf = new Map<string, number>();
  for (const cell of calibration.cells) multipleOf.set(cell.category, cell.multiple);
  const index = bySlug(snapshot.protocols);

  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const multiple = multipleOf.get(p.category ?? 'unknown') ?? calibration.overall;
    const value = impliedValue(p, snapshot.as_of, model, multiple);
    return { p, value };
  });
  scored.sort((a, b) => b.value.implied - a.value.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  return scored.map(({ p, value }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token' as const,
    age_days: value.age,
    implied_value_usd: value.implied,
    model: {
      base_multiple: value.baseMultiple,
      growth_pct: value.growthPct,
      growth_multiplier: value.growthMult,
      maturity_multiplier: value.maturityMult,
      volume_multiplier: value.volumeMult,
      age_days: value.age,
    },
    farm_steps: farmSteps(p, value.age).map(stepText),
  }));
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One step as the single string board.json carries, inside the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain the protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, read off the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: a younger protocol needs the longer window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one concrete action, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * The risk a farmer has to read before the size goes in: the category's own failure mode, sharpened
 * when the protocol is young enough that it has not been through a market cycle.
 */
function riskFor(p: SnapshotProtocol, age: number | null): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  let base: string;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) base = `Read ${name}'s liquidation rules and borrow well under the limit, because one fast move can close the position for you`;
  else if (c.includes('dex') || c.includes('yield')) base = `Check who else sits in the pool and how thin it is, because a pool one wallet dominates can lose its value before you exit`;
  else if (c.includes('bridge')) base = `Read ${name}'s own security page and how much value it already carries, because a bridge is the usual target for a full drain`;
  else if (c.includes('staking') || c.includes('restak')) base = `Check the unbonding time before you commit, because staked funds cannot leave on the day you want them`;
  else if (c.includes('perpetual') || c.includes('derivative')) base = `Check the funding rate and the liquidation price, because leveraged margin can vanish in one candle`;
  else if (c.includes('curator') || c.includes('allocator')) base = `Read which strategies the vault runs and who signs off on them, because a curator's mistake reaches every depositor`;
  else if (c.includes('rwa')) base = `Check who holds the underlying asset and how redemption works, because a tokenised asset is only as good as its custodian`;
  else base = `Read ${name}'s own docs for withdrawal limits and pause switches, because a paused contract can trap your funds`;
  const young = age !== null && age < 120;
  return young
    ? `${base}. It is also only ${age} days old, so start at the smallest size that still counts and add only after it survives a month.`
    : `${base}.`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. Every word of it is
 * derived from the protocol's own record (category, chains, TVL, age), never from a list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  return [
    {
      text: `Open a fresh wallet that holds only the funds for this farm and nothing else, and keep its seed phrase on paper kept offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Repeat one qualifying action every week, a deposit, a borrow, a swap or a governance vote, so the record shows real use.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Keep the position open for at least ${hold} days, long enough to appear in more than one snapshot of the protocol's activity.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: riskFor(p, age),
      cost: 'no cost, this is a check before the size goes in',
      time: '10 minutes of reading',
    },
    {
      text: `Look for a points or rewards programme on the protocol's own site and its official announcements, and claim only from that source.`,
      cost: 'no fee to look, and never a fee to claim',
      time: '10 minutes',
    },
    {
      text: `Record the wallet, the dates and every transaction in one log, so the position can be repeated or unwound without guesswork.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the page's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for the page, with every multiple already applied. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    base_multiple: row.model.base_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    volume_multiplier: row.model.volume_multiplier,
    model: { base_multiple: row.model.base_multiple },
    farm_steps: row.farm_steps,
  };
}

/** Everything the page renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const calibration = calibrate(snapshot, model);
  const live = liveRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const early = board.filter((r) => !watchlist.has(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
    calibration,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape this model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');

  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    const protocol: SnapshotProtocol = {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
    if (typeof p.volume_usd === 'number' && Number.isFinite(p.volume_usd)) protocol.volume_usd = p.volume_usd;
    return protocol;
  });

  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, spread, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4_000) return `the board holds ${board.length} rows, outside the 100..4000 the gate takes`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return `the board repeats ${board.length - slugs.size} slug(s)`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;

  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }

  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
  }
  return null;
}

/** The page's whole dataset as one script: no fetch, no network, no build step. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
