'use strict';

/**
 * Browser-native AuthService for CIC Hub Web App.
 * Talks directly to the same Supabase Auth + 8 Edge Functions as the Electron app
 * (zero backend changes required) with "Keep me signed in" (localStorage vs sessionStorage).
 */
(function initWebAuthService(root, factory) {
  const cryptoApi =
    typeof module === 'object' && module.exports
      ? require('./web-crypto')
      : root && root.CicWebCrypto;
  const api = factory(cryptoApi);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.CicWebAuth = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildWebAuth(cryptoApi) {
  const DEFAULT_SUPABASE_URL = 'https://uuvxofdjzbltyxcyqukg.supabase.co';
  const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_Y3rjPj9SvvuefxTOyYnfKQ_yQM4xLhB';
  const DEFAULT_TERMS_VERSION = '2026-12-20-v1';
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
      throw err;
    } finally {
      clearTimeout(timer);
    }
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
      this.cachedLicenseB64 = null;
      this.maintenance = null;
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
    }

    _clearLocalAuthState() {
      this._saveSession(null);
      this.entitlements = null;
      this.cachedLicenseB64 = null;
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
      const nowSec = Math.floor(Date.now() / 1000);
      if (this.session.accessToken && this.session.expiresAt && this.session.expiresAt - nowSec > 60) {
        return this.session.accessToken;
      }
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
        if (err.status === 400 || err.status === 401 || err.status === 403) {
          this._clearLocalAuthState();
          const expired = new Error('Session expired or account deactivated. Please sign in again.');
          expired.status = 401;
          throw expired;
        }
        throw err;
      }
      this._saveSession({
        accessToken: refreshed.access_token,
        refreshToken: refreshed.refresh_token || this.session.refreshToken,
        expiresAt: Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600),
        user: refreshed.user || this.session.user,
      });
      return this.session.accessToken;
    }

    async signUp({ fullName, email, password, vin, confirmVin, rememberMe }) {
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
      const cleanVin = cryptoApi.normalizeVin17(vin);
      const cleanConfirm = cryptoApi.normalizeVin17(confirmVin);
      if (cleanVin !== cleanConfirm) {
        throw new Error('VIN and Confirm VIN do not match.');
      }

      const res = await httpJson(this.fetchImpl, `${this.supabaseUrl}/auth/v1/signup`, {
        method: 'POST',
        headers: this._authHeaders(),
        body: {
          email: cleanEmail,
          password,
          data: { full_name: cleanName, pending_vin: cleanVin },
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
        await this.registerVin(cleanVin, cleanConfirm, cleanName);
        await this.refreshEntitlements();
        return { needsEmailConfirmation: false, state: this.getPublicState() };
      }

      return {
        needsEmailConfirmation: true,
        email: cleanEmail,
        pendingVin: cleanVin,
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

      const pendingVin = res.user?.user_metadata?.pending_vin;
      const pendingName = res.user?.user_metadata?.full_name;
      await this.refreshEntitlements();
      if (!this.entitlements?.profile?.vin && pendingVin) {
        try {
          await this.registerVin(pendingVin, pendingVin, pendingName);
          await this.refreshEntitlements();
        } catch {
          // User can also enter/confirm Name + VIN in the UI
        }
      }

      return this.getPublicState();
    }

    async registerVin(vin, confirmVin, fullName = '') {
      const cleanVin = cryptoApi.normalizeVin17(vin);
      const cleanConfirm = cryptoApi.normalizeVin17(confirmVin);
      if (cleanVin !== cleanConfirm) {
        throw new Error('VIN and Confirm VIN do not match.');
      }
      const cleanName = sanitizeFullName(
        fullName ||
          this.entitlements?.profile?.fullName ||
          this.entitlements?.user?.fullName ||
          this.session?.user?.user_metadata?.full_name
      );
      const token = await this.ensureValidToken();
      try {
        const res = await httpJson(this.fetchImpl, `${this.supabaseUrl}/functions/v1/register-vin`, {
          method: 'POST',
          headers: this._authHeaders(token),
          body: { vin: cleanVin, confirmVin: cleanConfirm, fullName: cleanName },
        });
        await this.refreshEntitlements();
        return res;
      } catch (err) {
        this._handlePossibleAccountDisabled(err);
        throw err;
      }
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
          await httpJson(this.fetchImpl, `${this.supabaseUrl}/auth/v1/logout`, {
            method: 'POST',
            headers: this._authHeaders(this.session.accessToken),
          });
        } catch {
          // Always clear local session even if offline
        }
      }
      this._clearLocalAuthState();
      return this.getPublicState();
    }

    async refreshEntitlements() {
      if (!this.isConfigured() || !this.session) {
        this.entitlements = null;
        return this.getPublicState();
      }
      try {
        const token = await this.ensureValidToken();
        this.entitlements = await httpJson(
          this.fetchImpl,
          `${this.supabaseUrl}/functions/v1/get-entitlements`,
          {
            method: 'GET',
            headers: this._authHeaders(token),
          }
        );
        this.maintenance = null;
      } catch (err) {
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

    async createCheckout({
      acceptedTerms = false,
      acceptedWaiver = false,
      termsVersion = '',
      appId = '',
    } = {}) {
      if (!acceptedTerms || !acceptedWaiver) {
        throw new Error(
          'Accept the Terms of Service, Privacy Policy, and 14-day digital delivery waiver first.'
        );
      }
      const token = await this.ensureValidToken();
      try {
        return await httpJson(this.fetchImpl, `${this.supabaseUrl}/functions/v1/create-checkout`, {
          method: 'POST',
          headers: this._authHeaders(token),
          body: {
            acceptedTerms: true,
            acceptedWaiver: true,
            termsVersion:
              termsVersion || this.entitlements?.settings?.termsVersion || DEFAULT_TERMS_VERSION,
            ...(appId ? { appId: String(appId) } : {}),
          },
        });
      } catch (err) {
        this._handlePossibleAccountDisabled(err);
        throw err;
      }
    }

    async redeemVoucher(code, { acceptedTerms = true, acceptedWaiver = false, termsVersion = '' } = {}) {
      const cleanCode = String(code || '').trim().toUpperCase();
      if (!/^[A-Z0-9_-]{4,48}$/.test(cleanCode)) {
        throw new Error('Enter a valid voucher code.');
      }
      const token = await this.ensureValidToken();
      try {
        const res = await httpJson(this.fetchImpl, `${this.supabaseUrl}/functions/v1/redeem-voucher`, {
          method: 'POST',
          headers: this._authHeaders(token),
          body: {
            code: cleanCode,
            acceptedTerms: Boolean(acceptedTerms),
            acceptedWaiver: Boolean(acceptedWaiver),
            termsVersion:
              termsVersion || this.entitlements?.settings?.termsVersion || DEFAULT_TERMS_VERSION,
          },
        });
        if (res && res.unlocked) {
          await this.refreshEntitlements();
        }
        return res;
      } catch (err) {
        this._handlePossibleAccountDisabled(err);
        throw err;
      }
    }

    async fetchPaidCatalogAndLicense() {
      const token = await this.ensureValidToken();
      try {
        const res = await httpJson(
          this.fetchImpl,
          `${this.supabaseUrl}/functions/v1/get-catalog?client=2`,
          {
            method: 'GET',
            headers: this._authHeaders(token),
          }
        );
        if (res?.license?.dataB64) {
          this.cachedLicenseB64 = res.license.dataB64;
        }
        return res;
      } catch (err) {
        this._handlePossibleAccountDisabled(err);
        if (err.status === 403) {
          this.cachedLicenseB64 = null;
        }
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

    getCachedLicenseBytes() {
      if (!this.cachedLicenseB64) return null;
      return cryptoApi.base64ToBytes(this.cachedLicenseB64);
    }

    isSignedIn() {
      return Boolean(this.session && this.session.refreshToken);
    }

    isPaid() {
      return Boolean(this.entitlements?.profile?.hasPaid && this.entitlements?.profile?.isActive !== false);
    }

    getPublicState() {
      return {
        configured: this.isConfigured(),
        signedIn: this.isSignedIn(),
        rememberMe: this.getRememberMe(),
        fullName:
          this.entitlements?.profile?.fullName ||
          this.entitlements?.user?.fullName ||
          this.session?.user?.user_metadata?.full_name ||
          '',
        email: this.entitlements?.user?.email || this.session?.user?.email || null,
        vin: this.entitlements?.profile?.vin || null,
        vinMasked: this.entitlements?.profile?.vinMasked || null,
        isActive: this.entitlements?.profile?.isActive !== false,
        hasPaid: this.isPaid(),
        licenseId: this.entitlements?.profile?.licenseId || null,
        licenseIssuedAt: this.entitlements?.profile?.licenseIssuedAt || null,
        vinAlreadyLicensedElsewhere: Boolean(this.entitlements?.profile?.vinAlreadyLicensedElsewhere),
        priceEur: Number(this.entitlements?.settings?.priceEur || 20),
        termsVersion: this.entitlements?.settings?.termsVersion || DEFAULT_TERMS_VERSION,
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
    DEFAULT_TERMS_VERSION,
    SUPPORT_EMAIL,
    SESSION_STORAGE_KEY,
    REMEMBER_STORAGE_KEY,
  };
});
