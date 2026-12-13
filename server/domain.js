const crypto = require('node:crypto');

const RESULTS = Object.freeze({
    WHITE_WIN: 'white-win',
    DRAW: 'draw',
    BLACK_WIN: 'black-win'
});

function createId() {
    return crypto.randomUUID();
}

function createRoundRobin(players) {
    if (!Array.isArray(players) || players.length < 2) {
        throw new Error('En turnering trenger minst to spillere.');
    }

    const playerIds = players.map(player => player.id);
    if (new Set(playerIds).size !== playerIds.length || playerIds.some(id => !id)) {
        throw new Error('Spillere må ha unike ID-er.');
    }

    const rotation = [...players];
    if (rotation.length % 2 !== 0) rotation.push(null);

    const roundCount = rotation.length - 1;
    const matchesByRound = [];

    for (let roundIndex = 0; roundIndex < roundCount; roundIndex += 1) {
        const matches = [];
        for (let pairIndex = 0; pairIndex < rotation.length / 2; pairIndex += 1) {
            const first = rotation[pairIndex];
            const second = rotation[rotation.length - 1 - pairIndex];
            if (!first || !second) {
                const byePlayer = first || second;
                matches.push({
                    id: createId(),
                    round: roundIndex + 1,
                    whitePlayerId: byePlayer.id,
                    blackPlayerId: null,
                    result: null,
                    bye: true
                });
                continue;
            }

            const swapColors = (roundIndex + pairIndex) % 2 === 1;
            matches.push({
                id: createId(),
                round: roundIndex + 1,
                whitePlayerId: (swapColors ? second : first).id,
                blackPlayerId: (swapColors ? first : second).id,
                result: null,
                bye: false
            });
        }
        matchesByRound.push(matches);

        const fixed = rotation[0];
        const rotating = rotation.slice(1);
        rotating.unshift(rotating.pop());
        rotation.splice(0, rotation.length, fixed, ...rotating);
    }

    return matchesByRound;
}

function calculateStandings(players, matches) {
    const standings = new Map(players.map(player => [player.id, {
        playerId: player.id,
        name: player.name,
        isKing: player.isKing === true,
        kingVictories: [],
        points: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        played: 0,
        byes: 0,
        buchholz: 0,
        headToHead: 0,
        sonnebornBerger: 0,
        opponents: []
    }]));

    for (const match of matches) {
        if (match.bye) {
            const byePlayer = standings.get(match.whitePlayerId);
            if (byePlayer) {
                byePlayer.points += 1;
                byePlayer.byes += 1;
            }
            continue;
        }
        if (!match.result) continue;
        const white = standings.get(match.whitePlayerId);
        const black = standings.get(match.blackPlayerId);
        if (!white || !black) continue;

        white.played += 1;
        black.played += 1;
        white.opponents.push(black.playerId);
        black.opponents.push(white.playerId);

        if (match.result === RESULTS.WHITE_WIN) {
            white.points += 1;
            white.wins += 1;
            black.losses += 1;
            if (black.isKing) white.kingVictories.push(black.playerId);
        } else if (match.result === RESULTS.BLACK_WIN) {
            black.points += 1;
            black.wins += 1;
            white.losses += 1;
            if (white.isKing) black.kingVictories.push(white.playerId);
        } else if (match.result === RESULTS.DRAW) {
            white.points += 0.5;
            black.points += 0.5;
            white.draws += 1;
            black.draws += 1;
        }
    }

    for (const standing of standings.values()) {
        for (const opponentId of standing.opponents) {
            const opponent = standings.get(opponentId);
            standing.buchholz += opponent.points;
            const result = matches.find(match =>
                !match.bye && match.result &&
                ((match.whitePlayerId === standing.playerId && match.blackPlayerId === opponentId) ||
                (match.blackPlayerId === standing.playerId && match.whitePlayerId === opponentId))
            );
            if (result?.result === RESULTS.DRAW) {
                standing.sonnebornBerger += opponent.points / 2;
            } else if (
                (result?.whitePlayerId === standing.playerId && result.result === RESULTS.WHITE_WIN) ||
                (result?.blackPlayerId === standing.playerId && result.result === RESULTS.BLACK_WIN)
            ) {
                standing.sonnebornBerger += opponent.points;
            }
        }
    }

    const tieGroups = new Map();
    for (const standing of standings.values()) {
        const key = `${standing.points}:${standing.buchholz}`;
        if (!tieGroups.has(key)) tieGroups.set(key, []);
        tieGroups.get(key).push(standing);
    }
    for (const group of tieGroups.values()) {
        const groupIds = new Set(group.map(standing => standing.playerId));
        const encounterPoints = new Map(group.map(standing => [standing.playerId, 0]));
        for (const match of matches) {
            if (match.bye || !match.result || !groupIds.has(match.whitePlayerId) || !groupIds.has(match.blackPlayerId)) continue;
            if (match.result === RESULTS.WHITE_WIN) {
                encounterPoints.set(match.whitePlayerId, encounterPoints.get(match.whitePlayerId) + 1);
            } else if (match.result === RESULTS.BLACK_WIN) {
                encounterPoints.set(match.blackPlayerId, encounterPoints.get(match.blackPlayerId) + 1);
            } else if (match.result === RESULTS.DRAW) {
                encounterPoints.set(match.whitePlayerId, encounterPoints.get(match.whitePlayerId) + 0.5);
                encounterPoints.set(match.blackPlayerId, encounterPoints.get(match.blackPlayerId) + 0.5);
            }
        }
        for (const standing of group) standing.headToHead = encounterPoints.get(standing.playerId);
    }

    const ordered = [...standings.values()];
    ordered.sort((left, right) => {
        if (right.points !== left.points) return right.points - left.points;
        if (right.buchholz !== left.buchholz) return right.buchholz - left.buchholz;
        if (right.headToHead !== left.headToHead) return right.headToHead - left.headToHead;
        if (right.sonnebornBerger !== left.sonnebornBerger) {
            return right.sonnebornBerger - left.sonnebornBerger;
        }
        return 0;
    });

    let currentRank = 0;
    return ordered.map((standing, index) => {
        const previous = ordered[index - 1];
        const tied = Boolean(previous && previous.points === standing.points &&
            previous.buchholz === standing.buchholz &&
            previous.headToHead === standing.headToHead &&
            previous.sonnebornBerger === standing.sonnebornBerger);
        if (!tied) currentRank = index + 1;
        return { ...standing, rank: currentRank };
    });
}

module.exports = { RESULTS, createRoundRobin, calculateStandings };