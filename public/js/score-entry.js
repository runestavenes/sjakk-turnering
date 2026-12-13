(function () {
    const byId = id => document.getElementById(id);
    const tokenKey = 'chessboard-player-token';
    let token = sessionStorage.getItem(tokenKey) || '';
    let tournament = null;
    let playerId = sessionStorage.getItem('chessboard-player-id') || '';

    function setMessage(id, text, isError = false) {
        const node = byId(id);
        node.textContent = text;
        node.style.color = isError ? 'var(--coral)' : 'var(--forest-2)';
    }

    function renderCompliments() {
        const items = tournament?.compliments || [];
        byId('score-compliments').innerHTML = items.length
            ? items.map(item => `<article class="compliment-item"><blockquote>“${App.escapeHTML(item.text)}”</blockquote><div class="compliment-meta">For ${App.escapeHTML(item.recipientName)} · ${item.anonymous ? 'Anonymous' : `From ${App.escapeHTML(item.authorName)}`}</div></article>`).join('')
            : '<p class="empty-state">No compliments yet.</p>';
    }

    function renderMatches() {
        const player = tournament.players.find(item => item.id === playerId);
        if (!player) return;
        byId('player-login-panel').hidden = true;
        byId('my-games-panel').hidden = false;
        byId('player-greeting').textContent = `${player.name} · My matches`;
        const matches = tournament.matches.filter(match => match.whitePlayerId === playerId || match.blackPlayerId === playerId);
        byId('my-match-list').innerHTML = matches.length
            ? matches.map(match => {
                if (match.bye) return `<article class="my-match-card"><div><h3>Round ${match.round} · Bye</h3><p>Full point awarded</p></div></article>`;
                const opponentId = match.whitePlayerId === playerId ? match.blackPlayerId : match.whitePlayerId;
                const opponent = tournament.players.find(item => item.id === opponentId)?.name || 'Opponent';
                const color = match.whitePlayerId === playerId ? 'White' : 'Black';
                return `<article class="my-match-card"><div><h3>Round ${match.round} · ${App.escapeHTML(opponent)}</h3><p>You play ${color.toLowerCase()} · ${App.escapeHTML(App.outcomeLabel(match.result, match))}</p></div><span class="board-color ${color === 'Black' ? 'black' : ''}"></span>${match.result
                    ? '<div class="result-confirmed">Result recorded. Contact an admin for a correction.</div>'
                    : `<div class="match-result-controls"><button class="button button-secondary" data-result="win" data-match="${match.id}" type="button">I won</button><button class="button button-secondary" data-result="draw" data-match="${match.id}" type="button">Draw</button><button class="button button-secondary" data-result="loss" data-match="${match.id}" type="button">I lost</button></div>`}</article>`;
            }).join('')
            : '<p class="empty-state">No matches yet. Ask an admin to generate the schedule.</p>';
    }

    async function loadTournament() {
        const result = await App.api('/state');
        tournament = result.tournament;
        const players = tournament?.players || [];
        byId('score-tournament-title').textContent = tournament?.name || 'No active tournament';
        byId('score-status').textContent = tournament ? tournament.status : 'Not started';
        byId('player-select').innerHTML = '<option value="">Choose your name</option>' + players.map(player => `<option value="${App.escapeHTML(player.id)}">${App.escapeHTML(player.name)}</option>`).join('');
        byId('compliment-recipient').innerHTML = '<option value="">Choose a colleague</option>' + players.map(player => `<option value="${App.escapeHTML(player.id)}">${App.escapeHTML(player.name)}</option>`).join('');
        renderCompliments();
        if (token && playerId) {
            if (players.some(player => player.id === playerId)) {
                renderMatches();
                byId('compliment-form').hidden = false;
                byId('compliment-login-note').hidden = true;
            } else {
                token = '';
                sessionStorage.removeItem(tokenKey);
            }
        }
    }

    byId('player-login-form').addEventListener('submit', async event => {
        event.preventDefault();
        try {
            playerId = byId('player-select').value;
            const result = await App.api('/auth/player', { method: 'POST', body: { playerId, pin: byId('player-pin').value } });
            token = result.token;
            sessionStorage.setItem(tokenKey, token);
            sessionStorage.setItem('chessboard-player-id', playerId);
            byId('player-pin').value = '';
            await loadTournament();
        } catch (error) { setMessage('score-message', error.message, true); }
    });

    byId('my-match-list').addEventListener('click', async event => {
        const button = event.target.closest('[data-result]');
        if (!button || !tournament) return;
        try {
            await App.api(`/player/tournaments/${tournament.id}/matches/${button.dataset.match}/result`, { method: 'PATCH', token, body: { result: button.dataset.result } });
            await loadTournament();
            setMessage('score-message', 'Result recorded and standings updated.');
        } catch (error) { setMessage('score-message', error.message, true); }
    });

    byId('player-sign-out').addEventListener('click', () => {
        sessionStorage.removeItem(tokenKey);
        sessionStorage.removeItem('chessboard-player-id');
        token = '';
        playerId = '';
        byId('my-games-panel').hidden = true;
        byId('player-login-panel').hidden = false;
        byId('compliment-form').hidden = true;
        byId('compliment-login-note').hidden = false;
    });

    byId('compliment-form').addEventListener('submit', async event => {
        event.preventDefault();
        if (!tournament) return;
        try {
            await App.api(`/player/tournaments/${tournament.id}/compliments`, {
                method: 'POST', token,
                body: {
                    recipientPlayerId: byId('compliment-recipient').value,
                    text: byId('compliment-text').value,
                    anonymous: byId('compliment-anonymous').checked
                }
            });
            byId('compliment-text').value = '';
            byId('compliment-anonymous').checked = false;
            await loadTournament();
            setMessage('compliment-message', 'Compliment sent.');
        } catch (error) { setMessage('compliment-message', error.message, true); }
    });

    loadTournament().catch(error => setMessage('score-message', error.message, true));
})();