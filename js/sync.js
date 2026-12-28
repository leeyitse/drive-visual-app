/**
 * Google Drive Read-Only Sync Engine (Milestone 1)
 *
 * - 全程僅發送 HTTP GET 請求至 Drive API v3（無寫入、無刪除、無移動、無改分享）
 * - 首次全量掃描：取得 rootId + about.storageQuota + changes.getStartPageToken + files.list
 * - 後續增量同步：changes.list(includeRemoved=true)
 * - 雙通道白名單：於同步層過濾，電腦同步區與孤兒檔直接丟棄，絕不寫入 IndexedDB
 */

import { APP_CONFIG } from './config.js?v=20261228g';
import { ensureAccessToken } from './auth.js?v=20261228g';
import { getAllFiles, getAllMeta, replaceAllFiles, setMetaBatch } from './db.js?v=20261228g';
import { applyIncrementalChanges, classifyFilesDualChannel } from './whitelist.js?v=20261228g';

const FILE_FIELDS = [
  'id',
  'name',
  'mimeType',
  'parents',
  'ownedByMe',
  'sharedWithMeTime',
  'sharingUser(displayName,emailAddress)',
  'quotaBytesUsed',
  'modifiedTime',
  'md5Checksum',
  'sha256Checksum',
  'trashed',
  'shortcutDetails(targetId,targetMimeType)',
  'capabilities(canTrash,canMoveItemWithinDrive,canShare)',
  'permissions(id,type,role,emailAddress,displayName,domain)',
].join(',');

/**
 * Strictly read-only GET wrapper for Drive API v3.
 */
async function driveGet(path, params, token) {
  const url = new URL(`${APP_CONFIG.DRIVE_API_BASE}${path}`);
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const errJson = await response.json();
      if (errJson?.error?.message) {
        detail = `${response.status}: ${errJson.error.message}`;
      }
    } catch {
      // Ignore JSON parse errors
    }
    const err = new Error(`Drive API 查詢失敗（${detail}）`);
    err.status = response.status;
    throw err;
  }

  return response.json();
}

async function fetchDriveAboutAndRoot(token) {
  const [about, rootFile] = await Promise.all([
    driveGet(
      '/about',
      {
        fields: 'user(displayName,emailAddress,photoLink),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)',
      },
      token
    ),
    driveGet('/files/root', { fields: 'id,name' }, token),
  ]);

  return {
    user: about.user || null,
    storageQuota: about.storageQuota || null,
    rootId: rootFile.id,
  };
}

async function fetchFullFileList(token, onProgress) {
  const allFiles = [];
  let pageToken = null;
  let pageCount = 0;

  do {
    pageCount += 1;
    onProgress?.({
      phase: 'scanning',
      message: `全量掃描中（第 ${pageCount} 頁，已讀取 ${allFiles.length.toLocaleString()} 筆中繼資料）…`,
      fetched: allFiles.length,
    });

    const data = await driveGet(
      '/files',
      {
        q: 'trashed = false',
        spaces: 'drive',
        pageSize: 1000,
        fields: `nextPageToken,files(${FILE_FIELDS})`,
        pageToken,
      },
      token
    );

    if (Array.isArray(data.files)) {
      allFiles.push(...data.files);
    }
    pageToken = data.nextPageToken || null;
  } while (pageToken);

  return allFiles;
}

