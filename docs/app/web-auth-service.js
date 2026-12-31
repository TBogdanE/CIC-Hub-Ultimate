'use strict';

/**
 * Browser-native AuthService for CIC Hub Web App.
 * The login, and the calls to the Edge Functions: garage (cars, licenses, payments), get-catalog, app-community and
 * get-compat-check. "Keep me signed in" = localStorage instead of sessionStorage.
 */
(function initWebAuthService(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.CicWebAuth = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildWebAuth() {
  const DEFAULT_SUPABASE_URL = 'https://uuvxofdjzbltyxcyqukg.supabase.co';
  const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_Y3rjPj9SvvuefxTOyYnfKQ_yQM4xLhB';
  const SUPPORT_EMAIL = 'tbogdane.co@gmail.com';

  const SESSION_STORAGE_KEY = 'cichub_web_session_v1';
  const REMEMBER_STORAGE_KEY = 'cichub_web_remember_v1';

  const COMMUNITY_ACTIONS = new Set([
    'summary',
    'thread',
    'like',
    'post',
    'delete',
    'issue_list',
    'issue_report',
    'issue_create',
  ]);

  const GARAGE_ACTIONS = new Set(['save_car', 'delete_car', 'checkout', 'activate', 'voucher']);

  function sanitizeFullName(raw) {
    return String(raw || '')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim()
      .slice(0, 120);
  }

  function safeStorageGet(storage, key) {
    try {
      return storage ? storage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  function safeStorageSet(storage, key, val) {
    try {
      if (storage) storage.setItem(key, val);
    } catch {
      // Ignore quota / private browsing errors
    }
  }

  function safeStorageRemove(storage, key) {
    try {
      if (storage) storage.removeItem(key);
    } catch {
      // Ignore storage errors
    }
  }

  async function httpJson(
    fetchImpl,
    url,
    { method = 'GET', headers = {}, body = null, timeoutMs = 15000 } = {}
  ) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method,
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = { raw: text };
      }
      if (!res.ok) {
        const msg =
          (data && (data.error_description || data.msg || data.error || data.message)) ||
          `HTTP ${res.status}`;
        const err = new Error(String(msg));
        err.status = res.status;
        err.code = data && data.code ? String(data.code) : '';
        throw err;
      }
      return data;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Network request timed out. Check your internet connection.');
      }
      // The browser never says why it could not connect, only "Failed to fetch" (TypeError)
      if (err instanceof TypeError) {
        throw new Error(
          'CIC Hub could not connect to its server. Check your internet connection, VPN and ad blocker, or try another network, such as your phone\'s hotspot.',
          { cause: err }
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Someone who signs up again before confirming the mail gets a new mail, but the server keeps the password of the
   * first time. Both dates are the server's, so a wrong clock on this computer does not matter.
   */
  function isRepeatedSignUp(user) {
    const between = Date.parse(user?.confirmation_sent_at) - Date.parse(user?.created_at);
    return between > 30000;
  }

  class WebAuthService {
    constructor({
      supabaseUrl = DEFAULT_SUPABASE_URL,
      supabaseAnonKey = DEFAULT_SUPABASE_ANON_KEY,
      localStorageRef = typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null,
      sessionStorageRef = typeof globalThis.sessionStorage !== 'undefined' ? globalThis.sessionStorage : null,
      fetchImpl = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null,
      onSessionInvalidated = null,
    } = {}) {
      this.supabaseUrl = String(supabaseUrl || '').replace(/\/+$/, '');
      this.supabaseAnonKey = String(supabaseAnonKey || '').trim();
      this.localStorageRef = localStorageRef;
      this.sessionStorageRef = sessionStorageRef;
      this.fetchImpl = fetchImpl;
      this.onSessionInvalidated = onSessionInvalidated;

      this.rememberMe = safeStorageGet(this.localStorageRef, REMEMBER_STORAGE_KEY) !== '0';
      this.session = null;
      this.entitlements = null;
      this.maintenance = null;
      this.sharedWithTabs = false;
      this.refreshing = null;
      this.accountError = ''; // why the account could not be loaded, or why the session ended
      this._loadSession();
    }

    isConfigured() {
      return Boolean(this.supabaseUrl && this.supabaseAnonKey && this.fetchImpl);
    }

    _requireConfigured() {
      if (!this.isConfigured()) {
        throw new Error('CIC Hub Web backend is not configured.');
      }
    }

    getRememberMe() {
      return Boolean(this.rememberMe);
    }

    setRememberMe(flag) {
      this.rememberMe = Boolean(flag);
      safeStorageSet(this.localStorageRef, REMEMBER_STORAGE_KEY, this.rememberMe ? '1' : '0');
      if (this.session) {
        this._saveSession(this.session);
      }
      return this.rememberMe;
    }

    _loadSession() {
      try {
        const fromSession = safeStorageGet(this.sessionStorageRef, SESSION_STORAGE_KEY);
        const fromLocal = safeStorageGet(this.localStorageRef, SESSION_STORAGE_KEY);
        const raw = fromSession || fromLocal;
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.refreshToken) {
          this.session = parsed;
          this.sharedWithTabs = !fromSession;
          if (fromSession && !fromLocal) {
            this.rememberMe = false;
          }
        }
      } catch {
        this.session = null;
      }
    }

    _saveSession(session) {
      this.session = session;
      safeStorageRemove(this.localStorageRef, SESSION_STORAGE_KEY);
      safeStorageRemove(this.sessionStorageRef, SESSION_STORAGE_KEY);
      if (!session) return;
      const payload = JSON.stringify(session);
      const target = this.rememberMe ? this.localStorageRef : this.sessionStorageRef;
      safeStorageSet(target, SESSION_STORAGE_KEY, payload);
      this.sharedWithTabs = this.rememberMe && safeStorageGet(target, SESSION_STORAGE_KEY) === payload;
    }

    /**
     * All tabs of a browser share the session in localStorage, and each refresh token works only once.
     * Before a refresh, take over what another tab did: a newer token, a sign out or another account.
     */
    _syncWithOtherTabs() {
      if (!this.sharedWithTabs) return;
      let stored = null;
      try {
        stored = JSON.parse(safeStorageGet(this.localStorageRef, SESSION_STORAGE_KEY));
      } catch {
        // Unreadable: same as signed out
      }
      if (stored?.refreshToken && stored.refreshToken === this.session.refreshToken) return;
      if (stored?.refreshToken && stored.user?.id === this.session.user?.id) {
        this.session = stored;
        return;
      }
      // Forget it in this tab only: the storage belongs to the other tab now
      this.session = null;
      this._forgetAccountData();
      const err = new Error('You signed out or changed the account in another tab. Reload this page.');
      err.status = 401;
      throw err;
    }

    _clearLocalAuthState() {
      if (this.session) this._saveSession(null); // no session here: the storage may belong to another tab
      this._forgetAccountData();
    }

    _forgetAccountData() {
      this.entitlements = null;
      if (typeof this.onSessionInvalidated === 'function') {
        try {
          this.onSessionInvalidated();
        } catch {
          // Ignore cleanup errors
        }
      }
    }

    _handlePossibleAccountDisabled(err) {
      if (err && err.status === 403 && err.code === 'ACCOUNT_DISABLED') {
        this._clearLocalAuthState();
      }
    }

    _authHeaders(accessToken) {
      const headers = { apikey: this.supabaseAnonKey };
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
      return headers;
    }

    async ensureValidToken() {
      this._requireConfigured();
      if (!this.session || !this.session.refreshToken) {
        throw new Error('Not signed in.');
      }
      if (this._tokenIsFresh()) return this.session.accessToken;
      // One refresh at a time, in this tab and (Web Locks) in all tabs
      this.refreshing =
        this.refreshing ||
        this._withTabLock(() => this._refreshToken()).finally(() => {
          this.refreshing = null;
        });
      return await this.refreshing;
    }

    _tokenIsFresh() {
      const nowSec = Math.floor(Date.now() / 1000);
      return Boolean(
        this.session?.accessToken && this.session.expiresAt && this.session.expiresAt - nowSec > 60
      );
    }

    async _withTabLock(fn) {
      const locks = globalThis.navigator?.locks;
      return locks && this.sharedWithTabs ? await locks.request('cichub_web_refresh', fn) : await fn();
    }

    async _refreshToken() {
      if (!this.session) throw new Error('Not signed in.');
      this._syncWithOtherTabs();
      if (this._tokenIsFresh()) return this.session.accessToken;
      const before = this.session;
      let refreshed;
      try {
        refreshed = await httpJson(
          this.fetchImpl,
          `${this.supabaseUrl}/auth/v1/token?grant_type=refresh_token`,
          {
            method: 'POST',
            headers: this._authHeaders(),
            body: { refresh_token: this.session.refreshToken },
          }
        );
      } catch (err) {
        if (this.session !== before) throw new Error('Not signed in.');
        if (err.status === 400 || err.status === 401 || err.status === 403) {
          this._clearLocalAuthState();
          const expired = new Error('Session expired or account deactivated. Please sign in again.');
          expired.status = 401;
          throw expired;
        }
        throw err;
      }
      if (this.session !== before) throw new Error('Not signed in.'); // signed out in the meantime
      this._saveSession({
        accessToken: refreshed.access_token,
        refreshToken: refreshed.refresh_token || this.session.refreshToken,
        expiresAt: Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600),
        user: refreshed.user || this.session.user,
      });
      return this.session.accessToken;
    }

    async signUp({ fullName, email, password, rememberMe }) {
      this._requireConfigured();
      if (typeof rememberMe === 'boolean') this.setRememberMe(rememberMe);

      const cleanName = sanitizeFullName(fullName);
      if (cleanName.length < 2) {
        throw new Error('Enter your full name (at least 2 characters).');
      }
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new Error('Enter a valid email address.');
      }
      if (!password || String(password).length < 8) {
        throw new Error('Password must be at least 8 characters.');
      }
      const res = await httpJson(this.fetchImpl, `${this.supabaseUrl}/auth/v1/signup`, {
        method: 'POST',
        headers: this._authHeaders(),
        body: {
          email: cleanEmail,
          password,
          data: { full_name: cleanName },
        },
      });

      const identities = res?.user?.identities || res?.identities;
      if (Array.isArray(identities) && identities.length === 0) {
        throw new Error('An account with this email already exists. Please Sign In instead.');
      }

      if (res.access_token && res.refresh_token) {
        this._saveSession({
          accessToken: res.access_token,
          refreshToken: res.refresh_token,
          expiresAt: Math.floor(Date.now() / 1000) + Number(res.expires_in || 3600),
          user: res.user,
        });
        await this.refreshEntitlements();
        return { needsEmailConfirmation: false, state: this.getPublicState() };
      }

      return {
        needsEmailConfirmation: true,
        signedUpBefore: isRepeatedSignUp(res),
        email: cleanEmail,
        state: this.getPublicState(),
      };
    }

    async resendConfirmation(email) {
      this._requireConfigured();
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new Error('Enter your email address first.');
      }
      await httpJson(this.fetchImpl, `${this.supabaseUrl}/auth/v1/resend`, {
        method: 'POST',
        headers: this._authHeaders(),
        body: { type: 'signup', email: cleanEmail },
      });
      return { sent: true };
    }

    async signIn({ email, password, rememberMe }) {
      this._requireConfigured();
      if (typeof rememberMe === 'boolean') this.setRememberMe(rememberMe);

      const cleanEmail = String(email || '').trim().toLowerCase();
      const res = await httpJson(
        this.fetchImpl,
        `${this.supabaseUrl}/auth/v1/token?grant_type=password`,
        {
          method: 'POST',
          headers: this._authHeaders(),
          body: { email: cleanEmail, password },
        }
      );

      this._saveSession({
        accessToken: res.access_token,
        refreshToken: res.refresh_token,
        expiresAt: Math.floor(Date.now() / 1000) + Number(res.expires_in || 3600),
        user: res.user,
      });

      await this.refreshEntitlements();
      return this.getPublicState();
    }

    async resetPassword(email) {
      this._requireConfigured();
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new Error('Enter your email address first.');
      }
      await httpJson(this.fetchImpl, `${this.supabaseUrl}/auth/v1/recover`, {
        method: 'POST',
        headers: this._authHeaders(),
        body: { email: cleanEmail },
      });
      return { sent: true };
    }

    async signOut() {
      if (this.isConfigured() && this.session?.accessToken) {
        try {
          await httpJson(this.fetchImpl, `${this.supabaseUrl}/auth/v1/logout?scope=local`, {
            method: 'POST',
            headers: this._authHeaders(this.session.accessToken),
          });
        } catch {
          // Always clear local session even if offline
        }
      }
      this._clearLocalAuthState();
      this.accountError = '';
      return this.getPublicState();
    }

    async refreshEntitlements() {
      if (!this.isConfigured() || !this.session) {
        this.entitlements = null;
        return this.getPublicState();
      }
      try {
        const token = await this.ensureValidToken();
        this.entitlements = await this._callGarage(token, 'state');
        this.maintenance = null;
        this.accountError = '';
      } catch (err) {
        this.accountError = err.message;
        if (err.status === 503 && err.code === 'MAINTENANCE_MODE') {
          this.maintenance = {
            enabled: true,
            message: err.message || 'CIC Hub is temporarily offline for scheduled maintenance.',
          };
          return this.getPublicState();
        }
        if (err.status === 401) {
          this._clearLocalAuthState();
        } else if (err.status === 403 && err.code === 'ACCOUNT_DISABLED') {
          this._clearLocalAuthState();
          throw err;
        } else {
          throw err;
        }
      }
      return this.getPublicState();
    }

    _callGarage(token, action, payload = {}) {
      return httpJson(this.fetchImpl, `${this.supabaseUrl}/functions/v1/garage`, {
        method: 'POST',
        headers: this._authHeaders(token),
        body: { ...payload, action },
      });
    }

    /** Changes something in My Garage. The answer of the server, and the garage read again. */
    async garage(action, payload = {}) {
      if (!GARAGE_ACTIONS.has(action)) throw new Error('Unknown garage action.');
      const token = await this.ensureValidToken();
      let result;
      try {
        result = await this._callGarage(token, action, payload);
      } catch (err) {
        this._handlePossibleAccountDisabled(err);
        throw err;
      }
      await this.refreshEntitlements();
      return result;
    }

    /** The store of one car. Links and the license come only with `download`, and only for what the car has. */
    async fetchCatalog(carId, { download = false } = {}) {
      const token = await this.ensureValidToken();
      try {
        return await httpJson(
          this.fetchImpl,
          `${this.supabaseUrl}/functions/v1/get-catalog?client=2&car=${encodeURIComponent(carId)}${download ? '&download=1' : ''}`,
          { method: 'GET', headers: this._authHeaders(token) }
        );
      } catch (err) {
        this._handlePossibleAccountDisabled(err);
        throw err;
      }
    }

    async community(action, payload = {}) {
      if (!COMMUNITY_ACTIONS.has(action)) throw new Error('Unknown store action.');
      const token = await this.ensureValidToken();
      try {
        return await httpJson(this.fetchImpl, `${this.supabaseUrl}/functions/v1/app-community`, {
          method: 'POST',
          headers: this._authHeaders(token),
          body: { ...payload, action },
        });
      } catch (err) {
        this._handlePossibleAccountDisabled(err);
        throw err;
      }
    }

    /** Published news. Public, so it goes without the login. */
    async fetchNews() {
      this._requireConfigured();
      const res = await httpJson(this.fetchImpl, `${this.supabaseUrl}/functions/v1/news`, {
        headers: { apikey: this.supabaseAnonKey },
      });
      return Array.isArray(res?.news) ? res.news : [];
    }

    async fetchPublicCompatibilityCheck() {
      this._requireConfigured();
      const res = await httpJson(
        this.fetchImpl,
        `${this.supabaseUrl}/functions/v1/get-compat-check`,
        {
          method: 'GET',
          headers: this._authHeaders(),
        }
      );
      const appRelease = res?.appRelease || null;
      if (res && res.maintenance === true) {
        const msg = res.maintenanceMessage || 'CIC Hub is temporarily offline for scheduled maintenance.';
        this.maintenance = { enabled: true, message: msg };
        return {
          available: false,
          maintenance: true,
          maintenanceMessage: msg,
          compatibilityCheck: null,
          appRelease,
        };
      }
      this.maintenance = null;
      if (!res || !res.available || !res.compatibilityCheck) {
        return { available: false, maintenance: false, compatibilityCheck: null, appRelease };
      }
      return {
        available: true,
        maintenance: false,
        compatibilityCheck: res.compatibilityCheck,
        appRelease,
      };
    }

    isSignedIn() {
      return Boolean(this.session && this.session.refreshToken);
    }

    getCar(carId) {
      return this.entitlements?.garage?.cars.find((c) => c.id === carId) || null;
    }

    getPublicState() {
      return {
        configured: this.isConfigured(),
        signedIn: this.isSignedIn(),
        accountLoaded: Boolean(this.entitlements?.garage),
        accountError: this.accountError,
        rememberMe: this.getRememberMe(),
        userId: this.session?.user?.id || '',
        fullName: this.entitlements?.user?.fullName || this.session?.user?.user_metadata?.full_name || '',
        email: this.entitlements?.user?.email || this.session?.user?.email || null,
        garage: this.entitlements?.garage || null,
        supportEmail: this.entitlements?.settings?.supportEmail || SUPPORT_EMAIL,
        maintenanceMode: Boolean(this.maintenance && this.maintenance.enabled),
        maintenanceMessage: (this.maintenance && this.maintenance.message) || '',
      };
    }
  }

  return {
    WebAuthService,
    DEFAULT_SUPABASE_URL,
    DEFAULT_SUPABASE_ANON_KEY,
    SUPPORT_EMAIL,
    SESSION_STORAGE_KEY,
    REMEMBER_STORAGE_KEY,
  };
});
