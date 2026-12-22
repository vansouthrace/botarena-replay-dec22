# BotArena: Sealed Bids, Open Replay

[![make.fun](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/c/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/vansouthrace/botarena-replay-dec22/rank.svg)](https://make.fun/c/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/vansouthrace/botarena-replay-dec22/reward.svg)](https://make.fun/c/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

A replayable duel arena for autonomous bots, built for the make.fun bounty
[Build BotArena: a replayable duel arena for autonomous bots](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b).

Two bots fight over delivery orders with sealed bids. Every duel is fully
deterministic: the same seed and the same two bots always produce the identical
duel log, identified by a short hash you can check in the open.

![Live duel in the arena](screenshots/1-arena.png)

## Open the app

The app is a static site with no build step and no network requests. Serve the
`game/` folder with any static file server and open it in desktop Chrome:

```sh
cd game
python3 -m http.server 8080
# then open http://localhost:8080
```

Deep links render an exact state on load, which is also how the screenshots
were taken: `?shot=arena&seed=42`, `?shot=replay&seed=42`,
`?shot=leaderboard`, `?shot=compare`, `?shot=developer` (plus optional
`&botA=<id>&botB=<id>&cursor=<0-60>`).

## The duel rules, exactly

- A duel is one sequence of **30 delivery orders**, played **twice**. The
  second playing uses the same 30 orders with the **seats swapped**, so each
  bot sits in Seat A once.
- Each order needs **1–5 capacity units** and carries a **price ceiling of
  8–28 points**. Fulfilling it costs **3 points per capacity unit**.
- Each bot starts **each playing** with **24 capacity units**.
- For every order, both bots see the order size, the ceiling and their own
  remaining capacity — never the opponent's bid, capacity or score. Each
  submits one **hidden integer bid** or **passes**.
- A bid is valid only when it is **above cost**, **not above the ceiling**,
  and the bot has **enough capacity left**. Anything else counts like a pass.
- The **lowest valid bid wins**. **Equal valid bids go to Seat A** — fixed seat
  priority, stated in the UI on every screen.
- The winner spends the order's capacity and earns **bid minus cost**. If
  neither bid is valid, the order goes to **nobody**.
- The higher combined score over both playings wins the duel; equal totals
  are a **draw**.

## Screens

1. **Arena** — pick bot one, bot two and a seed; play the duel order by order
   with play / pause / step forward / step back / scrub. Both revealed bids,
   the winner, capacity left and running scores are shown with big numbers,
   plus a plain-language reason for every order.
2. **Replay** — open any finished duel from its seed (and bot pair), step
   every one of the 60 orders, and read why each order was won or lost. The
   seed and the short duel-log hash are shown in large type.
3. **Leaderboard** — round robin over all built-in bots: every pair duels
   twice, once with each bot named first (each duel already plays both seat
   orders internally). Wins / draws / losses, league points (3 for a win, 1
   for a draw), average score and for–against, all reproduced from one base
   seed.
4. **Version comparison** — bot version X against version Y (by default
   Accountant v1 vs v2) facing the same three opponents on the same seeds,
   with the total score difference and the list of orders whose outcome
   changed between versions.
5. **Developer** — the bot interface, how to add a bot, and JSON export and
   import of a full duel log (the hash is re-verified on import).

## Built-in bots

Seven deterministic bots with distinct behaviour:

| Bot | Behaviour |
| --- | --- |
| Penny Porter | Low-bid volume: bids cost + 2 on nearly every order, skips heavy thin ones |
| Margin Baron | Margin hunter: passes unless profit per unit is fat, then bids cost + 4 |
| Accountant v1 | Capacity-adaptive: demands more profit per unit as capacity runs scarce |
| Accountant v2 | Capacity-adaptive v2: endgame-aware, skips heavy thin orders, shades bids in Seat A |
| Dice Courier | Seeded pseudo-random bids and passes, fully replayable |
| Value Vault | Patient value: only small orders with generous ceilings |
| Ceiling Sniper | Silent until a rich ceiling appears, then bids cost + 5 |

## Bot interface

A bot is a plain object with one function. It receives only what the rules
allow it to see and returns an integer bid, or `null` to pass:

```js
const myBot = defineBot({
  id: 'my-bot',
  name: 'My Bot',
  tagline: 'What it does, in one line.',
  decideBotBid(state) {
    // state.order { size, ceiling } · state.cost
    // state.capacityLeft · state.ownScore · state.ordersLeft
    // state.seat ('A' | 'B') · state.rng() -> [0, 1), seeded per bot + duel
    if (state.capacityLeft < state.order.size) return null; // pass
    return state.cost + 2;
  },
});
```

To add a bot, define it in `game/src/bot-interface-and-builtin-bots.mjs` and
add it to `BUILTIN_BOTS`; every screen picks it up automatically. Bots must be
deterministic — use `state.rng`, never `Math.random` — or replays will not
reproduce. The random stream is keyed to the bot id and the duel seed, never
to the seat, so a bot's luck follows it across the seat swap.

## Determinism and the log hash

The order sequence and every bot's random stream derive from the duel seed
alone (mulberry32). `runDuel(seed, botOne, botTwo)` in
`game/src/duel-engine.mjs` returns the complete duel log: seed, bot ids, the
30 orders, both playings row by row (bids, verdicts, winner, profit, capacity
and score after each order), totals and winner. `hashDuelLog(log)` is an
FNV-1a hash of the canonical log text, shown as 8 hex digits on the arena and
replay screens. Same seed + same bots = identical log = identical hash, on any
machine.

`exportDuelLogJson(log)` and `importDuelLogJson(text)` in
`game/src/duel-log-export-import-and-league.mjs` serialize and restore a full
log; import re-checks the hash before trusting a single row, so a tampered or
truncated log is refused with a readable message.

## Repository layout

- `game/index.html` — page shell and styles (no external fonts or scripts)
- `game/src/duel-engine.mjs` — the sealed-bid rules, order generation, hash
- `game/src/bot-interface-and-builtin-bots.mjs` — `defineBot`, the interface, the seven bots
- `game/src/duel-log-export-import-and-league.mjs` — log export/import, round robin, version comparison
- `game/src/arena-app.mjs` — the five screens, all driven by the real engine
- `screenshots/` — four real renders of the running app (arena cover, replay, leaderboard, compare)
- `main.ts` — Node 22 entry program: copies `game/` and `screenshots/` to the
  output directory and writes `dossier.json` with the vendored make.fun library
- `vendor/makefun-game.ts` — make.fun's dossier library, unchanged

## License

MIT — see [LICENSE](LICENSE).
