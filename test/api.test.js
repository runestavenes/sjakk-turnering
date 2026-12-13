const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { hashPin } = require('../server/auth');

let server;
let baseUrl;
let tempDirectory;

async function request(route, { method = 'GET', token, body } = {}) {
    const response = await fetch(`${baseUrl}/api${route}`, {
        method,
        headers: {
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
}

test('admin, player, result and compliment flows preserve authorization and score isolation', async t => {
    tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'chess-tournament-'));
    process.env.DATA_FILE = path.join(tempDirectory, 'state.json');
    process.env.ADMIN_CODE = 'test-admin-code';
    process.env.SESSION_SECRET = 'test-session-secret-with-sufficient-length';
    process.env.CORS_ORIGINS = 'https://workplace.example';

    const app = require('../server');
    server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        await fs.rm(tempDirectory, { recursive: true, force: true });
    });

    const rejectedOrigin = await fetch(`${baseUrl}/api/health`, { headers: { Origin: 'https://other.example' } });
    assert.equal(rejectedOrigin.status, 403);

    const login = await request('/auth/admin', { method: 'POST', body: { code: 'test-admin-code' } });
    assert.equal(login.status, 200);
    const adminToken = login.body.token;
    const created = await request('/admin/tournaments', { method: 'POST', token: adminToken, body: { name: 'Office Open' } });
    assert.equal(created.status, 201);
    const tournamentId = created.body.tournament.id;

    const roster = [];
    for (const name of ['Avery', 'Blair', 'Casey']) {
        const result = await request(`/admin/tournaments/${tournamentId}/players`, {
            method: 'POST', token: adminToken, body: { name }
        });
        assert.equal(result.status, 201);
        assert.match(result.body.pin, /^\d{4}$/);
        roster.push({ ...result.body.player, pin: result.body.pin });
    }
    const adminState = await request('/admin/state', { token: adminToken });
    assert.equal(Object.hasOwn(adminState.body.tournaments[0].players[0], 'hash'), false);
    assert.equal(Object.hasOwn(adminState.body.tournaments[0].players[0], 'salt'), false);
    const kingPath = `/admin/tournaments/${tournamentId}/players/${roster[1].id}`;
    assert.equal((await request(kingPath, { method: 'PATCH', body: { isKing: true } })).status, 401);
    assert.equal((await request(kingPath, { method: 'PATCH', token: adminToken, body: { isKing: 'true' } })).status, 400);
    assert.equal((await request(kingPath, { method: 'PATCH', token: adminToken, body: { isKing: true } })).status, 200);

    const backup = await request('/admin/backup', { token: adminToken });
    Object.assign(backup.body.tournaments[0].players[0], hashPin('123456'));
    assert.equal((await request('/admin/backup', { method: 'POST', token: adminToken, body: backup.body })).status, 200);
    assert.equal((await request('/auth/player', {
        method: 'POST', body: { playerId: roster[0].id, pin: '123456' }
    })).status, 200);
    const reset = await request(`/admin/tournaments/${tournamentId}/players/${roster[0].id}/reset-pin`, {
        method: 'POST', token: adminToken, body: {}
    });
    assert.match(reset.body.pin, /^\d{4}$/);
    assert.equal((await request('/auth/player', {
        method: 'POST', body: { playerId: roster[0].id, pin: '123456' }
    })).status, 401);
    roster[0].pin = reset.body.pin;
    const schedule = await request(`/admin/tournaments/${tournamentId}/schedule`, { method: 'POST', token: adminToken, body: {} });
    assert.equal(schedule.status, 200);
    const matches = schedule.body.matches.filter(match => !match.bye);
    const first = matches[0];

    const playerLogin = await request('/auth/player', {
        method: 'POST', body: { playerId: roster[0].id, pin: roster[0].pin }
    });
    assert.equal(playerLogin.status, 200);
    const playerToken = playerLogin.body.token;
    const playerMatch = matches.find(match =>
        [match.whitePlayerId, match.blackPlayerId].includes(roster[0].id) &&
        [match.whitePlayerId, match.blackPlayerId].includes(roster[1].id)
    );
    const foreignMatch = matches.find(match =>
        match.whitePlayerId !== roster[0].id && match.blackPlayerId !== roster[0].id
    );
    const forbidden = await request(`/player/tournaments/${tournamentId}/matches/${foreignMatch.id}/result`, {
        method: 'PATCH', token: playerToken, body: { result: 'win' }
    });
    assert.equal(forbidden.status, 403);

    const submitted = await request(`/player/tournaments/${tournamentId}/matches/${playerMatch.id}/result`, {
        method: 'PATCH', token: playerToken, body: { result: playerMatch.whitePlayerId === roster[0].id ? 'win' : 'loss' }
    });
    assert.equal(submitted.status, 200);
    const marked = await request('/state');
    assert.equal(marked.body.tournament.players.find(player => player.id === roster[1].id).isKing, true);
    assert.deepEqual(marked.body.tournament.standings.find(row => row.playerId === roster[0].id).kingVictories, [roster[1].id]);
    assert.equal((await request(kingPath, { method: 'PATCH', token: adminToken, body: { isKing: false } })).status, 200);
    const unmarked = await request('/state');
    assert.deepEqual(unmarked.body.tournament.standings.find(row => row.playerId === roster[0].id).kingVictories, []);
    assert.equal((await request(kingPath, { method: 'PATCH', token: adminToken, body: { isKing: true } })).status, 200);
    const duplicate = await request(`/player/tournaments/${tournamentId}/matches/${playerMatch.id}/result`, {
        method: 'PATCH', token: playerToken, body: { result: 'draw' }
    });
    assert.equal(duplicate.status, 409);

    const corrected = await request(`/admin/tournaments/${tournamentId}/matches/${playerMatch.id}`, {
        method: 'PATCH', token: adminToken, body: { result: 'draw' }
    });
    assert.equal(corrected.status, 200);

    const beforeCompliment = await request('/state');
    assert.deepEqual(beforeCompliment.body.tournament.standings.find(row => row.playerId === roster[0].id).kingVictories, []);
    const pointsBefore = beforeCompliment.body.tournament.standings.map(row => row.points);
    const compliment = await request(`/player/tournaments/${tournamentId}/compliments`, {
        method: 'POST', token: playerToken,
        body: { recipientPlayerId: roster[1].id, text: 'Great analysis today.', anonymous: true }
    });
    assert.equal(compliment.status, 201);
    assert.equal(Object.hasOwn(compliment.body.compliment, 'authorName'), false);

    const afterCompliment = await request('/state');
    assert.deepEqual(afterCompliment.body.tournament.standings.map(row => row.points), pointsBefore);
    assert.equal(afterCompliment.body.tournament.compliments[0].authorName, null);
    const privateState = await request('/admin/state', { token: adminToken });
    assert.equal(Object.hasOwn(privateState.body.tournaments[0].compliments[0], 'authorName'), false);

    await request('/admin/tournaments', { method: 'POST', token: adminToken, body: { name: 'Next Event' } });
    const remainingMatch = matches.find(match => match.id !== playerMatch.id &&
        (match.whitePlayerId === roster[0].id || match.blackPlayerId === roster[0].id));
    const staleResult = await request(`/player/tournaments/${tournamentId}/matches/${remainingMatch.id}/result`, {
        method: 'PATCH', token: playerToken, body: { result: 'win' }
    });
    assert.equal(staleResult.status, 409);
    const staleCompliment = await request(`/player/tournaments/${tournamentId}/compliments`, {
        method: 'POST', token: playerToken,
        body: { recipientPlayerId: roster[1].id, text: 'Still kind, but old event.', anonymous: true }
    });
    assert.equal(staleCompliment.status, 409);
});