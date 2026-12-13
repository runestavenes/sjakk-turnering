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
        return tournament.players.find(player => player.id === id)?.name || 'Ukjent spiller';
    }

    function resultOptions(current) {
        return [['', 'Ikke spilt'], ['white-win', 'Hvit vinner'], ['draw', 'Remis'], ['black-win', 'Svart vinner']]
            .map(([value, label]) => `<option value="${value}" ${current === value ? 'selected' : ''}>${label}</option>`).join('');
    }

    function render() {
        const esc = App.escapeHTML;
        byId('admin-login-panel').hidden = true;
        byId('admin-workspace').hidden = false;
        const select = byId('tournament-select');
        const previousId = select.value;
        select.innerHTML = data.tournaments.map(item => `<option value="${esc(item.id)}">${esc(item.name)}${item.status === 'active' ? ' · Aktiv' : ''}</option>`).join('');
        if (data.tournaments.some(item => item.id === previousId)) select.value = previousId;
        else select.value = data.activeTournamentId || data.tournaments[0]?.id || '';
        renderTournament();
    }

    function renderTournament() {
        const esc = App.escapeHTML;
        const tournament = selectedTournament();
        if (!tournament) {
            byId('admin-tournament-title').textContent = 'Opprett en turnering for å begynne';
            byId('players-list').innerHTML = '<p class="empty-state">Ingen turnering er valgt.</p>';
            byId('admin-matches').innerHTML = '<p class="empty-state">Ingen kampoppsett ennå.</p>';
            byId('admin-compliments').innerHTML = '<p class="empty-state">Ingen komplimenter å vurdere.</p>';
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
            ? tournament.players.map(player => `<div class="player-admin-row"><span>${esc(player.name)}${player.isKing ? ' <span class="king-badge king-designation" role="img" aria-label="Merket som konge">♚</span>' : ''}</span><div class="player-admin-actions"><button class="button button-quiet" data-toggle-king="${esc(player.id)}" aria-pressed="${player.isKing === true}" type="button">${player.isKing ? 'Fjern kongemerking' : 'Merk som konge'}</button><button class="button button-quiet" data-reset-pin="${esc(player.id)}" type="button">Nullstill PIN</button><button class="button button-quiet" data-remove-player="${esc(player.id)}" type="button" ${hasResults ? 'disabled' : ''}>Fjern</button></div></div>`).join('')
            : '<p class="empty-state">Ingen spillere ennå. Legg til spillere og lag et kampoppsett.</p>';

        byId('match-count').textContent = `${tournament.matches.length} oppføringer`;
        byId('admin-matches').innerHTML = tournament.matches.length
            ? [...tournament.matches].sort((a, b) => a.round - b.round).map((match, index) => match.bye
                ? `<div class="admin-match-row"><span class="admin-match-round">Runde ${match.round}</span><span class="admin-match-players">${esc(playerName(tournament, match.whitePlayerId))} · frirunde</span><span class="subtle-label">Ett poeng</span><span></span></div>`
                : `<div class="admin-match-row"><span class="admin-match-round">Runde ${match.round}</span><span class="admin-match-players">${esc(playerName(tournament, match.whitePlayerId))} mot ${esc(playerName(tournament, match.blackPlayerId))}</span><select data-result-select="${esc(match.id)}" aria-label="Resultat for ${esc(playerName(tournament, match.whitePlayerId))} mot ${esc(playerName(tournament, match.blackPlayerId))}">${resultOptions(match.result)}</select><button class="button button-secondary" data-save-result="${esc(match.id)}" type="button">Lagre</button></div>`
            ).join('')
            : '<p class="empty-state">Lag et kampoppsett for å komme i gang.</p>';

        const compliments = [...tournament.compliments].reverse();
        byId('admin-compliments').innerHTML = compliments.length
            ? compliments.map(item => `<div class="admin-compliment-row"><p>“${esc(item.text)}”</p><small>${item.anonymous ? 'Anonym' : esc(item.authorName)} → ${esc(item.recipientName)}${item.hidden ? ' · Skjult' : ''}</small>${item.hidden ? '' : `<button class="button button-danger" data-hide-compliment="${esc(item.id)}" type="button">Skjul</button>`}</div>`).join('')
            : '<p class="empty-state">Ingen komplimenter å vurdere.</p>';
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

    async function run(action, success = 'Lagret.') {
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
        const name = window.prompt('Navn på den nye turneringen');
        if (name?.trim()) run(async () => {
            await App.api('/admin/tournaments', { method: 'POST', token, body: { name } });
            data = await App.api('/admin/state', { token });
            byId('tournament-select').value = data.activeTournamentId;
        }, 'Ny turnering er opprettet og den forrige er arkivert.');
    });
    byId('add-player-form').addEventListener('submit', event => {
        event.preventDefault();
        const tournament = selectedTournament();
        if (!tournament) return message('Opprett eller velg en turnering først.', true);
        run(async () => {
            const result = await App.api(`/admin/tournaments/${tournament.id}/players`, { method: 'POST', token, body: { name: byId('new-player-name').value } });
            byId('new-player-name').value = '';
            byId('new-player-pin').hidden = false;
            byId('new-player-pin').textContent = `${result.player.name} · personlig PIN-kode: ${result.pin}. Del koden på en trygg måte; den vises ikke igjen.`;
        }, 'Spilleren er lagt til.');
    });
    byId('generate-schedule').addEventListener('click', () => {
        const tournament = selectedTournament();
        if (tournament && window.confirm('Lag et nytt alle-mot-alle-oppsett? Det erstatter gjeldende kampoppsett hvis ingen resultater er registrert.')) {
            run(() => App.api(`/admin/tournaments/${tournament.id}/schedule`, { method: 'POST', token, body: {} }), 'Kampoppsettet er laget.');
        }
    });
    byId('rename-tournament-form').addEventListener('submit', event => {
        event.preventDefault();
        const tournament = selectedTournament();
        if (tournament) run(() => App.api(`/admin/tournaments/${tournament.id}`, { method: 'PATCH', token, body: { name: byId('rename-tournament').value } }), 'Turneringsnavnet er oppdatert.');
    });
    byId('complete-tournament').addEventListener('click', () => {
        const tournament = selectedTournament();
        if (tournament) run(() => App.api(`/admin/tournaments/${tournament.id}`, { method: 'PATCH', token, body: { status: 'complete' } }), 'Turneringen er markert som fullført.');
    });
    byId('activate-tournament').addEventListener('click', () => {
        const tournament = selectedTournament();
        if (tournament && window.confirm(`Gjør ${tournament.name} til aktiv turnering?`)) {
            run(() => App.api(`/admin/tournaments/${tournament.id}/activate`, { method: 'POST', token, body: {} }), 'Turneringen er aktivert.');
        }
    });
    byId('players-list').addEventListener('click', event => {
        const button = event.target.closest('[data-reset-pin]');
        const removeButton = event.target.closest('[data-remove-player]');
        const kingButton = event.target.closest('[data-toggle-king]');
        const tournament = selectedTournament();
        if (!tournament) return;
        if (kingButton) {
            const player = tournament.players.find(item => item.id === kingButton.dataset.toggleKing);
            if (player) run(() => App.api(`/admin/tournaments/${tournament.id}/players/${player.id}`, { method: 'PATCH', token, body: { isKing: !player.isKing } }), 'Kongemerkingen er oppdatert.');
        } else if (removeButton) {
            if (window.confirm('Fjerne spilleren? Kampoppsettet må lages på nytt.')) {
                run(() => App.api(`/admin/tournaments/${tournament.id}/players/${removeButton.dataset.removePlayer}`, { method: 'DELETE', token }), 'Spilleren er fjernet.');
            }
        } else if (button) {
            run(async () => {
                const result = await App.api(`/admin/tournaments/${tournament.id}/players/${button.dataset.resetPin}/reset-pin`, { method: 'POST', token, body: {} });
                window.alert(`${result.playerName} · ny personlig PIN-kode: ${result.pin}`);
            }, 'PIN-koden er nullstilt.');
        }
    });
    byId('admin-matches').addEventListener('click', event => {
        const button = event.target.closest('[data-save-result]');
        const tournament = selectedTournament();
        if (!button || !tournament) return;
        const result = byId('admin-matches').querySelector(`[data-result-select="${button.dataset.saveResult}"]`).value || null;
        run(() => App.api(`/admin/tournaments/${tournament.id}/matches/${button.dataset.saveResult}`, { method: 'PATCH', token, body: { result } }), 'Resultatet er oppdatert.');
    });
    byId('admin-compliments').addEventListener('click', event => {
        const button = event.target.closest('[data-hide-compliment]');
        const tournament = selectedTournament();
        if (button && tournament) run(() => App.api(`/admin/tournaments/${tournament.id}/compliments/${button.dataset.hideCompliment}`, { method: 'DELETE', token }), 'Komplimentet er skjult.');
    });
    byId('backup-export').addEventListener('click', async () => {
        try {
            const response = await fetch(`${(window.APP_CONFIG?.apiBaseUrl || '').replace(/\/$/, '')}/api/admin/backup`, { headers: { Authorization: `Bearer ${token}` } });
            if (!response.ok) throw new Error('Eksport av sikkerhetskopi feilet.');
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
        if (!file || !window.confirm('Import av sikkerhetskopi erstatter gjeldende turneringsdata. Vil du fortsette?')) return;
        try {
            let backup;
            try {
                backup = JSON.parse(await file.text());
            } catch (error) {
                if (!(error instanceof SyntaxError)) throw error;
                throw new Error('Sikkerhetskopien inneholder ugyldig JSON.', { cause: error });
            }
            await App.api('/admin/backup', { method: 'POST', token, body: backup });
            await load();
            message('Sikkerhetskopien er importert.');
        } catch (error) { message(error.message, true); }
        event.target.value = '';
    });
    byId('admin-logout').addEventListener('click', () => {
        sessionStorage.removeItem(tokenKey);
        token = '';
        byId('admin-workspace').hidden = true;
        byId('admin-login-panel').hidden = false;
        message('Du er logget ut.');
    });

    if (token) load();
})();