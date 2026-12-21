(() => {
  'use strict';

  const github = window.SiteGitHub;
  const { branch, request, contentPath, encode, decode, passwordManagerAvailable } = github;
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
  const entryDate = byId('entry-date');
  const wordCount = byId('diary-word-count');
  const body = byId('entry-body');
  const publishButton = byId('publish-button');
  const entryStatus = byId('entry-status');
  const lockButton = byId('lock-button');
  const editorDate = byId('editor-date');
  const photoButton = byId('add-photos');
  const photoInput = byId('journal-photo-input');
  const pendingPhotos = new Map();
  let photoPosition = 0;
  let current = null;
  let dirty = false;
  let busy = false;
  const query = new URLSearchParams(window.location.search);
  const Inline = window.Quill.import('blots/inline');
  class HighlightBlot extends Inline {
    static blotName = 'highlight';
    static tagName = 'MARK';
  }
  window.Quill.register(HighlightBlot);
  const editor = new window.Quill(body, {
    theme: null,
    placeholder: 'Start writing here…',
    modules: { toolbar: '#diary-toolbar' },
    formats: ['bold', 'italic', 'underline', 'strike', 'header', 'list', 'highlight', 'blockquote', 'link', 'image', 'code-block'],
  });
  editor.root.setAttribute('role', 'textbox');
  editor.root.setAttribute('aria-labelledby', 'entry-body-label');
  editor.root.setAttribute('aria-multiline', 'true');
  if (passwordManagerAvailable) {
    rememberOption.hidden = false;
    savedKeyButton.hidden = false;
  }

  function status(element, message, error = false) {
    element.textContent = message;
    element.classList.toggle('error', error);
  }

  function today() {
    const date = new Date();
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  }

  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    const date = new Date(value + 'T12:00:00');
    return !Number.isNaN(date.getTime()) && [
      date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0'),
    ].join('-') === value;
  }

  function defaultDate() {
    const requestedDate = query.get('date');
    return validDate(requestedDate) ? requestedDate : today();
  }

  function updateWordCount() {
    const text = editor.getText().trim();
    const count = text ? text.split(/\s+/u).length : 0;
    wordCount.textContent = count + (count === 1 ? ' word' : ' words');
  }

  function safeHtml(html) {
    return window.DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'input', 'button'],
      FORBID_ATTR: ['style', 'srcset'],
    });
  }

  async function preparePhoto(file) {
    const image = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.88);
    } finally {
      image.close();
    }
  }

  photoButton.addEventListener('click', () => {
    photoPosition = editor.getSelection(true)?.index ?? editor.getLength() - 1;
    photoInput.click();
  });

  photoInput.addEventListener('change', async () => {
    const files = Array.from(photoInput.files);
    photoInput.value = '';
    if (busy || !files.length) return;
    setBusy(true);
    status(entryStatus, 'Preparing photos…');
    let failed = 0;
    try {
      let position = Math.min(photoPosition, editor.getLength() - 1);
      for (const file of files) {
        try {
          const preview = await preparePhoto(file);
          if (!pendingPhotos.has(preview)) {
            pendingPhotos.set(preview, {
              path: 'assets/journal-photos/' + crypto.randomUUID() + '.jpg',
              contents: preview.split(',')[1],
              uploaded: false,
            });
          }
          editor.insertEmbed(position, 'image', preview, 'api');
          editor.insertText(position + 1, '\n', 'api');
          position += 2;
          dirty = true;
        } catch {
          failed += 1;
        }
      }
      status(entryStatus, failed ? `${failed} photo(s) could not be opened. Try JPEG or PNG.` : 'Photos added. Save your entry when you are ready.', Boolean(failed));
      setBusy(false);
      editor.setSelection(position, 0, 'silent');
    } finally {
      setBusy(false);
    }
  });

  function writingWithPhotos() {
    const template = document.createElement('template');
    template.innerHTML = safeHtml(editor.getSemanticHTML());
    const photos = new Set();
    for (const image of template.content.querySelectorAll('img')) {
      const url = image.getAttribute('src');
      const photo = pendingPhotos.get(url);
      if (photo) {
        image.setAttribute('src', '/' + photo.path);
        if (!photo.uploaded) photos.add(photo);
      } else if (url?.startsWith('data:')) {
        throw new Error('Please add pasted photos using the Photos button before saving.');
      }
    }
    return { writing: safeHtml(template.innerHTML).replace(/&nbsp;|\u00a0/g, ' '), photos: [...photos] };
  }

  async function saveWithPhotos(path, source, photos) {
    const root = '/repos/' + github.repository;
    const ref = await request(root + '/git/ref/heads/' + branch);
    const head = ref.object.sha;
    let existing = null;
    try {
      existing = await request(contentPath(path) + '?ref=' + head);
    } catch (error) {
      if (error.code !== 404) throw error;
    }
    if (current ? existing?.sha !== current.sha : existing) {
      throw new Error('This entry has changed elsewhere. Your unsaved changes are still here.');
    }
    const bytes = new TextEncoder().encode(source);
    const prefix = new TextEncoder().encode('blob ' + bytes.length + '\0');
    const blob = new Uint8Array(prefix.length + bytes.length);
    blob.set(prefix);
    blob.set(bytes, prefix.length);
    const digest = await crypto.subtle.digest('SHA-1', blob);
    const sha = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const result = await request('/graphql', {
      method: 'POST',
      body: {
        query: 'mutation ($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }',
        variables: { input: {
          branch: { repositoryNameWithOwner: github.repository, refName: branch },
          message: { headline: current ? 'Update journal entry with photos' : 'Publish journal entry with photos' },
          expectedHeadOid: head,
          fileChanges: { additions: [
            { path, contents: encode(source) },
            ...photos.map(({ path, contents }) => ({ path, contents })),
          ] },
        } },
      },
    });
    if (!result.data?.createCommitOnBranch?.commit?.oid || result.errors?.length) {
      throw new Error('GitHub could not save the entry and photos. Your unsaved changes are still here. Please try again.');
    }
    for (const photo of photos) photo.uploaded = true;
    return { content: { name: path.split('/').pop(), path, sha } };
  }

  function replaceWriting(source, richText = false) {
    pendingPhotos.clear();
    if (!source) editor.setText('', 'silent');
    else {
      const html = richText ? source : window.marked.parse(source);
      editor.setContents(editor.clipboard.convert({ html: safeHtml(html) }), 'silent');
    }
    editor.history.clear();
    updateWordCount();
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
      richText: /^editor_format:[ \t]*html[ \t]*$/m.test(header),
    };
  }

  function makePost(postTitle, writing) {
    const titleLine = 'title: ' + JSON.stringify(postTitle);
    let header = current ? current.header : '';
    if (/^title:[ \t]*.*$/m.test(header)) {
      header = header.replace(/^title:[ \t]*.*$/m, () => titleLine);
    } else {
      header = titleLine + (header ? '\n' + header : '');
    }
    if (/^editor_format:[ \t]*.*$/m.test(header)) {
      header = header.replace(/^editor_format:[ \t]*.*$/m, 'editor_format: html');
    } else {
      header += '\neditor_format: html';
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
    replaceWriting('');
    entryDate.value = defaultDate();
    entryDate.disabled = busy;
    editorDate.textContent = dateLabel(entryDate.value);
    updateWordCount();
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
    entryDate.disabled = value || Boolean(current);
    editor.enable(!value);
    publishButton.disabled = value;
    lockButton.disabled = value;
    for (const button of document.querySelectorAll('#diary-toolbar button')) button.disabled = value;
  }

  async function unlock(suppliedKey, saveCredential = false) {
    if (unlockButton.disabled || unlockCard.hidden) return;
    if (!suppliedKey.startsWith('github_pat_')) {
      status(unlockStatus, 'Please use a fine-grained GitHub access key beginning with github_pat_.', true);
      return;
    }
    unlockButton.disabled = true;
    savedKeyButton.disabled = true;
    status(unlockStatus, 'Unlocking…');
    try {
      await github.unlock(suppliedKey);
      await refreshEntries();
      let saveMessage = '';
      if (saveCredential && passwordManagerAvailable) {
        try {
          await github.remember(suppliedKey);
        } catch {
          saveMessage = 'Chrome could not save your key. Your journal is unlocked for this session.';
        }
      }
      accessKey.value = '';
      unlockCard.hidden = true;
      writingCard.hidden = false;
      newEntry();
      const requestedEntry = query.get('entry');
      if (requestedEntry && Array.from(entries.options).some((option) => option.value === requestedEntry)) {
        await loadEntry(requestedEntry);
      }
      if (saveMessage) status(entryStatus, saveMessage);
      title.focus();
    } catch (error) {
      github.clear();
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

  async function unlockWithSavedKey() {
    if (!passwordManagerAvailable || unlockButton.disabled || unlockCard.hidden) return;
    try {
      const savedKey = await github.savedKey('required');
      if (unlockButton.disabled || unlockCard.hidden) return;
      if (savedKey) {
        await unlock(savedKey);
      } else {
        status(unlockStatus, 'Chrome has no saved key for this journal. Enter your access key and choose Remember my key in Chrome.');
      }
    } catch {
      status(unlockStatus, 'Chrome could not retrieve the saved key. Enter it to unlock your journal.');
    }
  }

  savedKeyButton.addEventListener('click', () => {
    void unlockWithSavedKey();
  });

  async function loadEntry(selected) {
    setBusy(true);
    status(entryStatus, 'Loading entry…');
    try {
      const file = await request(contentPath(selected) + '?ref=' + branch);
      const parsed = parsePost(decode(file.content), file.name);
      current = { path: file.path, sha: file.sha, header: parsed.header };
      title.value = parsed.title;
      replaceWriting(parsed.body, parsed.richText);
      entryDate.value = file.name.slice(0, 10);
      updateWordCount();
      entries.value = selected;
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
  }

  entries.addEventListener('change', () => {
    const selected = entries.value;
    if (!allowDiscard()) {
      entries.value = current ? current.path : '';
      return;
    }
    if (!selected) newEntry();
    else void loadEntry(selected);
  });

  title.addEventListener('input', () => { dirty = true; });
  editor.on('text-change', (_delta, _previous, source) => {
    if (source === 'user') dirty = true;
    updateWordCount();
  });
  entryDate.addEventListener('change', () => {
    if (validDate(entryDate.value)) {
      editorDate.textContent = dateLabel(entryDate.value);
      dirty = true;
    }
  });

  entryForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const selectedDate = entryDate.value;
    const hasWriting = Boolean(editor.getText().trim()) || editor.getContents().ops.some((op) => typeof op.insert === 'object');
    if (!validDate(selectedDate) || !hasWriting) {
      status(entryStatus, 'Choose a date and write something before saving.', true);
      return;
    }
    const postTitle = title.value.trim() || dateLabel(selectedDate);
    setBusy(true);
    status(entryStatus, 'Saving to GitHub…');
    try {
      const slug = title.value.trim().toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 75) || 'entry';
      const base = '_posts/' + selectedDate + '-' + slug;
      const occupied = new Set(Array.from(entries.options, (option) => option.value));
      let path = current ? current.path : base + '.md';
      if (!current) {
        let suffix = 2;
        while (occupied.has(path)) path = base + '-' + suffix++ + '.md';
      }
      const { writing, photos } = writingWithPhotos();
      const source = makePost(postTitle, writing);
      const result = photos.length ? await saveWithPhotos(path, source, photos) : await request(contentPath(path), {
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
      title.value = postTitle;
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
    github.forgetSession();
    newEntry();
    entries.replaceChildren(new Option('New entry', ''));
    writingCard.hidden = true;
    unlockCard.hidden = false;
    status(unlockStatus, 'Journal locked.');
    github.preventSilentAccess();
    accessKey.focus();
  });

  window.addEventListener('pagehide', () => {
    github.clear();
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

  function resumeTabSession() {
    const stored = github.sessionKey();
    if (stored) void unlock(stored);
  }

  window.addEventListener('pageshow', (event) => {
    if (event.persisted) resumeTabSession();
  });
  resumeTabSession();
})();
