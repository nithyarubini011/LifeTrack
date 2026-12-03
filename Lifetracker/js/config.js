/**
 * LifeTrack — Safe Runtime Configuration
 * Reads optional public Supabase configuration from window.LIFETRACK_CONFIG
 * or user-entered LocalStorage settings.
 *
 * Security rule: NEVER store or accept Supabase service_role secret keys in browser JS.
 */

const CLOUD_CONFIG_KEY = 'lifetrack_cloud_config_v1';

/**
 * Inspects a JWT payload (without verifying signature) to block accidental
 * use of a privileged Supabase service_role key in client-side code.
 * @param {string} token
 * @returns {boolean}
 */
export function isServiceRoleJwt(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return false;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = typeof atob === 'function'
      ? atob(base64)
      : Buffer.from(base64, 'base64').toString('utf8');
    const payload = JSON.parse(json);
    return payload && payload.role === 'service_role';
  } catch {
    return false;
  }
}

/**
 * Returns normalized public cloud configuration or empty strings if unconfigured.
 * @returns {{ supabaseUrl: string, supabaseAnonKey: string, configured: boolean }}
 */
export function getCloudConfig() {
  const globalCfg = (typeof window !== 'undefined' && window.LIFETRACK_CONFIG) || {};
  let stored = {};

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(CLOUD_CONFIG_KEY);
      if (raw) stored = JSON.parse(raw);
    }
  } catch {
    stored = {};
  }

  const supabaseUrl = String(globalCfg.supabaseUrl || stored.supabaseUrl || '').trim().replace(/\/+$/, '');
  const supabaseAnonKey = String(globalCfg.supabaseAnonKey || stored.supabaseAnonKey || '').trim();

  if (isServiceRoleJwt(supabaseAnonKey)) {
    return { supabaseUrl: '', supabaseAnonKey: '', configured: false };
  }

  const validUrl = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(supabaseUrl);
  return {
    supabaseUrl: validUrl ? supabaseUrl : '',
    supabaseAnonKey,
    configured: Boolean(validUrl && supabaseAnonKey)
  };
}

/**
 * Saves user-configured public Supabase endpoint details into LocalStorage.
 * Rejects invalid URLs and service_role keys.
 * @param {{ supabaseUrl: string, supabaseAnonKey: string }} input
 */
export function saveCloudConfig({ supabaseUrl, supabaseAnonKey }) {
  const cleanUrl = String(supabaseUrl || '').trim().replace(/\/+$/, '');
  const cleanKey = String(supabaseAnonKey || '').trim();

  if (cleanKey && isServiceRoleJwt(cleanKey)) {
    throw new Error('Refused: Do not enter a Supabase service_role secret key in the browser. Use the public anon key only.');
  }
  if (cleanUrl && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(cleanUrl)) {
    throw new Error('Supabase URL must start with https://');
  }

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(
      CLOUD_CONFIG_KEY,
      JSON.stringify({ supabaseUrl: cleanUrl, supabaseAnonKey: cleanKey })
    );
  }
  return getCloudConfig();
}

export function clearCloudConfig() {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(CLOUD_CONFIG_KEY);
  }
}
