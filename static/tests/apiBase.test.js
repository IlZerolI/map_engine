import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../js/apiBase.js', import.meta.url), 'utf8');

function createBrowser(apiBase) {
  const calls = [];
  const window = {
    location: {
      href: 'https://ilzeroli.github.io/map_engine/',
      origin: 'https://ilzeroli.github.io',
    },
    fetch(input, init) {
      calls.push({ input, init });
      return Promise.resolve();
    },
  };
  const document = {
    querySelector(selector) {
      assert.equal(selector, 'meta[name="map-engine-api-base"]');
      return { getAttribute: () => apiBase };
    },
  };

  runInNewContext(source, { document, window, URL, Request });
  return { window, calls };
}

test('configured API origin receives API requests while other fetches stay unchanged', async () => {
  const { window, calls } = createBrowser('https://api.example.test/');

  await window.fetch('/api/search?q=London', { headers: { Accept: 'application/json' } });
  await window.fetch('https://cdn.example.test/app.js');

  assert.equal(calls[0].input, 'https://api.example.test/api/search?q=London');
  assert.equal(calls[0].init.mode, 'cors');
  assert.equal(calls[0].init.headers.Accept, 'application/json');
  assert.equal(calls[1].input, 'https://cdn.example.test/app.js');
});

test('leaves API requests unchanged when no API origin is configured', async () => {
  const { window, calls } = createBrowser('');

  await window.fetch('/api/search?q=London');

  assert.equal(calls[0].input, '/api/search?q=London');
});
