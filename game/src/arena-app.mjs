// BotArena app: Arena, Replay, Leaderboard, Version compare and Developer
// screens, all driven live by the duel engine in duel-engine.mjs.
// Screenshot / deep-link parameters: ?shot=arena|replay|leaderboard|compare|developer
// with &seed=42 &botA=penny-porter &botB=accountant-v2 &cursor=19 renders that
// exact deterministic state on load.

import { runDuel, explainOrder, verdictText, START_CAPACITY } from './duel-engine.mjs';
import { BUILTIN_BOTS, botById } from './bot-interface-and-builtin-bots.mjs';
import {
  exportDuelLogJson,
  importDuelLogJson,
  duelLogFileName,
  runRoundRobin,
  compareBotVersions,
} from './duel-log-export-import-and-league.mjs';

const params = new URLSearchParams(location.search);
const state = {
  screen: params.get('shot') || 'arena',
  seed: Number(params.get('seed') ?? 42),
  botOneId: params.get('botA') || 'penny-porter',
  botTwoId: params.get('botB') || 'accountant-v2',
  cursor: Number(params.get('cursor') ?? 0), // orders revealed, 0..60 across both playings
  playing: false,
  timer: null,
  leagueSeed: 700,
  versionXId: 'accountant-v1',
  versionYId: 'accountant-v2',
  importedLog: null,
  devMessage: '',
};
if (params.get('shot') === 'arena' && !params.has('cursor')) state.cursor = 19;
if (params.get('shot') === 'replay' && !params.has('cursor')) state.cursor = 47;
if (state.botOneId === state.botTwoId) state.botTwoId = 'margin-baron';

const screenEl = document.getElementById('screen');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const botName = (id) => botById(id)?.name ?? id;
const botTag = (id) => botById(id)?.tagline ?? 'Imported bot (not in the built-in roster).';

function currentLog() {
  if (state.importedLog && state.screen === 'replay') return state.importedLog;
  return runDuel(state.seed, botById(state.botOneId), botById(state.botTwoId));
}

function botOptions(selectedId) {
  return BUILTIN_BOTS.map(
    (b) => `<option value="${b.id}"${b.id === selectedId ? ' selected' : ''}>${esc(b.name)}</option>`,
  ).join('');
}

function seedHashChip(log) {
  return `<div class="seedhash"><div class="k">seed · duel-log hash</div>
    <div class="v"><b>${log.seed}</b> · ${log.hash}</div></div>`;
}

/** Position inside a duel log for a reveal cursor of 0..60 orders. */
function cursorPosition(log, cursor) {
  const clamped = Math.max(0, Math.min(60, cursor));
  if (clamped === 0) return { playing: 0, row: null, nextOrder: log.orders[0], done: false };
  const playing = Math.floor((clamped - 1) / 30);
  const row = log.playings[playing].rows[(clamped - 1) % 30];
  const done = clamped === 60;
  const nextOrder = done ? null : log.orders[clamped % 30];
  return { playing, row, nextOrder, done };
}

/** Running totals per bot from the orders revealed so far. */
function revealedTotals(log, cursor) {
  const totals = { [log.botOneId]: 0, [log.botTwoId]: 0 };
  let seen = 0;
  for (const playing of log.playings) {
    for (const row of playing.rows) {
      if (seen >= cursor) return totals;
      seen++;
      if (row.winnerBotId) totals[row.winnerBotId] += row.profit;
    }
  }
  return totals;
}

