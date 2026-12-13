const crypto = require('node:crypto');
const express = require('express');
const { RESULTS, calculateStandings, createRoundRobin } = require('./domain');
const { createToken, hashPin, requireScope, safeEqual, verifyPin } = require('./auth');

const router = express.Router();
const store = require('./storage').createStore();
if (process.env.NODE_ENV === 'production' && (!process.env.ADMIN_CODE || !process.env.SESSION_SECRET)) {
    throw new Error('ADMIN_CODE and SESSION_SECRET must be configured in production.');
}
const tokenSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const adminCode = process.env.ADMIN_CODE || 'admin';
const resultFromPerspective = { win: RESULTS.WHITE_WIN, draw: RESULTS.DRAW, loss: RESULTS.BLACK_WIN };
const failedPlayerLogins = new Map();
const loginWindowMs = 15 * 60 * 1000;
const maxFailedLogins = 8;

const adminOnly = requireScope('admin', tokenSecret);
const playerOnly = requireScope('player', tokenSecret);

function httpError(status, message) {
    const error = new Error(message);
    error.status = status;
    return error;
}

function activeTournament(state) {
    return state.tournaments.find(tournament => tournament.id === state.activeTournamentId) || null;
}

function publicTournament(tournament) {
    if (!tournament) return null;
    return {
        id: tournament.id,
        name: tournament.name,
        status: tournament.status,
        players: tournament.players.map(({ id, name }) => ({ id, name })),
        matches: tournament.matches.map(({ submittedBy, ...match }) => match),
        standings: calculateStandings(tournament.players, tournament.matches),
        compliments: tournament.compliments.filter(item => !item.hidden).slice(-20).reverse().map(item => ({
            id: item.id,
            recipientPlayerId: item.recipientPlayerId,
            recipientName: item.recipientName,
            text: item.text,
            anonymous: item.anonymous,
            authorName: item.anonymous ? null : item.authorName,
            createdAt: item.createdAt
        }))
    };
}

function adminTournament(tournament) {
    return tournament ? {
        ...tournament,
        players: tournament.players.map(({ pinSalt, pinHash, ...player }) => player)
    } : null;
}

function appendAudit(tournament, action, actor, details = {}) {
    tournament.auditLog.push({ id: crypto.randomUUID(), action, actor, details, at: new Date().toISOString() });
}

function findTournament(state, id) {
    return state.tournaments.find(tournament => tournament.id === id);
}

function requirePlayerForTournament(req, res, next) {
    if (req.identity.tournamentId !== req.params.tournamentId) {
        return res.status(403).json({ error: 'This account does not belong to that tournament.' });
    }
    next();
}

router.get('/health', (req, res) => res.json({ ok: true }));

router.get('/state', async (req, res, next) => {
    try {
        const state = await store.load();
        res.json({ tournament: publicTournament(activeTournament(state)) });
    } catch (error) {
        next(error);
    }
});

router.post('/auth/player', async (req, res, next) => {
    try {
        const { playerId, pin } = req.body;
        const key = `${req.ip}:${playerId || ''}`;
        const previousAttempts = failedPlayerLogins.get(key);
        if (previousAttempts && previousAttempts.resetAt > Date.now() && previousAttempts.count >= maxFailedLogins) {
            return res.status(429).json({ error: 'Too many attempts. Try again later.' });
        }
        const state = await store.load();
        const tournament = activeTournament(state);
        const player = tournament?.players.find(item => item.id === playerId);
        if (!tournament || tournament.status !== 'active' || !player || !verifyPin(pin, player)) {
            const count = previousAttempts && previousAttempts.resetAt > Date.now() ? previousAttempts.count + 1 : 1;
            failedPlayerLogins.set(key, { count, resetAt: Date.now() + loginWindowMs });
            return res.status(401).json({ error: 'Player name or PIN was not recognized.' });
        }
        failedPlayerLogins.delete(key);
        res.json({ token: createToken({ scope: 'player', playerId, tournamentId: tournament.id }, tokenSecret) });
    } catch (error) {
        next(error);
    }
});

router.post('/auth/admin', (req, res) => {
    if (!safeEqual(req.body.code || '', adminCode)) {
        return res.status(401).json({ error: 'Admin code was not recognized.' });
    }
    res.json({ token: createToken({ scope: 'admin' }, tokenSecret) });
});

router.get('/admin/state', adminOnly, async (req, res, next) => {
    try {
        const state = await store.load();
        res.json({
            activeTournamentId: state.activeTournamentId,
            tournaments: state.tournaments.map(adminTournament)
        });
    } catch (error) {
        next(error);
    }
});

