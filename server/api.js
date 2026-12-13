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
        players: tournament.players.map(({ id, name, isKing }) => ({ id, name, isKing: isKing === true })),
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
        players: tournament.players.map(({ salt, hash, pinSalt, pinHash, ...player }) => player)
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
        return res.status(403).json({ error: 'Denne kontoen tilhører ikke turneringen.' });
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
            return res.status(429).json({ error: 'For mange forsøk. Prøv igjen senere.' });
        }
        const state = await store.load();
        const tournament = activeTournament(state);
        const player = tournament?.players.find(item => item.id === playerId);
        if (!tournament || tournament.status !== 'active' || !player || !verifyPin(pin, player)) {
            const count = previousAttempts && previousAttempts.resetAt > Date.now() ? previousAttempts.count + 1 : 1;
            failedPlayerLogins.set(key, { count, resetAt: Date.now() + loginWindowMs });
            return res.status(401).json({ error: 'Spillernavn eller PIN-kode er feil.' });
        }
        failedPlayerLogins.delete(key);
        res.json({ token: createToken({ scope: 'player', playerId, tournamentId: tournament.id }, tokenSecret) });
    } catch (error) {
        next(error);
    }
});

router.post('/auth/admin', (req, res) => {
    if (!safeEqual(req.body.code || '', adminCode)) {
        return res.status(401).json({ error: 'Administratorkoden er feil.' });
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
        if (!name) throw httpError(400, 'Skriv inn et turneringsnavn.');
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
            if (!tournament) throw httpError(404, 'Fant ikke turneringen.');
            if (req.body.name !== undefined) {
                const name = String(req.body.name).trim().slice(0, 80);
                if (!name) throw httpError(400, 'Turneringsnavnet kan ikke være tomt.');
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
            if (!tournament) throw httpError(404, 'Fant ikke turneringen.');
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
        if (!name) throw httpError(400, 'Skriv inn et spillernavn.');
        const pin = String(crypto.randomInt(10000)).padStart(4, '0');
        let created;
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            if (!tournament) throw httpError(404, 'Fant ikke turneringen.');
            if (tournament.matches.some(match => !match.bye && match.result)) {
                throw httpError(409, 'Spillerlisten er låst etter at resultater er registrert.');
            }
            if (tournament.players.some(player => player.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
                throw httpError(409, 'En spiller med dette navnet finnes allerede.');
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
        const pin = String(crypto.randomInt(10000)).padStart(4, '0');
        let playerName;
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            const player = tournament?.players.find(item => item.id === req.params.playerId);
            if (!tournament || !player) throw httpError(404, 'Fant ikke spilleren.');
            Object.assign(player, hashPin(pin));
            playerName = player.name;
            appendAudit(tournament, 'player-pin-reset', 'admin', { playerId: player.id });
        });
        res.json({ playerName, pin });
    } catch (error) {
        next(error);
    }
});

router.patch('/admin/tournaments/:tournamentId/players/:playerId', adminOnly, async (req, res, next) => {
    try {
        if (typeof req.body.isKing !== 'boolean') throw httpError(400, 'Kongemerking må være enten av eller på.');
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            const player = tournament?.players.find(item => item.id === req.params.playerId);
            if (!tournament || !player) throw httpError(404, 'Fant ikke spilleren.');
            player.isKing = req.body.isKing;
            appendAudit(tournament, 'player-king-updated', 'admin', { playerId: player.id, isKing: player.isKing });
        });
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

router.delete('/admin/tournaments/:tournamentId/players/:playerId', adminOnly, async (req, res, next) => {
    try {
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            if (!tournament) throw httpError(404, 'Fant ikke turneringen.');
            if (tournament.matches.some(match => !match.bye && match.result)) {
                throw httpError(409, 'Spillere kan ikke fjernes etter at resultater er registrert.');
            }
            const index = tournament.players.findIndex(player => player.id === req.params.playerId);
            if (index < 0) throw httpError(404, 'Fant ikke spilleren.');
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
            if (!tournament) throw httpError(404, 'Fant ikke turneringen.');
            if (tournament.players.length < 2) throw httpError(400, 'Legg til minst to spillere først.');
            if (tournament.matches.some(match => !match.bye && match.result)) {
                throw httpError(409, 'Kampoppsettet kan ikke erstattes etter at resultater er registrert.');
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
        if (!perspectiveResult) throw httpError(400, 'Resultatet må være seier, remis eller tap.');
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            if (tournament && (tournament.status !== 'active' || state.activeTournamentId !== tournament.id)) {
                throw httpError(409, 'Denne turneringen er ikke lenger aktiv.');
            }
            const match = tournament?.matches.find(item => item.id === req.params.matchId);
            if (!match || match.bye) throw httpError(404, 'Fant ikke kampen.');
            if (match.whitePlayerId !== req.identity.playerId && match.blackPlayerId !== req.identity.playerId) {
                throw httpError(403, 'Du kan bare melde resultater for dine egne kamper.');
            }
            if (match.result) throw httpError(409, 'Resultatet er allerede registrert. Be en administrator om å rette det.');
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
            throw httpError(400, 'Resultatet må være hvit seier, remis, svart seier eller tomt.');
        }
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            const match = tournament?.matches.find(item => item.id === req.params.matchId);
            if (!match || match.bye) throw httpError(404, 'Fant ikke kampen.');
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
        if (!text || text.length > 300) throw httpError(400, 'Komplimentet må være på 1 til 300 tegn.');
        let created;
        await store.mutate(state => {
            const tournament = findTournament(state, req.params.tournamentId);
            if (tournament && (tournament.status !== 'active' || state.activeTournamentId !== tournament.id)) {
                throw httpError(409, 'Denne turneringen er ikke lenger aktiv.');
            }
            const author = tournament?.players.find(player => player.id === req.identity.playerId);
            const recipient = tournament?.players.find(player => player.id === req.body.recipientPlayerId);
            if (!tournament || !author || !recipient) throw httpError(404, 'Fant ikke spilleren.');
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
            if (!tournament || !compliment) throw httpError(404, 'Fant ikke komplimentet.');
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
            throw httpError(400, 'Filen er ikke en støttet sikkerhetskopi.');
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
    res.status(status).json({ error: status >= 500 ? 'Serveren kunne ikke fullføre forespørselen.' : error.message });
});

module.exports = router;