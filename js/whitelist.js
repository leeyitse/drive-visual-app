/**
 * Dual-Channel Whitelist Classifier — Pure Logic Module (Zero DOM / Zero Network)
 *
 * 雙通道白名單規則：
 * - 不靠資料夾名稱比對，先取得「我的雲端硬碟」root ID，建立父子樹（parent map）。
 * - 通道 A「我擁有的」：ownedByMe === true 且祖先鏈可追溯回 rootId（可整理，M1–M2 僅唯讀檢視）。
 * - 通道 B「別人分享給我的」：ownedByMe === false 且有 sharedWithMeTime 或 sharingUser（僅檢視）。
 * - 捷徑（shortcut）：以 shortcutDetails.targetId 指向的原檔判定通道。
 * - 兩通道皆不符者（電腦同步區、孤兒檔）：於同步層直接丟棄，不寫入快取、不列入清單、不計容量。
 */

const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

/**
 * Checks whether a file's ancestor chain traces back to My Drive rootId.
 * Uses cycle detection + memoization for O(N) performance on large Drives.
 */
export function tracesToRoot(fileId, fileMap, rootId, memo = new Map(), visiting = new Set()) {
  if (!fileId || !rootId) return false;
  if (fileId === rootId) return true;
  if (memo.has(fileId)) return memo.get(fileId);
  if (visiting.has(fileId)) return false; // Guard against parent cycles

  const file = fileMap.get(fileId);
  if (!file || !Array.isArray(file.parents) || file.parents.length === 0) {
    memo.set(fileId, false);
    return false;
  }

  visiting.add(fileId);
  let reachesRoot = false;
  for (const parentId of file.parents) {
    if (parentId === rootId || tracesToRoot(parentId, fileMap, rootId, memo, visiting)) {
      reachesRoot = true;
      break;
    }
  }
  visiting.delete(fileId);

  memo.set(fileId, reachesRoot);
  return reachesRoot;
}

function isSharedWithMe(file) {
  return (
    file.ownedByMe === false &&
    (Boolean(file.sharedWithMeTime) || Boolean(file.sharingUser))
  );
}

/**
 * Determines the channel ('A' | 'B' | 'EXCLUDED') for a single raw file,
 * resolving shortcut targetId chains safely.
 */
function resolveChannel(file, fileMap, rootId, rootMemo, shortcutVisited = new Set()) {
  if (!file || file.trashed === true) return 'EXCLUDED';

  // Ignore the root folder itself if ever returned in a list
  if (file.id === rootId) return 'EXCLUDED';

  // Shortcut rule: classify by targetId's underlying file
  if (file.mimeType === SHORTCUT_MIME && file.shortcutDetails?.targetId) {
    const targetId = file.shortcutDetails.targetId;
    if (shortcutVisited.has(file.id)) {
      return 'EXCLUDED';
    }
    shortcutVisited.add(file.id);

    const targetFile = fileMap.get(targetId);
    if (targetFile) {
      return resolveChannel(targetFile, fileMap, rootId, rootMemo, shortcutVisited);
    }

    // Target not in Drive fileMap (e.g. deleted, inaccessible, or outside My Drive):
    // Only keep if the shortcut itself was explicitly shared with the user (Channel B);
    // otherwise safely drop so shortcuts to Computers sync never leak in.
    if (isSharedWithMe(file)) {
      return 'B';
    }
    return 'EXCLUDED';
  }

  // Channel A: owned by me AND ancestor chain traces back to My Drive root
  if (file.ownedByMe === true && tracesToRoot(file.id, fileMap, rootId, rootMemo)) {
    return 'A';
  }

  // Channel B: owned by someone else AND shared with me (read-only view channel)
  if (isSharedWithMe(file)) {
    return 'B';
  }

  // Neither Channel A nor Channel B (Computers sync zone, orphan files, etc.) -> DROP
  return 'EXCLUDED';
}

/**
 * Strips raw Drive file down to the sanitized metadata record stored in IndexedDB.
 */