function seatCard(log, seat, pos, totals) {
  const playing = log.playings[pos.playing];
  const botId = seat === 'A' ? playing.seatABotId : playing.seatBBotId;
  const row = pos.row;
  const score = row ? (seat === 'A' ? row.scoreA : row.scoreB) : 0;
  const capacity = row ? (seat === 'A' ? row.capacityA : row.capacityB) : START_CAPACITY;
  const bid = row ? (seat === 'A' ? row.bidA : row.bidB) : null;
  const verdict = row ? (seat === 'A' ? row.verdictA : row.verdictB) : null;
  const won = row && row.winnerSeat === seat;
  const bidHtml = !row
    ? '<div class="bid-num dim">sealed</div><div class="bid-note dim">bid hidden until the order is played</div>'
    : bid === null
      ? `<div class="bid-num dim">PASS</div><div class="bid-note dim">${esc(verdictText(verdict))}</div>`
      : `<div class="bid-num ${won ? 'win' : verdict === 'valid' ? '' : 'lose'}">${bid}</div>
         <div class="bid-note ${won ? 'win' : 'dim'}">${won ? `wins · +${row.profit} profit` : esc(verdictText(verdict))}</div>`;
  return `<section class="card seat-${seat.toLowerCase()}">
    <div class="seat-tag">Seat ${seat}${seat === 'A' ? ' · wins equal bids' : ''}</div>
    <div class="bot-name">${esc(botName(botId))}</div>
    <div class="bot-tag">${esc(botTag(botId))}</div>
    <div class="big-row">
      <div><div class="big-num">${score}</div><div class="big-lab">score this playing</div></div>
      <div><div class="big-num" style="font-size:34px">${totals[botId] ?? 0}</div><div class="big-lab">duel total so far</div></div>
    </div>
    <div class="bid-box"><div class="big-lab">sealed bid, revealed</div>${bidHtml}</div>
    <div class="big-lab" style="margin-top:10px">capacity left · ${capacity} / ${START_CAPACITY}</div>
    <div class="cap-bar"><div class="cap-fill" style="width:${(capacity / START_CAPACITY) * 100}%"></div></div>
  </section>`;
}

function orderCard(log, pos, compact = false) {
  const row = pos.row;
  const order = row ?? pos.nextOrder;
  const orderNo = row ? row.order : 1;
  const cost = order.size * 3;
  return `<section class="card order-card">
    <div class="order-title">Playing ${pos.playing + 1} of 2 · ${pos.playing === 0 ? 'first seating' : 'seats swapped'} · order ${orderNo} / 30</div>
    <div class="order-main">${order.size} unit${order.size > 1 ? 's' : ''} · ceiling ${order.ceiling}</div>
    <div class="order-sub">${compact
      ? `needs <b>${order.size} capacity</b> · cost <b>${cost} pts</b> · valid bid <b>above ${cost}</b>, at most <b>${order.ceiling}</b>`
      : `delivery order needs <b>${order.size} capacity</b> · cost <b>${cost} pts</b> (3/unit)<br>
    valid bid: <b>above ${cost}</b>, at most <b>${order.ceiling}</b>, capacity permitting`}</div>
    <div class="versus">${esc(botName(log.playings[pos.playing].seatABotId))} &nbsp;vs&nbsp; ${esc(botName(log.playings[pos.playing].seatBBotId))}</div>
    <div class="order-sub">${pos.done ? 'duel complete — open Replay to step every order' : row ? `next: order ${(state.cursor % 30) + 1} of playing ${state.cursor >= 30 ? 2 : 1}` : 'press play or step to reveal the first sealed bids'}</div>
    <div class="queue">${queueChips(log, pos)}</div>
    ${compact ? '' : `<div class="order-sub" style="font-size:13px;margin-top:6px">order strip: <span style="color:var(--amber)">■ Seat A</span> <span style="color:var(--teal)">■ Seat B</span> <span class="dim">■ nobody</span></div>`}
  </section>`;
}

function queueChips(log, pos) {
  const playing = log.playings[pos.playing];
  return playing.rows
    .map((row, i) => {
      const revealed = pos.playing * 30 + i < state.cursor;
      const cls = !revealed ? '' : row.winnerSeat === 'A' ? 'a' : row.winnerSeat === 'B' ? 'b' : 'none';
      const now = pos.row && i === pos.row.order - 1 ? ' now' : '';
      return `<span class="chip ${cls}${now}" title="order ${row.order}: ${row.size}u ceiling ${row.ceiling}">${row.order}</span>`;
    })
    .join('');
}

function transportHtml(log) {
  return `<div class="transport">
    <button class="btn" data-act="back">◀ Step back</button>
    <button class="btn primary" data-act="play">${state.playing ? '❚❚ Pause' : '▶ Play'}</button>
    <button class="btn" data-act="fwd">Step forward ▶</button>
    <input type="range" id="scrub" min="0" max="60" value="${state.cursor}" aria-label="orders revealed">
    <span class="pos">order ${Math.min(state.cursor, 60)} / 60 revealed</span>
    <button class="btn" data-act="reset">Restart duel</button>
    <button class="btn warn" data-act="finish">Play to end</button>
  </div>`;
}

function explainHtml(log, pos) {
  if (!pos.row) return `<div class="explain neutral">Sealed bids are hidden until an order is played. Both bots see only the order size, the ceiling and their own remaining capacity.</div>`;
  const playing = log.playings[pos.playing];
  const text = explainOrder(pos.row, botName(playing.seatABotId), botName(playing.seatBBotId));
  return `<div class="explain">${esc(text)}</div>`;
}

