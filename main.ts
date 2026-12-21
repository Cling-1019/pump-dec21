// Pump.fun 6H paper sprint bot (Dec 21): only fresh launches where the
// creator staked real SOL and at least one outsider followed quickly.
// Profits come off on a ladder; creator dumps and deep drawdowns cut
// the position at once. Paper money, deterministic, no clock.
import {
  runBot, LAMPORTS_PER_SOL,
  type Batch, type BotState, type OrderInput,
} from './vendor/makefun-bot.ts';

const TICKET = LAMPORTS_PER_SOL / 25n;        // 0.04 SOL per launch
const MIN_TICKET = LAMPORTS_PER_SOL / 40n;
const MAX_AGE = 8;                             // slots after create
const CREATOR_MIN = LAMPORTS_PER_SOL / 2n;     // creator must stake
const CREATOR_MAX = LAMPORTS_PER_SOL * 8n;     // but not whale it
const OUTSIDER_MIN = LAMPORTS_PER_SOL / 10n;
const MAX_CONCURRENT = 5;
const HARD_STOP_SLOTS = 800;
const STOP_BPS = 5500n;                        // -45% from entry value
const LADDER: Array<[bigint, bigint]> = [
  [14000n, 4000n], [22000n, 5000n], [36000n, 10000n],
];

interface Watch {
  slot: number; creator: string; creatorBought: bigint;
  creatorSold: boolean; outsiders: Set<string>;
  outsiderBought: bigint; tried: boolean;
}
interface Held { since: number; rung: number; peakBps: bigint }

const watching = new Map<string, Watch>();
const held = new Map<string, Held>();

function valueOf(state: BotState, mint: string, tokens: bigint): bigint {
  const curve = state.curves.get(mint);
  if (!curve || tokens <= 0n) return 0n;
  const vq = curve.virtual_quote_reserves, vt = curve.virtual_token_reserves;
  return vq > 0n && vt > 0n ? (vq * tokens) / (vt + tokens) : 0n;
}

function observe(batch: Batch): void {
  for (const e of batch.events) {
    if (e.event === 'CreateEvent') {
      if (!watching.has(e.mint)) watching.set(e.mint, {
        slot: e.slot, creator: e.creator, creatorBought: 0n,
        creatorSold: false, outsiders: new Set(), outsiderBought: 0n,
        tried: false,
      });
    } else if (e.event === 'TradeEvent') {
      const w = watching.get(e.mint);
      if (!w) continue;
      const sol = BigInt(e.sol_amount);
      if (e.user === w.creator) {
        if (e.is_buy) w.creatorBought += sol;
        else w.creatorSold = true;
      } else if (e.is_buy) {
        w.outsiders.add(e.user);
        w.outsiderBought += sol;
      }
    }
  }
}

function exits(state: BotState, batch: Batch,
               pending: Map<string, Set<string>>): OrderInput[] {
  const orders: OrderInput[] = [];
  for (const [mint, pos] of [...state.positions].sort()) {
    if (pos.token_amount <= 0n || pending.get(mint)?.has('sell')) continue;
    let meta = held.get(mint);
    if (!meta) { meta = { since: batch.slot, rung: 0, peakBps: 10000n }; held.set(mint, meta); }
    const spent = pos.cost_lamports ?? 0n;
    const value = valueOf(state, mint, pos.token_amount);
    const bps = spent > 0n ? (value * 10000n) / spent : 10000n;
    if (bps > meta.peakBps) meta.peakBps = bps;
    const w = watching.get(mint);
    const creatorDumped = w?.creatorSold === true;
    const tooOld = batch.slot - meta.since > HARD_STOP_SLOTS;
    if (creatorDumped || tooOld || bps <= STOP_BPS) {
      orders.push({ side: 'sell', mint, token_amount: pos.token_amount,
                    max_slippage_bps: 3000 });
      continue;
    }
    const rung = LADDER[meta.rung];
    if (rung && bps >= rung[0]) {
      const amount = (pos.token_amount * rung[1]) / 10000n;
      if (amount > 0n) {
        meta.rung += 1;
        orders.push({ side: 'sell', mint, token_amount: amount,
                      max_slippage_bps: 2000 });
      }
    }
  }
  return orders;
}

function entries(state: BotState, batch: Batch,
                 pending: Map<string, Set<string>>,
                 slotsLeft: number): OrderInput[] {
  if (slotsLeft <= 0) return [];
  const room = Math.min(MAX_CONCURRENT, state.hello.caps.max_open_positions)
    - state.committedPositionCount();
  if (room <= 0) return [];
  const cands: Array<{ mint: string; score: bigint; size: bigint }> = [];
  for (const [mint, w] of watching) {
    if (w.tried || w.creatorSold || batch.slot - w.slot > MAX_AGE) continue;
    if (w.creatorBought < CREATOR_MIN || w.creatorBought > CREATOR_MAX) continue;
    if (w.outsiders.size < 1 || w.outsiderBought < OUTSIDER_MIN) continue;
    if (state.positions.has(mint) || pending.has(mint)) continue;
    const curve = state.curves.get(mint);
    if (!curve || curve.complete) continue;
    const cap = state.maxBuyLamports(mint);
    const size = cap < TICKET ? cap : TICKET;
    if (size < MIN_TICKET) continue;
    cands.push({ mint, size,
      score: w.outsiderBought + BigInt(w.outsiders.size) * (LAMPORTS_PER_SOL / 25n) });
  }
  cands.sort((a, b) => a.score === b.score
    ? (a.mint < b.mint ? -1 : 1) : a.score > b.score ? -1 : 1);
  const orders: OrderInput[] = [];
  let cash = state.freeCashLamports();
  const fee = state.txFeeLamports();
  for (const c of cands) {
    if (orders.length >= Math.min(3, room, slotsLeft)) break;
    if (cash < c.size + fee) continue;
    const w = watching.get(c.mint);
    if (w) w.tried = true;
    cash -= c.size + fee;
    orders.push({ side: 'buy', mint: c.mint, quote_lamports: c.size,
                  max_slippage_bps: 2500 });
  }
  return orders;
}

await runBot({
  onBatch(state, batch) {
    observe(batch);
    const pending = new Map<string, Set<string>>();
    for (const p of state.pending.values()) {
      if (!pending.has(p.order.mint)) pending.set(p.order.mint, new Set());
      pending.get(p.order.mint)!.add(p.order.side);
    }
    const out = exits(state, batch, pending);
    const cap = state.hello.caps.max_orders_per_batch;
    const inn = entries(state, batch, pending, cap - out.length);
    for (const [mint, w] of watching) {
      if (!state.positions.has(mint) && batch.slot - w.slot > MAX_AGE + 24) {
        watching.delete(mint);
      }
    }
    for (const mint of [...held.keys()]) {
      if (!state.positions.has(mint)) held.delete(mint);
    }
    return [...out, ...inn].slice(0, cap);
  },
});
