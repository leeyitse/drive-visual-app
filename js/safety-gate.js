/**
 * Safety Gate — Secondary Whitelist & Capabilities Re-verification (Pure Logic Module)
 *
 * 硬規則（不可繞過）：
 * 1. 任何寫入（移到資料夾、移到垃圾桶、取消公開分享、上傳）送出 API 前，一律二次重驗祖先鏈與權限。
 * 2. 只允許「我擁有的檔案」（channel === 'A' 且 ownedByMe === true 且祖先鏈追溯回 rootId）。
 * 3. 別人分享給我的檔案（channel === 'B'）、電腦同步區、孤兒檔一律擋下並說明原因。
 * 4. 上傳目的地不可選電腦同步區，且同名檔案不可自動覆蓋。
 * 5. 開啟「連結公開」分享必須經過明確的紅色二次確認。
 */

import { tracesToRoot } from './whitelist.js?v=20261228k';

const FOLDER_MIME = 'application/vnd.google-apps.folder';

/**
 * Validates a batch of candidate file IDs before any write operation.
 *
 * @param {'trash' | 'move' | 'revoke_public'} actionType
 * @param {Array<string>} fileIds
 * @param {Array<object>} allCachedFiles
 * @param {string} rootId
 * @param {{ destinationFolderId?: string }} [options]
 */
export function validateWriteBatch(actionType, fileIds, allCachedFiles, rootId, options = {}) {
  const fileMap = new Map();
  for (const f of allCachedFiles || []) {
    if (f && f.id) fileMap.set(f.id, f);
  }

  const allowed = [];
  const blocked = [];

  // Validate move destination first
  if (actionType === 'move') {
    const destId = options.destinationFolderId;
    const destCheck = validateDestinationFolder(destId, fileMap, rootId);
    if (!destCheck.valid) {
      return {
        allowed: [],
        blocked: (fileIds || []).map((id) => ({
          id,
          name: fileMap.get(id)?.name || id,
          reason: destCheck.reason,
        })),
        destinationValid: false,
        destinationReason: destCheck.reason,
      };
    }
  }

  for (const id of fileIds || []) {
    const file = fileMap.get(id);
    if (!file) {
      blocked.push({ id, name: id, reason: '找不到檔案紀錄（可能已不在我的雲端硬碟）' });
      continue;
    }

    if (file.channel === 'B' || file.ownedByMe === false) {
      blocked.push({ id, name: file.name, reason: '別人分享給我的檔案只能看，不能整理' });
      continue;
    }

    if (file.channel !== 'A' || !tracesToRoot(file.id, fileMap, rootId)) {
      blocked.push({ id, name: file.name, reason: '不在我的雲端硬碟範圍內（電腦同步區不可動）' });
      continue;
    }

    const caps = file.capabilities || {};
    if (actionType === 'trash' && caps.canTrash === false) {
      blocked.push({ id, name: file.name, reason: '這個檔案沒有移到垃圾桶的權限' });
      continue;
    }
    if (actionType === 'move') {
      if (caps.canMoveItemWithinDrive === false) {
        blocked.push({ id, name: file.name, reason: '這個檔案沒有移動位置的權限' });
        continue;
      }
      if (file.id === options.destinationFolderId) {
        blocked.push({ id, name: file.name, reason: '不能把資料夾移到自己裡面' });
        continue;
      }
    }
    if (actionType === 'revoke_public') {
      if (caps.canShare === false) {
        blocked.push({ id, name: file.name, reason: '這個檔案沒有修改分享權限的資格' });
        continue;
      }
      const publicPerms = (file.permissions || []).filter((p) => p && p.type === 'anyone');
      if (publicPerms.length === 0) {
        blocked.push({ id, name: file.name, reason: '這個檔案目前沒有開啟公開連結' });
        continue;
      }
    }

    allowed.push(file);
  }

  return {
    allowed,
    blocked,
    destinationValid: true,
    destinationReason: '',
  };
}

/**
 * Validates that a target folder for Move or Upload belongs strictly to My Drive (rootId or Channel A folder).
 */