function finalBanner(log) {
  if (state.cursor < 60) return '';
  const a = log.totals[log.botOneId];
  const b = log.totals[log.botTwoId];
  const text = log.winnerBotId
    ? `${botName(log.winnerBotId)} wins the duel ${Math.max(a, b)} – ${Math.min(a, b)}`
    : `Drawn duel, ${a} – ${b}`;
  return `<div class="final-banner">${esc(text)} · seed ${log.seed} · log hash ${log.hash}</div>`;
}

export function renderArenaScreen() {
  const log = currentLog();
  const pos = cursorPosition(log, state.cursor);
  const totals = revealedTotals(log, state.cursor);
  screenEl.innerHTML = `
    <div class="controls">
      <div class="field"><label>Bot one (Seat A first)</label><select id="botOne">${botOptions(state.botOneId)}</select></div>
      <div class="field"><label>Bot two (Seat B first)</label><select id="botTwo">${botOptions(state.botTwoId)}</select></div>
      <div class="field"><label>Duel seed</label><input type="number" id="seed" value="${state.seed}" style="width:120px"></div>
      <button class="btn primary" data-act="new">New duel</button>
      ${seedHashChip(log)}
    </div>
    <div class="duel-grid">${seatCard(log, 'A', pos, totals)}${orderCard(log, pos)}${seatCard(log, 'B', pos, totals)}</div>
    ${explainHtml(log, pos)}
    ${transportHtml(log)}
    ${finalBanner(log)}`;
  bindDuelControls();
}

export function renderReplayScreen() {
  const log = currentLog();
  const pos = cursorPosition(log, state.cursor);
  const totals = revealedTotals(log, state.cursor);
  const playing = log.playings[pos.playing];
  const center = pos.row ? pos.row.order - 1 : 0;
  const windowRows = playing.rows.slice(Math.max(0, center - 2), Math.max(0, center - 2) + 5);
  const rowHtml = windowRows
    .map((row) => {
      const revealed = pos.playing * 30 + row.order - 1 < state.cursor;
      const hl = pos.row && row.order === pos.row.order ? ' class="hl"' : '';
      if (!revealed) return `<tr${hl}><td>${row.order}</td><td>${row.size}u · ceil ${row.ceiling}</td><td colspan="4" class="dim">sealed — not yet revealed in this replay</td></tr>`;
      const winner = row.winnerSeat ? `${botName(row.winnerBotId)} (Seat ${row.winnerSeat}) +${row.profit}` : 'nobody';
      return `<tr${hl}><td>${row.order}</td><td>${row.size}u · ceil ${row.ceiling} · cost ${row.cost}</td>
        <td class="num">${row.bidA ?? 'pass'}</td><td class="num">${row.bidB ?? 'pass'}</td>
        <td>${esc(winner)}</td><td class="num">${row.scoreA} – ${row.scoreB}</td></tr>`;
    })
    .join('');
  screenEl.innerHTML = `
    <div class="controls">
      <div class="field"><label>Replay seed</label><input type="number" id="seed" value="${state.seed}" style="width:120px"></div>
      <div class="field"><label>Bot one</label><select id="botOne">${botOptions(state.botOneId)}</select></div>
      <div class="field"><label>Bot two</label><select id="botTwo">${botOptions(state.botTwoId)}</select></div>
      <button class="btn primary" data-act="new">Open replay from seed</button>
      <button class="btn" data-act="export">Export duel log JSON</button>
    </div>
    <div class="huge-seed">SEED <span class="s">${log.seed}</span> · HASH <span class="h">${log.hash}</span></div>
    <p class="screen-sub">Same seed + same bots = this exact log, every order, on any machine. Final: ${esc(botName(log.botOneId))} ${log.totals[log.botOneId]} – ${log.totals[log.botTwoId]} ${esc(botName(log.botTwoId))}${log.winnerBotId ? ` · ${esc(botName(log.winnerBotId))} wins` : ' · draw'}.</p>
    <div class="duel-grid compact">${seatCard(log, 'A', pos, totals)}${orderCard(log, pos, true)}${seatCard(log, 'B', pos, totals)}</div>
    ${explainHtml(log, pos)}
    ${transportHtml(log)}
    <div class="card replay-table" style="margin-top:9px;padding:4px 14px">
      <table><thead><tr><th>#</th><th>Order</th><th class="num">Bid A · ${esc(botName(playing.seatABotId))}</th>
      <th class="num">Bid B · ${esc(botName(playing.seatBBotId))}</th><th>Winner</th><th class="num">Score A–B</th></tr></thead>
      <tbody>${rowHtml}</tbody></table>
    </div>`;
  bindDuelControls();
}

