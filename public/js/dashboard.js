(function () {
    const byId = id => document.getElementById(id);
    const portraitKey = 'chessboard-portrait-mode';
    const page = document.body;
    const orientationButton = byId('orientation-toggle');
    let activeRound = null;

    function setPortrait(enabled) {
        page.classList.toggle('portrait-mode', enabled);
        orientationButton.setAttribute('aria-pressed', String(enabled));
        orientationButton.innerHTML = `${enabled ? '↔' : '↕'} <span>${enabled ? 'Landscape view' : 'Portrait view'}</span>`;
        localStorage.setItem(portraitKey, String(enabled));
    }

    function playerName(players, id) {
        return players.find(player => player.id === id)?.name || 'Unknown player';
    }

    function render(tournament) {
        const esc = App.escapeHTML;
        byId('dashboard-error').textContent = '';
        if (!tournament) {
            byId('tournament-name').textContent = 'No active tournament';
            byId('tournament-status').textContent = 'READY WHEN YOU ARE';
            byId('standings-body').innerHTML = '<tr><td colspan="5" class="empty-cell">An admin can create the first tournament.</td></tr>';
            byId('pairing-list').innerHTML = '<p class="empty-state">Pairings will appear when a schedule is generated.</p>';
            byId('recent-results').innerHTML = '<p class="empty-state">No results yet.</p>';
            byId('anonymous-compliments').innerHTML = '<p class="empty-state">No anonymous compliments yet.</p>';
            return;
        }

        byId('tournament-name').textContent = tournament.name;
        byId('tournament-status').textContent = tournament.status === 'active' ? 'WORKPLACE TOURNAMENT' : tournament.status.toUpperCase();
        byId('player-count').textContent = `${tournament.players.length} players`;
        const rounds = [...new Set(tournament.matches.map(match => match.round))].sort((a, b) => a - b);
        const incompleteRound = rounds.find(round => tournament.matches.some(match => match.round === round && !match.result));
        activeRound = incompleteRound || rounds.at(-1) || null;
        byId('round-label').textContent = activeRound ? `Round ${activeRound}` : 'No schedule';
        byId('round-title').textContent = activeRound ? `Round ${activeRound}` : 'Current pairings';
        byId('round-marker').textContent = activeRound ? String(activeRound).padStart(2, '0') : '--';
        byId('updated-at').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

        byId('standings-body').innerHTML = tournament.standings.length
            ? tournament.standings.map(row => `<tr><td>${row.rank}</td><td class="player-cell">${esc(row.name)}</td><td class="points-cell">${row.points}</td><td>${row.played}</td><td>${row.buchholz}</td></tr>`).join('')
            : '<tr><td colspan="5" class="empty-cell">Add players to build the standings.</td></tr>';

        const roundMatches = tournament.matches.filter(match => match.round === activeRound);
        byId('pairing-list').innerHTML = roundMatches.length
            ? roundMatches.map(match => match.bye
                ? `<div class="pairing-row"><span class="pairing-player">${esc(playerName(tournament.players, match.whitePlayerId))}</span><span class="board-vs">BYE</span><span class="pairing-player">Full point</span></div>`
                : `<div class="pairing-row"><span class="pairing-player"><i class="board-color"></i>${esc(playerName(tournament.players, match.whitePlayerId))}</span><span class="board-vs">VS</span><span class="pairing-player"><i class="board-color black"></i>${esc(playerName(tournament.players, match.blackPlayerId))}</span><span class="pairing-state"><span>Board ${String(roundMatches.indexOf(match) + 1).padStart(2, '0')}</span><span>${esc(App.outcomeLabel(match.result, match))}</span></span></div>`
            ).join('')
            : '<p class="empty-state">Pairings will appear here.</p>';

        const completed = tournament.matches.filter(match => !match.bye && match.result).slice().reverse().slice(0, 8);
        byId('recent-results').innerHTML = completed.length
            ? completed.map(match => `<div class="result-row"><span class="result-match">${esc(playerName(tournament.players, match.whitePlayerId))} <span class="board-vs">vs</span> ${esc(playerName(tournament.players, match.blackPlayerId))}</span><span class="result-outcome">${esc(App.outcomeLabel(match.result, match))}</span></div>`).join('')
            : '<p class="empty-state">No results yet.</p>';

        const anonymous = tournament.compliments.filter(item => item.anonymous).slice(0, 6);
        byId('anonymous-compliments').innerHTML = anonymous.length
            ? anonymous.map(item => `<article class="compliment-item"><blockquote>“${esc(item.text)}”</blockquote><div class="compliment-meta">For ${esc(item.recipientName)} · Anonymous</div></article>`).join('')
            : '<p class="empty-state">No anonymous compliments yet.</p>';
    }

    async function refresh() {
        try {
            const data = await App.api('/state');
            render(data.tournament);
        } catch (error) {
            byId('dashboard-error').textContent = error.message;
        }
    }

    setPortrait(localStorage.getItem(portraitKey) === 'true');
    orientationButton.addEventListener('click', () => setPortrait(!page.classList.contains('portrait-mode')));
    refresh();
    window.setInterval(refresh, 12000);
})();