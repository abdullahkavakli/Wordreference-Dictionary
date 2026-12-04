/**
 * WordReference Dictionary Extension
 * Copyright (c) 2026 Abdullah Kavakli. All rights reserved.
 * Proprietary License. Unauthorized redistribution prohibited.
 */
(() => {
  'use strict';

  const POPUP_ID = 'wr-selection-popup';
  const STYLE_ID = 'wr-selection-style';
  const MAX_ROWS = 6;
  const WR_BASE = 'https://www.wordreference.com';
  const FALLBACK_AFTER_MS = 1100;
  // Widest the bubble gets: max-width 440 + padding + border (content-box pages)
  const POPUP_MAX_OUTER_WIDTH = 466;
  // WR language codes → BCP 47 for lang=""; codes not listed are already valid.
  const LANG_TAGS = { gr: 'el', cz: 'cs' };

  const favoritesApi = globalThis.WRFavorites || null;

  // Chrome's own PDF viewer: this document is only a shell around a viewer
  // frame that extensions can't reach (no selection, clicks or keys from it).
  const isChromePdfViewer = document.contentType === 'application/pdf';

  // The extension's PDF.js viewer, which loads this file as a page script.
  const isExtensionPage = location.protocol === 'chrome-extension:' || location.protocol === 'moz-extension:';

  // ── Settings ────────────────────────────────────────────────────────────────

  const defaultSettings = {
    modifier: 'alt',
    ipaDialect: 'us',
    langPair: 'tr',
    portugueseDialect: 'pt-PT',
    shortcutModifier: 'alt',
    shortcutKey: 'q',
    shortcutKey2: 'x',
    popupShortcutKey: 'z'
  };
  let settings = { ...defaultSettings };
  let settingsReadyPromise = null;
  let popupRequestToken = 0;

  function loadSettings() {
    settingsReadyPromise = new Promise(resolve => {
      chrome.storage.sync.get(defaultSettings, stored => {
        settings = { ...defaultSettings, ...stored };
        resolve();
      });
    });
    return settingsReadyPromise;
  }

  async function ensureSettingsLoaded() {
    if (!settingsReadyPromise) loadSettings();
    await settingsReadyPromise;
  }

  // ── Styles ───────────────────────────────────────────────────────────────────

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${POPUP_ID} {
        position: absolute;
        z-index: 2147483647;
        background: #fefcf8;
        color: #1f2933;
        border: 1px solid #d8cfbe;
        border-radius: 10px;
        box-shadow: 0 10px 30px rgba(31, 41, 51, .18);
        padding: 10px 12px;
        min-width: 260px;
        max-width: 440px;
        font-family: "Palatino Linotype", "Book Antiqua", Palatino, "P052", "TeX Gyre Pagella", serif;
        font-size: 16px;
        font-style: normal;
        font-weight: 400;
        letter-spacing: normal;
        line-height: 1.45;
        text-transform: none;
      }
      /* Sites often set fonts on div, span, a or * directly, and such a rule
         beats inheritance: the bubble would take the site's typeface and lose
         its bold. Every rule below still overrides this one. */
      #${POPUP_ID} *:not(button) {
        font-family: inherit;
        font-size: inherit;
        font-style: inherit;
        font-weight: inherit;
        letter-spacing: inherit;
        line-height: inherit;
        text-transform: inherit;
      }
      #${POPUP_ID} strong { font-weight: 700; }
      #${POPUP_ID} .wr-hd {
        font-weight: 700;
        color: #6f4e37;
        margin-bottom: 6px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
      }
      #${POPUP_ID} .wr-hd a {
        font-size: 13px;
        color: #6f4e37;
        text-decoration: none;
        font-weight: 600;
      }
      #${POPUP_ID} .wr-hd a:hover {
        color: #533729;
        text-decoration: underline;
      }
      #${POPUP_ID} .wr-hd > span:first-child {
        min-width: 0;
        overflow-wrap: anywhere;
        font-size: 19px;
      }
      #${POPUP_ID} .wr-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
        white-space: nowrap;
      }
      #${POPUP_ID} .wr-fav-btn {
        border: 1px solid #6f4e37;
        color: #6f4e37;
        background: #fefcf8;
        border-radius: 6px;
        font-size: 18px;
        line-height: 1;
        padding: 1px 6px;
        cursor: pointer;
        transition: transform .12s ease, color .15s ease, border-color .15s ease;
      }
      #${POPUP_ID} .wr-fav-btn:hover:not(:disabled) {
        transform: translateY(-1px);
        color: #8a5f42;
        border-color: #8a5f42;
      }
      #${POPUP_ID} .wr-fav-btn:disabled {
        opacity: 0.65;
        cursor: not-allowed;
      }
      #${POPUP_ID} .wr-fav-btn.is-saved {
        color: #e8a000;
        border-color: #e8a000;
      }
      #${POPUP_ID} .wr-fav-btn.is-saved:hover {
        color: #b87000;
        border-color: #b87000;
      }
      #${POPUP_ID} .wr-fav-status {
        font-size: 13px;
        color: #2e7d32;
        margin-bottom: 4px;
      }
      #${POPUP_ID} .wr-row {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 4px 10px;
        padding: 5px 0;
        border-top: 1px solid #e7dece;
      }
      #${POPUP_ID} .wr-row:first-of-type { border-top: none; }
      #${POPUP_ID} .wr-row.wr-cont { border-top: none; padding-top: 0; }
      #${POPUP_ID} .wr-from { color: #5b6470; }
      #${POPUP_ID} .wr-pos  { font-size: 13px; color: #5b6470; }
      #${POPUP_ID} [lang="ar"] { font-size: 1.15em; }
      #${POPUP_ID} .wr-err  { color: #b00020; }
      #${POPUP_ID} .wr-load { color: #5b6470; }
      #${POPUP_ID} .wr-more { display:block; margin-top:6px; font-size:13px; color:#6f4e37; text-decoration:none; font-weight:600; }
      #${POPUP_ID} .wr-more:hover { color:#533729; text-decoration:underline; }
      #${POPUP_ID} .wr-ipa {
        font-family: "Charis SIL", "Gentium Plus", Cambria, "Times New Roman", "Noto Serif", "DejaVu Serif", serif;
        font-size: 16px;
        color: #1f2933;
        font-weight: 400;
        margin-left: 6px;
      }
      #${POPUP_ID} .wr-def-row {
        display: grid;
        grid-template-columns: auto 1fr;
        align-items: baseline;
        padding: 5px 0;
        border-top: 1px solid #e7dece;
      }
      #${POPUP_ID} .wr-def-row:first-of-type { border-top: none; }
      #${POPUP_ID} .wr-def-index { color: #5b6470; font-size: 13px; margin-right: 4px; }
      #${POPUP_ID} .wr-def-example { display: block; grid-column: 2; margin-top: 2px; }
      #${POPUP_ID} .wr-fav-btn:focus-visible,
      #${POPUP_ID} .wr-hd a:focus-visible,
      #${POPUP_ID} .wr-more:focus-visible {
        outline: 2px solid #6f4e37;
        outline-offset: 2px;
      }
      #${POPUP_ID}:focus { outline: none; }
      @media (prefers-reduced-motion: reduce) {
        #${POPUP_ID} .wr-fav-btn { transition: none; }
        #${POPUP_ID} .wr-fav-btn:hover:not(:disabled) { transform: none; }
      }
    `;
    document.head.appendChild(style);
  }

  // ── Popup DOM ────────────────────────────────────────────────────────────────

  function removePopup() {
    const el = document.getElementById(POPUP_ID);
    if (el) el.remove();
  }

  function createPopup(pos) {
    removePopup();
    ensureStyles();
    const popup = document.createElement('div');
    popup.id = POPUP_ID;
    popup.lang = 'en'; // the host page's lang would otherwise apply
    // Near the right edge, shift left so the bubble keeps its width and stays on screen
    const maxLeft = window.scrollX + document.documentElement.clientWidth - POPUP_MAX_OUTER_WIDTH - 8;
    popup.style.left = `${Math.max(8, Math.min(pos.x, maxLeft))}px`;
    popup.style.top = `${Math.max(8, pos.y)}px`;
    popup.innerHTML = `<div class="wr-load">Searching…</div>`;
    document.body.appendChild(popup);
    return popup;
  }

  // ── Selection helpers ────────────────────────────────────────────────────────

  function getSelectionText(sourceTarget) {
    const sel = window.getSelection();
    const selected = sel ? sel.toString().trim() : '';
    if (selected) return selected;

    const target = sourceTarget && sourceTarget.nodeType === 1 ? sourceTarget : document.activeElement;
    if (!target) return '';

    const isTextInput = target.tagName === 'TEXTAREA'
      || (target.tagName === 'INPUT' && /^(text|search|url|tel|password|email)$/i.test(target.type || ''));
    if (!isTextInput) return '';

    const start = typeof target.selectionStart === 'number' ? target.selectionStart : 0;
    const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : 0;
    if (end <= start) return '';
    return String(target.value || '').slice(start, end).trim();
  }

  function getSelectionPosition(sourceTarget) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (rect && (rect.width > 0 || rect.height > 0)) {
        return {
          x: rect.left + window.scrollX,
          y: rect.bottom + window.scrollY + 8
        };
      }
    }

    if (sourceTarget && typeof sourceTarget.getBoundingClientRect === 'function') {
      const rect = sourceTarget.getBoundingClientRect();
      return {
        x: rect.left + window.scrollX,
        y: rect.bottom + window.scrollY + 8
      };
    }

    return { x: 16, y: 16 };
  }


  // ── Parsers (shared with the popup: scripts/parser.js) ──────────────────────
  // The bubble shows one flat list, so the section grouping is dropped here.

  function parseWR(doc) {
    return WRParser.parseWR(doc).flatMap(section => section.entries);
  }

  function parseEnDef(doc) {
    return WRParser.parseEnDef(doc).flatMap(section => section.defs);
  }

  function extractIPA(doc) {
    return WRParser.extractIPA(doc, settings.ipaDialect);
  }

  function getFirstBilingualExplanation(rows) {
    const LANGUAGE_LABELS = new Set([
      'english', 'ingilizce',
      'turkish', 'turkce', 'türkçe',
      'spanish', 'español', 'espanol',
      'italian', 'italiano',
      'portuguese', 'portugues', 'português',
      'french', 'francais', 'français',
      'german', 'deutsch'
    ]);

    for (const entry of rows || []) {
      for (const translation of (entry && entry.translations) || []) {
        const gloss = String((translation && translation.gloss) || '').trim();
        if (gloss) return gloss;
        const word = String((translation && translation.word) || '').trim();
        if (!word) continue;
        const normalized = word
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        if (LANGUAGE_LABELS.has(normalized)) continue;
        return word;
      }
    }
    return '';
  }

  function getFirstDefinitionExplanation(defs) {
    for (const def of defs || []) {
      const text = String((def && def.text) || '').trim();
      if (text) return text;
    }
    return '';
  }

  function buildContentFavoriteCandidate(term, dir, ipa, explanation) {
    const word = String(term || '').trim();
    if (!word || !dir || !favoritesApi) return null;
    const id = favoritesApi.makeFavoriteId(word, dir);
    return {
      id,
      word,
      ipa: String(ipa || ''),
      explanation: String(explanation || ''),
      dir,
      langPair: settings.langPair,
      source: 'content',
      url: `${WR_BASE}/${dir}/${encodeURIComponent(word)}`
    };
  }

  function setContentFavoriteStatus(el, text, isError = false) {
    if (!el) return;
    el.style.color = isError ? '#b00020' : '#2e7d32';
    el.textContent = text || '';
  }

  function setContentFavoriteButton(btn, enabled, isSaved) {
    if (!btn) return;
    if (!enabled) {
      btn.disabled = true;
      btn.textContent = '☆';
      btn.title = 'Search first';
      btn.setAttribute('aria-label', 'Add to favorites');
      btn.classList.remove('is-saved');
      return;
    }

    btn.disabled = false;
    btn.textContent = isSaved ? '★' : '☆';
    btn.title = isSaved ? 'Remove from favorites' : 'Add to favorites';
    btn.setAttribute('aria-label', isSaved ? 'Remove from favorites' : 'Add to favorites');
    btn.classList.toggle('is-saved', !!isSaved);
  }

  async function wireContentFavorite(popup, token, candidate) {
    const btn = popup.querySelector('.wr-fav-btn');
    const statusEl = popup.querySelector('.wr-fav-status');
    if (!btn) return;

    if (!candidate || !favoritesApi) {
      setContentFavoriteButton(btn, false, false);
      setContentFavoriteStatus(statusEl, '');
      return;
    }

    let isSaved = false;
    try {
      isSaved = await favoritesApi.isFavoriteId(candidate.id);
    } catch (_) {
      isSaved = false;
    }

    if (!popupCanRender(popup, token)) return;
    setContentFavoriteButton(btn, true, isSaved);

    btn.addEventListener('click', async event => {
      if (!event.isTrusted) return;
      if (!favoritesApi || !candidate) return;
      const wasSaved = btn.classList.contains('is-saved');
      btn.disabled = true;

      if (wasSaved) {
        setContentFavoriteStatus(statusEl, 'Removing...');
        try {
          await favoritesApi.removeFavorite(candidate.id);
          if (!popupCanRender(popup, token)) return;
          setContentFavoriteButton(btn, true, false);
          setContentFavoriteStatus(statusEl, 'Removed');
        } catch (_) {
          if (!popupCanRender(popup, token)) return;
          setContentFavoriteButton(btn, true, true);
          setContentFavoriteStatus(statusEl, 'Remove failed', true);
        }
      } else {
        setContentFavoriteStatus(statusEl, 'Saving...');
        try {
          const result = await favoritesApi.addFavorite(candidate);
          if (!popupCanRender(popup, token)) return;
          setContentFavoriteButton(btn, true, true);
          setContentFavoriteStatus(statusEl, result && result.added ? 'Saved' : '');
        } catch (_) {
          if (!popupCanRender(popup, token)) return;
          setContentFavoriteButton(btn, true, false);
          setContentFavoriteStatus(statusEl, 'Save failed', true);
        }
      }
    });
  }

  // ── Fetch + show ─────────────────────────────────────────────────────────────

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function isTransientFetchError(err) {
    if (!err) return false;
    if (err.name === 'AbortError') return true;
    if (typeof err.status === 'number') return err.status === 429 || err.status >= 500;
    const msg = String(err.message || '').toLowerCase();
    return msg.includes('network')
      || msg.includes('failed to fetch')
      || msg.includes('incomplete wordreference payload');
  }

  function popupCanRender(popup, token) {
    return token === popupRequestToken && popup && popup.isConnected && popup.id === POPUP_ID;
  }

  // The actual network fetch runs in the background service worker: page context
  // can't carry WR's cross-site anti-bot cookie, the extension context can.
  // Background streams, caps the payload, and (re)seeds the cookie on a 418.
  function fetchWROnce(url) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage({ type: 'wr-fetch', url }, res => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else if (!res) {
            reject(new Error('No response from background'));
          } else if (res.error) {
            const e = new Error(res.error);
            if (typeof res.status === 'number') e.status = res.status;
            reject(e);
          } else {
            resolve(res.html);
          }
        });
      } catch (e) { reject(e); }
    });
  }

  // Two tries: the main one, plus one fallback that starts when the main try
  // hasn't answered within FALLBACK_AFTER_MS or fails with a retryable error.
  // First success wins. A 404 (WR has no such word) is final: no fallback.
  async function fetchWRPage(url) {
    const main = fetchWROnce(url);
    const fallback = new Promise((resolve, reject) => {
      let started = false;
      const start = () => {
        if (started) return;
        started = true;
        fetchWROnce(url).then(resolve, reject);
      };
      const timer = setTimeout(start, FALLBACK_AFTER_MS);
      main.then(() => clearTimeout(timer), err => {
        clearTimeout(timer);
        if (isTransientFetchError(err)) start();
        else if (!started) reject(err);
      });
    });

    try {
      return await Promise.any([main, fallback]);
    } catch (err) {
      throw err.errors.find(e => typeof e.status === 'number') || err.errors[0];
    }
  }

  // Clicks inside Chrome's PDF viewer never reach this document, so the
  // click-outside rule below can't close the bubble there. Focus the bubble
  // instead: clicking back into the PDF takes focus away and closes it.
  function closeWhenFocusLeaves(popup) {
    popup.tabIndex = -1;
    popup.addEventListener('focusout', event => {
      if (!popup.contains(event.relatedTarget)) popup.remove();
    });
    popup.focus({ preventScroll: true });
  }

  // Top right, below Chrome's PDF toolbar: there's no selection to anchor to.
  function pdfBubblePosition() {
    return { x: window.scrollX + Math.max(16, window.innerWidth - 420), y: window.scrollY + 64 };
  }

  async function showPopupForSelection(sourceTarget = null, prefetchedTerm = '', fixedPos = null) {
    const term = prefetchedTerm || getSelectionText(sourceTarget);
    if (!term || term.length < 2) return;

    const pos = fixedPos || getSelectionPosition(sourceTarget);
    await ensureSettingsLoaded();

    const token = ++popupRequestToken;
    const popup = createPopup(pos);
    if (isChromePdfViewer) closeWhenFocusLeaves(popup);
    const isMonolingual = settings.langPair === 'en';
    const dir = isMonolingual ? 'definition' : ('en' + settings.langPair);
    const url = `${WR_BASE}/${dir}/${encodeURIComponent(term)}`;

    try {
      const html = await fetchWRPage(url);
      if (!popupCanRender(popup, token)) return;
      const doc = WRParser.parseHTML(html);
      const ipa = extractIPA(doc);
      let favoriteCandidate = null;

      if (isMonolingual) {
        const defs = parseEnDef(doc);
        if (!defs.length) {
          if (!popupCanRender(popup, token)) return;
          popup.innerHTML = `<div class="wr-err">No results for "<strong>${escapeHtml(term)}</strong>".</div>`;
          return;
        }

        const displayDefs = defs.slice(0, MAX_ROWS);
        const hasMore = defs.length > MAX_ROWS;

        if (!popupCanRender(popup, token)) return;
        popup.innerHTML = `
          <div class="wr-hd">
            <span>${escapeHtml(term)}<span class="wr-ipa" id="wr-ipa-inline"></span></span>
            <span class="wr-actions">
              <button type="button" class="wr-fav-btn" aria-label="Add to favorites" title="Add to favorites">☆</button>
              <a href="${url}" target="_blank" rel="noopener">Open WR ↗</a>
            </span>
          </div>
          <div class="wr-fav-status" aria-live="polite"></div>
          ${displayDefs.map((d, i) => `
            <div class="wr-def-row">
              <span class="wr-def-index">${i + 1}.</span>
              ${escapeHtml(d.text)}
              ${d.example ? `<span class="wr-pos wr-def-example">${escapeHtml(d.example)}</span>` : ''}
            </div>`).join('')}
          ${hasMore ? `<a class="wr-more" href="${url}" target="_blank" rel="noopener">See all ${defs.length} definitions on WordReference.com…</a>` : ''}
        `;
        favoriteCandidate = buildContentFavoriteCandidate(term, dir, ipa, getFirstDefinitionExplanation(defs));
      } else {
        const rows = parseWR(doc);

        if (!rows.length) {
          if (!popupCanRender(popup, token)) return;
          popup.innerHTML = `<div class="wr-err">No results for "<strong>${escapeHtml(term)}</strong>".</div>`;
          return;
        }

        const displayRows = rows.slice(0, MAX_ROWS);
        const hasMore = rows.length > MAX_ROWS;
        const toTag = LANG_TAGS[settings.langPair] || settings.langPair;
        // Consecutive rows with the same source word show it once
        const isCont = (e, i) => i > 0
          && e.fromWord === displayRows[i - 1].fromWord && e.fromPos === displayRows[i - 1].fromPos;

        // Render translations immediately, leave IPA placeholder empty
        if (!popupCanRender(popup, token)) return;
        popup.innerHTML = `
          <div class="wr-hd">
            <span>${escapeHtml(term)}<span class="wr-ipa" id="wr-ipa-inline"></span></span>
            <span class="wr-actions">
              <button type="button" class="wr-fav-btn" aria-label="Add to favorites" title="Add to favorites">☆</button>
              <a href="${url}" target="_blank" rel="noopener">Open WR ↗</a>
            </span>
          </div>
          <div class="wr-fav-status" aria-live="polite"></div>
          ${displayRows.map((e, i) => `
            <div class="wr-row${isCont(e, i) ? ' wr-cont' : ''}">
              <div class="wr-from">${isCont(e, i) ? '' : `
                ${escapeHtml(e.fromWord)}
                ${e.fromPos ? `<span class="wr-pos"> (${escapeHtml(e.fromPos)})</span>` : ''}
              `}</div>
              <div lang="${escapeHtml(toTag)}">
                ${e.translations.slice(0, 2).map(t =>
          `<bdi>${escapeHtml(t.word)}</bdi>${t.pos ? ` <span class="wr-pos">(${escapeHtml(t.pos)})</span>` : ''}`
        ).join(', ')}
              </div>
            </div>`).join('')}
          ${hasMore ? `<a class="wr-more" href="${url}" target="_blank" rel="noopener">See all ${rows.length} results on WordReference.com…</a>` : ''}
        `;
        favoriteCandidate = buildContentFavoriteCandidate(term, dir, ipa, getFirstBilingualExplanation(rows));
      }

      wireContentFavorite(popup, token, favoriteCandidate);

      // Extract IPA after browser has painted
      queueMicrotask(() => {
        if (!popupCanRender(popup, token)) return;
        const ipaEl = document.getElementById('wr-ipa-inline');
        if (ipa && ipaEl) ipaEl.textContent = ipa;
      });
    } catch (err) {
      if (!popupCanRender(popup, token)) return;
      // WR answers 404 for a word it doesn't have
      popup.innerHTML = err && err.status === 404
        ? `<div class="wr-err">No results for "<strong>${escapeHtml(term)}</strong>".</div>`
        : `<div class="wr-err">Failed to fetch results.</div>`;
    }
  }

  // ── Event wiring ─────────────────────────────────────────────────────────────

  function matchesModifier(event) {
    switch (settings.modifier) {
      case 'none': return !event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey;
      case 'ctrl': return event.ctrlKey;
      case 'shift': return event.shiftKey;
      case 'meta': return event.metaKey;
      case 'alt':
      default: return event.altKey;
    }
  }

  function matchesShortcutModifier(event) {
    switch (settings.shortcutModifier) {
      case 'none': return !event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey;
      case 'ctrl': return event.ctrlKey;
      case 'shift': return event.shiftKey;
      case 'meta': return event.metaKey;
      case 'alt':
      default: return event.altKey;
    }
  }

  document.addEventListener('dblclick', event => {
    if (!event.isTrusted) return;
    if (!matchesModifier(event)) return;
    const sourceTarget = event.target;
    const immediateTerm = getSelectionText(sourceTarget);
    if (immediateTerm && immediateTerm.length >= 2) {
      showPopupForSelection(sourceTarget, immediateTerm);
      return;
    }
    // Fallback for pages where selection finalizes after dblclick dispatch.
    setTimeout(() => showPopupForSelection(sourceTarget), 0);
  });

  document.addEventListener('keydown', event => {
    if (!event.isTrusted) return;
    if (!event.key) return;  // guard against synthetic/IME events with no key
    if (event.key === 'Escape') {
      removePopup();
      return;
    }
    // In-page translation shortcuts (customizable)
    const sKey = (settings.shortcutKey || 'q').toLowerCase();
    const sKey2 = (settings.shortcutKey2 || 'x').toLowerCase();
    const pKey = (settings.popupShortcutKey || 'z').toLowerCase();
    const pressed = typeof event.key === 'string' ? event.key.toLowerCase() : '';

    if (!pressed) return;

    if (matchesShortcutModifier(event) && pressed === pKey) {
      event.preventDefault();
      chrome.runtime.sendMessage({ type: 'WR_OPEN_POPUP' });
      return;
    }
    if (matchesShortcutModifier(event) && (pressed === sKey || pressed === sKey2)) {
      const term = getSelectionText(event.target);
      if (term && term.length >= 2) {
        event.preventDefault();
        showPopupForSelection(event.target, term);
      }
    }
  });

  document.addEventListener('click', event => {
    const popup = document.getElementById(POPUP_ID);
    if (popup && !popup.contains(event.target)) removePopup();
  });

  // WR_SHOW_POPUP: Alt+X / Alt+Q (background.js, lookupSelectionInTab).
  // WR_LOOKUP_TERM: the right-click menu (background.js, lookupTermFromMenu);
  // only PDFs show the bubble, other pages leave it to open a new tab.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || (msg.type !== 'WR_SHOW_POPUP' && msg.type !== 'WR_LOOKUP_TERM')) return;

    if (msg.type === 'WR_SHOW_POPUP') {
      const term = getSelectionText(null);
      const shown = term.length >= 2;
      if (shown) showPopupForSelection(null, term);
      sendResponse({ shown, pdf: isChromePdfViewer });
      return;
    }

    const term = String(msg.term || '').trim();
    const shown = term.length >= 2 && (isChromePdfViewer || isExtensionPage);
    if (shown) showPopupForSelection(null, term, isChromePdfViewer ? pdfBubblePosition() : null);
    sendResponse({ shown });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    if (changes.modifier) settings.modifier = changes.modifier.newValue;
    if (changes.ipaDialect) settings.ipaDialect = changes.ipaDialect.newValue;
    if (changes.langPair) settings.langPair = changes.langPair.newValue;
    if (changes.shortcutModifier) settings.shortcutModifier = changes.shortcutModifier.newValue;
    if (changes.shortcutKey) settings.shortcutKey = changes.shortcutKey.newValue;
    if (changes.shortcutKey2) settings.shortcutKey2 = changes.shortcutKey2.newValue;
    if (changes.popupShortcutKey) settings.popupShortcutKey = changes.popupShortcutKey.newValue;
  });

  loadSettings();
})();
