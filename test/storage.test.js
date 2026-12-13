const test = require('node:test');
const assert = require('node:assert/strict');
const { BlobServiceClient } = require('@azure/storage-blob');
const { createStore, emptyState } = require('../server/storage');

test('Azure storage reads existing state without hiding other blob conflicts', async t => {
    let uploadError;
    const state = { ...emptyState(), activeTournamentId: 'existing' };
    const blob = {
        uploadData: async () => { throw uploadError; },
        getProperties: async () => ({ etag: 'etag' }),
        downloadToBuffer: async () => Buffer.from(JSON.stringify(state))
    };
    t.mock.method(BlobServiceClient, 'fromConnectionString', () => ({
        getContainerClient: () => ({
            createIfNotExists: async () => {},
            getBlockBlobClient: () => blob
        })
    }));
    const previousConnectionString = process.env.AZURE_STORAGE_CONNECTION_STRING;
    process.env.AZURE_STORAGE_CONNECTION_STRING = 'test-connection';
    t.after(() => {
        if (previousConnectionString === undefined) delete process.env.AZURE_STORAGE_CONNECTION_STRING;
        else process.env.AZURE_STORAGE_CONNECTION_STRING = previousConnectionString;
    });

    const store = createStore();
    uploadError = { statusCode: 409, code: 'BlobAlreadyExists' };
    assert.deepEqual(await store.load(), state);
    uploadError = { statusCode: 412 };
    assert.deepEqual(await store.load(), state);
    uploadError = { statusCode: 409, code: 'LeaseIdMissing' };
    await assert.rejects(store.load(), error => error === uploadError);
});
