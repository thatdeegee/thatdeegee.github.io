(() => {
  'use strict';
  const github = window.SiteGitHub;
  const path = 'data/journal/important-dates.json';
  const byId = (id) => document.getElementById(id);
  const list = byId('dates-list');
  const form = byId('date-form');
  const date = byId('important-date');
  const title = byId('date-title');
  const notes = byId('date-notes');
  const unlockCard = byId('unlock-card');
  const unlockForm = byId('unlock-form');
  const key = byId('access-key');
  const dateEditor = byId('dates-editor');
  const editButton = byId('edit-dates');
  const lockButton = byId('lock-dates');
  let entries = [];
  let revision = null;
  let editing = null;
  let dirty = false;
  let busy = false;
  let unlocked = false;
  const formatter = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

  function status(message, error = false, element = byId('dates-status')) {
    element.textContent = message;
    element.classList.toggle('error', error);
  }

  function readEntries(data) {
    if (!Array.isArray(data.entries) || data.entries.some((entry) =>
      !entry || typeof entry.id !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.date) ||
      Number.isNaN(new Date(entry.date + 'T12:00:00').getTime()) ||
      typeof entry.title !== 'string' || typeof entry.notes !== 'string')) {
      throw new Error('The saved important dates could not be read.');
    }
    return data.entries;
  }

  function render() {
    list.replaceChildren();
    for (const entry of [...entries].sort((a, b) => b.date.localeCompare(a.date))) {
      const article = document.createElement('article');
      article.className = 'important-date-card';
      const time = document.createElement('time');
      time.dateTime = entry.date;
      time.textContent = formatter.format(new Date(entry.date + 'T12:00:00'));
      const heading = document.createElement('h2');
      heading.textContent = entry.title;
      article.append(time, heading);
      if (entry.notes) {
        const text = document.createElement('p');
        text.textContent = entry.notes;
        article.append(text);
      }
      if (unlocked) {
        const actions = document.createElement('div');
        actions.className = 'important-date-controls editor-page';
        for (const [label, handler] of [['Edit', () => editEntry(entry)], ['Remove', () => removeEntry(entry)]]) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'secondary';
          button.textContent = label;
          button.disabled = busy;
          button.setAttribute('aria-label', label + ' ' + entry.title);
          button.addEventListener('click', handler);
          actions.append(button);
        }
        article.append(actions);
      }
      list.append(article);
    }
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'important-dates-empty';
      empty.textContent = 'No important dates recorded yet. ♡';
      list.append(empty);
    }
  }

  function setBusy(value) {
    busy = value;
    for (const control of document.querySelectorAll('.important-dates-page button, .important-dates-page input, .important-dates-page textarea')) {
      control.disabled = value;
    }
  }

  function resetForm() {
    editing = null;
    form.reset();
    dirty = false;
    byId('date-form-title').textContent = 'Add a date';
    byId('save-date').textContent = 'Save date';
    byId('cancel-date').hidden = true;
  }

  function discardAllowed() {
    return !dirty || window.confirm('Discard your unsaved date?');
  }

  function editEntry(entry) {
    if (busy || !discardAllowed()) return;
    editing = entry.id;
    date.value = entry.date;
    title.value = entry.title;
    notes.value = entry.notes;
    dirty = false;
    byId('date-form-title').textContent = 'Edit date';
    byId('save-date').textContent = 'Save changes';
    byId('cancel-date').hidden = false;
    title.focus();
  }

  async function loadEditable() {
    const file = await github.request(github.contentPath(path) + '?ref=' + github.branch);
    entries = readEntries(JSON.parse(github.decode(file.content)));
    revision = file.sha;
  }

  async function unlock(value, remember = false) {
    if (busy) return;
    setBusy(true);
    status('Unlocking…', false, byId('unlock-status'));
    try {
      await github.unlock(value);
      await loadEditable();
      if (remember && github.passwordManagerAvailable) {
        try { await github.remember(value); } catch { status('Chrome could not remember the key.'); }
      }
      unlocked = true;
      key.value = '';
      unlockCard.hidden = true;
      editButton.hidden = true;
      lockButton.hidden = false;
      dateEditor.hidden = false;
      resetForm();
      render();
    } catch (error) {
      github.clear();
      status(error.message, true, byId('unlock-status'));
    } finally {
      setBusy(false);
    }
  }

  async function save(next, message) {
    setBusy(true);
    status('Saving…');
    try {
      const result = await github.request(github.contentPath(path), {
        method: 'PUT',
        body: { message, branch: github.branch, sha: revision, content: github.encode(JSON.stringify({ entries: next }, null, 2) + '\n') },
      });
      entries = next;
      revision = result.content.sha;
      resetForm();
      render();
      status('Saved. ♡');
    } catch (error) {
      status(error.message, true);
      if (error.code === 409 || error.code === 422) {
        try { await loadEditable(); render(); status('Important dates changed elsewhere. Review the list before saving again.', true); }
        catch { /* Preserve the draft if the latest version cannot be loaded. */ }
      }
    } finally {
      setBusy(false);
    }
  }

  function removeEntry(entry) {
    if (busy || !discardAllowed() || !window.confirm('Remove “' + entry.title + '”?')) return;
    void save(entries.filter((item) => item.id !== entry.id), 'Remove important date');
  }

  form.addEventListener('input', () => { dirty = true; });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!unlocked || busy || !title.value.trim() || !date.value) return;
    const entry = { id: editing || crypto.randomUUID(), date: date.value, title: title.value.trim(), notes: notes.value.trim() };
    const next = editing ? entries.map((item) => item.id === editing ? entry : item) : [...entries, entry];
    if (editing && !entries.some((item) => item.id === editing)) {
      status('This date was removed elsewhere. Cancel editing to add a new date.', true);
      return;
    }
    void save(next, editing ? 'Update important date' : 'Add important date');
  });
  byId('cancel-date').addEventListener('click', () => { if (discardAllowed()) resetForm(); });
  editButton.addEventListener('click', () => {
    editButton.hidden = true;
    unlockCard.hidden = false;
    const stored = github.sessionKey();
    if (stored) void unlock(stored);
  });
  unlockForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void unlock(key.value.trim(), byId('remember-key').checked);
  });
  if (github.passwordManagerAvailable) {
    byId('remember-option').hidden = false;
    byId('saved-key-button').hidden = false;
  }
  byId('saved-key-button').addEventListener('click', async () => {
    try {
      const saved = await github.savedKey('required');
      if (saved) await unlock(saved);
      else status('No saved key found. Enter your GitHub access key.', true, byId('unlock-status'));
    } catch { status('Chrome could not retrieve your key.', true, byId('unlock-status')); }
  });
  byId('cancel-unlock').addEventListener('click', () => {
    key.value = '';
    unlockCard.hidden = true;
    editButton.hidden = false;
  });
  function lock() {
    unlocked = false;
    revision = null;
    key.value = '';
    resetForm();
    dateEditor.hidden = true;
    unlockCard.hidden = true;
    lockButton.hidden = true;
    editButton.hidden = false;
    render();
  }
  lockButton.addEventListener('click', () => {
    if (busy || !discardAllowed()) return;
    github.forgetSession();
    github.preventSilentAccess();
    lock();
  });
  window.addEventListener('beforeunload', (event) => {
    if (dirty || busy) { event.preventDefault(); event.returnValue = ''; }
  });
  window.addEventListener('pagehide', () => { github.clear(); lock(); });
  async function loadPublic() {
    try {
      const response = await fetch('/' + path, { cache: 'no-store' });
      if (!response.ok) throw new Error('Important dates could not be loaded. Please refresh.');
      const loaded = readEntries(await response.json());
      if (!unlocked) { entries = loaded; render(); }
    } catch (error) { if (!unlocked) status(error.message, true); }
  }
  void loadPublic();
})();
