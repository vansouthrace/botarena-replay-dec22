// BotArena duel-log export/import, leaderboard and version comparison.
//
// A duel log is the full record runDuel returns: seed, both bot ids, the 30
// orders, both playings row by row, totals, winner and the short log hash.
// Exporting it as JSON and importing it back must reproduce the identical
// replay, so import re-checks the hash before trusting a single row.

import { runDuel, hashDuelLog, ORDERS_PER_PLAYING } from './duel-engine.mjs';

/** Serialize a duel log to pretty JSON text (the export file content). */
export function exportDuelLogJson(log) {
  return JSON.stringify(log, null, 2);
}

/** Suggested file name for an exported log, seed and hash included. */
export function duelLogFileName(log) {
  return `botarena-duel-seed-${log.seed}-${log.hash}.json`;
}

/**
 * Parse and verify an exported duel log. Throws with a readable message when
 * the text is not a BotArena log, a playing is incomplete, or the stored hash
 * does not match the rows (a tampered or truncated log).
 */
export function importDuelLogJson(text) {
  let log;
  try {
    log = JSON.parse(text);
  } catch {
    throw new Error('that text is not JSON, so it cannot be a duel log');
  }
  if (!log || log.format !== 'botarena-duel-log/v1') {
    throw new Error('not a botarena-duel-log/v1 document');
  }
  if (!Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_PLAYING) {
    throw new Error(`a duel log holds exactly ${ORDERS_PER_PLAYING} orders`);
  }
  if (!Array.isArray(log.playings) || log.playings.length !== 2) {
    throw new Error('a duel log holds exactly two playings (seats swapped)');
  }
  for (const playing of log.playings) {
    if (!Array.isArray(playing.rows) || playing.rows.length !== ORDERS_PER_PLAYING) {
      throw new Error(`each playing holds exactly ${ORDERS_PER_PLAYING} order rows`);
    }
  }
  const recomputed = hashDuelLog(log);
  if (log.hash !== recomputed) {
    throw new Error(`log hash mismatch: file says ${log.hash}, rows hash to ${recomputed}`);
  }
  // The totals must also agree with the two playings, seat swap included.
  const [p1, p2] = log.playings;
  const expectedOne = p1.scoreSeatA + p2.scoreSeatB;
  const expectedTwo = p1.scoreSeatB + p2.scoreSeatA;
  if (log.totals?.[log.botOneId] !== expectedOne || log.totals?.[log.botTwoId] !== expectedTwo) {
    throw new Error('log totals do not match the two playings');
  }
  return log;
}

/**
 * Round-robin leaderboard: every pair of bots duels twice, once with each bot
 * named first (each duel already plays both seat orders internally, so the
 * pair of duels also balances who is listed first). Seeds derive from the
 * base seed and the pair, so the whole table reproduces from one number.
 * League points: 3 for a duel win, 1 for a draw.
 */
export function runRoundRobin(bots, baseSeed) {
  const table = new Map(
    bots.map((b) => [b.id, { bot: b, played: 0, won: 0, drawn: 0, lost: 0, points: 0, scoreFor: 0, scoreAgainst: 0 }]),
  );
  const duels = [];
  for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) {
      for (let leg = 0; leg < 2; leg++) {
        const first = leg === 0 ? bots[i] : bots[j];
        const second = leg === 0 ? bots[j] : bots[i];
        const seed = baseSeed + i * 1000 + j * 10 + leg;
        const log = runDuel(seed, first, second);
        duels.push(log);
        const a = table.get(first.id);
        const b = table.get(second.id);
        a.played++; b.played++;
        a.scoreFor += log.totals[first.id];
        a.scoreAgainst += log.totals[second.id];
        b.scoreFor += log.totals[second.id];
        b.scoreAgainst += log.totals[first.id];
        if (log.winnerBotId === null) {
          a.drawn++; b.drawn++; a.points += 1; b.points += 1;
        } else if (log.winnerBotId === first.id) {
          a.won++; b.lost++; a.points += 3;
        } else {
          b.won++; a.lost++; b.points += 3;
        }
      }
    }
  }
  const standings = [...table.values()].sort(
    (x, y) => y.points - x.points || y.scoreFor - y.scoreAgainst - (x.scoreFor - x.scoreAgainst) || y.scoreFor - x.scoreFor,
  );
  return { baseSeed, standings, duels };
}

/**
 * Version comparison: version X and version Y each face the same opponents on
 * the same seeds. For every shared match we line the two duel logs up order
 * by order and list where the outcome changed: a different winner of an
 * order, or the same winner earning a different profit.
 */
export function compareBotVersions(versionX, versionY, opponents, seeds) {
  const matches = [];
  let totalX = 0;
  let totalY = 0;
  let changedOrders = [];
  for (const opponent of opponents) {
    for (const seed of seeds) {
      const logX = runDuel(seed, versionX, opponent);
      const logY = runDuel(seed, versionY, opponent);
      const scoreX = logX.totals[versionX.id];
      const scoreY = logY.totals[versionY.id];
      totalX += scoreX;
      totalY += scoreY;
      const changedHere = [];
      for (let p = 0; p < 2; p++) {
        for (let r = 0; r < ORDERS_PER_PLAYING; r++) {
          const rowX = logX.playings[p].rows[r];
          const rowY = logY.playings[p].rows[r];
          // Compare from the version bot's point of view: did it win the
          // order, and what did it earn? Seat labels differ between logs
          // only through the bot ids, so map winners to roles first.
          const role = (row, versionId, opponentId) =>
            row.winnerBotId === null ? 'nobody' : row.winnerBotId === versionId ? 'version' : row.winnerBotId === opponentId ? 'opponent' : 'nobody';
          const roleX = role(rowX, versionX.id, opponent.id);
          const roleY = role(rowY, versionY.id, opponent.id);
          const earnX = roleX === 'version' ? rowX.profit : 0;
          const earnY = roleY === 'version' ? rowY.profit : 0;
          if (roleX !== roleY || earnX !== earnY) {
            changedHere.push({
              opponentId: opponent.id,
              seed,
              playing: p + 1,
              order: r + 1,
              size: rowX.size,
              ceiling: rowX.ceiling,
              before: `${roleX}${roleX === 'version' ? ` +${earnX}` : ''}`,
              after: `${roleY}${roleY === 'version' ? ` +${earnY}` : ''}`,
            });
          }
        }
      }
      changedOrders = changedOrders.concat(changedHere);
      matches.push({ opponent, seed, scoreX, scoreY, logX, logY, changed: changedHere.length });
    }
  }
  return { versionX, versionY, opponents, seeds, matches, totalX, totalY, difference: totalY - totalX, changedOrders };
}
