// Fathom scores the sealed snapshot and nothing else.
// Implied value uses three snapshot figures — TVL, the seven-day TVL change, and
// days listed with no token — plus a peer multiple taken from tokenized protocols
// in the same file. No protocol name has a special case.

export interface Protocol {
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
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  token_status: 'records no token';
  peer_multiple: number;
  peer_count: number;
  peer_kind: 'category' | 'snapshot';
  peer_label: string;
  growth_input: number;
  growth_factor: number;
  tenure_factor: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface TradingRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  symbol: string | null;
  listed_at: string | null;
}

export interface RadarPayload {
  as_of: string;
  floor_usd: number;
  protocol_count: number;
  watchlist_count: number;
  global_peer_multiple: number;
  global_peer_count: number;
  rows: BoardRow[];
  trading: TradingRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const PEER_MIN_SAMPLE = 4;
const PEER_FLOOR = 0.08;
const PEER_CAP = 1.25;
const GROWTH_MIN = -50;
const GROWTH_MAX = 80;
const GROWTH_WEIGHT = 0.4;

const PRODUCT_CATEGORY = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function recordsNoToken(p: Protocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isWrappedProduct(p: Protocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORY.has(p.category)) return true;
  if (VERSIONED.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  const lowered = p.name.toLowerCase();
  return EXCHANGE_PREFIX.some((prefix) => lowered === prefix || lowered.startsWith(`${prefix} `) || lowered.startsWith(`${prefix}-`));
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null || !/^\d{4}-\d{2}-\d{2}$/.test(listedAt)) return null;
  const asOfMs = utcMidnight(asOf) ?? Number.NaN;
  const listedMs = utcMidnight(listedAt) ?? Number.NaN;
  if (!Number.isFinite(asOfMs) || !Number.isFinite(listedMs)) return null;
  return Math.max(0, Math.floor((asOfMs - listedMs) / DAY_MS));
}

/** 0.70 under 90 days, rising to 1.22 after 1,200 days. A missing list date is 0.85. */
export function tenureFactor(age: number | null): number {
  if (age === null) return round4(0.85);
  let raw = 1.22;
  if (age < 90) raw = 0.7 + 0.15 * (age / 90);
  else if (age < 540) raw = 0.85 + 0.25 * ((age - 90) / 450);
  else if (age < 1200) raw = 1.1 + 0.12 * ((age - 540) / 660);
  return round4(raw);
}

/** Forty percent of the seven-day move, after clamping that move to [-50, +80]. */
export function growthFactor(change: number | null): { input: number; factor: number } {
  const raw = change === null ? 0 : change;
  const input = clamp(raw, GROWTH_MIN, GROWTH_MAX);
  return { input, factor: round4(1 + (input / 100) * GROWTH_WEIGHT) };
}

interface PeerBook {
  globalMultiple: number;
  globalCount: number;
  byCategory: Map<string, number[]>;
}

function peerBook(protocols: Protocol[]): PeerBook {
  const ratios: number[] = [];
  const byCategory = new Map<string, number[]>();
  for (const protocol of protocols) {
    if (protocol.mcap_usd === null || protocol.mcap_usd <= 0 || protocol.tvl_usd <= 0) continue;
    const ratio = protocol.mcap_usd / protocol.tvl_usd;
    ratios.push(ratio);
    const key = protocol.category ?? '';
    const bucket = byCategory.get(key);
    if (bucket) bucket.push(ratio);
    else byCategory.set(key, [ratio]);
  }
  if (ratios.length === 0) throw new SnapshotError('snapshot has no tokenized market-cap ratios');
  return {
    globalMultiple: round4(clamp(median(ratios), PEER_FLOOR, PEER_CAP)),
    globalCount: ratios.length,
    byCategory,
  };
}

function peerFor(book: PeerBook, category: string | null): { multiple: number; count: number; kind: 'category' | 'snapshot'; label: string } {
  const key = category ?? '';
  const name = category ?? 'Uncategorized';
  const sample = book.byCategory.get(key) ?? [];
  if (sample.length >= PEER_MIN_SAMPLE) {
    const multiple = round4(clamp(median(sample), PEER_FLOOR, PEER_CAP));
    return {
      multiple,
      count: sample.length,
      kind: 'category',
      label: `${name} median, ${sample.length} tokenized peers`,
    };
  }
  return {
    multiple: book.globalMultiple,
    count: sample.length,
    kind: 'snapshot',
    label: `Snapshot median. ${name} has ${sample.length} tokenized peers; the floor is 4.`,
  };
}

export function impliedValue(tvl: number, peer: number, growth: number, tenure: number): number {
  return boundImplied(tvl * peer * growth * tenure);
}

function usd(n: number): string {
  const sign = n < 0 ? '-' : '';
  const body = String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}$${body}`;
}

function pct(n: number): string {
  const rounded = Math.round(n * 10_000) / 10_000;
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

function gasUsd(chains: string[]): number {
  const primary = chains[0] ?? '';
  if (primary === 'Ethereum') return 14;
  if (primary === 'Bitcoin') return 4;
  if (primary === 'Solana' || primary === 'Sui' || primary === 'Aptos' || primary === 'Near' || primary === 'Ton') return 1;
  return 2;
}

function ticketUsd(tvl: number, change: number | null): { usd: number; stressed: boolean } {
  const band = tvl >= 1_000_000_000 ? 500 : tvl >= 250_000_000 ? 250 : tvl >= 50_000_000 ? 150 : tvl >= 10_000_000 ? 75 : 40;
  const stressed = change !== null && change <= -15;
  return { usd: stressed ? Math.max(25, Math.round(band / 2)) : band, stressed };
}

function holdDays(age: number | null, stressed: boolean): number {
  if (stressed) return 14;
  if (age === null) return 28;
  if (age < 150) return 45;
  return 30;
}

function chainList(chains: string[]): string {
  if (chains.length === 0) return 'no chain in the snapshot';
  if (chains.length <= 3) return chains.join(', ');
  return `${chains.slice(0, 3).join(', ')} and ${chains.length - 3} more`;
}

type Playbook = 'lend' | 'dex' | 'vault' | 'rwa' | 'margin' | 'curator' | 'restake' | 'predict' | 'cover' | 'chain' | 'pay' | 'wrap' | 'collateral' | 'deposit';

function playbook(category: string | null): Playbook {
  switch (category) {
    case 'Lending':
    case 'CDP':
    case 'CDP Manager':
    case 'Uncollateralized Lending':
      return 'lend';
    case 'Dexs':
      return 'dex';
    case 'Yield':
    case 'Yield Aggregator':
    case 'Farm':
    case 'Leveraged Farming':
    case 'Liquidity Manager':
      return 'vault';
    case 'RWA':
      return 'rwa';
    case 'Derivatives':
    case 'Basis Trading':
    case 'Options':
    case 'Options Vault':
    case 'Interest Rate Derivatives':
      return 'margin';
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return 'curator';
    case 'Restaking':
    case 'Staking Pool':
      return 'restake';
    case 'Prediction Market':
      return 'predict';
    case 'Insurance':
      return 'cover';
    case 'Chain':
      return 'chain';
    case 'Payments':
    case 'CeDeFi':
      return 'pay';
    case 'Stablecoin Wrapper':
    case 'Dual-Token Stablecoin':
      return 'wrap';
    case 'Collateral Markets':
      return 'collateral';
    default:
      return 'deposit';
  }
}

function moves(kind: Playbook, name: string, chain: string, capital: number): { open: string; next: string } {
  const slice = Math.max(1, Math.round(capital * 0.15));
  const half = Math.max(1, Math.floor(capital / 2));
  const rest = Math.max(1, capital - half);
  switch (kind) {
    case 'lend':
      return {
        open: `Supply $${capital} of USDC to ${name} on ${chain} and keep the receipt token in that wallet.`,
        next: `Borrow $${slice}, which is 15% of the supply, in a stable asset, then repay it within 24 hours so the account shows a supply and a borrow. Leave the supply in place.`,
      };
    case 'dex':
      return {
        open: `Add liquidity to ${name}'s deepest pool on ${chain}: $${half} of USDC and $${rest} of the pool's other asset, in one balanced deposit.`,
        next: `Remove and re-add $10 of that position once, so the wallet shows a live liquidity receipt rather than a single transfer.`,
      };
    case 'vault':
      return {
        open: `Deposit $${capital} of USDC into the ${name} vault on ${chain} and keep the share token. Do not borrow against it.`,
        next: `Add another $10 a day later, which is enough to show a second deposit without raising the ticket.`,
      };
    case 'rwa':
      return {
        open: `Read ${name}'s own subscription terms on ${chain}, then send $${capital} of USDC only through the subscribe action in that app.`,
        next: `Wait out the issuer's own eligibility check before a second transfer. If the app has no check, spend that time on the terms and do not send more.`,
      };
    case 'margin':
      return {
        open: `Deposit $${capital} of USDC as margin on ${name} on ${chain}. Do not take leverage above 1x on the first session.`,
        next: `Open one hedge no larger than $${slice} and close it within 48 hours if the liquidation price comes inside 15% of the mark.`,
      };
    case 'curator':
      return {
        open: `Deposit $${capital} of USDC into the ${name} vault listed first in its app on ${chain}, and hold the share token yourself.`,
        next: `Do not move those shares into a second protocol. The only follow-up is a $10 top-up into the same vault the next day.`,
      };
    case 'restake':
      return {
        open: `Restake $${capital} of the receipt asset ${name} accepts on ${chain}, and keep the new receipt in the same wallet.`,
        next: `Do not loop the receipt back into another restake. Leave it single-layered for the whole hold.`,
      };
    case 'predict':
      return {
        open: `Fund ${name} on ${chain} with $${capital} and take one position no larger than $${slice}.`,
        next: `Leave or settle that single position inside the hold. Do not open a second market.`,
      };
    case 'cover':
      return {
        open: `Buy cover from ${name} on ${chain} with a $${capital} premium budget, sized to the deposit you are protecting.`,
        next: `Save the policy reference the app shows. Do not buy a second policy in the same window.`,
      };
    case 'chain':
      return {
        open: `Bridge $${capital} of USDC onto ${chain} through ${name}'s own bridge and send one transfer of $10 back to yourself on that chain.`,
        next: `Leave the remaining funds on ${chain} for the hold. Bridge back only when the hold ends.`,
      };
    case 'pay':
      return {
        open: `Send a $${capital} payment through ${name} on ${chain} to a wallet you control, using the app's own pay action.`,
        next: `Reverse $10 of it, or send a second $10 payment, so the account shows more than one settlement.`,
      };
    case 'wrap':
      return {
        open: `Wrap $${capital} of the stable asset ${name} lists, on ${chain}, and keep both the wrapper and any leftover stable in the same wallet.`,
        next: `Unwrap $10 and wrap it again once, so the wallet shows both directions.`,
      };
    case 'collateral':
      return {
        open: `Deposit $${capital} of the collateral asset ${name} asks for on ${chain}. Do not borrow against it in this window.`,
        next: `Confirm the deposit is still counted the next day, and add $10 if the app shows a dust balance.`,
      };
    default:
      return {
        open: `Deposit $${capital} of USDC into ${name} on ${chain} and keep the receipt in the same wallet.`,
        next: `Make one more in-app action the next day, a $10 increase or a claim of a zero balance, and leave the deposit open.`,
      };
  }
}