router.post('/admin/tournaments', adminOnly, async (req, res, next) => {
    try {
        const name = String(req.body.name || '').trim().slice(0, 80);
        if (!name) throw httpError(400, 'Enter a tournament name.');
        let created;
        await store.mutate(state => {
            for (const tournament of state.tournaments) {
                if (tournament.status === 'active') tournament.status = 'archived';
            }
            created = {
                id: crypto.randomUUID(),
                name,
                status: 'active',
                createdAt: new Date().toISOString(),
                players: [],
                matches: [],
                compliments: [],
                auditLog: []
            };
            state.tournaments.push(created);
            state.activeTournamentId = created.id;
            appendAudit(created, 'tournament-created', 'admin');
        });
        res.status(201).json({ tournament: adminTournament(created) });
    } catch (error) {
        next(error);
    }
});

router.patch('/admin/tournaments/:tournamentId', adminOnly, async (req, res, next) => {
    try {
        let updated;
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            if (!tournament) throw httpError(404, 'Tournament not found.');
            if (req.body.name !== undefined) {
                const name = String(req.body.name).trim().slice(0, 80);
                if (!name) throw httpError(400, 'Tournament name cannot be empty.');
                tournament.name = name;
            }
            if (req.body.status === 'complete' || req.body.status === 'archived') tournament.status = req.body.status;
            appendAudit(tournament, 'tournament-updated', 'admin');
            updated = adminTournament(tournament);
        });
        res.json({ tournament: updated });
    } catch (error) {
        next(error);
    }
});

router.post('/admin/tournaments/:tournamentId/activate', adminOnly, async (req, res, next) => {
    try {
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            if (!tournament) throw httpError(404, 'Tournament not found.');
            for (const item of state.tournaments) {
                if (item.status === 'active') item.status = 'archived';
            }
            tournament.status = 'active';
            state.activeTournamentId = tournament.id;
            appendAudit(tournament, 'tournament-activated', 'admin');
        });
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

router.post('/admin/tournaments/:tournamentId/players', adminOnly, async (req, res, next) => {
    try {
        const name = String(req.body.name || '').trim().slice(0, 60);
        if (!name) throw httpError(400, 'Enter a player name.');
        const pin = String(crypto.randomInt(100000, 1000000));
        let created;
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            if (!tournament) throw httpError(404, 'Tournament not found.');
            if (tournament.matches.some(match => !match.bye && match.result)) {
                throw httpError(409, 'Roster changes are locked after results have been recorded.');
            }
            if (tournament.players.some(player => player.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
                throw httpError(409, 'A player with that name already exists.');
            }
            const credentials = hashPin(pin);
            created = { id: crypto.randomUUID(), name, ...credentials, createdAt: new Date().toISOString() };
            tournament.players.push(created);
            tournament.matches = [];
            appendAudit(tournament, 'player-added', 'admin', { playerId: created.id });
        });
        res.status(201).json({ player: { id: created.id, name: created.name }, pin });
    } catch (error) {
        next(error);
    }
});

router.post('/admin/tournaments/:tournamentId/players/:playerId/reset-pin', adminOnly, async (req, res, next) => {
    try {
        const pin = String(crypto.randomInt(100000, 1000000));
        let playerName;
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            const player = tournament?.players.find(item => item.id === req.params.playerId);
            if (!tournament || !player) throw httpError(404, 'Player not found.');
            Object.assign(player, hashPin(pin));
            playerName = player.name;
            appendAudit(tournament, 'player-pin-reset', 'admin', { playerId: player.id });
        });
        res.json({ playerName, pin });
    } catch (error) {
        next(error);
    }
});

router.delete('/admin/tournaments/:tournamentId/players/:playerId', adminOnly, async (req, res, next) => {
    try {
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            if (!tournament) throw httpError(404, 'Tournament not found.');
            if (tournament.matches.some(match => !match.bye && match.result)) {
                throw httpError(409, 'Players cannot be removed after results have been recorded.');
            }
            const index = tournament.players.findIndex(player => player.id === req.params.playerId);
            if (index < 0) throw httpError(404, 'Player not found.');
            tournament.players.splice(index, 1);
            tournament.matches = [];
            appendAudit(tournament, 'player-removed', 'admin', { playerId: req.params.playerId });
        });
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

router.post('/admin/tournaments/:tournamentId/schedule', adminOnly, async (req, res, next) => {
    try {
        let matches;
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            if (!tournament) throw httpError(404, 'Tournament not found.');
            if (tournament.players.length < 2) throw httpError(400, 'Add at least two players first.');
            if (tournament.matches.some(match => !match.bye && match.result)) {
                throw httpError(409, 'The schedule cannot be replaced after results have been recorded.');
            }
            tournament.matches = createRoundRobin(tournament.players).flat();
            matches = tournament.matches;
            appendAudit(tournament, 'schedule-generated', 'admin', { matchCount: matches.length });
        });
        res.json({ matches });
    } catch (error) {
        next(error);
    }
});