async function fetchIncrementalChanges(token, startPageToken, onProgress) {
  const changes = [];
  let pageToken = startPageToken;
  let newStartPageToken = null;
  let pageCount = 0;

  while (pageToken) {
    pageCount += 1;
    onProgress?.({
      phase: 'incremental',
      message: `增量同步中（第 ${pageCount} 頁，已擷取 ${changes.length.toLocaleString()} 筆變更）…`,
      fetched: changes.length,
    });

    const data = await driveGet(
      '/changes',
      {
        pageToken,
        includeRemoved: 'true',
        spaces: 'drive',
        pageSize: 1000,
        fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${FILE_FIELDS}))`,
      },
      token
    );

    if (Array.isArray(data.changes)) {
      changes.push(...data.changes);
    }

    if (data.newStartPageToken) {
      newStartPageToken = data.newStartPageToken;
    }
    pageToken = data.nextPageToken || null;
  }

  return { changes, newStartPageToken };
}

/**
 * Runs either an initial full scan (with startPageToken capture) or an incremental sync.
 *
 * @param {{ forceFull?: boolean, onProgress?: (info: object) => void }} options
 */
export async function runSync({ forceFull = false, onProgress } = {}) {
  const startedAt = performance.now();
  const prevMeta = await getAllMeta();
  const hadPreviousSync = Boolean(prevMeta.startPageToken && prevMeta.rootId);

  onProgress?.({
    phase: 'auth',
    message: '確認 Google 唯讀授權（drive.metadata.readonly）…',
  });

  const { accessToken, renewed, durationMs: authDurationMs } = await ensureAccessToken({
    isRenewal: hadPreviousSync,
  });

  onProgress?.({
    phase: 'root',
    message: '取得「我的雲端硬碟」root ID 與官方容量資訊…',
  });

  const { user, storageQuota, rootId } = await fetchDriveAboutAndRoot(accessToken);

  const shouldRunIncremental = !forceFull && hadPreviousSync && prevMeta.rootId === rootId;

  let acceptedFiles;
  let stats;
  let nextStartPageToken;
  let syncType;
  let deltaSummary = null;

  if (!shouldRunIncremental) {
    syncType = 'full';
    // Capture startPageToken BEFORE full list so concurrent edits aren't missed
    const tokenRes = await driveGet('/changes/startPageToken', {}, accessToken);
    nextStartPageToken = tokenRes.startPageToken;

    const rawFiles = await fetchFullFileList(accessToken, onProgress);

    onProgress?.({
      phase: 'filtering',
      message: '執行雙通道白名單追溯（排除電腦同步區與孤兒檔）…',
    });

    const classified = classifyFilesDualChannel(rawFiles, rootId);
    acceptedFiles = classified.acceptedFiles;
    stats = {
      ...classified.stats,
      excludedCountMode: 'exact_full_scan',
    };
  } else {
    syncType = 'incremental';
    const { changes, newStartPageToken } = await fetchIncrementalChanges(
      accessToken,
      prevMeta.startPageToken,
      onProgress
    );
    nextStartPageToken = newStartPageToken || prevMeta.startPageToken;

    onProgress?.({
      phase: 'filtering',
      message: '套用增量變更並重驗雙通道白名單…',
    });

    const existingFiles = await getAllFiles();
    const prevExcluded = prevMeta.syncStats?.excludedCount || 0;
    const incremental = applyIncrementalChanges(existingFiles, changes, rootId, prevExcluded);
    acceptedFiles = incremental.acceptedFiles;
    stats = incremental.stats;
    deltaSummary = incremental.deltaSummary;
  }

  onProgress?.({
    phase: 'caching',
    message: `寫入 IndexedDB 本機快取（僅通道 A＋B，共 ${acceptedFiles.length.toLocaleString()} 筆）…`,
  });

  await replaceAllFiles(acceptedFiles);

  const durationMs = Math.round(performance.now() - startedAt);
  const syncedAt = new Date().toISOString();

  await setMetaBatch({
    rootId,
    startPageToken: nextStartPageToken,
    lastSyncAt: syncedAt,
    lastSyncType: syncType,
    lastSyncDurationMs: durationMs,
    storageQuota,
    user,
    syncStats: stats,
    lastDeltaSummary: deltaSummary,
  });

  return {
    syncType,
    syncedAt,
    durationMs,
    renewed,
    authDurationMs: authDurationMs || 0,
    rootId,
    user,
    storageQuota,
    stats,
    deltaSummary,
    files: acceptedFiles,
  };
}