function pack(text: string, cost: string, time: string): string {
  const tail = ` Cost: ${cost}. Time: ${time}.`;
  let step = `${text}${tail}`;
  if (step.length > 600) {
    const room = 600 - tail.length;
    const cut = text.slice(0, Math.max(20, room - 1)).trimEnd();
    step = `${cut}.${tail}`;
  }
  return step;
}

export function farmSteps(protocol: Protocol, age: number | null): string[] {
  const chain = protocol.chains[0] ?? 'the chain named in its app';
  const listed = chainList(protocol.chains);
  const gas = gasUsd(protocol.chains);
  const { usd: capital, stressed } = ticketUsd(protocol.tvl_usd, protocol.change_7d);
  const hold = holdDays(age, stressed);
  const weeks = Math.max(1, Math.round(hold / 7));
  const buffer = gas * 3;
  const kind = playbook(protocol.category);
  const { open, next } = moves(kind, protocol.name, chain, capital);
  const category = protocol.category ?? 'no category';
  const changeText = protocol.change_7d === null ? 'The snapshot does not report a 7-day TVL change' : `The snapshot's 7-day TVL change is ${pct(protocol.change_7d)}`;
  const stressText = stressed
    ? ` That move is -15% or worse, so the ticket is halved to $${capital} and the hold is ${hold} days.`
    : ` The ticket stays $${capital} and the hold is ${hold} days.`;
  const ageText = age === null ? 'The snapshot has no list date' : `It has been listed ${age} days`;
  return [
    pack(
      `Use a fresh wallet for ${protocol.name}. Send $${capital} of USDC plus $${buffer} for gas on ${chain}. The snapshot lists ${listed}.`,
      `$${capital + buffer}, of which $${capital} is the position and $${buffer} is three transactions at about $${gas}`,
      '10 minutes',
    ),
    pack(
      `${protocol.name} is filed as ${category}. ${open}`,
      `$${capital} left in the position, plus about $${gas} gas`,
      '15 minutes',
    ),
    pack(next, `about $${gas * 2} gas, and no second full ticket`, kind === 'rwa' ? '1 to 3 days if the issuer checks eligibility, otherwise 30 minutes' : '20 minutes'),
    pack(
      `Once each week, do one small action on ${protocol.name}: a $10 top-up, a claim of a zero balance, or a repay. Repeat that for the hold.`,
      `about $${gas} gas each week`,
      `10 minutes a week for ${weeks} weeks`,
    ),
    pack(
      `Keep the position open for ${hold} days. ${ageText}. ${protocol.name} shows ${usd(protocol.tvl_usd)} of TVL in the snapshot. ${changeText}.${stressText} If a later week shows a 7-day drop of 15% or more, withdraw the same day.`,
      `$${capital} stays in the protocol for the hold`,
      `${hold} days, with a 5-minute check each week`,
    ),
    pack(
      `Write the wallet, the open date and every transaction in a note. If ${protocol.name} publishes a points or rewards page, claim only inside that app. Do not send funds to a claim site and do not pay anyone to claim.`,
      `$0 to review, about $${gas} gas if a claim transaction is waiting`,
      '15 minutes on the day you close',
    ),
  ];
}

