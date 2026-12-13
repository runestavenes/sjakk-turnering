(function () {
    const byId = id => document.getElementById(id);
    const tokenKey = 'chessboard-admin-token';
    let token = sessionStorage.getItem(tokenKey) || '';
    let data = null;

    function message(text, isError = false) {
        const node = byId('admin-message');
        node.textContent = text;
        node.style.color = isError ? 'var(--coral)' : 'var(--forest-2)';
    }

    function selectedTournament() {
        return data?.tournaments.find(item => item.id === byId('tournament-select').value) || null;
    }

    function playerName(tournament, id) {
        return tournament.players.find(player => player.id === id)?.name || 'Unknown player';
    }

    function resultOptions(current) {
        return [['', 'Pending'], ['white-win', 'White wins'], ['draw', 'Draw'], ['black-win', 'Black wins']]
            .map(([value, label]) => `<option value="${value}" ${current === value ? 'selected' : ''}>${label}</option>`).join('');
    }

    function render() {
        const esc = App.escapeHTML;
        byId('admin-login-panel').hidden = true;
        byId('admin-workspace').hidden = false;
        const select = byId('tournament-select');
        const previousId = select.value;
        select.innerHTML = data.tournaments.map(item => `<option value="${esc(item.id)}">${esc(item.name)}${item.status === 'active' ? ' · Active' : ''}</option>`).join('');
        if (data.tournaments.some(item => item.id === previousId)) select.value = previousId;
        else select.value = data.activeTournamentId || data.tournaments[0]?.id || '';
        renderTournament();
    }

    function renderTournament() {
        const esc = App.escapeHTML;
        const tournament = selectedTournament();
        if (!tournament) {
            byId('admin-tournament-title').textContent = 'Create a tournament to begin';
            byId('players-list').innerHTML = '<p class="empty-state">No tournament selected.</p>';
            byId('admin-matches').innerHTML = '<p class="empty-state">No schedule yet.</p>';
            byId('admin-compliments').innerHTML = '<p class="empty-state">No compliments to review.</p>';
            return;
        }
        byId('admin-tournament-title').textContent = tournament.name;
        byId('rename-tournament').value = tournament.name;
        const hasResults = tournament.matches.some(match => !match.bye && match.result);
        byId('activate-tournament').hidden = tournament.status === 'active';
        byId('complete-tournament').hidden = tournament.status !== 'active';
        byId('generate-schedule').disabled = hasResults;
        byId('add-player-form').querySelector('button').disabled = hasResults;
        byId('players-list').innerHTML = tournament.players.length
            ? tournament.players.map(player => `<div class="player-admin-row"><span>${esc(player.name)}</span><div class="player-admin-actions"><button class="button button-quiet" data-reset-pin="${esc(player.id)}" type="button">Reset PIN</button><button class="button button-quiet" data-remove-player="${esc(player.id)}" type="button" ${hasResults ? 'disabled' : ''}>Remove</button></div></div>`).join('')
            : '<p class="empty-state">No players yet. Add the roster, then generate pairings.</p>';

        byId('match-count').textContent = `${tournament.matches.length} entries`;
        byId('admin-matches').innerHTML = tournament.matches.length
            ? [...tournament.matches].sort((a, b) => a.round - b.round).map((match, index) => match.bye
                ? `<div class="admin-match-row"><span class="admin-match-round">Round ${match.round}</span><span class="admin-match-players">${esc(playerName(tournament, match.whitePlayerId))} · bye</span><span class="subtle-label">Full point</span><span></span></div>`
                : `<div class="admin-match-row"><span class="admin-match-round">Round ${match.round}</span><span class="admin-match-players">${esc(playerName(tournament, match.whitePlayerId))} vs ${esc(playerName(tournament, match.blackPlayerId))}</span><select data-result-select="${esc(match.id)}" aria-label="Result for ${esc(playerName(tournament, match.whitePlayerId))} versus ${esc(playerName(tournament, match.blackPlayerId))}">${resultOptions(match.result)}</select><button class="button button-secondary" data-save-result="${esc(match.id)}" type="button">Save</button></div>`
            ).join('')
            : '<p class="empty-state">Generate a schedule to get started.</p>';

        const compliments = [...tournament.compliments].reverse();
        byId('admin-compliments').innerHTML = compliments.length
            ? compliments.map(item => `<div class="admin-compliment-row"><p>“${esc(item.text)}”</p><small>${item.anonymous ? 'Anonymous' : esc(item.authorName)} → ${esc(item.recipientName)}${item.hidden ? ' · Hidden' : ''}</small>${item.hidden ? '' : `<button class="button button-danger" data-hide-compliment="${esc(item.id)}" type="button">Hide</button>`}</div>`).join('')
            : '<p class="empty-state">No compliments to review.</p>';
    }

    async function load() {
        try {
            data = await App.api('/admin/state', { token });
            render();
        } catch (error) {
            sessionStorage.removeItem(tokenKey);
            token = '';
            byId('admin-login-panel').hidden = false;
            byId('admin-workspace').hidden = true;
            message(error.message, true);
        }
    }

    async function run(action, success = 'Saved.') {
        try {
            await action();
            await load();
            message(success);
        } catch (error) {
            message(error.message, true);
        }
    }

    byId('admin-login-form').addEventListener('submit', async event => {
        event.preventDefault();
        try {
            const result = await App.api('/auth/admin', { method: 'POST', body: { code: byId('admin-code').value } });
            token = result.token;
            sessionStorage.setItem(tokenKey, token);
            byId('admin-code').value = '';
            await load();
        } catch (error) { message(error.message, true); }
    });

    byId('tournament-select').addEventListener('change', renderTournament);
    byId('new-tournament-button').addEventListener('click', () => {
        const name = window.prompt('Name the new tournament');
        if (name?.trim()) run(async () => {
            await App.api('/admin/tournaments', { method: 'POST', token, body: { name } });
            data = await App.api('/admin/state', { token });
            byId('tournament-select').value = data.activeTournamentId;
        }, 'New tournament created and previous event archived.');
    });
    byId('add-player-form').addEventListener('submit', event => {
        event.preventDefault();
        const tournament = selectedTournament();
        if (!tournament) return message('Create or select a tournament first.', true);
        run(async () => {
            const result = await App.api(`/admin/tournaments/${tournament.id}/players`, { method: 'POST', token, body: { name: byId('new-player-name').value } });
            byId('new-player-name').value = '';
            byId('new-player-pin').hidden = false;
            byId('new-player-pin').textContent = `${result.player.name} · personal PIN: ${result.pin}. Share this securely; it will not be shown again.`;
        }, 'Player added.');
    });
    byId('generate-schedule').addEventListener('click', () => {
        const tournament = selectedTournament();
        if (tournament && window.confirm('Generate a new all-play-all schedule? This replaces the current schedule if no results are recorded.')) {
            run(() => App.api(`/admin/tournaments/${tournament.id}/schedule`, { method: 'POST', token, body: {} }), 'Schedule generated.');
        }
    });
    byId('rename-tournament-form').addEventListener('submit', event => {
        event.preventDefault();
        const tournament = selectedTournament();
        if (tournament) run(() => App.api(`/admin/tournaments/${tournament.id}`, { method: 'PATCH', token, body: { name: byId('rename-tournament').value } }), 'Tournament name updated.');
    });
    byId('complete-tournament').addEventListener('click', () => {
        const tournament = selectedTournament();
        if (tournament) run(() => App.api(`/admin/tournaments/${tournament.id}`, { method: 'PATCH', token, body: { status: 'complete' } }), 'Tournament marked complete.');
    });
    byId('activate-tournament').addEventListener('click', () => {
        const tournament = selectedTournament();
        if (tournament && window.confirm(`Make ${tournament.name} the active tournament?`)) {
            run(() => App.api(`/admin/tournaments/${tournament.id}/activate`, { method: 'POST', token, body: {} }), 'Tournament activated.');
        }
    });
    byId('players-list').addEventListener('click', event => {
        const button = event.target.closest('[data-reset-pin]');
        const removeButton = event.target.closest('[data-remove-player]');
        const tournament = selectedTournament();
        if (!tournament) return;
        if (removeButton) {
            if (window.confirm('Remove this player? The schedule will need to be generated again.')) {
                run(() => App.api(`/admin/tournaments/${tournament.id}/players/${removeButton.dataset.removePlayer}`, { method: 'DELETE', token }), 'Player removed.');
            }
        } else if (button) {
            run(async () => {
                const result = await App.api(`/admin/tournaments/${tournament.id}/players/${button.dataset.resetPin}/reset-pin`, { method: 'POST', token, body: {} });
                window.alert(`${result.playerName} · new personal PIN: ${result.pin}`);
            }, 'Player PIN reset.');
        }
    });
    byId('admin-matches').addEventListener('click', event => {
        const button = event.target.closest('[data-save-result]');
        const tournament = selectedTournament();
        if (!button || !tournament) return;
        const result = byId('admin-matches').querySelector(`[data-result-select="${button.dataset.saveResult}"]`).value || null;
        run(() => App.api(`/admin/tournaments/${tournament.id}/matches/${button.dataset.saveResult}`, { method: 'PATCH', token, body: { result } }), 'Official result updated.');
    });
    byId('admin-compliments').addEventListener('click', event => {
        const button = event.target.closest('[data-hide-compliment]');
        const tournament = selectedTournament();
        if (button && tournament) run(() => App.api(`/admin/tournaments/${tournament.id}/compliments/${button.dataset.hideCompliment}`, { method: 'DELETE', token }), 'Compliment hidden.');
    });
    byId('backup-export').addEventListener('click', async () => {
        try {
            const response = await fetch(`${(window.APP_CONFIG?.apiBaseUrl || '').replace(/\/$/, '')}/api/admin/backup`, { headers: { Authorization: `Bearer ${token}` } });
            if (!response.ok) throw new Error('Backup export failed.');
            const blob = await response.blob();
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = 'sjakk-turnering-backup.json';
            link.click();
            URL.revokeObjectURL(link.href);
        } catch (error) { message(error.message, true); }
    });
    byId('backup-import').addEventListener('change', async event => {
        const file = event.target.files[0];
        if (!file || !window.confirm('Importing a backup replaces the current tournament data. Continue?')) return;
        try {
            const backup = JSON.parse(await file.text());
            await App.api('/admin/backup', { method: 'POST', token, body: backup });
            await load();
            message('Backup imported.');
        } catch (error) { message(error.message, true); }
        event.target.value = '';
    });
    byId('admin-logout').addEventListener('click', () => {
        sessionStorage.removeItem(tokenKey);
        token = '';
        byId('admin-workspace').hidden = true;
        byId('admin-login-panel').hidden = false;
        message('Signed out.');
    });

    if (token) load();
})();