export function validateDestinationFolder(folderId, fileMapOrArray, rootId) {
  if (!rootId) {
    return { valid: false, reason: '尚未取得我的雲端硬碟根目錄，請先同步' };
  }
  if (!folderId) {
    return { valid: false, reason: '請先選擇目的地資料夾' };
  }
  if (folderId === rootId) {
    return { valid: true, reason: '' };
  }

  const fileMap =
    fileMapOrArray instanceof Map
      ? fileMapOrArray
      : new Map((fileMapOrArray || []).filter((f) => f && f.id).map((f) => [f.id, f]));

  const folder = fileMap.get(folderId);
  if (!folder || folder.mimeType !== FOLDER_MIME) {
    return { valid: false, reason: '目的地不是有效的資料夾' };
  }
  if (folder.channel !== 'A' || folder.ownedByMe !== true || !tracesToRoot(folder.id, fileMap, rootId)) {
    return { valid: false, reason: '不可選擇電腦同步區或外部資料夾作為目的地' };
  }

  return { valid: true, reason: '' };
}

/**
 * Returns selectable Channel A folders (plus root) for Move / Upload pickers.
 * Computers sync folders and Channel B folders are NEVER returned.
 */
export function getSelectableDestinationFolders(allCachedFiles, rootId) {
  if (!rootId) return [];
  const fileMap = new Map();
  for (const f of allCachedFiles || []) {
    if (f && f.id) fileMap.set(f.id, f);
  }

  const folders = [{ id: rootId, name: '我的雲端硬碟（根目錄）', path: '/根目錄' }];
  const pathMemo = new Map([[rootId, '']]);

  function resolvePath(id, visiting = new Set()) {
    if (!id || id === rootId) return '';
    if (pathMemo.has(id)) return pathMemo.get(id);
    if (visiting.has(id)) return '';
    const node = fileMap.get(id);
    if (!node) return '';
    visiting.add(id);
    const parentPath = node.parents?.[0] ? resolvePath(node.parents[0], visiting) : '';
    visiting.delete(id);
    const full = `${parentPath}/${node.name || '未命名資料夾'}`;
    pathMemo.set(id, full);
    return full;
  }

  for (const f of fileMap.values()) {
    if (
      f.mimeType === FOLDER_MIME &&
      f.channel === 'A' &&
      f.ownedByMe === true &&
      tracesToRoot(f.id, fileMap, rootId)
    ) {
      const fullPath = resolvePath(f.id);
      folders.push({ id: f.id, name: f.name || '未命名資料夾', path: fullPath || `/${f.name}` });
    }
  }

  return folders.sort((a, b) => {
    if (a.id === rootId) return -1;
    if (b.id === rootId) return 1;
    return a.path.localeCompare(b.path, 'zh-Hant');
  });
}

/**
 * Validates an upload plan: checks destination folder (no Computers sync),
 * checks duplicate filenames (never auto-overwrite), and enforces red double-confirm for public link.
 */
export function validateUploadPlan(uploadItems, destinationFolderId, allCachedFiles, rootId, shareConfig = {}) {
  const destCheck = validateDestinationFolder(destinationFolderId, allCachedFiles, rootId);
  if (!destCheck.valid) {
    return { ok: false, reason: destCheck.reason, collisions: [] };
  }

  if (!Array.isArray(uploadItems) || uploadItems.length === 0) {
    return { ok: false, reason: '請先選擇要上傳的檔案', collisions: [] };
  }

  // Build set of existing filenames inside destinationFolderId
  const existingNames = new Set();
  for (const f of allCachedFiles || []) {
    if (f && f.channel === 'A' && Array.isArray(f.parents) && f.parents.includes(destinationFolderId)) {
      existingNames.add((f.name || '').trim().toLowerCase());
    }
  }

  const collisions = [];
  const seenInBatch = new Set();
  for (const item of uploadItems) {
    const cleanName = (item.targetName || item.name || '').trim();
    const lower = cleanName.toLowerCase();
    if (!cleanName) {
      return { ok: false, reason: '檔案名稱不能空白', collisions: [] };
    }
    if (existingNames.has(lower) || seenInBatch.has(lower)) {
      collisions.push(cleanName);
    }
    seenInBatch.add(lower);
  }

  if (collisions.length > 0) {
    return {
      ok: false,
      reason: `目的地已有同名檔案（${collisions.join('、')}），為避免覆蓋請先改名或換資料夾`,
      collisions,
    };
  }

  const shareMode = shareConfig.mode || 'none';
  if (shareMode === 'email') {
    const email = (shareConfig.email || '').trim();
    if (!email || !email.includes('@')) {
      return { ok: false, reason: '請輸入有效的對象 Email', collisions: [] };
    }
  }

  if (shareMode === 'public' && shareConfig.publicDoubleConfirmed !== true) {
    return {
      ok: false,
      reason: '選擇「連結公開」必須勾選紅色二次確認才能執行',
      collisions: [],
    };
  }

  return { ok: true, reason: '', collisions: [] };
}
