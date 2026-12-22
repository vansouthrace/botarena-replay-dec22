// BotArena bot interface and the built-in bots.
//
// THE BOT INTERFACE. A bot is a plain object with an id, a name, a one-line
// description of its behaviour, and one function:
//
//   decideBotBid(state) -> integer bid | null   (null = pass)
//
// `state` is everything the rules let a bot see, and nothing more:
//   state.orderIndex   0..29, which order of the playing this is
//   state.ordersLeft   orders still to come, including this one
//   state.order        { size, ceiling }  size 1-5 units, ceiling 8-28 points
//   state.cost         3 * size, what fulfilling the order costs
//   state.capacityLeft own remaining capacity (starts each playing at 24)
//   state.ownScore     own profit so far in this playing
//   state.seat         'A' or 'B' (Seat A wins equal bids)
//   state.rng          own seeded random stream: rng() -> [0, 1).
//                      It is keyed to the bot id and the duel seed, never to
//                      the seat, so a bot's luck follows it across the swap.
// A returned bid only counts when it is a whole number above cost, not above
// the ceiling, and capacityLeft covers the order size; anything else is
// treated like a pass by the engine. Bots must be deterministic: use
// state.rng, never Math.random, or replays will not reproduce.
//
// One lesson the built-in bots encode: capacity is the scarce resource (24
// units against roughly 90 units of orders), and a bid only earns its markup
// over cost, so every strategy below bids a small markup and differs mainly
// in which orders it spends capacity on.
//
// To add a bot, write one object like the ones below and add it to
// BUILTIN_BOTS; the arena, replay, leaderboard and comparison screens pick
// it up automatically.

/** Validate and freeze a bot definition so typos fail loudly at load. */
export function defineBot(bot) {
  if (!bot || typeof bot.id !== 'string' || typeof bot.name !== 'string') {
    throw new Error('a bot needs string id and name');
  }
  if (typeof bot.decideBotBid !== 'function') {
    throw new Error(`bot ${bot.id} needs a decideBotBid(state) function`);
  }
  return Object.freeze(bot);
}

// Shared helpers every strategy below is built from.
const room = (s) => s.order.ceiling - s.cost; // points between cost and ceiling
const fits = (s) => s.capacityLeft >= s.order.size;
// Bid cost + markup, never above the ceiling, never at or below cost.
const markupBid = (s, markup) =>
  Math.max(s.cost + 1, Math.min(s.order.ceiling, s.cost + Math.round(markup)));

// 1. Low-bid volume: bids on almost everything, cheapest markup in the arena,
//    but refuses to burn capacity on heavy orders with a thin ceiling.
const pennyPorter = defineBot({
  id: 'penny-porter',
  name: 'Penny Porter',
  tagline: 'Low-bid volume: cost + 2 on nearly every order, skips heavy thin ones.',
  decideBotBid(s) {
    if (!fits(s) || room(s) < 1) return null;
    if (s.order.size >= 4 && room(s) < 8 && s.ordersLeft > 8) return null;
    if (s.order.size === 3 && room(s) < 3 && s.ordersLeft > 10) return null;
    return markupBid(s, 2);
  },
});

// 2. Margin first: only bids when the ceiling leaves real profit per unit,
//    and asks a firm markup, so it wins less often but earns more per win.
const marginBaron = defineBot({
  id: 'margin-baron',
  name: 'Margin Baron',
  tagline: 'Margin hunter: passes unless profit per unit is fat, then bids cost + 4.',
  decideBotBid(s) {
    if (!fits(s) || room(s) < 2 * s.order.size) return null;
    return markupBid(s, 4);
  },
});

