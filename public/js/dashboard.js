(function () {
    const byId = id => document.getElementById(id);
    const portraitKey = 'chessboard-portrait-mode';
    const page = document.body;
    const orientationButton = byId('orientation-toggle');
    let activeRound = null;

    function setPortrait(enabled) {
        page.classList.toggle('portrait-mode', enabled);
        orientationButton.setAttribute('aria-pressed', String(enabled));
        orientationButton.innerHTML = `${enabled ? '↔' : '↕'} <span>${enabled ? 'Liggende visning' : 'Stående visning'}</span>`;
        localStorage.setItem(portraitKey, String(enabled));
    }

    function playerName(players, id) {
        return players.find(player => player.id === id)?.name || 'Ukjent spiller';
    }

    function render(tournament) {
        const esc = App.escapeHTML;
        byId('dashboard-error').textContent = '';
        if (!tournament) {
            byId('tournament-name').textContent = 'Ingen aktiv turnering';
            byId('tournament-status').textContent = 'KLAR FOR TURNERING';
            byId('player-count').textContent = '0 spillere';
            byId('round-label').textContent = 'Ingen kampoppsett';
            byId('round-title').textContent = 'Aktuelle kamper';
            byId('round-marker').textContent = '--';
            byId('updated-at').textContent = '';
            byId('standings-body').innerHTML = '<tr><td colspan="5" class="empty-cell">En administrator kan opprette den første turneringen.</td></tr>';
            byId('pairing-list').innerHTML = '<p class="empty-state">Kampene vises når et kampoppsett er laget.</p>';
            byId('recent-results').innerHTML = '<p class="empty-state">Ingen resultater ennå.</p>';
            byId('anonymous-compliments').innerHTML = '<p class="empty-state">Ingen anonyme komplimenter ennå.</p>';
            return;
        }

        byId('tournament-name').textContent = tournament.name;
        byId('tournament-status').textContent = ({ active: 'AKTIV TURNERING', complete: 'FULLFØRT TURNERING', archived: 'ARKIVERT TURNERING' })[tournament.status] || 'TURNERING';
        byId('player-count').textContent = `${tournament.players.length} spillere`;
        const rounds = [...new Set(tournament.matches.map(match => match.round))].sort((a, b) => a - b);
        const incompleteRound = rounds.find(round => tournament.matches.some(match => match.round === round && !match.result));
        activeRound = incompleteRound || rounds.at(-1) || null;
        byId('round-label').textContent = activeRound ? `Runde ${activeRound}` : 'Ingen kampoppsett';
        byId('round-title').textContent = activeRound ? `Runde ${activeRound}` : 'Aktuelle kamper';
        byId('round-marker').textContent = activeRound ? String(activeRound).padStart(2, '0') : '--';
        byId('updated-at').textContent = `Oppdatert ${new Date().toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' })}`;

        byId('standings-body').innerHTML = tournament.standings.length
            ? tournament.standings.map(row => {
                const designation = row.isKing ? '<span class="king-badge king-designation" role="img" aria-label="Merket som konge" title="Merket som konge">♚</span>' : '';
                const victories = (row.kingVictories || []).map(id => {
                    const label = esc(`Seier over kongen ${playerName(tournament.players, id)}`);
                    return `<span class="king-badge" role="img" aria-label="${label}" title="${label}">♚</span>`;
                }).join('');
                return `<tr><td>${row.rank}</td><td class="player-cell">${esc(row.name)}${designation}${victories}</td><td class="points-cell">${row.points}</td><td>${row.played}</td><td>${row.buchholz}</td></tr>`;
            }).join('')
            : '<tr><td colspan="5" class="empty-cell">Legg til spillere for å vise resultattabellen.</td></tr>';

        const roundMatches = tournament.matches.filter(match => match.round === activeRound);
        byId('pairing-list').innerHTML = roundMatches.length
            ? roundMatches.map(match => match.bye
                ? `<div class="pairing-row"><span class="pairing-player">${esc(playerName(tournament.players, match.whitePlayerId))}</span><span class="board-vs">FRIRUNDE</span><span class="pairing-player">Ett poeng</span></div>`
                : `<div class="pairing-row"><span class="pairing-player"><i class="board-color"></i>${esc(playerName(tournament.players, match.whitePlayerId))}</span><span class="board-vs">MOT</span><span class="pairing-player"><i class="board-color black"></i>${esc(playerName(tournament.players, match.blackPlayerId))}</span><span class="pairing-state"><span>Brett ${String(roundMatches.indexOf(match) + 1).padStart(2, '0')}</span><span>${esc(App.outcomeLabel(match.result, match))}</span></span></div>`
            ).join('')
            : '<p class="empty-state">Kampoppsettet vises her.</p>';

        const completed = tournament.matches.filter(match => !match.bye && match.result).slice().reverse().slice(0, 8);
        byId('recent-results').innerHTML = completed.length
            ? completed.map(match => `<div class="result-row"><span class="result-match">${esc(playerName(tournament.players, match.whitePlayerId))} <span class="board-vs">mot</span> ${esc(playerName(tournament.players, match.blackPlayerId))}</span><span class="result-outcome">${esc(App.outcomeLabel(match.result, match))}</span></div>`).join('')
            : '<p class="empty-state">Ingen resultater ennå.</p>';

        const anonymous = tournament.compliments.filter(item => item.anonymous).slice(0, 6);
        byId('anonymous-compliments').innerHTML = anonymous.length
            ? anonymous.map(item => `<article class="compliment-item"><blockquote>“${esc(item.text)}”</blockquote><div class="compliment-meta">Til ${esc(item.recipientName)} · Anonym</div></article>`).join('')
            : '<p class="empty-state">Ingen anonyme komplimenter ennå.</p>';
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