router.patch('/player/tournaments/:tournamentId/matches/:matchId/result', playerOnly, requirePlayerForTournament, async (req, res, next) => {
    try {
        const perspectiveResult = resultFromPerspective[req.body.result];
        if (!perspectiveResult) throw httpError(400, 'Result must be win, draw, or loss.');
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            if (tournament && (tournament.status !== 'active' || state.activeTournamentId !== tournament.id)) {
                throw httpError(409, 'This tournament is no longer active.');
            }
            const match = tournament?.matches.find(item => item.id === req.params.matchId);
            if (!match || match.bye) throw httpError(404, 'Match not found.');
            if (match.whitePlayerId !== req.identity.playerId && match.blackPlayerId !== req.identity.playerId) {
                throw httpError(403, 'You can only submit a result for your own match.');
            }
            if (match.result) throw httpError(409, 'This result has already been submitted. Ask an admin to correct it.');
            const playerWon = req.body.result === 'win';
            const isWhite = match.whitePlayerId === req.identity.playerId;
            match.result = req.body.result === 'draw'
                ? RESULTS.DRAW
                : (playerWon === isWhite ? RESULTS.WHITE_WIN : RESULTS.BLACK_WIN);
            match.submittedAt = new Date().toISOString();
            match.submittedBy = req.identity.playerId;
            appendAudit(tournament, 'result-submitted', req.identity.playerId, { matchId: match.id, result: match.result });
        });
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

router.patch('/admin/tournaments/:tournamentId/matches/:matchId', adminOnly, async (req, res, next) => {
    try {
        const { result } = req.body;
        if (result !== null && !Object.values(RESULTS).includes(result)) {
            throw httpError(400, 'Result must be white-win, draw, black-win, or null.');
        }
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            const match = tournament?.matches.find(item => item.id === req.params.matchId);
            if (!match || match.bye) throw httpError(404, 'Match not found.');
            const previousResult = match.result;
            match.result = result;
            match.submittedAt = result ? new Date().toISOString() : null;
            match.submittedBy = 'admin';
            appendAudit(tournament, 'result-corrected', 'admin', { matchId: match.id, previousResult, result });
        });
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

router.post('/player/tournaments/:tournamentId/compliments', playerOnly, requirePlayerForTournament, async (req, res, next) => {
    try {
        const text = String(req.body.text || '').trim();
        if (!text || text.length > 300) throw httpError(400, 'Compliment must be 1 to 300 characters.');
        let created;
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            if (tournament && (tournament.status !== 'active' || state.activeTournamentId !== tournament.id)) {
                throw httpError(409, 'This tournament is no longer active.');
            }
            const author = tournament?.players.find(player => player.id === req.identity.playerId);
            const recipient = tournament?.players.find(player => player.id === req.body.recipientPlayerId);
            if (!tournament || !author || !recipient) throw httpError(404, 'Player not found.');
            const anonymous = req.body.anonymous === true;
            created = {
                id: crypto.randomUUID(),
                recipientPlayerId: recipient.id,
                recipientName: recipient.name,
                text,
                anonymous,
                ...(anonymous ? {} : { authorName: author.name }),
                createdAt: new Date().toISOString(),
                hidden: false
            };
            tournament.compliments.push(created);
            appendAudit(tournament, 'compliment-submitted', anonymous ? 'anonymous' : author.id, { complimentId: created.id });
        });
        res.status(201).json({ compliment: created });
    } catch (error) {
        next(error);
    }
});

router.delete('/admin/tournaments/:tournamentId/compliments/:complimentId', adminOnly, async (req, res, next) => {
    try {
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            const compliment = tournament?.compliments.find(item => item.id === req.params.complimentId);
            if (!tournament || !compliment) throw httpError(404, 'Compliment not found.');
            compliment.hidden = true;
            appendAudit(tournament, 'compliment-hidden', 'admin', { complimentId: compliment.id });
        });
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

router.get('/admin/backup', adminOnly, async (req, res, next) => {
    try {
        const state = await store.load();
        res.setHeader('Content-Disposition', 'attachment; filename="sjakk-turnering-backup.json"');
        res.json(state);
    } catch (error) {
        next(error);
    }
});

router.post('/admin/backup', adminOnly, async (req, res, next) => {
    try {
        const backup = req.body;
        if (backup?.version !== 1 || !Array.isArray(backup.tournaments)) {
            throw httpError(400, 'Backup file is not a supported tournament backup.');
        }
        await store.mutate(state => {
            state.version = 1;
            state.activeTournamentId = backup.activeTournamentId || null;
            state.tournaments = backup.tournaments;
        });
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status || 500;
    if (status >= 500) console.error(error);
    res.status(status).json({ error: status >= 500 ? 'The server could not complete that request.' : error.message });
});

module.exports = router;