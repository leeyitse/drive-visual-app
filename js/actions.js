/**
 * Milestone 3 Write Actions & One-Click Undo Engine
 *
 * 硬規則（不可繞過）：
 * - 刪除一律只呼叫 PATCH /files/{id} { trashed: true }，絕不呼叫永久刪除 API
 * - 每個動作送出 API 前都經過 safety-gate.js 二次白名單校驗
 * - 每筆操作都寫入 IndexedDB history 紀錄，支援一鍵復原與批次部份失敗明細
 * - 上傳預設不分享；連結公開必須通過紅色二次確認
 */

import { APP_CONFIG } from './config.js?v=20261228j';
import { ensureAccessToken } from './auth.js?v=20261228j';
import { addHistoryEntry, getAllFiles, getAllMeta, updateHistoryEntry } from './db.js?v=20261228j';
import { validateUploadPlan, validateWriteBatch } from './safety-gate.js?v=20261228j';

async function driveRequest(url, options, token) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const err = await res.json();
      if (err?.error?.message) msg = `${res.status}: ${err.error.message}`;
    } catch {
      // Ignore non-JSON body
    }
    const error = new Error(msg);
    error.status = res.status;
    throw error;
  }

  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function makeHistoryId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * 1. Move selected Channel A files to Trash (trashed=true ONLY; NEVER permanent delete).
 */
