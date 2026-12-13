(function () {
    const config = window.APP_CONFIG || {};
    const baseUrl = String(config.apiBaseUrl || '').replace(/\/$/, '');

    async function api(path, options = {}) {
        const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
        if (options.token) headers.Authorization = `Bearer ${options.token}`;
        let response;
        try {
            response = await fetch(`${baseUrl}/api${path}`, {
                method: options.method || 'GET',
                headers,
                body: options.body === undefined ? undefined : JSON.stringify(options.body)
            });
        } catch (error) {
            if (!(error instanceof TypeError)) throw error;
            throw new Error('Kunne ikke kontakte serveren.', { cause: error });
        }
        const contentType = response.headers.get('content-type') || '';
        const result = contentType.includes('application/json') ? await response.json() : null;
        if (!response.ok) throw new Error(result?.error || `Forespørselen feilet (${response.status}).`);
        return result;
    }

    function escapeHTML(value) {
        return String(value ?? '').replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    function outcomeLabel(result, match) {
        if (!result) return 'Ikke spilt';
        if (result === 'draw') return 'Remis';
        const winnerId = result === 'white-win' ? match.whitePlayerId : match.blackPlayerId;
        return winnerId === match.whitePlayerId ? 'Hvit vinner' : 'Svart vinner';
    }

    window.App = { api, escapeHTML, outcomeLabel };
})();