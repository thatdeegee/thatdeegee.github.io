(() => {
  'use strict';

  const github = window.SiteGitHub;
  const dataPath = 'data/journal/gratitude.json';
  const byId = (id) => document.getElementById(id);
  const calendarGrid = byId('calendar-grid');
  const calendarMonth = byId('calendar-month');
  const calendarStatus = byId('calendar-status');
  const previousMonth = byId('previous-month');
  const nextMonth = byId('next-month');
  const todayButton = byId('calendar-today');
  const selectedDay = byId('selected-day');
  const readPanel = byId('gratitude-read');
  const readText = byId('gratitude-text');
  const emptyText = byId('gratitude-empty');
  const editDay = byId('edit-day');
  const lockButton = byId('lock-gratitude');
  const unlockCard = byId('unlock-card');
  const unlockForm = byId('unlock-form');
  const accessKey = byId('access-key');
  const rememberKey = byId('remember-key');
  const unlockButton = byId('unlock-button');
  const savedKeyButton = byId('saved-key-button');
  const cancelUnlock = byId('cancel-unlock');
  const unlockStatus = byId('unlock-status');
  const gratitudeForm = byId('gratitude-form');
  const writing = byId('gratitude-writing');
  const saveButton = byId('save-gratitude');
  const gratitudeStatus = byId('gratitude-status');
  const dateFormatter = new Intl.DateTimeFormat(undefined, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });
  const monthFormatter = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long' });
  let entries = {};
  let revision = null;
  let unlocked = false;
  let dirty = false;
  let busy = false;
  let selectedDate = dateKey(new Date());
  let monthCursor = monthStart(new Date());

  if (github.passwordManagerAvailable) {
    byId('remember-option').hidden = false;
    savedKeyButton.hidden = false;
  }

  function status(element, message, error = false) {
    element.textContent = message;
    element.classList.toggle('error', error);
  }

  function dateKey(date) {
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0'),
    ].join('-');
  }

  function dateFromKey(key) {
    const [year, month, day] = key.split('-').map(Number);
    return new Date(year, month - 1, day);
  }

  function monthStart(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1);
  }

  function readEntries(data) {
    if (!data.entries || typeof data.entries !== 'object' || Array.isArray(data.entries) ||
      Object.entries(data.entries).some(([day, text]) => !/^\d{4}-\d{2}-\d{2}$/.test(day) || typeof text !== 'string')) {
      throw new Error('Your saved gratitude entries could not be read. They have not been changed.');
    }
    return data.entries;
  }

  function renderCalendar() {
    calendarMonth.textContent = monthFormatter.format(monthCursor);
    calendarGrid.replaceChildren();
    const year = monthCursor.getFullYear();
    const month = monthCursor.getMonth();
    const startOffset = (monthCursor.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const today = dateKey(new Date());
    for (let blank = 0; blank < startOffset; blank++) {
      const spacer = document.createElement('span');
      spacer.className = 'calendar-blank';
      spacer.setAttribute('aria-hidden', 'true');
      calendarGrid.append(spacer);
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(year, month, day);
      const key = dateKey(date);
      const hasEntry = Boolean(entries[key]);
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'calendar-day';
      cell.dataset.date = key;
      cell.disabled = busy;
      cell.setAttribute('aria-label', dateFormatter.format(date) + (hasEntry ? ', gratitude recorded' : ''));
      cell.setAttribute('aria-pressed', String(key === selectedDate));
      if (key === today) cell.setAttribute('aria-current', 'date');
      const number = document.createElement('span');
      number.className = 'calendar-day-number';
      number.textContent = String(day);
      cell.append(number);
      if (hasEntry) {
        cell.classList.add('has-gratitude');
        const heart = document.createElement('span');
        heart.className = 'calendar-day-heart';
        heart.textContent = '♥';
        heart.setAttribute('aria-hidden', 'true');
        cell.append(heart);
      }
      cell.addEventListener('click', (event) => selectDate(key, event.detail > 0));
      calendarGrid.append(cell);
    }
  }

  function renderDay() {
    selectedDay.textContent = dateFormatter.format(dateFromKey(selectedDate));
    const saved = entries[selectedDate] || '';
    readText.textContent = saved;
    readText.hidden = !saved;
    emptyText.hidden = Boolean(saved);
    editDay.textContent = saved ? 'Edit this day' : 'Write for this day';
    readPanel.hidden = unlocked;
    editDay.hidden = false;
    unlockCard.hidden = true;
    lockButton.hidden = !unlocked;
    gratitudeForm.hidden = !unlocked;
    writing.value = unlocked ? saved : '';
    dirty = false;
    status(gratitudeStatus, '');
    status(unlockStatus, '');
  }

  function discardAllowed() {
    return !dirty || window.confirm('Discard unsaved changes for this day?');
  }

  function revealDay() {
    byId('gratitude-day').scrollIntoView({
      block: 'nearest',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }

  function selectDate(key, reveal = false) {
    if (busy) return;
    if (key === selectedDate) {
      if (reveal) revealDay();
      return;
    }
    if (!discardAllowed()) return;
    selectedDate = key;
    monthCursor = monthStart(dateFromKey(selectedDate));
    renderCalendar();
    renderDay();
    calendarGrid.querySelector('[data-date="' + key + '"]')?.focus();
    if (reveal) revealDay();
  }

  function navigateMonth(amount) {
    if (busy || !discardAllowed()) return;
    const next = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + amount, 1);
    monthCursor = next;
    const today = new Date();
    selectedDate = dateKey(today.getFullYear() === next.getFullYear() && today.getMonth() === next.getMonth() ? today : next);
    renderCalendar();
    renderDay();
  }

  function setBusy(value) {
    busy = value;
    previousMonth.disabled = value;
    nextMonth.disabled = value;
    todayButton.disabled = value;
    for (const cell of calendarGrid.querySelectorAll('button')) cell.disabled = value;
    editDay.disabled = value;
    unlockButton.disabled = value;
    savedKeyButton.disabled = value;
    cancelUnlock.disabled = value;
    lockButton.disabled = value;
    saveButton.disabled = value;
    writing.disabled = value;
  }

  async function loadPublic() {
    try {
      const response = await fetch('/' + dataPath, { cache: 'no-store' });
      if (!response.ok) throw new Error('Your gratitude calendar could not be loaded. Please refresh.');
      const loaded = readEntries(await response.json());
      if (!unlocked) {
        entries = loaded;
        renderCalendar();
        if (!busy && unlockCard.hidden) renderDay();
      }
    } catch (error) {
      if (!unlocked) status(calendarStatus, error.message, true);
    }
  }

  async function loadEditable() {
    const file = await github.request(github.contentPath(dataPath) + '?ref=' + github.branch);
    entries = readEntries(JSON.parse(github.decode(file.content)));
    revision = file.sha;
  }

  async function unlock(key, remember = false) {
    if (busy || unlockCard.hidden) return;
    setBusy(true);
    status(unlockStatus, 'Unlocking…');
    try {
      await github.unlock(key);
      await loadEditable();
      let saveMessage = '';
      if (remember && github.passwordManagerAvailable) {
        try { await github.remember(key); }
        catch { saveMessage = 'Chrome could not remember the key. Your journal is unlocked for this session.'; }
      }
      unlocked = true;
      accessKey.value = '';
      status(calendarStatus, '');
      renderCalendar();
      renderDay();
      if (saveMessage) status(gratitudeStatus, saveMessage);
    } catch (error) {
      github.clear();
      status(unlockStatus, error.message, true);
    } finally {
      setBusy(false);
      if (unlocked) writing.focus();
    }
  }

  async function useSavedKey() {
    if (!github.passwordManagerAvailable || unlockCard.hidden || busy) return;
    try {
      const saved = await github.savedKey('required');
      if (unlockCard.hidden || busy) return;
      if (saved) {
        await unlock(saved);
      } else {
        status(unlockStatus, 'Chrome has no saved journal key. Enter your access key.');
      }
    } catch {
      status(unlockStatus, 'Chrome could not retrieve your key. Enter it below.');
    }
  }

  previousMonth.addEventListener('click', () => navigateMonth(-1));
  nextMonth.addEventListener('click', () => navigateMonth(1));
  todayButton.addEventListener('click', () => selectDate(dateKey(new Date())));
  editDay.addEventListener('click', () => {
    if (busy) return;
    editDay.hidden = true;
    unlockCard.hidden = false;
    status(unlockStatus, '');
    const stored = github.sessionKey();
    if (stored) void unlock(stored);
  });
  unlockForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void unlock(accessKey.value.trim(), rememberKey.checked);
  });
  savedKeyButton.addEventListener('click', () => { void useSavedKey(); });
  cancelUnlock.addEventListener('click', () => {
    unlockCard.hidden = true;
    editDay.hidden = false;
    accessKey.value = '';
  });
  writing.addEventListener('input', () => { dirty = true; });

  gratitudeForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!unlocked || busy) return;
    const text = writing.value.trim();
    if (!text) {
      status(gratitudeStatus, 'Write something about this day before saving.', true);
      return;
    }
    setBusy(true);
    status(gratitudeStatus, 'Saving…');
    try {
      const nextEntries = { ...entries, [selectedDate]: text };
      const result = await github.request(github.contentPath(dataPath), {
        method: 'PUT',
        body: {
          message: 'Save daily gratitude entry',
          content: github.encode(JSON.stringify({ entries: nextEntries }, null, 2) + '\n'),
          branch: github.branch,
          sha: revision,
        },
      });
      entries = nextEntries;
      revision = result.content.sha;
      dirty = false;
      renderCalendar();
      status(gratitudeStatus, 'Saved for this day. ♡');
    } catch (error) {
      if (error.code === 409 || error.code === 422) {
        try {
          await loadEditable();
          renderCalendar();
          status(gratitudeStatus, 'The calendar changed elsewhere. Your draft is still here; review it before saving again.', true);
        } catch {
          status(gratitudeStatus, error.message, true);
        }
      } else {
        status(gratitudeStatus, error.message, true);
      }
    } finally {
      setBusy(false);
    }
  });

  lockButton.addEventListener('click', () => {
    if (busy || !discardAllowed()) return;
    github.forgetSession();
    github.preventSilentAccess();
    unlocked = false;
    revision = null;
    renderDay();
  });

  window.addEventListener('beforeunload', (event) => {
    if (dirty || busy) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  window.addEventListener('pagehide', () => {
    github.clear();
    accessKey.value = '';
    unlocked = false;
    revision = null;
    renderDay();
  });

  renderCalendar();
  renderDay();
  void loadPublic();
})();