export async function executeTrashFiles(fileIds) {
  const [files, meta] = await Promise.all([getAllFiles(), getAllMeta()]);
  const gate = validateWriteBatch('trash', fileIds, files, meta.rootId);
  if (gate.allowed.length === 0) {
    throw new Error(gate.blocked[0]?.reason || '沒有符合條件的檔案可以移到垃圾桶');
  }

  const { accessToken } = await ensureAccessToken({ isRenewal: true });
  const succeeded = [];
  const failed = [];

  for (const file of gate.allowed) {
    try {
      await driveRequest(
        `${APP_CONFIG.DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trashed: true }),
        },
        accessToken
      );
      succeeded.push({ fileId: file.id, name: file.name });
    } catch (err) {
      failed.push({ fileId: file.id, name: file.name, reason: err.message });
    }
  }

  let historyEntry = null;
  if (succeeded.length > 0) {
    historyEntry = await addHistoryEntry({
      id: makeHistoryId('trash'),
      type: 'trash',
      title: `移到垃圾桶（${succeeded.length} 個檔案）`,
      createdAt: new Date().toISOString(),
      items: succeeded,
      failedOnExecute: failed,
      undone: false,
      undoNote: '復原會把檔案從垃圾桶還原回原本的位置。',
    });
  }

  return { succeeded, failed, blocked: gate.blocked, historyEntry };
}

/**
 * 2. Move selected Channel A files to a verified Channel A destination folder.
 */
export async function executeMoveFiles(fileIds, destinationFolderId, destinationLabel = '') {
  const [files, meta] = await Promise.all([getAllFiles(), getAllMeta()]);
  const gate = validateWriteBatch('move', fileIds, files, meta.rootId, { destinationFolderId });
  if (!gate.destinationValid) {
    throw new Error(gate.destinationReason);
  }
  if (gate.allowed.length === 0) {
    throw new Error(gate.blocked[0]?.reason || '沒有符合條件的檔案可以移動');
  }

  const { accessToken } = await ensureAccessToken({ isRenewal: true });
  const succeeded = [];
  const failed = [];

  for (const file of gate.allowed) {
    const oldParentId = Array.isArray(file.parents) && file.parents[0] ? file.parents[0] : meta.rootId;
    if (oldParentId === destinationFolderId) {
      failed.push({ fileId: file.id, name: file.name, reason: '檔案已經在這個資料夾裡' });
      continue;
    }

    try {
      const url = new URL(`${APP_CONFIG.DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}`);
      url.searchParams.set('addParents', destinationFolderId);
      if (oldParentId) url.searchParams.set('removeParents', oldParentId);
      url.searchParams.set('fields', 'id,parents');

      await driveRequest(url.toString(), { method: 'PATCH' }, accessToken);
      succeeded.push({
        fileId: file.id,
        name: file.name,
        oldParentId,
        newParentId: destinationFolderId,
      });
    } catch (err) {
      failed.push({ fileId: file.id, name: file.name, reason: err.message });
    }
  }

  let historyEntry = null;
  if (succeeded.length > 0) {
    historyEntry = await addHistoryEntry({
      id: makeHistoryId('move'),
      type: 'move',
      title: `移到 ${destinationLabel || '指定資料夾'}（${succeeded.length} 個檔案）`,
      createdAt: new Date().toISOString(),
      items: succeeded,
      failedOnExecute: failed,
      undone: false,
      undoNote: '復原只會把檔案移回原本的資料夾，期間別人修改過的內容不會回溯。',
    });
  }

  return { succeeded, failed, blocked: gate.blocked, historyEntry };
}

/**
 * 3. Revoke public ('anyone') link permissions on selected Channel A files.
 */
export async function executeRevokePublicShares(fileIds) {
  const [files, meta] = await Promise.all([getAllFiles(), getAllMeta()]);
  const gate = validateWriteBatch('revoke_public', fileIds, files, meta.rootId);
  if (gate.allowed.length === 0) {
    throw new Error(gate.blocked[0]?.reason || '沒有開啟公開連結的檔案可以取消');
  }

  const { accessToken } = await ensureAccessToken({ isRenewal: true });
  const succeeded = [];
  const failed = [];

  for (const file of gate.allowed) {
    const publicPerms = (file.permissions || []).filter((p) => p && p.type === 'anyone' && p.id);
    const removedPermissions = [];

    for (const perm of publicPerms) {
      try {
        await driveRequest(
          `${APP_CONFIG.DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}/permissions/${encodeURIComponent(perm.id)}`,
          { method: 'DELETE' },
          accessToken
        );
        removedPermissions.push({
          type: perm.type,
          role: perm.role || 'reader',
        });
      } catch (err) {
        failed.push({ fileId: file.id, name: file.name, reason: err.message });
      }
    }

    if (removedPermissions.length > 0) {
      succeeded.push({
        fileId: file.id,
        name: file.name,
        removedPermissions,
      });
    }
  }

  let historyEntry = null;
  if (succeeded.length > 0) {
    historyEntry = await addHistoryEntry({
      id: makeHistoryId('revoke'),
      type: 'revoke_public',
      title: `取消公開連結（${succeeded.length} 個檔案）`,
      createdAt: new Date().toISOString(),
      items: succeeded,
      failedOnExecute: failed,
      undone: false,
      undoNote: '復原會重新建立原本的分享權限。',
    });
  }

  return { succeeded, failed, blocked: gate.blocked, historyEntry };
}

/**
 * 4. Upload local files into a verified Channel A folder + optional sharing (default: none).
 */
export async function executeUploadAndShare(uploadItems, destinationFolderId, destinationLabel, shareConfig = {}) {
  const [files, meta] = await Promise.all([getAllFiles(), getAllMeta()]);
  const check = validateUploadPlan(uploadItems, destinationFolderId, files, meta.rootId, shareConfig);
  if (!check.ok) {
    throw new Error(check.reason);
  }

  const { accessToken } = await ensureAccessToken({ isRenewal: true });
  const succeeded = [];
  const failed = [];
  const shareMode = shareConfig.mode || 'none';

  for (const item of uploadItems) {
    const targetName = (item.targetName || item.file.name).trim();
    try {
      const metadata = {
        name: targetName,
        parents: [destinationFolderId],
      };

      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
      form.append('file', item.file);

      const uploaded = await driveRequest(
        `${APP_CONFIG.DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,parents,mimeType,quotaBytesUsed,modifiedTime`,
        {
          method: 'POST',
          body: form,
        },
        accessToken
      );

      let createdPermission = null;
      if (shareMode === 'email' && shareConfig.email) {
        const permRes = await driveRequest(
          `${APP_CONFIG.DRIVE_API_BASE}/files/${encodeURIComponent(uploaded.id)}/permissions?fields=id,type,role,emailAddress`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              type: 'user',
              role: shareConfig.role === 'writer' ? 'writer' : 'reader',
              emailAddress: shareConfig.email.trim(),
            }),
          },
          accessToken
        );
        createdPermission = permRes;
      } else if (shareMode === 'public' && shareConfig.publicDoubleConfirmed === true) {
        const permRes = await driveRequest(
          `${APP_CONFIG.DRIVE_API_BASE}/files/${encodeURIComponent(uploaded.id)}/permissions?fields=id,type,role`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              type: 'anyone',
              role: shareConfig.role === 'writer' ? 'writer' : 'reader',
            }),
          },
          accessToken
        );
        createdPermission = permRes;
      }

      succeeded.push({
        fileId: uploaded.id,
        name: uploaded.name,
        destinationFolderId,
        createdPermission,
      });
    } catch (err) {
      failed.push({ name: targetName, reason: err.message });
    }
  }

  let historyEntry = null;
  if (succeeded.length > 0) {
    const shareText =
      shareMode === 'public'
        ? '並開啟公開連結'
        : shareMode === 'email'
          ? `並分享給 ${shareConfig.email.trim()}`
          : '（未分享）';

    historyEntry = await addHistoryEntry({
      id: makeHistoryId('upload'),
      type: 'upload',
      title: `上傳 ${succeeded.length} 個檔案至 ${destinationLabel || '我的雲端硬碟'}${shareText}`,
      createdAt: new Date().toISOString(),
      items: succeeded,
      failedOnExecute: failed,
      undone: false,
      undoNote: '復原會收回剛建立的分享權限，並將上傳的檔案移到垃圾桶。',
    });
  }

  return { succeeded, failed, historyEntry };
}

/**
 * 5. One-Click Undo for any recorded history entry (item-by-item with partial failure reporting).
 */
export async function executeUndoHistory(historyEntry) {
  if (!historyEntry || historyEntry.undone) {
    throw new Error('這筆紀錄已經復原過了');
  }

  const { accessToken } = await ensureAccessToken({ isRenewal: true });
  const succeeded = [];
  const failed = [];

  for (const item of historyEntry.items || []) {
    try {
      if (historyEntry.type === 'trash') {
        await driveRequest(
          `${APP_CONFIG.DRIVE_API_BASE}/files/${encodeURIComponent(item.fileId)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ trashed: false }),
          },
          accessToken
        );
        succeeded.push(item);
      } else if (historyEntry.type === 'move') {
        const url = new URL(`${APP_CONFIG.DRIVE_API_BASE}/files/${encodeURIComponent(item.fileId)}`);
        if (item.oldParentId) url.searchParams.set('addParents', item.oldParentId);
        if (item.newParentId) url.searchParams.set('removeParents', item.newParentId);
        url.searchParams.set('fields', 'id,parents');
        await driveRequest(url.toString(), { method: 'PATCH' }, accessToken);
        succeeded.push(item);
      } else if (historyEntry.type === 'revoke_public') {
        for (const perm of item.removedPermissions || []) {
          await driveRequest(
            `${APP_CONFIG.DRIVE_API_BASE}/files/${encodeURIComponent(item.fileId)}/permissions`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: perm.type, role: perm.role || 'reader' }),
            },
            accessToken
          );
        }
        succeeded.push(item);
      } else if (historyEntry.type === 'upload') {
        if (item.createdPermission?.id) {
          await driveRequest(
            `${APP_CONFIG.DRIVE_API_BASE}/files/${encodeURIComponent(item.fileId)}/permissions/${encodeURIComponent(item.createdPermission.id)}`,
            { method: 'DELETE' },
            accessToken
          );
        }
        await driveRequest(
          `${APP_CONFIG.DRIVE_API_BASE}/files/${encodeURIComponent(item.fileId)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ trashed: true }),
          },
          accessToken
        );
        succeeded.push(item);
      }
    } catch (err) {
      failed.push({ fileId: item.fileId, name: item.name, reason: err.message });
    }
  }

  const updated = {
    ...historyEntry,
    undone: failed.length === 0,
    undoneAt: new Date().toISOString(),
    undoResult: {
      succeededCount: succeeded.length,
      failed,
    },
  };
  await updateHistoryEntry(updated);

  return { succeeded, failed, updated };
}