function sanitizeAcceptedFile(raw, channel) {
  const quotaBytesUsed = Number(raw.quotaBytesUsed || 0);
  const permissions = Array.isArray(raw.permissions) ? raw.permissions : null;

  return {
    id: raw.id,
    name: raw.name || '(未命名)',
    mimeType: raw.mimeType || 'application/octet-stream',
    parents: Array.isArray(raw.parents) ? raw.parents : [],
    ownedByMe: Boolean(raw.ownedByMe),
    sharedWithMeTime: raw.sharedWithMeTime || null,
    sharingUser: raw.sharingUser
      ? {
          displayName: raw.sharingUser.displayName || '',
          emailAddress: raw.sharingUser.emailAddress || '',
        }
      : null,
    quotaBytesUsed: Number.isFinite(quotaBytesUsed) ? quotaBytesUsed : 0,
    modifiedTime: raw.modifiedTime || null,
    md5Checksum: raw.md5Checksum || null,
    sha256Checksum: raw.sha256Checksum || null,
    shortcutDetails: raw.shortcutDetails
      ? {
          targetId: raw.shortcutDetails.targetId || null,
          targetMimeType: raw.shortcutDetails.targetMimeType || null,
        }
      : null,
    capabilities: raw.capabilities
      ? {
          canTrash: Boolean(raw.capabilities.canTrash),
          canMoveItemWithinDrive: Boolean(raw.capabilities.canMoveItemWithinDrive),
          canShare: Boolean(raw.capabilities.canShare),
        }
      : null,
    permissions: permissions
      ? permissions.map((p) => ({
          id: p.id || '',
          type: p.type || '',
          role: p.role || '',
          emailAddress: p.emailAddress || '',
          displayName: p.displayName || '',
          domain: p.domain || '',
        }))
      : null,
    channel,
    readOnly: channel === 'B',
  };
}

/**
 * Classifies all raw Drive files through the Dual-Channel Whitelist.
 * Excluded items (Computers sync / orphans) are dropped immediately and NEVER returned.
 *
 * @param {Array<object>} rawFiles
 * @param {string} rootId
 * @returns {{ acceptedFiles: Array<object>, stats: object }}
 */
export function classifyFilesDualChannel(rawFiles, rootId) {
  const fileMap = new Map();
  for (const raw of rawFiles) {
    if (raw && raw.id && raw.trashed !== true) {
      fileMap.set(raw.id, raw);
    }
  }

  const rootMemo = new Map();
  const acceptedFiles = [];
  let channelACount = 0;
  let channelBCount = 0;
  let excludedCount = 0;
  let channelABytes = 0;
  let permissionsSampleCount = 0;

  for (const raw of fileMap.values()) {
    if (raw.id === rootId) continue;

    const channel = resolveChannel(raw, fileMap, rootId, rootMemo, new Set());

    if (channel === 'A') {
      const sanitized = sanitizeAcceptedFile(raw, 'A');
      acceptedFiles.push(sanitized);
      channelACount += 1;
      channelABytes += sanitized.quotaBytesUsed;
      if (sanitized.permissions && sanitized.permissions.length > 0) {
        permissionsSampleCount += 1;
      }
    } else if (channel === 'B') {
      const sanitized = sanitizeAcceptedFile(raw, 'B');
      acceptedFiles.push(sanitized);
      channelBCount += 1;
      if (sanitized.permissions && sanitized.permissions.length > 0) {
        permissionsSampleCount += 1;
      }
    } else {
      // Excluded (Computers sync / orphan): count only, drop all metadata immediately.
      excludedCount += 1;
    }
  }

  return {
    acceptedFiles,
    stats: {
      channelACount,
      channelBCount,
      excludedCount,
      channelABytes,
      permissionsAvailable: permissionsSampleCount > 0,
      permissionsSampleCount,
    },
  };
}

/**
 * Applies Drive changes.list deltas onto previously cached whitelisted files,
 * re-evaluating ancestor chains so moved folders/files are accurately re-classified.
 *
 * @param {Array<object>} existingFiles - Previously cached Channel A + B files
 * @param {Array<object>} rawChanges - Change objects from Drive changes.list
 * @param {string} rootId
 * @param {number} prevExcludedCount
 * @returns {{ acceptedFiles: Array<object>, stats: object, deltaSummary: object }}
 */
export function applyIncrementalChanges(existingFiles, rawChanges, rootId, prevExcludedCount = 0) {
  const workingMap = new Map();
  for (const file of existingFiles) {
    if (file && file.id) {
      workingMap.set(file.id, file);
    }
  }

  let removedCount = 0;
  let updatedCount = 0;
  let newlyExcludedInDelta = 0;

  for (const change of rawChanges) {
    const fileId = change.fileId || change.file?.id;
    if (!fileId) continue;

    if (change.removed || !change.file || change.file.trashed === true) {
      if (workingMap.delete(fileId)) {
        removedCount += 1;
      }
      continue;
    }

    workingMap.set(fileId, change.file);
    updatedCount += 1;
  }

  const result = classifyFilesDualChannel(Array.from(workingMap.values()), rootId);
  newlyExcludedInDelta = result.stats.excludedCount;

  // Preserve baseline excludedCount from last full scan + any newly excluded items seen in delta
  return {
    acceptedFiles: result.acceptedFiles,
    stats: {
      ...result.stats,
      excludedCount: prevExcludedCount + newlyExcludedInDelta,
      excludedCountMode: 'incremental_estimate',
    },
    deltaSummary: {
      changesProcessed: rawChanges.length,
      removedCount,
      updatedCount,
      newlyExcludedInDelta,
    },
  };
}