export function renderLeaderboardScreen() {
  const league = runRoundRobin(BUILTIN_BOTS, state.leagueSeed);
  const rows = league.standings
    .map((s, i) => `<tr${i === 0 ? ' class="rank1"' : ''}>
      <td class="num" style="font-size:22px;font-weight:900">${i + 1}</td>
      <td class="bot-cell">${esc(s.bot.name)}<div class="dim" style="font-size:12.5px;font-weight:600">${esc(s.bot.tagline)}</div></td>
      <td class="num">${s.played}</td><td class="num">${s.won}</td><td class="num">${s.drawn}</td><td class="num">${s.lost}</td>
      <td class="num pts">${s.points}</td>
      <td class="num" style="font-size:20px;font-weight:900">${(s.scoreFor / s.played).toFixed(1)}</td>
      <td class="num">${s.scoreFor} – ${s.scoreAgainst}</td></tr>`)
    .join('');
  const champion = league.standings[0];
  screenEl.innerHTML = `
    <h2 class="screen-title">Leaderboard — round robin, every pair both seat orders</h2>
    <p class="screen-sub">${BUILTIN_BOTS.length} bots · ${league.duels.length} duels (each pair duels twice, once with each bot named first; every duel itself plays the 30 orders twice with seats swapped). 3 points a win, 1 a draw. Base seed ${state.leagueSeed} reproduces this whole table.</p>
    <div class="controls">
      <div class="field"><label>League base seed</label><input type="number" id="leagueSeed" value="${state.leagueSeed}" style="width:130px"></div>
      <button class="btn primary" data-act="league">Re-run league</button>
      <div class="seedhash"><div class="k">champion</div><div class="v"><b>${esc(champion.bot.name)}</b> · ${champion.points} pts</div></div>
    </div>
    <div class="card" style="padding:6px 14px">
      <table><thead><tr><th class="num">#</th><th>Bot</th><th class="num">Played</th><th class="num">W</th>
      <th class="num">D</th><th class="num">L</th><th class="num">League pts</th><th class="num">Avg score</th><th class="num">For – against</th></tr></thead>
      <tbody>${rows}</tbody></table>
    </div>
    <div class="explain neutral">Average score is duel points per duel (both playings combined). Re-run with another base seed: the order sequence changes, the rules never do.</div>`;
  document.querySelector('[data-act="league"]').addEventListener('click', () => {
    state.leagueSeed = Number(document.getElementById('leagueSeed').value) || 0;
    render();
  });
}

const COMPARE_OPPONENTS = ['penny-porter', 'dice-courier', 'margin-baron'];
const COMPARE_SEEDS = [42, 43];

