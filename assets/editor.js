(() => {
  'use strict';

  const repository = 'thatdeegee/thatdeegee.github.io';
  const apiRoot = 'https://api.github.com';
  const branch = 'main';
  const byId = (id) => document.getElementById(id);
  const unlockForm = byId('unlock-form');
  const accessKey = byId('access-key');
  const unlockButton = byId('unlock-button');
  const rememberOption = byId('remember-option');
  const rememberKey = byId('remember-key');
  const savedKeyButton = byId('saved-key-button');
  const unlockStatus = byId('unlock-status');
  const unlockCard = byId('unlock-card');
  const writingCard = byId('writing-card');
  const entryForm = byId('entry-form');
  const entries = byId('entries');
  const title = byId('entry-title');
  const body = byId('entry-body');
  const publishButton = byId('publish-button');
  const entryStatus = byId('entry-status');
  const lockButton = byId('lock-button');
  const editorDate = byId('editor-date');
  let key = '';
  let current = null;
  let dirty = false;
  let busy = false;
  const passwordManagerAvailable = typeof window.PasswordCredential === 'function' &&
    typeof navigator.credentials?.store === 'function' &&
    typeof navigator.credentials?.get === 'function';

  if (passwordManagerAvailable) {
    rememberOption.hidden = false;
    savedKeyButton.hidden = false;
  }

  function status(element, message, error = false) {
    element.textContent = message;
    element.classList.toggle('error', error);
  }

  async function request(path, options = {}) {
    const response = await fetch(apiRoot + path, {
      method: options.method || 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + key,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
      redirect: 'error',
    });
    if (!response.ok) {
      let message = 'GitHub could not complete the request. Please try again.';
      if (response.status === 401) message = 'Your access key is invalid or expired. Unlock the journal again with a valid key.';
      if (response.status === 403 || response.status === 404) message = 'GitHub denied access or could not find the entry. Check that your key has Contents: Read and write for this repository.';
      if (response.status === 409 || response.status === 422) message = 'GitHub could not save this version. The entry may have changed elsewhere. Your writing is still here; copy it before reloading the entry.';
      const error = new Error(message);
      error.code = response.status;
      throw error;
    }
    return response.json();
  }

  function contentPath(path) {
    return '/repos/' + repository + '/contents/' + path.split('/').map(encodeURIComponent).join('/');
  }

  function encode(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }

  function decode(value) {
    return new TextDecoder().decode(Uint8Array.from(atob(value), (character) => character.charCodeAt(0)));
  }

  function today() {
    const date = new Date();
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  }

  function entryName(filename) {
    return filename.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.(md|markdown)$/i, '').replace(/-/g, ' ');
  }

  function dateLabel(date) {
    return new Date(date + 'T12:00:00').toLocaleDateString(undefined, {
      year: 'numeric', month: 'long', day: 'numeric',
    });
  }

  function parsePost(source, filename) {
    const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const match = normalized.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
    const header = match ? match[1] : '';
    const titleLine = header.match(/^title:[ \t]*(.*)$/m);
    let postTitle = titleLine ? titleLine[1].trim() : entryName(filename);
    if (postTitle.startsWith('"')) {
      try { postTitle = JSON.parse(postTitle); } catch { throw new Error('This entry has a title format that the editor cannot safely edit.'); }
    } else if (postTitle.startsWith("'") && postTitle.endsWith("'")) {
      postTitle = postTitle.slice(1, -1).replace(/''/g, "'");
    } else if (titleLine && /^[>|]/.test(postTitle)) {
      throw new Error('This entry has a multiline title. Please change it to a single line before editing.');
    }
    return {
      title: postTitle,
      header,
      body: (match ? normalized.slice(match[0].length) : normalized).trim(),
    };
  }

  function makePost(postTitle, writing) {
    const titleLine = 'title: ' + JSON.stringify(postTitle);
    let header = current ? current.header : 'date: ' + new Date().toISOString();
    if (/^title:[ \t]*.*$/m.test(header)) {
      header = header.replace(/^title:[ \t]*.*$/m, () => titleLine);
    } else {
      header = titleLine + (header ? '\n' + header : '');
    }
    return '---\n' + header + '\n---\n\n' + writing + '\n';
  }

  async function refreshEntries() {
    let files;
    try {
      files = await request(contentPath('_posts') + '?ref=' + branch);
    } catch (error) {
      if (error.code !== 404) throw error;
      files = [];
    }
    const posts = files.filter((file) => file.type === 'file' && /^\d{4}-\d{2}-\d{2}-.+\.(md|markdown)$/i.test(file.name));
    posts.sort((first, second) => second.name.localeCompare(first.name));
    entries.replaceChildren(new Option('New entry', ''));
    for (const file of posts) {
      entries.add(new Option(file.name.slice(0, 10) + ' · ' + entryName(file.name), file.path));
    }
    entries.value = current ? current.path : '';
  }

  function newEntry() {
    current = null;
    title.value = '';
    body.value = '';
    editorDate.textContent = dateLabel(today());
    publishButton.textContent = 'Publish entry';
    entries.value = '';
    dirty = false;
    status(entryStatus, '');
  }

  function allowDiscard() {
    return !dirty || window.confirm('Discard unsaved changes to this entry?');
  }

  function setBusy(value) {
    busy = value;
    entries.disabled = value;
    title.disabled = value;
    body.disabled = value;
    publishButton.disabled = value;
    lockButton.disabled = value;
    for (const button of document.querySelectorAll('[data-format]')) button.disabled = value;
  }

  async function unlock(suppliedKey, saveCredential = false) {
    if (unlockButton.disabled || unlockCard.hidden) return;
    if (!suppliedKey.startsWith('github_pat_')) {
      status(unlockStatus, 'Please use a fine-grained GitHub access key beginning with github_pat_.', true);
      return;
    }
    key = suppliedKey;
    unlockButton.disabled = true;
    savedKeyButton.disabled = true;
    status(unlockStatus, 'Unlocking…');
    try {
      const user = await request('/user');
      if (user.login.toLowerCase() !== 'thatdeegee') throw new Error('Please use a key from your thatdeegee GitHub account.');
      await request('/repos/' + repository);
      await refreshEntries();
      let saveMessage = '';
      if (saveCredential && passwordManagerAvailable) {
        try {
          await navigator.credentials.store(new window.PasswordCredential({
            id: 'thatdeegee',
            password: suppliedKey,
            name: "Divya's Journal",
          }));
        } catch {
          saveMessage = 'Chrome could not save your key. Your journal is unlocked for this session.';
        }
      }
      accessKey.value = '';
      unlockCard.hidden = true;
      writingCard.hidden = false;
      newEntry();
      if (saveMessage) status(entryStatus, saveMessage);
      title.focus();
    } catch (error) {
      key = '';
      status(unlockStatus, error.message, true);
    } finally {
      unlockButton.disabled = false;
      savedKeyButton.disabled = false;
    }
  }

  unlockForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void unlock(accessKey.value.trim(), rememberKey.checked);
  });

  async function unlockWithSavedKey(mediation) {
    if (!passwordManagerAvailable || unlockButton.disabled || unlockCard.hidden) return;
    try {
      const credential = await navigator.credentials.get({ password: true, mediation });
      if (unlockButton.disabled || unlockCard.hidden) return;
      if (credential?.type === 'password' && credential.id === 'thatdeegee') {
        if (mediation === 'silent' && accessKey.value) return;
        await unlock(credential.password);
      } else if (mediation !== 'silent') {
        status(unlockStatus, 'Chrome has no saved key for this journal. Enter your access key and choose Remember my key in Chrome.');
      }
    } catch {
      if (mediation !== 'silent') {
        status(unlockStatus, 'Chrome could not retrieve the saved key. Enter it to unlock your journal.');
      }
    }
  }

  savedKeyButton.addEventListener('click', () => {
    void unlockWithSavedKey('required');
  });

  entries.addEventListener('change', async () => {
    const selected = entries.value;
    if (!allowDiscard()) {
      entries.value = current ? current.path : '';
      return;
    }
    if (!selected) {
      newEntry();
      return;
    }
    setBusy(true);
    status(entryStatus, 'Loading entry…');
    try {
      const file = await request(contentPath(selected) + '?ref=' + branch);
      const parsed = parsePost(decode(file.content), file.name);
      current = { path: file.path, sha: file.sha, header: parsed.header };
      title.value = parsed.title;
      body.value = parsed.body;
      editorDate.textContent = dateLabel(file.name.slice(0, 10));
      publishButton.textContent = 'Save changes';
      dirty = false;
      status(entryStatus, '');
    } catch (error) {
      entries.value = current ? current.path : '';
      status(entryStatus, error.message, true);
    } finally {
      setBusy(false);
    }
  });

  title.addEventListener('input', () => { dirty = true; });
  body.addEventListener('input', () => { dirty = true; });

  for (const button of document.querySelectorAll('[data-format]')) {
    button.addEventListener('click', () => {
      const start = body.selectionStart;
      const end = body.selectionEnd;
      const selection = body.value.slice(start, end);
      const format = button.dataset.format;
      let replacement;
      if (format === 'bold') replacement = '**' + (selection || 'bold text') + '**';
      if (format === 'italic') replacement = '*' + (selection || 'italic text') + '*';
      if (format === 'heading') replacement = '\n\n## ' + (selection || 'Heading') + '\n';
      if (format === 'list') replacement = '\n\n' + (selection || 'List item').split('\n').map((line) => '- ' + line).join('\n') + '\n';
      body.setRangeText(replacement, start, end, 'select');
      body.focus();
      dirty = true;
    });
  }

  entryForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const postTitle = title.value.trim();
    const writing = body.value.trim();
    if (!postTitle || !writing) {
      status(entryStatus, 'Enter a title and some writing before publishing.', true);
      return;
    }
    setBusy(true);
    status(entryStatus, 'Saving to GitHub…');
    try {
      const slug = postTitle.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 75) || 'entry';
      const base = '_posts/' + today() + '-' + slug;
      const occupied = new Set(Array.from(entries.options, (option) => option.value));
      let path = current ? current.path : base + '.md';
      if (!current) {
        let suffix = 2;
        while (occupied.has(path)) path = base + '-' + suffix++ + '.md';
      }
      const source = makePost(postTitle, writing);
      const result = await request(contentPath(path), {
        method: 'PUT',
        body: {
          message: current ? 'Update journal entry' : 'Publish journal entry',
          content: encode(source),
          branch,
          ...(current ? { sha: current.sha } : {}),
        },
      });
      const parsed = parsePost(source, result.content.name);
      current = { path: result.content.path, sha: result.content.sha, header: parsed.header };
      dirty = false;
      publishButton.textContent = 'Save changes';
      editorDate.textContent = dateLabel(result.content.name.slice(0, 10));
      status(entryStatus, 'Saved in GitHub! Your website will update after its next build.');
      try {
        await refreshEntries();
      } catch {
        if (![...entries.options].some((option) => option.value === current.path)) {
          entries.add(new Option(postTitle, current.path));
        }
        entries.value = current.path;
      }
    } catch (error) {
      status(entryStatus, error.message, true);
    } finally {
      setBusy(false);
    }
  });

  lockButton.addEventListener('click', () => {
    if (!allowDiscard()) return;
    key = '';
    newEntry();
    entries.replaceChildren(new Option('New entry', ''));
    writingCard.hidden = true;
    unlockCard.hidden = false;
    status(unlockStatus, 'Journal locked.');
    if (passwordManagerAvailable && typeof navigator.credentials.preventSilentAccess === 'function') {
      void navigator.credentials.preventSilentAccess().catch(() => {});
    }
    accessKey.focus();
  });

  window.addEventListener('pagehide', () => {
    key = '';
    accessKey.value = '';
    newEntry();
    entries.replaceChildren(new Option('New entry', ''));
    writingCard.hidden = true;
    unlockCard.hidden = false;
    status(unlockStatus, '');
  });

  window.addEventListener('beforeunload', (event) => {
    if (dirty || busy) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  void unlockWithSavedKey('silent');
})();
