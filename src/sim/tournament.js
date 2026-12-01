export const tournamentKinds = Object.freeze({ month: '月賽', quarter: '季賽', year: '年賽' });

export function createTournament({ kind, year, edition, title, teams } = {}) {
  if (!Object.hasOwn(tournamentKinds, kind) || !Number.isInteger(year) || year < 2000 || year > 9999 ||
      (kind === 'month' && (!Number.isInteger(edition) || edition < 1 || edition > 12)) ||
      (kind === 'quarter' && (!Number.isInteger(edition) || edition < 1 || edition > 4))) {
    throw new Error('請選擇有效的賽事年度及期別。');
  }
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 36) throw new Error('請輸入 1 至 36 字的賽事名稱。');
  if (!Array.isArray(teams) || teams.length < 2 || teams.length > 12 ||
      teams.some(team => typeof team !== 'string' || !team.trim() || team.trim().length > 20)) {
    throw new Error('請登錄 2 至 12 支隊伍，每個隊名 1 至 20 字。');
  }
  const names = teams.map(team => team.trim());
  if (new Set(names.map(team => team.toLowerCase())).size !== names.length) throw new Error('隊名不能重複。');

  // Rotate one list of team indices to produce a single round robin with a bye for odd counts.
  const order = names.map((_, index) => index);
  if (order.length % 2) order.push(null);
  const fixtures = [];
  for (let round = 1; round < order.length; round++) {
    for (let slot = 0; slot < order.length / 2; slot++) {
      const pair = [order[slot], order[order.length - 1 - slot]];
      if (!pair.includes(null)) fixtures.push({ id: fixtures.length + 1, round, teams: round % 2 ? pair : pair.reverse() });
    }
    order.splice(1, 0, order.pop());
  }
  const period = year + ' 年' + (kind === 'month' ? ' ' + edition + ' 月' : kind === 'quarter' ? '第 ' + edition + ' 季' : '');
  return { kind, year, edition: kind === 'year' ? null : edition, period, title: title.trim(), teams: names, fixtures };
}

export function recordTournamentResult(event, fixtureId, { wins, sets, phase }) {
  if (phase !== 'finished') throw new Error('比賽尚未結束。');
  const fixture = event.fixtures.find(game => game.id === fixtureId);
  if (!fixture) throw new Error('找不到這場賽事。');
  if (fixture.result) return event;
  const result = { wins: [...wins], sets: sets.map(score => [...score]) };
  return { ...event, fixtures: event.fixtures.map(game => game === fixture ? { ...game, result } : game) };
}

export function tournamentStandings(event) {
  const rows = event.teams.map((team, index) => ({ team, index, played: 0, won: 0, lost: 0, setDiff: 0, goalDiff: 0 }));
  for (const { teams, result } of event.fixtures) {
    if (!result) continue;
    const [red, blue] = teams.map(index => rows[index]);
    const sets = result.wins[0] - result.wins[1];
    const goals = result.sets.reduce((sum, [a, b]) => sum + a - b, 0);
    const [winner, loser] = sets > 0 ? [red, blue] : [blue, red];
    winner.won++;
    loser.lost++;
    red.played++;
    blue.played++;
    red.setDiff += sets;
    blue.setDiff -= sets;
    red.goalDiff += goals;
    blue.goalDiff -= goals;
  }
  const compare = (a, b) => b.won - a.won || b.setDiff - a.setDiff || b.goalDiff - a.goalDiff;
  rows.sort(compare);
  rows.forEach((row, index) => { row.rank = index && compare(rows[index - 1], row) === 0 ? rows[index - 1].rank : index + 1; });
  return rows;
}