export function renderCompareScreen() {
  const versionX = botById(state.versionXId);
  const versionY = botById(state.versionYId);
  const opponents = COMPARE_OPPONENTS.map(botById);
  const cmp = compareBotVersions(versionX, versionY, opponents, COMPARE_SEEDS);
  const diffCls = cmp.difference > 0 ? 'diff-pos' : cmp.difference < 0 ? 'diff-neg' : '';
  const matchRows = cmp.matches
    .map((m) => `<tr><td class="bot-cell" style="font-size:16px">${esc(m.opponent.name)}</td><td class="num">${m.seed}</td>
      <td class="num">${m.scoreX}</td><td class="num">${m.scoreY}</td>
      <td class="num ${m.scoreY - m.scoreX > 0 ? 'diff-pos' : m.scoreY - m.scoreX < 0 ? 'diff-neg' : ''}">${m.scoreY - m.scoreX > 0 ? '+' : ''}${m.scoreY - m.scoreX}</td>
      <td class="num">${m.changed}</td></tr>`)
    .join('');
  const changedRows = cmp.changedOrders
    .slice(0, 6)
    .map((c) => `<tr><td>${esc(botName(c.opponentId))}</td><td class="num">${c.seed}</td>
      <td>P${c.playing} #${c.order} · ${c.size}u ceil ${c.ceiling}</td><td>${esc(c.before)}</td><td><b>${esc(c.after)}</b></td></tr>`)
    .join('');
  screenEl.innerHTML = `
    <h2 class="screen-title">Version comparison — ${esc(versionX.name)} vs ${esc(versionY.name)}</h2>
    <p class="screen-sub">Both versions face the same three opponents on the same seeds (${COMPARE_SEEDS.join(', ')}), so every point of difference is the version change, not the draw.</p>
    <div class="controls">
      <div class="field"><label>Version X (before)</label><select id="versionX">${botOptions(state.versionXId)}</select></div>
      <div class="field"><label>Version Y (after)</label><select id="versionY">${botOptions(state.versionYId)}</select></div>
      <div class="seedhash"><div class="k">total X → Y · difference</div>
      <div class="v"><b>${cmp.totalX} → ${cmp.totalY}</b> · <span class="${diffCls}">${cmp.difference > 0 ? '+' : ''}${cmp.difference}</span></div></div>
    </div>
    <div class="grid2 compare-grid">
      <div class="card" style="padding:4px 12px">
        <table><thead><tr><th>Opponent</th><th class="num">Seed</th><th class="num">${esc(versionX.name)}</th>
        <th class="num">${esc(versionY.name)}</th><th class="num">Diff</th><th class="num">Orders changed</th></tr></thead>
        <tbody>${matchRows}</tbody></table>
      </div>
      <div class="card" style="padding:4px 12px">
        <table><thead><tr><th>Changed orders (${cmp.changedOrders.length} total)</th><th class="num">Seed</th><th>Order</th><th>Before</th><th>After</th></tr></thead>
        <tbody>${changedRows || '<tr><td colspan="5" class="dim">No order changed outcome between these versions.</td></tr>'}</tbody></table>
      </div>
    </div>
    <section class="card dev-strip">
      <div class="seat-tag" style="color:var(--violet)">Developer · bot interface + duel-log export / import</div>
      <div class="code"><span class="fn">decideBotBid</span>(state) -&gt; integer bid | null   <span class="cm">// state: order {size, ceiling}, cost, capacityLeft, ownScore, ordersLeft, seat, rng</span>
<span class="fn">exportDuelLogJson</span>(log) · <span class="fn">importDuelLogJson</span>(text)   <span class="cm">// full log JSON, hash re-verified on import — Developer tab has the live tools</span></div>
    </section>`;
  document.getElementById('versionX').addEventListener('change', (e) => { state.versionXId = e.target.value; render(); });
  document.getElementById('versionY').addEventListener('change', (e) => { state.versionYId = e.target.value; render(); });
}

export function renderDeveloperScreen() {
  const log = currentLog();
  screenEl.innerHTML = `
    <h2 class="screen-title">Developer — write a bot, export and import duel logs</h2>
    <p class="screen-sub">A bot is one function. It sees only what the rules allow — never the opponent's bid, capacity or score — and must be deterministic (use state.rng, never Math.random) or replays will not reproduce.</p>
    <div class="grid2">
      <section class="card">
        <div class="seat-tag" style="color:var(--violet)">Bot interface · decideBotBid(state)</div>
        <div class="code">const myBot = <span class="fn">defineBot</span>({
  id: 'my-bot', name: 'My Bot',
  tagline: 'What it does, in one line.',
  <span class="fn">decideBotBid</span>(state) {
    <span class="cm">// state.order {size, ceiling} · state.cost
    // state.capacityLeft · state.ownScore
    // state.ordersLeft · state.seat ('A'|'B')
    // state.rng() -&gt; [0,1), seeded per bot + duel</span>
    if (state.capacityLeft &lt; state.order.size) return null; <span class="cm">// pass</span>
    return state.cost + 2; <span class="cm">// integer bid, or null to pass</span>
  },
});
<span class="cm">// Add myBot to BUILTIN_BOTS in
// src/bot-interface-and-builtin-bots.mjs and it
// appears in Arena, Replay, Leaderboard, Compare.</span></div>
        <p class="screen-sub" style="margin-top:10px">A bid counts only when it is a whole number <b>above cost</b>, <b>not above the ceiling</b>, with <b>enough capacity</b> left. Lowest valid bid wins; equal bids go to Seat A.</p>
      </section>
      <section class="card">
        <div class="seat-tag" style="color:var(--teal)">Duel-log export / import · seed ${log.seed} · hash ${log.hash}</div>
        <div class="transport" style="margin:8px 0">
          <button class="btn primary" data-act="export">Export duel log JSON</button>
          <button class="btn" data-act="import">Import duel log JSON</button>
          <label class="btn" style="cursor:pointer">Import from file<input type="file" id="logFile" accept=".json,application/json" hidden></label>
        </div>
        <textarea id="logText" placeholder="Export fills this box with the full duel log JSON. Paste a log here and press Import to replay it — the hash is re-verified before any row is trusted."></textarea>
        <div class="explain neutral" id="devMsg">${esc(state.devMessage || `Current duel: ${botName(log.botOneId)} vs ${botName(log.botTwoId)}, seed ${log.seed}, hash ${log.hash}. exportDuelLogJson(log) and importDuelLogJson(text) live in src/duel-log-export-import-and-league.mjs.`)}</div>
      </section>
    </div>`;
  document.querySelector('[data-act="export"]').addEventListener('click', () => exportCurrentDuelLog(true));
  document.querySelector('[data-act="import"]').addEventListener('click', () => {
    importDuelLogFromText(document.getElementById('logText').value);
  });
  document.getElementById('logFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (file) importDuelLogFromText(await file.text());
  });
}