function bySlug(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const index = new Map(snapshot.protocols.map((protocol) => [protocol.slug, protocol]));
  for (const slug of snapshot.watchlist) {
    if (!index.has(slug)) throw new SnapshotError(`watchlist slug ${slug} is not in protocols`);
  }
  const watch = new Set(snapshot.watchlist);
  const chosen: Protocol[] = [];
  const seen = new Set<string>();
  for (const slug of snapshot.watchlist) {
    const protocol = index.get(slug);
    if (protocol === undefined || seen.has(protocol.slug)) continue;
    chosen.push(protocol);
    seen.add(protocol.slug);
  }
  for (const protocol of snapshot.protocols) {
    if (seen.has(protocol.slug)) continue;
    if (!recordsNoToken(protocol) || isWrappedProduct(protocol)) continue;
    chosen.push(protocol);
    seen.add(protocol.slug);
  }
  const book = peerBook(snapshot.protocols);
  const scored = chosen.map((protocol, order) => {
    const age = ageDays(snapshot.as_of, protocol.listed_at);
    const growth = growthFactor(protocol.change_7d);
    const tenure = tenureFactor(age);
    const peer = peerFor(book, protocol.category);
    return {
      protocol,
      age,
      growth,
      tenure,
      peer,
      implied: impliedValue(protocol.tvl_usd, peer.multiple, growth.factor, tenure),
      order,
    };
  });
  scored.sort((a, b) => b.implied - a.implied || b.protocol.tvl_usd - a.protocol.tvl_usd || bySlug(a.protocol.slug, b.protocol.slug) || a.order - b.order);
  return scored.map((row, index) => ({
    rank: index + 1,
    slug: row.protocol.slug,
    name: row.protocol.name,
    category: row.protocol.category,
    chains: row.protocol.chains,
    tvl_usd: row.protocol.tvl_usd,
    change_7d: row.protocol.change_7d,
    listed_at: row.protocol.listed_at,
    age_days: row.age,
    on_watchlist: watch.has(row.protocol.slug),
    token_status: 'records no token',
    peer_multiple: row.peer.multiple,
    peer_count: row.peer.count,
    peer_kind: row.peer.kind,
    peer_label: row.peer.label,
    growth_input: row.growth.input,
    growth_factor: row.growth.factor,
    tenure_factor: row.tenure,
    implied_value_usd: row.implied,
    farm_steps: farmSteps(row.protocol, row.age),
  }));
}

