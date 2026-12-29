/**
 * Main Application Entry — Google Drive 視覺化管理 App (Milestone 1)
 * Pure Native ES Modules, zero bundler, offline-first IndexedDB UI.
 */

import {
  APP_CONFIG,
  getActiveClientId,
  getClientIdOverride,
  isClientIdConfigured,
  setClientIdOverride,
} from './config.js?v=20261228l';
import { applyTheme, cycleThemeMode, initTheme } from './theme.js?v=20261228l';
import { clearAllCache, getAllFiles, getAllMeta } from './db.js?v=20261228l';
import { getTokenState, requestAccessToken, revokeToken } from './auth.js?v=20261228l';
import { runSync } from './sync.js?v=20261228l';
import { analyzeDriveData } from './analyzer.js?v=20261228l';
import { initVisualDashboard, updateVisualDashboard } from './visual-dashboard.js?v=20261228l';
import { initM3Ui, openSafetyGate, renderHistoryView } from './m3-ui.js?v=20261228l';

const state = {
  activeView: 'overview',
  syncing: false,
  files: [],
  meta: {},
};

const RING_CIRCUMFERENCE = 2 * Math.PI * 25; // r=25 -> ~157.08

/* ==========================================================================
   Formatting Helpers
   ========================================================================== */

function formatBytes(bytes) {
  const num = Number(bytes || 0);
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(num) / Math.log(1024)), units.length - 1);
  const value = num / Math.pow(1024, idx);
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(idx >= 3 ? 2 : 1)} ${units[idx]}`;
}

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatTimeOnly(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getFileTypeInfo(file) {
  const mime = file.mimeType || '';
  const name = (file.name || '').toLowerCase();

  if (mime === 'application/vnd.google-apps.folder') return { label: 'DIR', cls: 'folder' };
  if (mime === 'application/vnd.google-apps.shortcut') return { label: 'LINK', cls: 'other' };
  if (mime.startsWith('video/') || /\.(mp4|mov|mkv|avi)$/.test(name)) return { label: 'MP4', cls: 'video' };
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic)$/.test(name)) return { label: 'IMG', cls: 'image' };
  if (/zip|rar|7z|tar|gz/.test(mime) || /\.(zip|rar|7z|tar|gz)$/.test(name)) return { label: 'ZIP', cls: 'archive' };
  if (mime.includes('spreadsheet') || /\.(xlsx?|csv)$/.test(name)) return { label: 'XLSX', cls: 'doc' };
  if (mime.includes('presentation') || /\.(pptx?|key)$/.test(name)) return { label: 'PPTX', cls: 'slide' };
  if (mime.includes('pdf') || name.endsWith('.pdf')) return { label: 'PDF', cls: 'slide' };
  if (mime.includes('document') || /\.(docx?|txt|md)$/.test(name)) return { label: 'DOC', cls: 'doc' };
  return { label: 'FILE', cls: 'other' };
}

/* ==========================================================================
   Toast Notifications
   ========================================================================== */

function showToast(message, type = 'safe') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, 4200);
}

/* ==========================================================================
   View & Theme Rendering
   ========================================================================== */

function switchView(viewName, scrollTargetId = null, tabName = null) {
  state.activeView = viewName;

  const resolvedTab = tabName || (viewName === 'overview' ? 'overview' : 'more');
  document.documentElement.dataset.mobileTab = resolvedTab;

  document.querySelectorAll('.view-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `view-${viewName}`);
  });

  // Desktop sidebar active state
  document.querySelectorAll('.sidebar [data-view]').forEach((btn) => {
    const matchesView = btn.dataset.view === viewName;
    const isScrollShortcut = Boolean(btn.dataset.scrollTarget);
    if (scrollTargetId) {
      btn.classList.toggle('active', matchesView && btn.dataset.scrollTarget === scrollTargetId);
    } else {
      btn.classList.toggle('active', matchesView && !isScrollShortcut);
    }
  });

  // Mobile 5-tab bottom nav active state
  document.querySelectorAll('.mobile-nav [data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === resolvedTab);
  });

  if (viewName === 'history') {
    renderHistoryView().catch(() => {});
  }

  const isMobile = window.matchMedia('(max-width: 960px)').matches;
  if (scrollTargetId && !isMobile) {
    requestAnimationFrame(() => {
      document.getElementById(scrollTargetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  } else {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

function updateThemeControls({ mode }) {
  const labels = { light: '淺色', dark: '深色', system: '系統' };
  document.querySelectorAll('[data-theme-set]').forEach((btn) => {
    const active = btn.dataset.themeSet === mode;
    btn.setAttribute('aria-pressed', String(active));
    if (btn.classList.contains('btn')) {
      btn.classList.toggle('btn-primary', active);
    }
  });
  const mobileLabel = document.getElementById('mobile-theme-label');
  if (mobileLabel) mobileLabel.textContent = labels[mode] || '系統';
}

/* ==========================================================================
   Main UI Render (Reads from IndexedDB State — Works Offline!)
   ========================================================================== */

function renderAll() {
  const { meta, files } = state;
  const stats = meta.syncStats || {
    channelACount: 0,
    channelBCount: 0,
    excludedCount: 0,
    channelABytes: 0,
    permissionsAvailable: false,
    permissionsSampleCount: 0,
  };
  const quota = meta.storageQuota || {};
  const user = meta.user || null;
  const tokenState = getTokenState();
  const clientIdReady = isClientIdConfigured();

  // Client ID setup banner (inside M1 verify view)
  const clientIdBanner = document.getElementById('client-id-banner');
  if (clientIdBanner) clientIdBanner.hidden = clientIdReady;

  // Offline / Cache status banner & topbar pill
  const isOnline = navigator.onLine;
  const statusDot = document.getElementById('status-dot');
  const statusText = document.getElementById('cache-status-text');
  const offlineBanner = document.getElementById('offline-banner');
  const offlineTitle = document.getElementById('offline-banner-title');
  const offlineDesc = document.getElementById('offline-banner-desc');

  if (state.syncing) {
    statusDot.className = 'status-dot syncing';
    statusText.textContent = '更新中…';
  } else if (meta.lastSyncAt) {
    statusDot.className = `status-dot ${isOnline ? 'online' : 'offline'}`;
    statusText.textContent = `已暫存 ${files.length.toLocaleString()} 個檔案 · ${formatTimeOnly(meta.lastSyncAt)} 更新`;
  } else {
    statusDot.className = `status-dot ${isOnline ? '' : 'offline'}`;
    statusText.textContent = isOnline ? '尚未同步' : '目前離線 · 尚無暫存資料';
  }

  if (!isOnline || (meta.lastSyncAt && !tokenState.isValid)) {
    offlineBanner.hidden = false;
    if (!isOnline) {
      offlineTitle.textContent = `目前沒有網路，看的是上次存下來的資料（截至 ${formatDateTime(meta.lastSyncAt)}）`;
      offlineDesc.textContent = '恢復連線後點右上角「立即同步」就會更新最新資料。';
    } else {
      offlineTitle.textContent = `目前看的是上次存下來的資料（截至 ${formatDateTime(meta.lastSyncAt)}）`;
      offlineDesc.textContent = '可以直接瀏覽，需要最新資料再點右上角「立即同步」。';
    }
  } else {
    offlineBanner.hidden = true;
  }

  // M3 scope upgrade guidance banner (shown when previously synced under read-only scope)
  const reauthBanner = document.getElementById('m3-reauth-banner');
  const grantedScopes = String(meta.lastGrantedScope || '').split(/\s+/).filter(Boolean);
  const hasFullDriveScope = grantedScopes.includes(APP_CONFIG.OAUTH_SCOPE);
  const hasCachedData = Boolean(meta.lastSyncAt || files.length > 0);
  if (reauthBanner) {
    reauthBanner.hidden = !(hasCachedData && !hasFullDriveScope);
  }
  const settingsPermEl = document.getElementById('settings-permission-status');
  if (settingsPermEl) {
    if (!hasCachedData) {
      settingsPermEl.textContent = '尚未登入授權';
    } else if (hasFullDriveScope) {
      settingsPermEl.textContent = '完整整理權限（移到垃圾桶、移動、分享、上傳）';
    } else {
      settingsPermEl.textContent = '舊版唯讀權限（請點上方「重新授權整理功能」）';
    }
  }

  // Account pill
  const authDot = document.getElementById('auth-dot');
  const emailText = document.getElementById('account-email-text');
  if (user?.emailAddress) {
    authDot.className = `status-dot ${tokenState.isValid ? 'online' : 'offline'}`;
    emailText.textContent = user.emailAddress;
  } else {
    authDot.className = 'status-dot';
    emailText.textContent = '一鍵登入';
  }

  // Sidebar counts
  const navTotal = document.getElementById('nav-pill-total');
  if (navTotal) navTotal.textContent = meta.lastSyncAt ? `${files.length.toLocaleString()} 個` : '檢查';

  const sidebarExcluded = document.getElementById('sidebar-excluded-count');
  if (sidebarExcluded) {
    sidebarExcluded.textContent = `${stats.excludedCount.toLocaleString()} 個`;
  }
  const mobileExcluded = document.getElementById('mobile-excluded-count');
  if (mobileExcluded) {
    mobileExcluded.textContent = `${stats.excludedCount.toLocaleString()} 個`;
  }

  // Update M2 Visual Dashboard from REAL IndexedDB data
  const analysis = analyzeDriveData(files, meta);
  updateVisualDashboard(analysis);

  // M1 Verification View KPIs (real IndexedDB data)
  const usedBytes = Number(stats.channelABytes || 0);
  const limitBytes = Number(quota.limit || 0);
  const pct = limitBytes > 0 ? Math.min(100, Math.round((usedBytes / limitBytes) * 100)) : 0;
  const offset = RING_CIRCUMFERENCE * (1 - pct / 100);

  document.getElementById('storage-ring-arc').style.strokeDashoffset = String(offset.toFixed(2));
  document.getElementById('storage-ring-pct').textContent = `${pct}%`;
  document.getElementById('kpi-storage-used').innerHTML =
    `${escapeHtml(formatBytes(usedBytes))} <span class="unit">/ ${limitBytes > 0 ? escapeHtml(formatBytes(limitBytes)) : '—'}</span>`;

  document.getElementById('kpi-channel-a').innerHTML = `${stats.channelACount.toLocaleString()} <span class="unit">個</span>`;
  document.getElementById('kpi-channel-b').innerHTML = `${stats.channelBCount.toLocaleString()} <span class="unit">個</span>`;
  document.getElementById('kpi-excluded').innerHTML = `${stats.excludedCount.toLocaleString()} <span class="unit">個</span>`;

  document.getElementById('verify-count-a').textContent = stats.channelACount.toLocaleString();
  document.getElementById('verify-bytes-a').textContent = formatBytes(usedBytes);
  document.getElementById('verify-count-b').textContent = stats.channelBCount.toLocaleString();
  document.getElementById('verify-count-excluded').textContent = stats.excludedCount.toLocaleString();

  const excludedNote = document.getElementById('verify-excluded-note');
  if (stats.excludedCountMode === 'incremental_estimate') {
    excludedNote.textContent =
      '增量同步累計已排除筆數（保留上次全量基準＋增量丟棄）；欲核對精準總數可點「強制全量重掃」。';
  } else {
    excludedNote.textContent =
      '兩通道皆不符合之項目已於同步層直接丟棄，不寫入 IndexedDB、不列清單、不計統計。';
  }

  document.getElementById('diag-channel-a-bytes').textContent = meta.lastSyncAt ? formatBytes(usedBytes) : '—';
  document.getElementById('diag-official-drive-usage').textContent =
    quota.usageInDrive ? formatBytes(quota.usageInDrive) : '—';
  document.getElementById('diag-official-total').textContent =
    quota.usage && quota.limit
      ? `${formatBytes(quota.usage)} / ${formatBytes(quota.limit)}`
      : '—';
  document.getElementById('diag-root-id').textContent = meta.rootId || '—';

  const permEl = document.getElementById('diag-permissions-status');
  if (!meta.lastSyncAt) {
    permEl.textContent = '尚未同步';
  } else if (stats.permissionsAvailable) {
    permEl.textContent = `✓ 有回傳（${stats.permissionsSampleCount.toLocaleString()} 筆含 permissions）`;
  } else {
    permEl.textContent = '⚠ 0 筆回傳（請於 M1 回報此現象）';
  }

  const syncBadge = document.getElementById('diag-sync-type-badge');
  if (!meta.lastSyncAt) {
    syncBadge.textContent = '未同步';
    syncBadge.className = 'tag';
  } else if (meta.lastSyncType === 'incremental') {
    syncBadge.textContent = '增量同步（changes.list）';
    syncBadge.className = 'tag safe';
  } else {
    syncBadge.textContent = '全量掃描（files.list）';
    syncBadge.className = 'tag';
  }

  document.getElementById('diag-last-sync-at').textContent = formatDateTime(meta.lastSyncAt);
  document.getElementById('diag-page-token').textContent = meta.startPageToken || '—';

  const delta = meta.lastDeltaSummary;
  if (meta.lastSyncDurationMs !== undefined && meta.lastSyncDurationMs !== null) {
    const sec = (meta.lastSyncDurationMs / 1000).toFixed(2);
    document.getElementById('diag-sync-duration').textContent = delta
      ? `${sec} 秒（處理 ${delta.changesProcessed} 筆變更，移除 ${delta.removedCount} 筆）`
      : `${sec} 秒（全量掃描）`;
  } else {
    document.getElementById('diag-sync-duration').textContent = '—';
  }

  const tokenEl = document.getElementById('diag-token-state');
  if (tokenState.isValid) {
    const mins = Math.ceil(tokenState.remainingMs / 60000);
    tokenEl.textContent = `有效（約剩 ${mins} 分鐘）`;
  } else if (meta.lastSyncAt) {
    tokenEl.textContent = '已過期／未載入（可離線瀏覽快取）';
  } else {
    tokenEl.textContent = '未登入';
  }

  const audit = meta.tokenAudit;
  if (audit) {
    const lastMs = audit.lastRenewalDurationMs ? `${(audit.lastRenewalDurationMs / 1000).toFixed(1)} 秒` : '—';
    document.getElementById('diag-token-audit').textContent =
      `${audit.signInCount} 次登入 · ${audit.renewalCount} 次續期（最近耗時 ${lastMs}）`;
  } else {
    document.getElementById('diag-token-audit').textContent = '0 次登入 · 0 次續期';
  }

  document.getElementById('settings-cache-count').textContent = `${files.length.toLocaleString()} 個`;
}

function renderFileList() {
  const container = document.getElementById('file-list-container');
  const query = state.searchQuery.trim().toLowerCase();

  const filtered = state.files.filter((file) => {
    if (file.channel !== state.channelFilter) return false;
    if (query && !(file.name || '').toLowerCase().includes(query)) return false;
    return true;
  });

  if (state.files.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h3>尚未同步任何檔案</h3>
        <p>點擊右上角「一鍵登入」或「立即同步」進行首次全量掃描，通過雙通道白名單的檔案會快取至 IndexedDB 供離線查閱。</p>
        <button class="btn btn-primary" type="button" id="btn-empty-sync">立即同步驗證</button>
      </div>
    `;
    document.getElementById('btn-empty-sync')?.addEventListener('click', () => handleSync({ forceFull: false }));
    return;
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h3>此通道查無符合項目</h3>
        <p>${query ? `找不到包含「${escapeHtml(query)}」的檔案（若為電腦同步區檔名，找不到即代表白名單隔離成功）。` : '此通道目前沒有檔案。'}</p>
      </div>
    `;
    return;
  }

  // Sort by quotaBytesUsed descending, cap visible cards at 120 for snappy rendering
  const sorted = [...filtered].sort((a, b) => (b.quotaBytesUsed || 0) - (a.quotaBytesUsed || 0));
  const visible = sorted.slice(0, 120);

  const cardsHtml = visible
    .map((file) => {
      const typeInfo = getFileTypeInfo(file);
      const isChannelB = file.channel === 'B';
      const sizeStr = file.quotaBytesUsed > 0 ? formatBytes(file.quotaBytesUsed) : '0 B';
      const modStr = formatDateTime(file.modifiedTime);
      const ownerLabel = isChannelB
        ? `分享者：${escapeHtml(file.sharingUser?.displayName || file.sharingUser?.emailAddress || '外部使用者')}`
        : '通道 A · root 祖先鏈';
      const permCount = Array.isArray(file.permissions) ? file.permissions.length : 0;

      return `
        <article class="file-card">
          <div class="file-card-top">
            <span class="file-type-badge ${typeInfo.cls}">${typeInfo.label}</span>
            <span class="tag ${isChannelB ? 'readonly' : 'safe'}">${isChannelB ? '🔒 僅檢視' : '通道 A'}</span>
          </div>
          <div class="file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</div>
          <div class="file-meta">
            <span class="tabular">${sizeStr}</span>
            <span class="tabular">${modStr}</span>
          </div>
          <div class="file-tags">
            <span class="tag">${ownerLabel}</span>
            ${permCount > 0 ? `<span class="tag">權限 ${permCount} 筆</span>` : ''}
          </div>
        </article>
      `;
    })
    .join('');

  const overflowNote =
    sorted.length > visible.length
      ? `<p class="form-help" style="margin-top: 12px;">顯示前 ${visible.length} 筆（依容量排序），本通道共 ${sorted.length.toLocaleString()} 筆；可使用上方搜尋欄精準查驗特定檔名。</p>`
      : '';

  container.innerHTML = `<div class="file-grid">${cardsHtml}</div>${overflowNote}`;
}

/* ==========================================================================
   Actions: Sync, Sign-In, Sign-Out, Cache Clear, Settings
   ========================================================================== */

async function loadFromIndexedDb() {
  try {
    const [files, meta] = await Promise.all([getAllFiles(), getAllMeta()]);
    state.files = files;
    state.meta = meta;
  } catch (err) {
    showToast(`讀取本機快取失敗：${err.message}`, 'danger');
  }
  renderAll();
}

async function handleSync({ forceFull = false } = {}) {
  if (state.syncing) return;

  if (!navigator.onLine) {
    showToast('目前處於離線狀態，無法連線 Google Drive，請直接檢視快取資料。', 'warn');
    return;
  }

  state.syncing = true;
  const syncBtn = document.getElementById('btn-sync-now');
  const syncLabel = document.getElementById('btn-sync-label');
  const progressBanner = document.getElementById('sync-progress-banner');
  const progressMsg = document.getElementById('sync-progress-msg');

  syncBtn.disabled = true;
  syncLabel.textContent = '同步中…';
  progressBanner.hidden = false;
  renderAll();

  try {
    const result = await runSync({
      forceFull,
      onProgress: (info) => {
        progressMsg.textContent = info.message;
      },
    });

    await loadFromIndexedDb();
    const label = result.syncType === 'incremental' ? '增量同步' : '全量掃描';
    showToast(
      `${label}完成（${(result.durationMs / 1000).toFixed(1)}s）：通道 A ${result.stats.channelACount}、通道 B ${result.stats.channelBCount}、已排除 ${result.stats.excludedCount}。`,
      'safe'
    );
  } catch (err) {
    showToast(err.message || '同步失敗，請稍後再試。', 'danger');
  } finally {
    state.syncing = false;
    syncBtn.disabled = false;
    syncLabel.textContent = '立即同步';
    progressBanner.hidden = true;
    renderAll();
  }
}

async function handleAccountAction() {
  const tokenState = getTokenState();
  if (tokenState.isValid || state.meta.user) {
    // Already signed in or has cached user: jump to settings for sign-out or trigger renewal
    if (!tokenState.isValid) {
      await handleSync({ forceFull: false });
    } else {
      switchView('settings');
    }
    return;
  }

  // Fresh one-click sign-in + initial full scan
  try {
    await requestAccessToken({ prompt: 'select_account', isRenewal: false });
    await handleSync({ forceFull: false });
  } catch (err) {
    showToast(err.message || '登入失敗。', 'danger');
  }
}

async function handleClearCache() {
  await clearAllCache();
  state.files = [];
  state.meta = {};
  renderAll();
  showToast('已清除本機 IndexedDB 快取。', 'safe');
}

async function handleSignOut() {
  await revokeToken();
  await clearAllCache();
  state.files = [];
  state.meta = {};
  renderAll();
  showToast('已登出並完整清除本機 IndexedDB 快取。', 'safe');
}

function hydrateSettingsForm() {
  document.getElementById('input-default-client-id').value = APP_CONFIG.DEFAULT_CLIENT_ID;
  document.getElementById('input-override-client-id').value = getClientIdOverride();
}

/* ==========================================================================
   Bootstrap
   ========================================================================== */

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
        // SW registration may be skipped in restricted previews
      });
    });
  }
}

function bindEvents() {
  // Navigation (Desktop sidebar + Mobile 5-tab bottom nav + More hub tiles)
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.dataset.view, btn.dataset.scrollTarget || null, btn.dataset.tab || null);
    });
  });
  document.querySelectorAll('[data-view-link]').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      switchView(link.dataset.viewLink, null, 'overview');
    });
  });

  // KPI cards tap-to-jump (switches tab on mobile; scrolls to section on desktop)
  document.querySelectorAll('[data-mobile-jump]').forEach((card) => {
    card.addEventListener('click', () => {
      const targetTab = card.dataset.mobileJump;
      const scrollMap = {
        storage: 'section-treemap',
        share: 'section-share-risk',
        cleanup: 'section-duplicates',
      };
      switchView('overview', scrollMap[targetTab] || null, targetTab);
    });
  });

  // Theme controls
  document.querySelectorAll('[data-theme-set]').forEach((btn) => {
    btn.addEventListener('click', () => applyTheme(btn.dataset.themeSet));
  });
  document.getElementById('btn-mobile-theme')?.addEventListener('click', () => cycleThemeMode());

  // Sync & Auth actions
  document.getElementById('btn-sync-now')?.addEventListener('click', () => handleSync({ forceFull: false }));
  document.getElementById('btn-mobile-sync-quick')?.addEventListener('click', () => handleSync({ forceFull: false }));
  document.getElementById('btn-more-sync')?.addEventListener('click', () => handleSync({ forceFull: false }));
  document.getElementById('btn-force-full-scan')?.addEventListener('click', () => handleSync({ forceFull: true }));
  document.getElementById('btn-account-action')?.addEventListener('click', handleAccountAction);
  document.getElementById('btn-goto-settings-from-banner')?.addEventListener('click', () => switchView('settings', null, 'more'));
  document.getElementById('btn-m3-reauth')?.addEventListener('click', async () => {
    try {
      await requestAccessToken({ prompt: 'consent', isRenewal: true });
      await handleSync({ forceFull: false });
      showToast('已完成整理權限授權，現在可以移動、移到垃圾桶、取消公開分享或上傳檔案。', 'safe');
    } catch (err) {
      showToast(err.message || '重新授權失敗，請再試一次。', 'danger');
    }
  });

  // Advanced Settings form
  document.getElementById('client-id-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = document.getElementById('input-override-client-id').value;
    setClientIdOverride(val);
    renderAll();
    showToast(
      val.trim() ? '已儲存本機 Client ID 覆寫。' : '已清除覆寫，恢復使用設定檔預填 Client ID。',
      'safe'
    );
  });

  document.getElementById('btn-reset-client-id')?.addEventListener('click', () => {
    setClientIdOverride('');
    document.getElementById('input-override-client-id').value = '';
    renderAll();
    showToast(`已恢復使用設定檔預填值（${getActiveClientId()}）。`, 'safe');
  });

  document.getElementById('btn-clear-cache')?.addEventListener('click', handleClearCache);
  document.getElementById('btn-sign-out')?.addEventListener('click', handleSignOut);

  // Network online/offline reactivity
  window.addEventListener('online', () => {
    renderAll();
    showToast('網路已恢復，可點擊「立即同步」更新快取。', 'safe');
  });
  window.addEventListener('offline', () => {
    renderAll();
    showToast('已切換為離線模式，仍可正常瀏覽 IndexedDB 快取。', 'warn');
  });

  // Periodic token countdown refresh (every 30s)
  setInterval(() => {
    if (!state.syncing) renderAll();
  }, 30000);
}

async function init() {
  document.documentElement.dataset.mobileTab = 'overview';
  initTheme(updateThemeControls);
  hydrateSettingsForm();
  bindEvents();
  initVisualDashboard({
    onNotify: showToast,
    onTriggerSignIn: handleAccountAction,
    onRequestAction: (actionType, fileIds) => openSafetyGate(actionType, fileIds),
  });
  initM3Ui({
    onNotify: showToast,
    onAfterMutation: async () => {
      try {
        if (navigator.onLine && getTokenState().isValid) {
          await handleSync({ forceFull: false });
        } else {
          await loadFromIndexedDb();
        }
      } catch {
        await loadFromIndexedDb();
      }
      await renderHistoryView();
    },
  });
  registerServiceWorker();
  await loadFromIndexedDb();
  await renderHistoryView();
}

init();
