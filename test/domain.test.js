const test = require('node:test');
const assert = require('node:assert/strict');
const { RESULTS, createRoundRobin, calculateStandings } = require('../server/domain');

function makePlayers(count) {
    return Array.from({ length: count }, (_, index) => ({
        id: `player-${index + 1}`,
        name: `Player ${index + 1}`
    }));
}

test('round robin schedules every pair exactly once for an even field', () => {
    const rounds = createRoundRobin(makePlayers(4));
    const games = rounds.flat().filter(match => !match.bye);
    const pairs = games.map(match => [match.whitePlayerId, match.blackPlayerId].sort().join(':'));

    assert.equal(rounds.length, 3);
    assert.equal(games.length, 6);
    assert.equal(new Set(pairs).size, 6);
    assert.ok(rounds.every(round => round.length === 2));
});

test('odd round robin gives each player one full-point bye', () => {
    const rounds = createRoundRobin(makePlayers(3));
    const byes = rounds.flat().filter(match => match.bye);

    assert.equal(rounds.length, 3);
    assert.equal(byes.length, 3);
    assert.equal(new Set(byes.map(match => match.whitePlayerId)).size, 3);
    assert.ok(byes.every(match => match.result === null && match.blackPlayerId === null));
    assert.ok(calculateStandings(makePlayers(3), rounds.flat()).every(row => row.points === 1 && row.byes === 1));
});

test('standings apply chess points and Buchholz before later tie-breaks', () => {
    const players = makePlayers(3);
    const matches = [
        { whitePlayerId: 'player-1', blackPlayerId: 'player-2', result: RESULTS.WHITE_WIN },
        { whitePlayerId: 'player-2', blackPlayerId: 'player-3', result: RESULTS.DRAW },
        { whitePlayerId: 'player-3', blackPlayerId: 'player-1', result: RESULTS.BLACK_WIN }
    ];
    const standings = calculateStandings(players, matches);
    const byId = Object.fromEntries(standings.map(row => [row.playerId, row]));

    assert.equal(byId['player-1'].points, 2);
    assert.equal(byId['player-2'].points, 0.5);
    assert.equal(byId['player-3'].points, 0.5);
    assert.equal(byId['player-1'].wins, 2);
    assert.equal(byId['player-2'].draws, 1);
    assert.equal(byId['player-3'].losses, 1);
    assert.equal(byId['player-1'].buchholz, 1);
});

test('unplayed matches award no points while a bye awards one point', () => {
    const players = makePlayers(3);
    const matches = createRoundRobin(players).flat();
    const standings = calculateStandings(players, matches);

    assert.ok(standings.every(row => row.points === 1 && row.played === 0 && row.byes === 1));
});

test('three-way round-robin cycles preserve a shared place', () => {
    const players = makePlayers(3);
    const matches = [
        { whitePlayerId: 'player-1', blackPlayerId: 'player-2', result: RESULTS.WHITE_WIN },
        { whitePlayerId: 'player-2', blackPlayerId: 'player-3', result: RESULTS.WHITE_WIN },
        { whitePlayerId: 'player-3', blackPlayerId: 'player-1', result: RESULTS.WHITE_WIN }
    ];
    const standings = calculateStandings(players, matches);

    assert.ok(standings.every(row => row.points === 1 && row.buchholz === 2 && row.rank === 1));
});

test('direct encounter breaks a two-player tie after Buchholz', () => {
    const players = makePlayers(4);
    const matches = [
        { whitePlayerId: 'player-1', blackPlayerId: 'player-2', result: RESULTS.WHITE_WIN },
        { whitePlayerId: 'player-1', blackPlayerId: 'player-3', result: RESULTS.WHITE_WIN },
        { whitePlayerId: 'player-4', blackPlayerId: 'player-1', result: RESULTS.WHITE_WIN },
        { whitePlayerId: 'player-2', blackPlayerId: 'player-3', result: RESULTS.WHITE_WIN },
        { whitePlayerId: 'player-2', blackPlayerId: 'player-4', result: RESULTS.WHITE_WIN },
        { whitePlayerId: 'player-3', blackPlayerId: 'player-4', result: RESULTS.WHITE_WIN }
    ];
    const standings = calculateStandings(players, matches);

    assert.equal(standings[0].playerId, 'player-1');
    assert.equal(standings[1].playerId, 'player-2');
    assert.equal(standings[0].points, standings[1].points);
    assert.equal(standings[0].buchholz, standings[1].buchholz);
    assert.ok(standings[0].headToHead > standings[1].headToHead);
});

test('king victories follow actual results for either color and exclude draws and byes', () => {
    const players = makePlayers(4);
    players[0].isKing = true;
    players[1].isKing = true;
    const matches = [
        { whitePlayerId: players[2].id, blackPlayerId: players[0].id, result: RESULTS.WHITE_WIN },
        { whitePlayerId: players[1].id, blackPlayerId: players[2].id, result: RESULTS.BLACK_WIN },
        { whitePlayerId: players[3].id, blackPlayerId: players[0].id, result: RESULTS.DRAW },
        { whitePlayerId: players[3].id, blackPlayerId: null, bye: true, result: null }
    ];
    const rows = Object.fromEntries(calculateStandings(players, matches).map(row => [row.playerId, row]));
    assert.deepEqual(rows[players[2].id].kingVictories, [players[0].id, players[1].id]);
    assert.deepEqual(rows[players[3].id].kingVictories, []);
    assert.equal(rows[players[0].id].isKing, true);
});