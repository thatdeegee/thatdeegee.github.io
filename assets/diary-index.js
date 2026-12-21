(() => {
  'use strict';

  const dateInput = document.getElementById('diary-date');
  const writeLink = document.getElementById('diary-write-link');
  const emptyWrite = document.getElementById('diary-empty-write');
  const monthList = document.getElementById('diary-month-list');
  const allButton = document.getElementById('diary-all');
  const archiveTitle = document.getElementById('diary-archive-title');
  const empty = document.getElementById('diary-empty');
  const emptyText = document.getElementById('diary-empty-text');
  const posts = [...document.querySelectorAll('.diary-entry-preview')];
  const monthFormatter = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
  const dayFormatter = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  function dateKey(date) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  }

  function dateFromKey(key) {
    const [year, month, day = 1] = key.split('-').map(Number);
    return new Date(year, month - 1, day);
  }

  function updateWriteLink(day) {
    const selected = day || dateKey(new Date());
    const href = '/write/?date=' + encodeURIComponent(selected);
    writeLink.href = href;
    writeLink.textContent = day ? 'Write for this date ✎' : 'Write today ✎';
    emptyWrite.href = href;
  }

  function showEntries({ day = '', month = '' } = {}) {
    let visible = 0;
    for (const post of posts) {
      const match = (!day || post.dataset.date === day) && (!month || post.dataset.date.startsWith(month + '-'));
      post.hidden = !match;
      if (match) visible++;
    }
    archiveTitle.textContent = day ? dayFormatter.format(dateFromKey(day))
      : month ? monthFormatter.format(dateFromKey(month)) : 'All entries';
    allButton.setAttribute('aria-pressed', String(!day && !month));
    for (const button of monthList.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.month === month));
    }
    empty.hidden = visible > 0;
    emptyText.textContent = day ? 'There is no diary entry for this date yet.' : 'Your diary is waiting for its first entry.';
    updateWriteLink(day);
  }

  const monthCounts = new Map();
  for (const post of posts) {
    const month = post.dataset.date.slice(0, 7);
    monthCounts.set(month, (monthCounts.get(month) || 0) + 1);
  }
  for (const [month, count] of [...monthCounts].sort(([first], [second]) => second.localeCompare(first))) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'diary-index-button';
    button.dataset.month = month;
    button.setAttribute('aria-pressed', 'false');
    const label = document.createElement('span');
    label.textContent = monthFormatter.format(dateFromKey(month));
    const total = document.createElement('span');
    total.className = 'diary-month-count';
    total.textContent = String(count);
    button.append(label, total);
    button.addEventListener('click', () => {
      dateInput.value = '';
      showEntries({ month });
    });
    monthList.append(button);
  }
  dateInput.addEventListener('change', () => showEntries({ day: dateInput.value }));
  allButton.addEventListener('click', () => {
    dateInput.value = '';
    showEntries();
  });
  showEntries();
})();
