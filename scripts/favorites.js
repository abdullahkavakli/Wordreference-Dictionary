/**
 * WordReference Dictionary Extension
 * Favorites storage helpers (local only).
 *
 * Only the background context (Chrome's service worker, Firefox's
 * background page) touches storage: its queue orders every favorites
 * change. Pages and content scripts load their own copy of this file, which
 * forwards each call to the background.
 */
(() => {
  'use strict';

  const STORAGE_KEY = 'favorites';
  const SCHEMA_VERSION = 1;
  const MAX_FAVORITES = 5000;

  let _opQueue = Promise.resolve();
  function _serialized(fn) {
    const next = _opQueue.then(fn);
    _opQueue = next.catch(() => {});
    return next;
  }

  function normalizeWord(word) {
    return String(word || '').trim().toLowerCase();
  }

  function normalizeDir(dir) {
    return String(dir || '').trim().toLowerCase();
  }

  function makeFavoriteId(word, dir) {
    return `${normalizeDir(dir)}::${normalizeWord(word)}`;
  }

  function storageGet(query) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.get(query, result => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(result || {});
      });
    });
  }

  function storageSet(values) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set(values, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve();
      });
    });
  }

  function normalizeItem(item) {
    if (!item || typeof item !== 'object') return null;

    const word = String(item.word || '').trim();
    const dir = String(item.dir || '').trim();
    if (!word || !dir) return null;

    const explanation = String(
      item.explanation ||
      item.definition ||
      item.meaning ||
      item.gloss ||
      ''
    ).trim();

    return {
      id: item.id || makeFavoriteId(word, dir),
      word,
      ipa: String(item.ipa || '').trim(),
      explanation,
      dir,
      langPair: String(item.langPair || '').trim(),
      source: String(item.source || '').trim(),
      url: String(item.url || '').trim(),
      createdAt: Number(item.createdAt) || Date.now()
    };
  }

  function normalizeStore(rawStore) {
    let needsWrite = false;
    let store = rawStore;

    if (Array.isArray(store)) {
      store = { schemaVersion: SCHEMA_VERSION, items: store };
      needsWrite = true;
    }

    if (!store || typeof store !== 'object') {
      store = { schemaVersion: SCHEMA_VERSION, items: [] };
      needsWrite = true;
    }

    if (!Array.isArray(store.items)) {
      store.items = [];
      needsWrite = true;
    }

    if (store.schemaVersion !== SCHEMA_VERSION) {
      store.schemaVersion = SCHEMA_VERSION;
      needsWrite = true;
    }

    const deduped = [];
    const seen = new Set();
    for (const rawItem of store.items) {
      const item = normalizeItem(rawItem);
      if (!item) {
        needsWrite = true;
        continue;
      }
      if (seen.has(item.id)) {
        needsWrite = true;
        continue;
      }
      seen.add(item.id);
      deduped.push(item);
    }

    deduped.sort((a, b) => b.createdAt - a.createdAt);

    if (deduped.length > MAX_FAVORITES) {
      deduped.length = MAX_FAVORITES;
      needsWrite = true;
    }

    if (deduped.length !== store.items.length) {
      needsWrite = true;
    }

    store.items = deduped;
    return { store, needsWrite };
  }

  async function writeStore(store) {
    await storageSet({ [STORAGE_KEY]: store });
  }

  async function readStore() {
    const defaults = { [STORAGE_KEY]: { schemaVersion: SCHEMA_VERSION, items: [] } };
    const result = await storageGet(defaults);
    const { store, needsWrite } = normalizeStore(result[STORAGE_KEY]);
    if (needsWrite) await writeStore(store);
    return store;
  }

  // Reads are queued too: readStore() may write a schema migration.
  function listFavorites() {
    return _serialized(async () => {
      const store = await readStore();
      return store.items.slice();
    });
  }

  function isFavorite(word, dir) {
    const id = makeFavoriteId(word, dir);
    return _serialized(async () => {
      const store = await readStore();
      return store.items.some(item => item.id === id);
    });
  }

  function isFavoriteId(id) {
    return _serialized(async () => {
      const store = await readStore();
      return store.items.some(item => item.id === id);
    });
  }

  function addFavorite(candidate) {
    return _serialized(async () => {
      const item = normalizeItem(candidate);
      if (!item) throw new Error('Invalid favorite data');

      const store = await readStore();
      const existing = store.items.find(entry => entry.id === item.id);
      if (existing) {
        return { added: false, item: existing };
      }

      store.items.unshift(item);
      if (store.items.length > MAX_FAVORITES) {
        store.items.length = MAX_FAVORITES;
      }
      await writeStore(store);
      return { added: true, item };
    });
  }

  function removeFavorite(id) {
    return _serialized(async () => {
      const store = await readStore();
      const nextItems = store.items.filter(item => item.id !== id);
      if (nextItems.length === store.items.length) return false;
      store.items = nextItems;
      await writeStore(store);
      return true;
    });
  }

  function clearFavorites() {
    return _serialized(async () => {
      const store = await readStore();
      if (store.items.length === 0) return false;
      store.items = [];
      await writeStore(store);
      return true;
    });
  }

  const storeApi = {
    listFavorites,
    isFavorite,
    isFavoriteId,
    addFavorite,
    removeFavorite,
    clearFavorites
  };

  // The background context owns storage; everywhere else, forward to it
  // (handled by the 'wr-favorites' message in background.js). Chrome's
  // service worker has no `window`; Firefox's background page is a window,
  // the one extension.getBackgroundPage() returns.
  const IS_BACKGROUND = typeof window === 'undefined' ||
    (typeof chrome !== 'undefined' && !!chrome.extension &&
      typeof chrome.extension.getBackgroundPage === 'function' &&
      chrome.extension.getBackgroundPage() === window);

  function callBackground(op, args) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: 'wr-favorites', op, args }, response => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!response || response.error) {
          reject(new Error((response && response.error) || 'No response from background'));
          return;
        }
        resolve(response.result);
      });
    });
  }

  const api = IS_BACKGROUND
    ? storeApi
    : Object.fromEntries(Object.keys(storeApi).map(op => [op, (...args) => callBackground(op, args)]));

  globalThis.WRFavorites = {
    STORAGE_KEY,
    SCHEMA_VERSION,
    MAX_FAVORITES,
    makeFavoriteId,
    ...api
  };
})();