/** Export the current duel log: download the JSON file (and fill the dev box). */
export function exportCurrentDuelLog(fillBox = false) {
  const log = currentLog();
  const text = exportDuelLogJson(log);
  const box = document.getElementById('logText');
  if (fillBox && box) box.value = text;
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = duelLogFileName(log);
  a.click();
  URL.revokeObjectURL(url);
  state.devMessage = `Exported ${duelLogFileName(log)} (${text.length} bytes). Import it back to replay seed ${log.seed}, hash ${log.hash}.`;
  if (state.screen === 'developer') render();
}

/** Import a duel log from JSON text, verify its hash, and open it in Replay. */
export function importDuelLogFromText(text) {
  try {
    const log = importDuelLogJson(text);
    state.importedLog = log;
    state.seed = log.seed;
    if (botById(log.botOneId)) state.botOneId = log.botOneId;
    if (botById(log.botTwoId)) state.botTwoId = log.botTwoId;
    state.cursor = 60;
    state.devMessage = `Imported log verified: seed ${log.seed}, hash ${log.hash}, ${botName(log.botOneId)} ${log.totals[log.botOneId]} – ${log.totals[log.botTwoId]} ${botName(log.botTwoId)}. Showing it in Replay.`;
    state.screen = 'replay';
  } catch (err) {
    state.devMessage = `Import refused: ${err.message}`;
  }
  render();
}

function stopPlayback() {
  state.playing = false;
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
}

function bindDuelControls() {
  const on = (act, fn) => document.querySelector(`[data-act="${act}"]`)?.addEventListener('click', fn);
  on('fwd', () => { stopPlayback(); state.cursor = Math.min(60, state.cursor + 1); render(); });
  on('back', () => { stopPlayback(); state.cursor = Math.max(0, state.cursor - 1); render(); });
  on('reset', () => { stopPlayback(); state.cursor = 0; render(); });
  on('finish', () => { stopPlayback(); state.cursor = 60; render(); });
  on('play', () => {
    if (state.playing) { stopPlayback(); render(); return; }
    if (state.cursor >= 60) state.cursor = 0;
    state.playing = true;
    state.timer = setInterval(() => {
      state.cursor = Math.min(60, state.cursor + 1);
      if (state.cursor >= 60) stopPlayback();
      render();
    }, 850);
    render();
  });
  on('new', () => {
    stopPlayback();
    state.importedLog = null;
    state.seed = Number(document.getElementById('seed').value) || 0;
    state.botOneId = document.getElementById('botOne').value;
    state.botTwoId = document.getElementById('botTwo').value;
    if (state.botOneId === state.botTwoId) state.botTwoId = BUILTIN_BOTS.find((b) => b.id !== state.botOneId).id;
    state.cursor = 0;
    render();
  });
  on('export', () => exportCurrentDuelLog(false));
  document.getElementById('scrub')?.addEventListener('input', (e) => {
    stopPlayback();
    state.cursor = Number(e.target.value);
    render();
  });
}

function render() {
  document.querySelectorAll('#tabs button').forEach((b) =>
    b.classList.toggle('on', b.dataset.screen === state.screen));
  if (state.screen === 'replay') renderReplayScreen();
  else if (state.screen === 'leaderboard') renderLeaderboardScreen();
  else if (state.screen === 'compare') renderCompareScreen();
  else if (state.screen === 'developer') renderDeveloperScreen();
  else renderArenaScreen();
}

document.querySelectorAll('#tabs button').forEach((b) =>
  b.addEventListener('click', () => { stopPlayback(); state.screen = b.dataset.screen; render(); }));

render();
