import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createTournament, recordTournamentResult, tournamentStandings } from '../src/sim/tournament.js';
import { loadTournaments, organizerKey } from '../scripts/tournament-store.mjs';

const setup = { kind: 'month', year: 2026, edition: 12, title: '冬季交流賽', teams: ['北隊', '南隊', '東隊'] };
const victory = { phase: 'finished', wins: [2, 1], sets: [[2, 0], [0, 1], [1, 0]] };

test('monthly, quarterly and yearly single round robins schedule each pairing exactly once', () => {
  for (const [kind, edition, period] of [['month', 12, '12 月'], ['quarter', 4, '第 4 季'], ['year', null, '2026 年']]) {
    for (const count of [2, 3, 6, 12]) {
      const teams = Array.from({ length: count }, (_, index) => '隊伍 ' + (index + 1));
      const event = createTournament({ ...setup, kind, edition, teams });
      assert.ok(event.period.includes(period));
      assert.equal(event.fixtures.length, count * (count - 1) / 2);
      const keys = event.fixtures.map(({ teams }) => [...teams].sort().join(':'));
      assert.equal(new Set(keys).size, keys.length);
      const rounds = new Map();
      for (const { round, teams } of event.fixtures) {
        const played = rounds.get(round) ?? [];
        played.push(...teams);
        rounds.set(round, played);
      }
      for (const played of rounds.values()) assert.equal(new Set(played).size, played.length);
    }
  }
  assert.throws(() => createTournament({ ...setup, teams: ['Team A', 'team a'] }), /不能重複/);
  assert.throws(() => createTournament({ ...setup, edition: 13 }), /期別/);
});

test('completed scores are immutable, break ranking ties and survive storage reload', t => {
  const path = mkdtempSync(join(tmpdir(), 'drone-soccer-tournament-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  const file = join(path, 'scores.json');
  const events = loadTournaments(file);
  const entry = { code: 'A123', organizer: { id: 'P-F00', key: organizerKey('secret') }, event: createTournament(setup) };
  const first = entry.event.fixtures[0];
  assert.throws(() => recordTournamentResult(entry.event, first.id, { ...victory, phase: 'playing' }), /尚未結束/);
  entry.event = recordTournamentResult(entry.event, first.id, victory);
  assert.equal(recordTournamentResult(entry.event, first.id, { ...victory, wins: [0, 2] }), entry.event);
  events.save(entry);
  const restored = loadTournaments(file).get(entry.code);
  assert.deepEqual(restored, entry);
  assert.ok(!readFileSync(file, 'utf8').includes('secret'));
  const standings = tournamentStandings(restored.event);
  assert.equal(standings[0].team, entry.event.teams[first.teams[0]]);
  assert.equal(standings[0].won, 1);
  assert.equal(standings[0].setDiff, 1);
  assert.equal(standings[0].goalDiff, 2);
  assert.deepEqual(tournamentStandings(createTournament(setup)).map(row => row.rank), [1, 1, 1]);
});
