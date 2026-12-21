(() => {
  'use strict';

  const repository = 'thatdeegee/thatdeegee.github.io';
  const apiRoot = 'https://api.github.com';
  const branch = 'main';
  const sessionStorageKey = 'memory-garden-editor-key';
  let key = '';

  const passwordManagerAvailable = typeof window.PasswordCredential === 'function' &&
    typeof navigator.credentials?.store === 'function' &&
    typeof navigator.credentials?.get === 'function';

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
      if (response.status === 401) {
        forgetSession();
        message = 'Your access key is invalid or expired. Unlock again with a valid key.';
      }
      if (response.status === 403 || response.status === 404) message = 'GitHub denied access or could not find the file. Check that your key has Contents: Read and write for this repository.';
      if (response.status === 409 || response.status === 422) message = 'GitHub could not save this version. It may have changed elsewhere. Your unsaved changes are still here.';
      const error = new Error(message);
      error.code = response.status;
      throw error;
    }
    return response.json();
  }

  async function unlock(suppliedKey) {
    if (!suppliedKey.startsWith('github_pat_')) {
      throw new Error('Please use a fine-grained GitHub access key beginning with github_pat_.');
    }
    key = suppliedKey;
    try {
      const user = await request('/user');
      if (user.login.toLowerCase() !== 'thatdeegee') throw new Error('Please use a key from your thatdeegee GitHub account.');
      await request('/repos/' + repository);
      try { window.sessionStorage.setItem(sessionStorageKey, suppliedKey); } catch { /* The current page can still edit if storage is disabled. */ }
    } catch (error) {
      forgetSession();
      throw error;
    }
  }

  function clear() { key = ''; }

  function sessionKey() {
    try {
      const stored = window.sessionStorage.getItem(sessionStorageKey);
      return stored?.startsWith('github_pat_') ? stored : null;
    } catch {
      return null;
    }
  }

  function forgetSession() {
    clear();
    try { window.sessionStorage.removeItem(sessionStorageKey); } catch { /* Storage is unavailable. */ }
  }

  async function remember(suppliedKey) {
    if (passwordManagerAvailable) {
      await navigator.credentials.store(new window.PasswordCredential({
        id: 'thatdeegee',
        password: suppliedKey,
        name: 'Memory Garden',
      }));
    }
  }

  async function savedKey(mediation) {
    if (!passwordManagerAvailable) return null;
    const credential = await navigator.credentials.get({ password: true, mediation });
    return credential?.type === 'password' && credential.id === 'thatdeegee' ? credential.password : null;
  }

  function preventSilentAccess() {
    if (passwordManagerAvailable && typeof navigator.credentials.preventSilentAccess === 'function') {
      void navigator.credentials.preventSilentAccess().catch(() => {});
    }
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

  window.SiteGitHub = {
    repository, branch, request, unlock, clear, sessionKey, forgetSession, remember, savedKey, preventSilentAccess,
    passwordManagerAvailable, contentPath, encode, decode,
  };
})();
