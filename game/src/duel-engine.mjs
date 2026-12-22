// BotArena duel engine: the sealed-bid rules, exactly as the brief states them.
//
// A duel is one sequence of 30 delivery orders played twice. In each playing
// both bots start with 24 capacity units. Every order needs 1-5 capacity units
// and carries a price ceiling of 8-28 points; fulfilling it costs 3 points per
// capacity unit. Both bots see the order size, the ceiling and their own
// remaining capacity, then each submits one hidden integer bid or passes.
// A bid counts only when it is above cost, not above the ceiling, and the bot
// still has enough capacity. The lowest valid bid wins the order; equal valid
// bids go to Seat A (fixed seat priority, shown in the UI). The winner spends
// the capacity and earns bid minus cost. If neither bid is valid the order
// goes to nobody. After the first playing the same 30 orders are played again
// with the seats swapped, so each bot sits in Seat A once. The higher combined
// score wins the duel; equal totals are a draw.
//
// Everything here is deterministic: the order sequence and every bot's private
// random stream derive from the duel seed alone, so the same seed and the same
// two bots always produce the identical duel log (and the identical hash).

export const ORDERS_PER_PLAYING = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const SEAT_PRIORITY = 'A'; // equal valid bids: Seat A takes the order

/** Small fast seeded PRNG (mulberry32). Same seed, same stream, everywhere. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function nextRandom() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mix a duel seed with a label (a bot id) into an independent stream seed. */
export function seedForLabel(seed, label) {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  for (let i = 0; i < label.length; i++) {
    h = Math.imul(h ^ label.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * The 30 orders for a seed: size 1-5 capacity units, ceiling 8-28 points.
 * Ceilings are drawn independently of size, so a heavy order can carry a
 * ceiling at or below its cost; then no bid can be valid and it goes to
 * nobody, which is part of the game.
 */
export function ordersFromSeed(seed) {
  const rng = mulberry32(seedForLabel(seed, 'orders'));
  const orders = [];
  for (let i = 0; i < ORDERS_PER_PLAYING; i++) {
    const size = 1 + Math.floor(rng() * 5);
    const ceiling = 8 + Math.floor(rng() * 21);
    orders.push({ size, ceiling });
  }
  return orders;
}

export function orderCost(order) {
  return order.size * COST_PER_UNIT;
}

/** Why a bid does or does not count. Returns 'valid' or a short reason key. */
export function bidVerdict(bid, order, capacityLeft) {
  if (bid === null || bid === undefined) return 'pass';
  if (!Number.isInteger(bid)) return 'not-integer';
  if (capacityLeft < order.size) return 'no-capacity';
  if (bid <= orderCost(order)) return 'at-or-below-cost';
  if (bid > order.ceiling) return 'above-ceiling';
  return 'valid';
}

export function isValidBid(bid, order, capacityLeft) {
  return bidVerdict(bid, order, capacityLeft) === 'valid';
}

const VERDICT_TEXT = {
  pass: 'passed',
  'not-integer': 'bid was not a whole number',
  'no-capacity': 'not enough capacity left',
  'at-or-below-cost': 'bid not above cost',
  'above-ceiling': 'bid above the ceiling',
  valid: 'valid bid',
};

export function verdictText(verdict) {
  return VERDICT_TEXT[verdict] ?? verdict;
}

/**
 * Ask one bot for its sealed bid. The bot sees only what the rules allow:
 * the order, its own capacity and score, how many orders remain, its seat,
 * and its own seeded random stream. It never sees the opponent's bid,
 * capacity or score. Returning null (or undefined) is a pass.
 */
function askBot(bot, view) {
  const bid = bot.decideBotBid(view);
  return bid === undefined ? null : bid;
}

/** Play the 30 orders once, with botSeatA in Seat A and botSeatB in Seat B. */
export function runPlaying(orders, botSeatA, botSeatB, seed) {
  const seats = [
    { bot: botSeatA, capacity: START_CAPACITY, score: 0, rng: mulberry32(seedForLabel(seed, botSeatA.id)) },
    { bot: botSeatB, capacity: START_CAPACITY, score: 0, rng: mulberry32(seedForLabel(seed, botSeatB.id)) },
  ];
  const rows = [];
  orders.forEach((order, index) => {
    const bids = seats.map((seat, seatIndex) =>
      askBot(seat.bot, {
        orderIndex: index,
        ordersLeft: ORDERS_PER_PLAYING - index,
        order: { size: order.size, ceiling: order.ceiling },
        cost: orderCost(order),
        capacityLeft: seat.capacity,
        ownScore: seat.score,
        seat: seatIndex === 0 ? 'A' : 'B',
        rng: seat.rng,
      }),
    );
    const verdicts = bids.map((bid, i) => bidVerdict(bid, order, seats[i].capacity));
    const valid = verdicts.map((v) => v === 'valid');
    let winnerSeat = null;
    if (valid[0] && valid[1]) winnerSeat = bids[0] <= bids[1] ? 0 : 1; // tie: Seat A priority
    else if (valid[0]) winnerSeat = 0;
    else if (valid[1]) winnerSeat = 1;

    let profit = 0;
    if (winnerSeat !== null) {
      profit = bids[winnerSeat] - orderCost(order);
      seats[winnerSeat].capacity -= order.size;
      seats[winnerSeat].score += profit;
    }
    rows.push({
      order: index + 1,
      size: order.size,
      ceiling: order.ceiling,
      cost: orderCost(order),
      bidA: bids[0],
      bidB: bids[1],
      verdictA: verdicts[0],
      verdictB: verdicts[1],
      winnerSeat: winnerSeat === null ? null : winnerSeat === 0 ? 'A' : 'B',
      winnerBotId: winnerSeat === null ? null : seats[winnerSeat].bot.id,
      profit,
      capacityA: seats[0].capacity,
      capacityB: seats[1].capacity,
      scoreA: seats[0].score,
      scoreB: seats[1].score,
    });
  });
  return {
    seatABotId: botSeatA.id,
    seatBBotId: botSeatB.id,
    rows,
    scoreSeatA: seats[0].score,
    scoreSeatB: seats[1].score,
    capacityLeftSeatA: seats[0].capacity,
    capacityLeftSeatB: seats[1].capacity,
  };
}

/** One plain-language sentence: why this order ended the way it did. */
export function explainOrder(row, nameSeatA, nameSeatB) {
  const names = { A: nameSeatA, B: nameSeatB };
  const bids = { A: row.bidA, B: row.bidB };
  const verdicts = { A: row.verdictA, B: row.verdictB };
  if (row.winnerSeat === null) {
    return `Nobody takes order ${row.order}: ${nameSeatA} ${verdictText(row.verdictA)}, ${nameSeatB} ${verdictText(row.verdictB)}. Cost ${row.cost}, ceiling ${row.ceiling}.`;
  }
  const w = row.winnerSeat;
  const l = w === 'A' ? 'B' : 'A';
  if (verdicts[l] !== 'valid') {
    return `${names[w]} wins order ${row.order} with the only valid bid (${bids[w]}); ${names[l]} ${verdictText(verdicts[l])}. Profit ${row.profit} over cost ${row.cost}.`;
  }
  if (bids.A === bids.B) {
    return `Equal bids of ${bids.A} on order ${row.order}: fixed seat priority gives it to Seat A, ${names.A}. Profit ${row.profit} over cost ${row.cost}.`;
  }
  return `${names[w]} wins order ${row.order}: lowest valid bid ${bids[w]} beats ${bids[l]}. Profit ${row.profit} over cost ${row.cost}, ceiling ${row.ceiling}.`;
}

/**
 * Run a full duel: the seeded 30 orders played twice, seats swapped for the
 * second playing. Returns the complete duel log, hash included.
 */
export function runDuel(seed, botOne, botTwo) {
  const normalizedSeed = Math.trunc(Number(seed) || 0) >>> 0;
  const orders = ordersFromSeed(normalizedSeed);
  const playing1 = runPlaying(orders, botOne, botTwo, normalizedSeed);
  const playing2 = runPlaying(orders, botTwo, botOne, normalizedSeed);
  const totalOne = playing1.scoreSeatA + playing2.scoreSeatB;
  const totalTwo = playing1.scoreSeatB + playing2.scoreSeatA;
  const log = {
    format: 'botarena-duel-log/v1',
    seed: normalizedSeed,
    botOneId: botOne.id,
    botTwoId: botTwo.id,
    seatPriority: SEAT_PRIORITY,
    orders,
    playings: [playing1, playing2],
    totals: { [botOne.id]: totalOne, [botTwo.id]: totalTwo },
    winnerBotId: totalOne === totalTwo ? null : totalOne > totalTwo ? botOne.id : botTwo.id,
  };
  log.hash = hashDuelLog(log);
  return log;
}

/** Canonical text of a log without its hash field, stable key order. */
export function canonicalLogText(log) {
  const { hash, ...rest } = log;
  return JSON.stringify(rest);
}

/**
 * Short duel-log hash: FNV-1a over the canonical log text, 8 hex digits.
 * Same seed and bots -> same log -> same hash, on any machine.
 */
export function hashDuelLog(log) {
  const text = canonicalLogText(log);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
