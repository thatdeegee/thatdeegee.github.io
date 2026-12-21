(() => {
  'use strict';

  const github = window.SiteGitHub;
  const listPage = document.querySelector('.tier-page');
  const listId = listPage.dataset.list;
  const item = listPage.dataset.item;
  const items = listPage.dataset.items;
  const itemPhrase = listPage.dataset.itemPhrase;
  const dataPath = 'data/tier-lists/' + listId + '.json';
  const byId = (id) => document.getElementById(id);
  const rows = [...document.querySelectorAll('.rank-row')];
  const tiers = rows.map((row) => row.dataset.tier);
  const addButton = byId('add-game');
  const orderButton = byId('edit-order');
  const orderHint = byId('order-hint');
  const lockButton = byId('lock-list');
  const unlockCard = byId('unlock-card');
  const unlockForm = byId('unlock-form');
  const accessKey = byId('access-key');
  const unlockButton = byId('unlock-button');
  const savedKeyButton = byId('saved-key-button');
  const cancelUnlockButton = byId('cancel-unlock');
  const rememberKey = byId('remember-key');
  const unlockStatus = byId('unlock-status');
  const gameEditor = byId('game-editor');
  const gameForm = byId('game-form');
  const gameName = byId('game-name');
  const gameTier = byId('game-tier');
  const gameNotes = byId('game-notes');
  const unfinished = byId('game-unfinished');
  const editorTitle = byId('game-editor-title');
  const saveButton = byId('save-game');
  const gameStatus = byId('game-status');
  const boardStatus = byId('board-status');
  const coverPreview = byId('cover-preview');
  const coverStatus = byId('cover-status');
  const coverResults = byId('cover-results');
  const coverUrlInput = byId('cover-url');
  const noteTooltip = byId('game-note-tooltip');
  const noteText = byId('game-note-text');
  let games = [];
  let revision = null;
  let unlocked = false;
  let saving = false;
  let editingId = null;
  let draftId = null;
  let dirty = false;
  let selectedCover = null;
  let searchTimer = null;
  let searchController = null;
  let searchVersion = 0;
  let searchPending = false;
  let activeNoteCard = null;
  let noteHideTimer = null;
  let addAfterUnlock = true;
  let drag = null;
  let suppressClick = null;

  if (github.passwordManagerAvailable) {
    byId('remember-option').hidden = false;
    savedKeyButton.hidden = false;
  }

  function status(element, message, error = false) {
    element.textContent = message;
    element.classList.toggle('error', error);
  }

  function readGames(data) {
    if (!Array.isArray(data.entries) || data.entries.some((game) =>
      typeof game.id !== 'string' || typeof game.name !== 'string' || !tiers.includes(game.tier))) {
      throw new Error('The saved tier list could not be read. Your entries have not been changed.');
    }
    return data.entries;
  }

  function imageUrl(value) {
    if (typeof value !== 'string') return '';
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch {
      return '';
    }
  }

  function coverFrame(game) {
    const frame = document.createElement('span');
    frame.className = 'game-cover';
    const primary = imageUrl(game?.coverUrl);
    const fallback = imageUrl(game?.coverFallback);
    const placeholder = document.createElement('span');
    placeholder.className = 'cover-placeholder';
    placeholder.textContent = 'No cover';
    if (!primary && !fallback) {
      frame.append(placeholder);
      return frame;
    }
    const image = document.createElement('img');
    image.alt = '';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.decoding = 'async';
    image.addEventListener('error', () => {
      if (fallback && image.src !== fallback) {
        image.classList.add('cover-fallback');
        image.src = fallback;
      } else {
        frame.replaceChildren(placeholder);
      }
    });
    if (!primary || primary === fallback) image.classList.add('cover-fallback');
    image.src = primary || fallback;
    frame.append(image);
    return frame;
  }

  function setLookupPending(value) {
    searchPending = value;
    saveButton.disabled = saving || value;
  }

  function cancelLookup() {
    searchVersion++;
    window.clearTimeout(searchTimer);
    searchTimer = null;
    searchController?.abort();
    searchController = null;
    setLookupPending(false);
  }

  function showCover(cover) {
    selectedCover = cover;
    coverPreview.replaceChildren(coverFrame(cover));
  }

  function resetCover(game = null) {
    cancelLookup();
    coverResults.replaceChildren();
    coverUrlInput.value = '';
    const cover = imageUrl(game?.coverUrl) || imageUrl(game?.coverFallback)
      ? { coverUrl: imageUrl(game.coverUrl), coverFallback: imageUrl(game.coverFallback) }
      : null;
    showCover(cover);
    status(coverStatus, cover ? 'Cover selected. Change the title or use an image link to replace it.' : 'Enter a title to find its cover.');
  }

  function chooseMatch(match, updateName = true) {
    if (updateName) gameName.value = listId === 'movies' && match.year ? match.name + ' (' + match.year + ')' : match.name;
    showCover({ coverUrl: match.coverUrl, coverFallback: match.coverFallback });
    dirty = true;
    for (const button of coverResults.querySelectorAll('.cover-result')) {
      button.setAttribute('aria-pressed', String(button.dataset.matchId === match.id));
    }
    status(coverStatus, match.coverUrl || match.coverFallback ? 'Cover selected for ' + match.name + '.' : 'This title has no cover image. You can use an image link.');
  }

  function renderMatches(matches) {
    coverResults.replaceChildren();
    for (const match of matches) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cover-result secondary';
      button.dataset.matchId = match.id;
      button.setAttribute('aria-pressed', 'false');
      const label = document.createElement('span');
      label.textContent = match.name;
      button.append(coverFrame(match), label);
      if (match.detail) {
        const detail = document.createElement('small');
        detail.textContent = match.detail;
        button.append(detail);
      }
      button.addEventListener('click', () => chooseMatch(match));
      coverResults.append(button);
    }
  }

  async function searchJson(url, signal, headers = {}) {
    const response = await fetch(url, { signal, headers, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('Cover search is temporarily unavailable.');
    return response.json();
  }

  async function searchCatalog(query, signal) {
    if (listId === 'games') {
      const parameters = new URLSearchParams({ title: query, limit: '6' });
      const results = await searchJson('https://www.cheapshark.com/api/1.0/games?' + parameters, signal);
      return results.filter((game) => typeof game.external === 'string').map((game) => {
        const thumb = imageUrl(game.thumb);
        const steamId = String(game.steamAppID || '');
        return {
          id: String(game.gameID),
          name: game.external,
          coverUrl: /^\d+$/.test(steamId)
            ? 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/' + steamId + '/library_600x900.jpg'
            : thumb,
          coverFallback: thumb,
        };
      });
    }
    if (listId === 'movies') {
      const result = await searchJson('https://v3-cinemeta.strem.io/catalog/movie/top/search=' + encodeURIComponent(query) + '.json', signal);
      return (result.metas || []).slice(0, 6).map((movie) => ({
        id: movie.id,
        name: movie.name,
        year: movie.releaseInfo,
        detail: movie.releaseInfo,
        coverUrl: imageUrl(movie.poster),
      }));
    }
    if (listId === 'tv-series' || listId === 'kdramas') {
      const result = await searchJson('https://api.tvmaze.com/search/shows?' + new URLSearchParams({ q: query }), signal);
      const shows = result.map((entry) => entry.show);
      const korean = shows.filter((show) => show.language === 'Korean' || show.network?.country?.code === 'KR' || show.webChannel?.country?.code === 'KR');
      const matches = listId === 'kdramas' && korean.length ? korean : shows;
      return matches.slice(0, 6).map((show) => ({
        id: String(show.id),
        name: show.name,
        detail: [show.premiered?.slice(0, 4), show.language].filter(Boolean).join(' · '),
        coverUrl: imageUrl(show.image?.medium || show.image?.original),
        coverFallback: imageUrl(show.image?.original),
      }));
    }
    const parameters = new URLSearchParams({ 'filter[text]': query, 'page[limit]': '6' });
    const result = await searchJson('https://kitsu.io/api/edge/anime?' + parameters, signal, { Accept: 'application/vnd.api+json' });
    return (result.data || []).map((record) => {
      const anime = record.attributes;
      const name = anime.titles?.en || anime.canonicalTitle;
      return {
        id: record.id,
        name,
        aliases: [anime.canonicalTitle, ...Object.values(anime.titles || {}), ...(anime.abbreviatedTitles || [])],
        detail: [anime.startDate?.slice(0, 4), name !== anime.canonicalTitle ? anime.canonicalTitle : ''].filter(Boolean).join(' · '),
        coverUrl: imageUrl(anime.posterImage?.medium || anime.posterImage?.large),
        coverFallback: imageUrl(anime.posterImage?.large || anime.posterImage?.original),
      };
    });
  }

  async function findCovers(query, version) {
    const controller = new AbortController();
    searchController = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    try {
      const matches = (await searchCatalog(query, controller.signal)).filter((match) => typeof match.name === 'string');
      if (version !== searchVersion) return;
      renderMatches(matches);
      const exact = matches.filter((match) => [match.name, ...(match.aliases || [])].some((name) => typeof name === 'string' && name.toLowerCase() === query.toLowerCase()));
      if (exact.length === 1) chooseMatch(exact[0], false);
      else status(coverStatus, matches.length ? 'Choose the match for your title.' : 'No matches found. You can use an image link or add the title without a cover.');
    } catch {
      if (version === searchVersion) status(coverStatus, 'Cover search is unavailable. You can use an image link or add the title without a cover.');
    } finally {
      window.clearTimeout(timeout);
      if (version === searchVersion) {
        searchController = null;
        setLookupPending(false);
      }
    }
  }

  function scheduleLookup() {
    cancelLookup();
    showCover(null);
    coverResults.replaceChildren();
    coverUrlInput.value = '';
    const query = gameName.value.trim();
    if (query.length < 3) {
      status(coverStatus, 'Enter at least three characters to find a cover.');
      return;
    }
    status(coverStatus, 'Looking for covers…');
    setLookupPending(true);
    const version = searchVersion;
    searchTimer = window.setTimeout(() => findCovers(query, version), 650);
  }

  function hideNote() {
    window.clearTimeout(noteHideTimer);
    activeNoteCard?.removeAttribute('aria-describedby');
    activeNoteCard = null;
    noteTooltip.hidden = true;
  }

  function positionNote() {
    if (!activeNoteCard || noteTooltip.hidden) return;
    const bounds = activeNoteCard.getBoundingClientRect();
    if (bounds.bottom < 0 || bounds.top > window.innerHeight) {
      hideNote();
      return;
    }
    const width = noteTooltip.offsetWidth;
    const height = noteTooltip.offsetHeight;
    const horizontal = bounds.left + (bounds.width - width) / 2;
    const left = Math.max(10, Math.min(horizontal, window.innerWidth - width - 10));
    const above = bounds.top - height - 8;
    const top = above >= 10 ? above : Math.max(10, Math.min(bounds.bottom + 8, window.innerHeight - height - 10));
    noteTooltip.style.left = left + 'px';
    noteTooltip.style.top = top + 'px';
  }

  function showNote(card, game) {
    if (drag?.active) return;
    hideNote();
    activeNoteCard = card;
    noteText.textContent = game.notes;
    noteTooltip.hidden = false;
    card.setAttribute('aria-describedby', 'game-note-tooltip');
    positionNote();
  }

  function deferHideNote(card) {
    window.clearTimeout(noteHideTimer);
    noteHideTimer = window.setTimeout(() => {
      if (activeNoteCard === card && !noteTooltip.matches(':hover') && document.activeElement !== card) hideNote();
    }, 160);
  }

  function attachNote(card, game) {
    if (typeof game.notes !== 'string' || !game.notes.trim()) return;
    const indicator = document.createElement('span');
    indicator.className = 'game-note-indicator';
    indicator.textContent = '✎';
    indicator.setAttribute('aria-hidden', 'true');
    card.append(indicator);
    if (!unlocked) card.tabIndex = 0;
    card.addEventListener('pointerenter', () => showNote(card, game));
    card.addEventListener('pointerleave', () => deferHideNote(card));
    card.addEventListener('focus', () => showNote(card, game));
    card.addEventListener('blur', () => deferHideNote(card));
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hideNote();
    });
  }

  noteTooltip.addEventListener('pointerenter', () => window.clearTimeout(noteHideTimer));
  noteTooltip.addEventListener('pointerleave', () => {
    if (activeNoteCard) deferHideNote(activeNoteCard);
  });
  window.addEventListener('scroll', positionNote, { passive: true });
  window.addEventListener('resize', positionNote);

  // Keep the existing JSON order as the persistent order within each tier.
  async function saveOrder(game, target, card, keyboard = false) {
    if (!unlocked || saving || game.id === target.id || game.tier !== target.tier) return;
    const tierEntries = games.filter((entry) => entry.tier === game.tier);
    const from = tierEntries.findIndex((entry) => entry.id === game.id);
    const to = tierEntries.findIndex((entry) => entry.id === target.id);
    if (from < 0 || to < 0) return;
    tierEntries.splice(from, 1);
    tierEntries.splice(to, 0, game);
    let index = 0;
    const nextGames = games.map((entry) => entry.tier === game.tier ? tierEntries[index++] : entry);
    setSaving(true);
    status(boardStatus, 'Saving order…');
    try {
      await persistList(nextGames, 'Reorder ' + items + ' in ' + game.tier + ' tier');
      renderBoard();
      status(boardStatus, 'Order saved.');
    } catch (error) {
      if (error.code === 409 || error.code === 422) {
        try {
          await loadEditableList();
          renderBoard();
          status(boardStatus, 'The list changed elsewhere. Please try rearranging again.', true);
        } catch { status(boardStatus, error.message, true); }
      } else {
        status(boardStatus, error.message, true);
      }
    } finally {
      setSaving(false);
      if (keyboard) {
        const replacement = [...document.querySelectorAll('.game-card')].find((element) => element.dataset.entryId === game.id);
        (replacement || card).focus();
      }
    }
  }

  function clearDropTarget() {
    drag?.target?.classList.remove('drop-before', 'drop-after');
    if (drag) drag.target = null;
  }

  function pointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 8) return;
    if (!drag.active) {
      drag.active = true;
      suppressClick = drag.card;
      hideNote();
      drag.card.classList.add('is-dragging');
    }
    event.preventDefault();
    clearDropTarget();
    const bounds = drag.container.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) return;
    const cards = [...drag.container.querySelectorAll('.game-card')];
    const distance = (card) => {
      const box = card.getBoundingClientRect();
      return Math.hypot(event.clientX - (box.left + box.width / 2), event.clientY - (box.top + box.height / 2));
    };
    const target = cards.reduce((closest, card) => distance(card) < distance(closest) ? card : closest, drag.card);
    if (target === drag.card) return;
    drag.target = target;
    target.classList.add(cards.indexOf(target) < cards.indexOf(drag.card) ? 'drop-before' : 'drop-after');
  }

  function endDrag(event, cancelled = false) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (drag.active && !cancelled) pointerMove(event);
    const { card, target, game, active } = drag;
    clearDropTarget();
    drag = null;
    card.classList.remove('is-dragging');
    if (card.hasPointerCapture(event.pointerId)) card.releasePointerCapture(event.pointerId);
    if (active && !cancelled && target) {
      const targetGame = games.find((entry) => entry.id === target.dataset.entryId);
      if (targetGame) void saveOrder(game, targetGame, card);
    }
  }

  function attachReorder(card, game, container) {
    card.classList.add('can-reorder');
    card.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !event.isPrimary || saving || drag) return;
      suppressClick = null;
      drag = { card, game, container, pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false, target: null };
      card.setPointerCapture(event.pointerId);
    });
    card.addEventListener('pointermove', pointerMove);
    card.addEventListener('pointerup', (event) => endDrag(event));
    card.addEventListener('pointercancel', (event) => endDrag(event, true));
    card.addEventListener('lostpointercapture', (event) => endDrag(event, true));
    card.addEventListener('dragstart', (event) => event.preventDefault());
    card.addEventListener('keydown', (event) => {
      if (!event.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || saving) return;
      event.preventDefault();
      const tierEntries = games.filter((entry) => entry.tier === game.tier);
      const step = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1;
      const target = tierEntries[tierEntries.findIndex((entry) => entry.id === game.id) + step];
      if (target) void saveOrder(game, target, card, true);
    });
  }

  async function persistList(nextGames, message) {
    const result = await github.request(github.contentPath(dataPath), {
      method: 'PUT',
      body: { message, content: github.encode(JSON.stringify({ entries: nextGames }, null, 2) + '\n'), branch: github.branch, sha: revision },
    });
    games = nextGames;
    revision = result.content.sha;
  }

  function renderBoard() {
    hideNote();
    orderHint.hidden = !unlocked;
    orderButton.hidden = unlocked;
    for (const row of rows) {
      const container = row.querySelector('.rank-games');
      container.replaceChildren();
      const tierEntries = games.filter((entry) => entry.tier === row.dataset.tier);
      for (const game of tierEntries) {
        const card = document.createElement(unlocked ? 'button' : 'span');
        card.className = 'game-card';
        const label = document.createElement('span');
        label.className = 'game-card-name';
        label.textContent = game.name;
        card.append(coverFrame(game), label);
        if (listId === 'games' && game.unfinished === true) {
          card.classList.add('game-unfinished');
          const badge = document.createElement('span');
          badge.className = 'unfinished-badge';
          badge.textContent = 'Unfinished';
          card.append(badge);
        }
        attachNote(card, game);
        if (unlocked) {
          card.type = 'button';
          card.dataset.entryId = game.id;
          if (tierEntries.length > 1) attachReorder(card, game, container);
          card.setAttribute('aria-label', 'Edit ' + game.name + (listId === 'games' && game.unfinished === true ? ', unfinished' : ''));
          card.addEventListener('click', () => {
            if (suppressClick === card) { suppressClick = null; return; }
            openEditor(game);
          });
        }
        container.append(card);
      }
    }
    status(boardStatus, games.length ? games.length + ' ' + (games.length === 1 ? item : items) + ' ranked' : 'No ' + items + ' ranked yet.');
  }

  async function loadPublicList() {
    try {
      const response = await fetch('/' + dataPath, { cache: 'no-store' });
      if (!response.ok) throw new Error('The tier list could not be loaded. Please refresh the page.');
      const entries = readGames(await response.json());
      if (!unlocked) {
        games = entries;
        renderBoard();
      }
    } catch (error) {
      if (!unlocked) status(boardStatus, error.message, true);
    }
  }

  async function loadEditableList() {
    const file = await github.request(github.contentPath(dataPath) + '?ref=' + github.branch);
    const entries = readGames(JSON.parse(github.decode(file.content)));
    games = entries;
    revision = file.sha;
  }

  function discardAllowed() {
    return !dirty || window.confirm('Discard unsaved changes to this entry?');
  }

  function openEditor(game = null) {
    if (!unlocked || saving || !discardAllowed()) return;
    hideNote();
    editingId = game?.id || null;
    draftId = editingId || crypto.randomUUID();
    gameName.value = game?.name || '';
    gameTier.value = game?.tier || '';
    gameNotes.value = typeof game?.notes === 'string' ? game.notes : '';
    if (unfinished) unfinished.checked = game?.unfinished === true;
    editorTitle.textContent = game ? 'Edit ' + item : 'Add ' + itemPhrase;
    saveButton.textContent = game ? 'Save changes' : 'Add ' + item;
    gameEditor.hidden = false;
    dirty = false;
    resetCover(game);
    if (game && !selectedCover) scheduleLookup();
    status(gameStatus, '');
    gameName.focus();
  }

  function closeEditor() {
    gameEditor.hidden = true;
    editingId = null;
    draftId = null;
    gameName.value = '';
    gameTier.value = '';
    gameNotes.value = '';
    if (unfinished) unfinished.checked = false;
    resetCover();
    dirty = false;
    status(gameStatus, '');
  }

  function setSaving(value) {
    saving = value;
    saveButton.disabled = value || searchPending;
    gameName.disabled = value;
    gameTier.disabled = value;
    gameNotes.disabled = value;
    if (unfinished) unfinished.disabled = value;
    addButton.disabled = value;
    orderButton.disabled = value;
    lockButton.disabled = value;
    byId('cancel-edit').disabled = value;
    byId('use-cover-url').disabled = value;
    coverUrlInput.disabled = value;
    for (const button of coverResults.querySelectorAll('button')) button.disabled = value;
  }

  async function unlock(suppliedKey, remember = false) {
    if (unlockCard.hidden || unlockButton.disabled) return;
    unlockButton.disabled = true;
    savedKeyButton.disabled = true;
    cancelUnlockButton.disabled = true;
    addButton.disabled = true;
    orderButton.disabled = true;
    status(unlockStatus, 'Unlocking…');
    try {
      await github.unlock(suppliedKey);
      await loadEditableList();
      let saveMessage = '';
      if (remember && github.passwordManagerAvailable) {
        try { await github.remember(suppliedKey); }
        catch { saveMessage = 'Chrome could not remember the key. Editing is unlocked for this session.'; }
      }
      unlocked = true;
      accessKey.value = '';
      unlockCard.hidden = true;
      lockButton.hidden = false;
      renderBoard();
      if (addAfterUnlock) openEditor();
      if (saveMessage) status(gameStatus, saveMessage);
    } catch (error) {
      github.clear();
      status(unlockStatus, error.message, true);
    } finally {
      unlockButton.disabled = false;
      savedKeyButton.disabled = false;
      cancelUnlockButton.disabled = false;
      addButton.disabled = false;
      orderButton.disabled = false;
    }
  }

  async function useSavedKey() {
    if (!github.passwordManagerAvailable || unlockCard.hidden || unlockButton.disabled) return;
    try {
      const savedKey = await github.savedKey('required');
      if (unlockCard.hidden || unlockButton.disabled) return;
      if (savedKey) {
        await unlock(savedKey);
      } else {
        status(unlockStatus, 'No saved key was found. Enter your journal access key.');
      }
    } catch {
      status(unlockStatus, 'Chrome could not retrieve your key. Enter it below.');
    }
  }

  function startUnlock(addEntry) {
    addAfterUnlock = addEntry;
    if (unlocked) {
      if (addEntry) openEditor();
      return;
    }
    unlockCard.hidden = false;
    status(unlockStatus, '');
    const stored = github.sessionKey();
    if (stored) void unlock(stored);
  }
  addButton.addEventListener('click', () => startUnlock(true));
  orderButton.addEventListener('click', () => startUnlock(false));

  unlockForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void unlock(accessKey.value.trim(), rememberKey.checked);
  });
  savedKeyButton.addEventListener('click', () => { void useSavedKey(); });
  cancelUnlockButton.addEventListener('click', () => {
    unlockCard.hidden = true;
    accessKey.value = '';
    status(unlockStatus, '');
  });
  byId('cancel-edit').addEventListener('click', () => {
    if (discardAllowed()) closeEditor();
  });
  gameName.addEventListener('input', () => {
    dirty = true;
    scheduleLookup();
  });
  gameTier.addEventListener('change', () => { dirty = true; });
  gameNotes.addEventListener('input', () => { dirty = true; });
  unfinished?.addEventListener('change', () => { dirty = true; });
  byId('use-cover-url').addEventListener('click', () => {
    const url = imageUrl(coverUrlInput.value.trim());
    if (!url) {
      status(coverStatus, 'Enter a valid HTTPS image link.', true);
      return;
    }
    cancelLookup();
    coverResults.replaceChildren();
    showCover({ coverUrl: url });
    dirty = true;
    status(coverStatus, 'Custom cover selected.');
    coverUrlInput.value = '';
  });

  gameForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!unlocked || saving || searchPending) return;
    const name = gameName.value.trim();
    const tier = gameTier.value;
    if (!name || !tiers.includes(tier)) {
      status(gameStatus, 'Enter a title and choose a tier.', true);
      return;
    }
    if (games.some((game) => game.id !== draftId && game.name.toLowerCase() === name.toLowerCase())) {
      status(gameStatus, 'This title is already on your list. Click it on the board to change its tier.', true);
      return;
    }
    setSaving(true);
    status(gameStatus, 'Saving…');
    const entry = {
      id: draftId, name, tier,
      ...(gameNotes.value.trim() ? { notes: gameNotes.value.trim() } : {}),
      ...(unfinished?.checked ? { unfinished: true } : {}),
      ...(selectedCover?.coverUrl ? { coverUrl: selectedCover.coverUrl } : {}),
      ...(selectedCover?.coverFallback ? { coverFallback: selectedCover.coverFallback } : {}),
    };
    try {
      const nextGames = games.some((game) => game.id === draftId)
        ? games.map((game) => game.id === draftId ? entry : game)
        : [...games, entry];
      await persistList(nextGames, editingId ? 'Update ' + item + ' in tier list' : 'Add ' + item + ' to tier list');
      renderBoard();
      const wasEditing = Boolean(editingId);
      dirty = false;
      editingId = null;
      draftId = crypto.randomUUID();
      gameName.value = '';
      gameTier.value = '';
      gameNotes.value = '';
      if (unfinished) unfinished.checked = false;
      resetCover();
      editorTitle.textContent = 'Add ' + itemPhrase;
      saveButton.textContent = 'Add ' + item;
      status(gameStatus, wasEditing ? 'Entry updated.' : name + ' added to ' + tier + ' tier.');
    } catch (error) {
      if (error.code === 409 || error.code === 422) {
        try {
          await loadEditableList();
          renderBoard();
          status(gameStatus, 'The list was changed elsewhere. Review your entry and save again.', true);
        } catch {
          status(gameStatus, error.message, true);
        }
      } else {
        status(gameStatus, error.message, true);
      }
    } finally {
      setSaving(false);
      gameName.focus();
    }
  });

  lockButton.addEventListener('click', () => {
    if (!discardAllowed()) return;
    github.forgetSession();
    github.preventSilentAccess();
    unlocked = false;
    revision = null;
    lockButton.hidden = true;
    closeEditor();
    renderBoard();
  });

  window.addEventListener('beforeunload', (event) => {
    if (dirty || saving) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  window.addEventListener('pagehide', () => {
    github.clear();
    accessKey.value = '';
    unlocked = false;
    revision = null;
    unlockCard.hidden = true;
    lockButton.hidden = true;
    closeEditor();
    renderBoard();
  });

  void loadPublicList();
})();
