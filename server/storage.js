const fs = require('node:fs/promises');
const path = require('node:path');

function emptyState() {
    return { version: 1, activeTournamentId: null, tournaments: [] };
}

function createLocalStore(filePath) {
    let writeQueue = Promise.resolve();

    async function read() {
        try {
            return JSON.parse(await fs.readFile(filePath, 'utf8'));
        } catch (error) {
            if (error.code === 'ENOENT') return emptyState();
            throw error;
        }
    }

    async function write(state) {
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        const tempPath = `${filePath}.${process.pid}.tmp`;
        await fs.writeFile(tempPath, JSON.stringify(state, null, 2), 'utf8');
        await fs.rename(tempPath, filePath);
    }

    return {
        load: read,
        mutate(mutator) {
            const operation = writeQueue.then(async () => {
                const state = await read();
                const result = await mutator(state);
                await write(state);
                return result;
            });
            writeQueue = operation.catch(() => {});
            return operation;
        }
    };
}

function createAzureStore(connectionString, containerName) {
    const { BlobServiceClient } = require('@azure/storage-blob');
    const service = BlobServiceClient.fromConnectionString(connectionString);
    const container = service.getContainerClient(containerName);
    const blob = container.getBlockBlobClient('tournament-state.json');

    async function initialize() {
        await container.createIfNotExists();
        try {
            await blob.uploadData(Buffer.from(JSON.stringify(emptyState())), {
                blobHTTPHeaders: { blobContentType: 'application/json' },
                conditions: { ifNoneMatch: '*' }
            });
        } catch (error) {
            if (error.statusCode !== 412 && !(error.statusCode === 409 && error.code === 'BlobAlreadyExists')) throw error;
        }
    }

    async function readWithEtag() {
        await initialize();
        const properties = await blob.getProperties();
        const data = await blob.downloadToBuffer();
        return { state: JSON.parse(data.toString('utf8')), etag: properties.etag };
    }

    return {
        async load() {
            return (await readWithEtag()).state;
        },
        async mutate(mutator) {
            for (let attempt = 0; attempt < 8; attempt += 1) {
                const { state, etag } = await readWithEtag();
                const result = await mutator(state);
                try {
                    await blob.uploadData(Buffer.from(JSON.stringify(state)), {
                        blobHTTPHeaders: { blobContentType: 'application/json' },
                        conditions: { ifMatch: etag }
                    });
                    return result;
                } catch (error) {
                    if (error.statusCode !== 412 || attempt === 7) throw error;
                }
            }
        }
    };
}

function createStore() {
    const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING;
    if (connectionString) {
        return createAzureStore(connectionString, process.env.AZURE_STORAGE_CONTAINER || 'tournament-data');
    }
    return createLocalStore(process.env.DATA_FILE || path.join(__dirname, '..', '.data', 'tournament-state.json'));
}

module.exports = { createStore, emptyState };