// 3. Capacity-adaptive, version 1: prices its remaining capacity against the
//    orders still to come; the scarcer capacity gets, the more profit per
//    unit it demands before spending any.
const accountantV1 = defineBot({
  id: 'accountant-v1',
  name: 'Accountant v1',
  tagline: 'Capacity-adaptive v1: demands more profit per unit as capacity runs scarce.',
  decideBotBid(s) {
    if (!fits(s) || room(s) < 1) return null;
    const pressure = s.ordersLeft / Math.max(1, s.capacityLeft); // orders per unit left
    const minProfitPerUnit = pressure > 2.2 ? 1.6 : pressure > 1.4 ? 1.0 : 0.4;
    if (room(s) / s.order.size < minProfitPerUnit) return null;
    return markupBid(s, pressure > 2.2 ? 3 : 2);
  },
});

// 4. Capacity-adaptive, version 2: the tuned successor. It values the endgame
//    (spend leftover capacity late instead of dying rich), skips heavy
//    low-room orders early, asks one point more when the ceiling is generous,
//    and shades its bid down in Seat A, where a tie already wins.
const accountantV2 = defineBot({
  id: 'accountant-v2',
  name: 'Accountant v2',
  tagline: 'Capacity-adaptive v2: endgame-aware, skips heavy thin orders, shades bids in Seat A.',
  decideBotBid(s) {
    if (!fits(s) || room(s) < 1) return null;
    const late = s.ordersLeft <= 7;
    if (!late && s.order.size >= 4 && room(s) <= s.order.size + 2) return null;
    const pressure = s.ordersLeft / Math.max(1, s.capacityLeft);
    const minProfitPerUnit = late ? 0.2 : pressure > 2.4 ? 1.7 : pressure > 1.5 ? 1.0 : 0.45;
    if (room(s) / s.order.size < minProfitPerUnit) return null;
    let markup = room(s) >= 9 ? 4 : room(s) >= 5 ? 3 : 2;
    if (late && s.capacityLeft >= 2 * s.order.size) markup = Math.max(1, markup - 1);
    if (s.seat === 'A' && markup > 2) markup -= 1; // a tie already wins in Seat A
    return markupBid(s, markup);
  },
});

// 5. Seeded pseudo-random: rolls its own stream to pick a markup and
//    sometimes passes outright. Same seed, same rolls, every time.
const diceCourier = defineBot({
  id: 'dice-courier',
  name: 'Dice Courier',
  tagline: 'Seeded gambler: random markup 1-5, random passes, fully replayable.',
  decideBotBid(s) {
    const roll = s.rng();
    if (!fits(s) || room(s) < 1) return null;
    if (roll < 0.12) return null;
    return markupBid(s, 1 + Math.floor(s.rng() * 5));
  },
});

// 6. Patient value: waits for small orders with generous ceilings, where
//    profit per capacity unit is highest, and bids a steady cost + 3.
const valueVault = defineBot({
  id: 'value-vault',
  name: 'Value Vault',
  tagline: 'Patient value: only small orders with generous ceilings, bid cost + 3.',
  decideBotBid(s) {
    if (!fits(s)) return null;
    const profitPerUnitAtCeiling = room(s) / s.order.size;
    const late = s.ordersLeft <= 5;
    if (!late && (s.order.size > 3 || profitPerUnitAtCeiling < 2)) return null;
    if (room(s) < 1) return null;
    return markupBid(s, 3);
  },
});

// 7. Ceiling sniper: ignores ordinary orders, strikes the richest ceilings
//    with the firmest markup in the arena, and dumps leftover capacity late.
const ceilingSniper = defineBot({
  id: 'ceiling-sniper',
  name: 'Ceiling Sniper',
  tagline: 'Sniper: silent until a rich ceiling appears, then bids cost + 5.',
  decideBotBid(s) {
    if (!fits(s) || room(s) < 1) return null;
    const rich = room(s) >= 9;
    const endgameDump = s.ordersLeft <= 4;
    if (!rich && !endgameDump) return null;
    return markupBid(s, rich ? 5 : 2);
  },
});

export const BUILTIN_BOTS = [
  pennyPorter,
  marginBaron,
  accountantV1,
  accountantV2,
  diceCourier,
  valueVault,
  ceilingSniper,
];

export function botById(id) {
  return BUILTIN_BOTS.find((b) => b.id === id) ?? null;
}