export function buildTrading(snapshot: Snapshot): TradingRow[] {
  return snapshot.protocols
    .filter((protocol) => !recordsNoToken(protocol))
    .map((protocol, order) => ({
      slug: protocol.slug,
      name: protocol.name,
      category: protocol.category,
      chains: protocol.chains,
      tvl_usd: protocol.tvl_usd,
      change_7d: protocol.change_7d,
      mcap_usd: protocol.mcap_usd,
      symbol: protocol.symbol,
      listed_at: protocol.listed_at,
      order,
    }))
    .sort((a, b) => (b.mcap_usd ?? -1) - (a.mcap_usd ?? -1) || b.tvl_usd - a.tvl_usd || bySlug(a.slug, b.slug) || a.order - b.order)
    .map(({ order: _order, ...row }) => row);
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarPayload } {
  const board = buildBoard(snapshot);
  const book = peerBook(snapshot.protocols);
  const radar: RadarPayload = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    protocol_count: snapshot.protocols.length,
    watchlist_count: snapshot.watchlist.length,
    global_peer_multiple: book.globalMultiple,
    global_peer_count: book.globalCount,
    rows: board,
    trading: buildTrading(snapshot),
  };
  return { board, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows`;
  const known = new Set(snapshot.protocols.map((protocol) => protocol.slug));
  const slugs = new Set<string>();
  const ranks = new Set<number>();
  for (const row of board) {
    if (!known.has(row.slug)) return `${row.slug} is not in the snapshot`;
    if (slugs.has(row.slug)) return `duplicate slug ${row.slug}`;
    slugs.add(row.slug);
    if (row.name.trim() === '') return `empty name for ${row.slug}`;
    if (!Number.isSafeInteger(row.rank) || row.rank < 1) return `bad rank for ${row.slug}`;
    if (ranks.has(row.rank)) return `duplicate rank ${row.rank}`;
    ranks.add(row.rank);
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd < 1 || row.implied_value_usd > 100_000_000_000_000) {
      return `bad implied value for ${row.slug}`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const size = step.trim().length;
      if (size < 20 || size > 600) return `${row.slug} has a farm step of ${size} characters`;
    }
  }
  for (let rank = 1; rank <= board.length; rank += 1) {
    if (!ranks.has(rank)) return `missing rank ${rank}`;
  }
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i += 1) {
    if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `rank ${byRank[i]!.rank} outranks rank ${byRank[i - 1]!.rank}`;
  }
  if (byRank.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value';
  }
  const missing = snapshot.watchlist.filter((slug) => !slugs.has(slug));
  if (missing.length > 0) return `missing watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  return null;
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not an object');
  const doc = raw as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || utcMidnight(doc.as_of) === null) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof doc.source !== 'string' || doc.source.trim().length === 0) throw new SnapshotError('snapshot.json has no source');
  if (typeof doc.floor_usd !== 'number' || !Number.isSafeInteger(doc.floor_usd) || doc.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(doc.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (doc.protocols.length === 0) throw new SnapshotError('snapshot.json has no protocols');
  if (!Array.isArray(doc.watchlist)) throw new SnapshotError('snapshot.json has no watchlist');
  const watchlist: string[] = [];
  const watchSeen = new Set<string>();
  for (const slug of doc.watchlist) {
    if (typeof slug !== 'string' || slug.length === 0 || /\s/.test(slug)) throw new SnapshotError('snapshot.json has a bad watchlist slug');
    if (watchSeen.has(slug)) throw new SnapshotError(`duplicate watchlist slug ${slug}`);
    watchSeen.add(slug);
    watchlist.push(slug);
  }
  const protocols = doc.protocols.map((value, index) => readProtocol(value, index));
  const slugs = new Set<string>();
  for (const protocol of protocols) {
    if (slugs.has(protocol.slug)) throw new SnapshotError(`duplicate slug ${protocol.slug}`);
    slugs.add(protocol.slug);
  }
  return {
    as_of: doc.as_of,
    source: doc.source,
    floor_usd: doc.floor_usd,
    protocols,
    watchlist,
  };
}

function optionalText(value: unknown, index: number, label: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new SnapshotError(`protocol ${index} has a bad ${label}`);
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function finiteOrMissing(value: unknown, index: number, label: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new SnapshotError(`protocol ${index} has a bad ${label}`);
  return value;
}

function readChains(value: unknown, index: number): string[] {
  if (!Array.isArray(value)) throw new SnapshotError(`protocol ${index} has no chains`);
  return value.map((chain) => {
    if (typeof chain !== 'string' || chain.trim().length === 0) throw new SnapshotError(`protocol ${index} has a bad chain`);
    return chain.trim();
  });
}

function readProtocol(value: unknown, index: number): Protocol {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new SnapshotError(`protocol ${index} is not an object`);
  const row = value as Record<string, unknown>;
  if (typeof row.slug !== 'string' || row.slug.length === 0 || /\s/.test(row.slug)) throw new SnapshotError(`protocol ${index} has a bad slug`);
  if (typeof row.name !== 'string' || row.name.trim().length === 0) throw new SnapshotError(`protocol ${index} has no name`);
  if (typeof row.tvl_usd !== 'number' || !Number.isSafeInteger(row.tvl_usd) || row.tvl_usd <= 0) throw new SnapshotError(`protocol ${index} has no TVL`);
  const listedAt = optionalText(row.listed_at, index, 'list date');
  if (listedAt !== null && utcMidnight(listedAt) === null) throw new SnapshotError(`protocol ${index} has a bad list date`);
  return {
    slug: row.slug,
    name: row.name.trim(),
    category: optionalText(row.category, index, 'category'),
    chains: readChains(row.chains, index),
    tvl_usd: row.tvl_usd,
    change_7d: finiteOrMissing(row.change_7d, index, '7-day change'),
    mcap_usd: finiteOrMissing(row.mcap_usd, index, 'market cap'),
    listed_at: listedAt,
    gecko_id: optionalText(row.gecko_id, index, 'CoinGecko id'),
    symbol: optionalText(row.symbol, index, 'ticker'),
  };
}

export function dataScript(radar: RadarPayload): string {
  const json = JSON.stringify(radar).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `window.FATHOM=${json};\n`;
}
function utcMidnight(date: string): number | null {
  const text = date.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(5, 7));
  const day = Number(text.slice(8, 10));
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const parsed = Date.parse(`${text}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return null;
  const utc = new Date(parsed);
  if (utc.getUTCFullYear() !== year || utc.getUTCMonth() + 1 !== month || utc.getUTCDate() !== day) return null;
  return parsed;
}
function boundImplied(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const rounded = Math.round(value);
  if (!Number.isSafeInteger(rounded) || rounded < 1) return 1;
  const cap = 100_000_000_000_000;
  if (rounded > cap) return cap;
  return rounded;
}
