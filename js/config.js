/**
 * Application Configuration — Milestone 1 (Strictly Read-Only)
 *
 * Client ID 預填於此設定檔；一般使用者打開即可一鍵登入，
 * 僅在「進階設定」才提供本機覆寫（不影響原始設定檔）。
 */

export const APP_CONFIG = Object.freeze({
  APP_NAME: 'Google Drive 視覺化管理',
  MILESTONE: 'M1',
  VERSION: '1.0.0-m1',

  /**
   * 預填 Google Cloud OAuth 2.0 Web Client ID。
   * OAuth Client ID 本身屬公開識別碼（無 Client Secret），由 GCP 授權來源網域與測試使用者名單管控。
   * 請將下方預設值替換為你的實際 Client ID，或在 App「進階設定」中暫時覆寫。
   */
  DEFAULT_CLIENT_ID: '141719657874-778u71flv1uvd8vhqhovi4h6oftr6b8q.apps.googleusercontent.com',

  /**
   * 硬規則：M1–M2 全程唯讀，只申請 drive.metadata.readonly。
   * 禁止寫入、刪除、移動、修改分享權限。
   */
  OAUTH_SCOPE: 'https://www.googleapis.com/auth/drive.metadata.readonly',

  DRIVE_API_BASE: 'https://www.googleapis.com/drive/v3',
  STORAGE_KEY_CLIENT_ID_OVERRIDE: 'drive_visual_client_id_override',
  STORAGE_KEY_THEME: 'drive_visual_theme_mode',
});

/**
 * Returns the active OAuth Client ID (advanced override if set, else prefilled default).
 */
export function getActiveClientId() {
  try {
    const override = localStorage.getItem(APP_CONFIG.STORAGE_KEY_CLIENT_ID_OVERRIDE);
    if (override && override.trim().length > 0) {
      return override.trim();
    }
  } catch {
    // Ignore storage access issues in restricted contexts
  }
  return APP_CONFIG.DEFAULT_CLIENT_ID;
}

export function getClientIdOverride() {
  try {
    return localStorage.getItem(APP_CONFIG.STORAGE_KEY_CLIENT_ID_OVERRIDE) || '';
  } catch {
    return '';
  }
}

export function setClientIdOverride(value) {
  const trimmed = (value || '').trim();
  if (!trimmed) {
    localStorage.removeItem(APP_CONFIG.STORAGE_KEY_CLIENT_ID_OVERRIDE);
  } else {
    localStorage.setItem(APP_CONFIG.STORAGE_KEY_CLIENT_ID_OVERRIDE, trimmed);
  }
}

export function isClientIdConfigured(clientId = getActiveClientId()) {
  return (
    typeof clientId === 'string' &&
    clientId.length > 10 &&
    !clientId.startsWith('YOUR_') &&
    clientId.endsWith('.apps.googleusercontent.com')
  );
}
