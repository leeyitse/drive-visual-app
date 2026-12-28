/**
 * Real Data Analyzer — Pure Logic Module (Zero DOM / Zero Network)
 *
 * Computes all Milestone 2 visual datasets strictly from whitelisted IndexedDB records:
 * - Storage & KPIs (Channel A quotaBytesUsed ONLY — excludes Computers sync & Channel B)
 * - Category Treemap with real folder drill-down
 * - Share Risk Donut (public / external / internal from real permissions)
 * - Duplicate Groups (exact md5Checksum/sha256Checksum + suspected Google native files)
 * - Dormant Year Timeline (by modifiedTime)
 * - Annotated File Wall items (Channel A + read-only Channel B)
 */

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

const CATEGORY_DEFS = [
  { id: 'cat-video', name: '影片素材', colorKey: 'video' },
  { id: 'cat-archive', name: '壓縮與備份', colorKey: 'archive' },
  { id: 'cat-doc', name: '簡報與 PDF', colorKey: 'doc' },
  { id: 'cat-image', name: '圖片照片', colorKey: 'image' },
  { id: 'cat-other', name: '文件與其他', colorKey: 'other' },
];

export function formatBytes(bytes) {
  const num = Number(bytes || 0);
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(num) / Math.log(1024)), units.length - 1);
  const value = num / Math.pow(1024, idx);
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(idx >= 3 ? 2 : 1)} ${units[idx]}`;
}

export function formatBytesCompactGB(bytes) {
  const num = Number(bytes || 0);
  if (!Number.isFinite(num) || num <= 0) return '0G';
  if (num >= 1024 ** 3) return `${(num / 1024 ** 3).toFixed(1)}G`;
  if (num >= 1024 ** 2) return `${Math.round(num / 1024 ** 2)}M`;
  return `${Math.max(1, Math.round(num / 1024))}K`;
}

function formatDateOnly(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function classifyFileCategory(file) {
  const mime = (file.mimeType || '').toLowerCase();
  const name = (file.name || '').toLowerCase();

  if (mime.startsWith('video/') || /\.(mp4|mov|mkv|avi|webm|m4v|mts)$/.test(name)) {
    return 'cat-video';
  }
  if (
    /zip|rar|7z|tar|gzip|compressed|x-archive|octet-stream/.test(mime) &&
    /\.(zip|rar|7z|tar|gz|tgz|bz2|xz|iso|dmg|bak)$/.test(name)
  ) {
    return 'cat-archive';
  }
  if (/zip|rar|7z|tar|gzip|compressed/.test(mime)) {
    return 'cat-archive';
  }
  if (
    mime.includes('pdf') ||
    mime.includes('presentation') ||
    mime.includes('powerpoint') ||
    mime.includes('document') ||
    mime.includes('msword') ||
    /\.(pdf|pptx?|key|docx?|pages)$/.test(name)
  ) {
    return 'cat-doc';
  }
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|heif|bmp|tiff?|svg|raw|cr2|nef|arw)$/.test(name)) {
    return 'cat-image';
  }
  return 'cat-other';
}

export function getFileTypeBadge(file) {
  const mime = (file.mimeType || '').toLowerCase();
  const name = (file.name || '').toLowerCase();

  if (mime === FOLDER_MIME) return { label: 'DIR', cls: 'folder' };
  if (mime === SHORTCUT_MIME) return { label: 'LINK', cls: 'other' };
  if (mime.startsWith('video/') || /\.(mp4|mov|mkv|avi|webm)$/.test(name)) return { label: 'MP4', cls: 'video' };
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|svg)$/.test(name)) return { label: 'IMG', cls: 'image' };
  if (/zip|rar|7z|tar|gz/.test(mime) || /\.(zip|rar|7z|tar|gz|iso|dmg)$/.test(name)) return { label: 'ZIP', cls: 'archive' };
  if (mime.includes('spreadsheet') || mime.includes('excel') || /\.(xlsx?|csv|numbers)$/.test(name)) return { label: 'XLSX', cls: 'doc' };
  if (mime.includes('presentation') || mime.includes('powerpoint') || /\.(pptx?|key)$/.test(name)) return { label: 'PPTX', cls: 'slide' };
  if (mime.includes('pdf') || name.endsWith('.pdf')) return { label: 'PDF', cls: 'slide' };
  if (mime.includes('document') || mime.includes('word') || /\.(docx?|txt|md)$/.test(name)) return { label: 'DOC', cls: 'doc' };
  return { label: 'FILE', cls: 'other' };
}

/**
 * Classifies a file into the 7 user-facing filter types:
 * image | video | slide | sheet | doc | archive | other
 */
export function classifyFilterFileType(file) {
  const mime = (file.mimeType || '').toLowerCase();
  const name = (file.name || '').toLowerCase();

  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|heif|bmp|tiff?|svg|raw|cr2|nef|arw)$/.test(name)) {
    return 'image';
  }
  if (mime.startsWith('video/') || /\.(mp4|mov|mkv|avi|webm|m4v|mts)$/.test(name)) {
    return 'video';
  }
  if (mime.includes('presentation') || mime.includes('powerpoint') || /\.(pptx?|key|odp)$/.test(name)) {
    return 'slide';
  }
  if (mime.includes('spreadsheet') || mime.includes('excel') || /\.(xlsx?|csv|numbers|ods)$/.test(name)) {
    return 'sheet';
  }
  if (
    mime.includes('document') ||
    mime.includes('msword') ||
    mime.includes('wordprocessingml') ||
    mime.includes('pdf') ||
    /\.(docx?|pdf|txt|md|rtf|pages|odt)$/.test(name)
  ) {
    return 'doc';
  }
  if (
    /zip|rar|7z|tar|gzip|compressed|x-archive/.test(mime) ||
    /\.(zip|rar|7z|tar|gz|tgz|bz2|xz|iso|dmg)$/.test(name)
  ) {
    return 'archive';
  }
  return 'other';
}

const MB = 1024 * 1024;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_YEAR = 365.25 * MS_PER_DAY;

/**
 * Pure combinable 4-axis filter for the File Wall (status + type + time + size + search + chart drills).
 */
export function filterWallFiles(files, filters = {}, now = new Date()) {
  const {
    status = 'all',
    type = 'all',
    time = 'all',
    size = 'all',
    search = '',
    drilledCategoryId = null,
    drilledFolderPath = null,
    activeRiskFilter = null,
    activeYearKey = null,
  } = filters;

  const q = String(search || '').trim().toLowerCase();
  const nowMs = now instanceof Date ? now.getTime() : Date.now();
  const thisYear = new Date(nowMs).getFullYear();

  return (files || []).filter((file) => {
    // 1. Status filter
    if (status === 'owned' && file.channel !== 'A') return false;
    if (status === 'shared_with_me' && file.channel !== 'B') return false;
    if (status === 'public' && !(file.channel === 'A' && file.shareRisk === 'public')) return false;
    if (status === 'public_edit' && !(file.channel === 'A' && file.shareRisk === 'public' && file.isPublicEditable)) {
      return false;
    }
    if (
      status === 'shared_person' &&
      !(file.channel === 'A' && (file.shareRisk === 'external' || file.shareRisk === 'internal'))
    ) {
      return false;
    }
    if (status === 'duplicate' && !(file.channel === 'A' && file.isDuplicate)) return false;
    if (status === 'dormant3y' && !file.isDormant3y) return false;

    // 2. Type filter
    if (type !== 'all' && file.filterType !== type) return false;

    // 3. Time filter (by modifiedTime)
    if (time !== 'all') {
      const modMs = file.modifiedTime ? new Date(file.modifiedTime).getTime() : NaN;
      if (Number.isNaN(modMs)) return false;
      const diffMs = nowMs - modMs;
      const modYear = new Date(modMs).getFullYear();
      if (time === '30d' && !(diffMs >= 0 && diffMs <= 30 * MS_PER_DAY)) return false;
      if (time === 'this_year' && modYear !== thisYear) return false;
      if (time === 'last_year' && modYear !== thisYear - 1) return false;
      if (time === 'over3y' && diffMs < 3 * MS_PER_YEAR) return false;
    }

    // 4. Size filter (by sizeBytes)
    if (size !== 'all') {
      const bytes = Number(file.sizeBytes || 0);
      if (size === 'gt100m' && bytes < 100 * MB) return false;
      if (size === '10m_100m' && !(bytes >= 10 * MB && bytes < 100 * MB)) return false;
      if (size === 'lt10m' && bytes >= 10 * MB) return false;
    }

    // 5. Text search
    if (q && !String(file.name || '').toLowerCase().includes(q) && !String(file.path || '').toLowerCase().includes(q)) {
      return false;
    }

    // 6. Chart drill-downs (Treemap / Share Donut / Timeline)
    if (drilledCategoryId && (file.channel !== 'A' || file.categoryId !== drilledCategoryId)) return false;
    if (drilledFolderPath && (file.channel !== 'A' || file.path !== drilledFolderPath)) return false;
    if (activeRiskFilter && (file.channel !== 'A' || file.shareRisk !== activeRiskFilter)) return false;
    if (activeYearKey && (file.channel !== 'A' || file.yearKey !== activeYearKey)) return false;

    return true;
  });
}

/**
 * Builds folder path map (folderId -> '/Parent/Child') for Channel A items.
 */
function buildFolderPathMap(channelAFiles, rootId) {
  const byId = new Map();
  for (const f of channelAFiles) {
    if (f.mimeType === FOLDER_MIME) {
      byId.set(f.id, f);
    }
  }

  const memo = new Map();
  if (rootId) memo.set(rootId, '');

  function resolvePath(folderId, visiting = new Set()) {
    if (!folderId || folderId === rootId) return '';
    if (memo.has(folderId)) return memo.get(folderId);
    if (visiting.has(folderId)) return '';

    const folder = byId.get(folderId);
    if (!folder) return '';

    visiting.add(folderId);
    const parentId = Array.isArray(folder.parents) ? folder.parents[0] : null;
    const parentPath = parentId ? resolvePath(parentId, visiting) : '';
    visiting.delete(folderId);

    const fullPath = `${parentPath}/${folder.name || '未命名資料夾'}`;
    memo.set(folderId, fullPath);
    return fullPath;
  }

  for (const id of byId.keys()) {
    resolvePath(id);
  }

  return memo;
}

function getFileParentPath(file, folderPathMap, rootId) {
  const parentId = Array.isArray(file.parents) ? file.parents[0] : null;
  if (!parentId || parentId === rootId) return '/根目錄';
  return folderPathMap.get(parentId) || '/根目錄';
}

function getEmailDomain(email) {
  if (!email || !email.includes('@')) return '';
  return email.split('@')[1].toLowerCase().trim();
}

const PERSONAL_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com']);

/**
 * Classifies a Channel A file's highest share risk from real Drive permissions.
 * Returns { risk: 'public' | 'external' | 'internal' | 'none', isPublicEditable: boolean }
 */
export function classifyShareRisk(file, userEmail = '') {
  const perms = Array.isArray(file.permissions) ? file.permissions : [];
  if (perms.length === 0) return { risk: 'none', isPublicEditable: false };

  const ownerEmail = (userEmail || '').toLowerCase().trim();
  const ownerDomain = getEmailDomain(ownerEmail);
  const hasOrgDomain = Boolean(ownerDomain) && !PERSONAL_DOMAINS.has(ownerDomain);

  let hasPublic = false;
  let isPublicEditable = false;
  let hasExternal = false;
  let hasInternal = false;

  for (const p of perms) {
    if (!p || p.role === 'owner') continue;
    const pEmail = (p.emailAddress || '').toLowerCase().trim();
    if (ownerEmail && pEmail && pEmail === ownerEmail) continue;

    if (p.type === 'anyone') {
      hasPublic = true;
      if (p.role === 'writer' || p.role === 'organizer' || p.role === 'fileOrganizer') {
        isPublicEditable = true;
      }
    } else if (p.type === 'domain') {
      hasInternal = true;
    } else if (p.type === 'user' || p.type === 'group') {
      const pDomain = getEmailDomain(pEmail);
      if (hasOrgDomain && pDomain && pDomain === ownerDomain) {
        hasInternal = true;
      } else {
        hasExternal = true;
      }
    }
  }

  if (hasPublic) return { risk: 'public', isPublicEditable };
  if (hasExternal) return { risk: 'external', isPublicEditable: false };
  if (hasInternal) return { risk: 'internal', isPublicEditable: false };
  return { risk: 'none', isPublicEditable: false };
}

/**
 * Main analyzer entry: transforms raw IndexedDB files & meta into complete M2 dashboard model.
 *
 * @param {Array<object>} files - Whitelisted files from IndexedDB (Channel A & B only)
 * @param {object} meta - IndexedDB meta dictionary
 * @param {number} [nowYear] - Optional current year override for deterministic tests
 */
export function analyzeDriveData(files = [], meta = {}, nowYear = new Date().getFullYear()) {
  const hasSyncedData = Boolean(meta?.lastSyncAt);
  const rootId = meta?.rootId || null;
  const userEmail = meta?.user?.emailAddress || '';

  // Defensive channel separation (Computers sync is already dropped at sync layer)
  const channelAAll = files.filter((f) => f && f.channel === 'A');
  const channelBAll = files.filter((f) => f && f.channel === 'B');

  const folderPathMap = buildFolderPathMap(channelAAll, rootId);
  const channelAContent = channelAAll.filter((f) => f.mimeType !== FOLDER_MIME);
  const channelBContent = channelBAll.filter((f) => f.mimeType !== FOLDER_MIME);

  // 1. Storage (Strictly Channel A quotaBytesUsed)
  let usedBytes = 0;
  for (const f of channelAAll) {
    usedBytes += Number(f.quotaBytesUsed || 0);
  }
  const limitBytes = Number(meta?.storageQuota?.limit || 0);
  const storagePercent = limitBytes > 0 ? Math.min(100, Math.round((usedBytes / limitBytes) * 100)) : 0;

  // 2. Category Treemap + Folder Drill-down
  const catBuckets = new Map(
    CATEGORY_DEFS.map((def) => [
      def.id,
      {
        ...def,
        sizeBytes: 0,
        fileCount: 0,
        folderStats: new Map(),
      },
    ])
  );

  // 3. Share Risk counters
  let publicCount = 0;
  let publicEditableCount = 0;
  let externalCount = 0;
  let internalCount = 0;

  // 4. Duplicate grouping maps
  const exactDupMap = new Map(); // checksum -> [files]
  const suspectedDupMap = new Map(); // normalizedName|mime -> [files]

  // 5. Dormant Timeline (7 year buckets: <= nowYear-6 ... nowYear)
  const oldestBucketYear = nowYear - 6;
  const timelineBuckets = [];
  for (let y = oldestBucketYear; y <= nowYear; y += 1) {
    const age = nowYear - y;
    timelineBuckets.push({
      year: y === oldestBucketYear ? `≤${y}` : String(y),
      key: String(y),
      sizeBytes: 0,
      files: 0,
      tier: age >= 5 ? 'old5' : age >= 3 ? 'old3' : 'active',
    });
  }
  const timelineByKey = new Map(timelineBuckets.map((b) => [b.key, b]));
  let dormantCount = 0;
  let dormantBytes = 0;

  // Track per-file annotations
  const fileAnnotations = new Map();

  for (const file of channelAContent) {
    const bytes = Number(file.quotaBytesUsed || 0);
    const categoryId = classifyFileCategory(file);
    const parentPath = getFileParentPath(file, folderPathMap, rootId);

    // Treemap bucket accumulation
    const cat = catBuckets.get(categoryId);
    cat.sizeBytes += bytes;
    cat.fileCount += 1;
    const fStat = cat.folderStats.get(parentPath) || { path: parentPath, sizeBytes: 0, fileCount: 0 };
    fStat.sizeBytes += bytes;
    fStat.fileCount += 1;
    cat.folderStats.set(parentPath, fStat);

    // Share risk classification
    const { risk, isPublicEditable } = classifyShareRisk(file, userEmail);
    if (risk === 'public') {
      publicCount += 1;
      if (isPublicEditable) publicEditableCount += 1;
    } else if (risk === 'external') {
      externalCount += 1;
    } else if (risk === 'internal') {
      internalCount += 1;
    }

    // Duplicate candidates
    const checksum = file.md5Checksum || file.sha256Checksum || null;
    if (checksum && bytes > 0) {
      const list = exactDupMap.get(checksum) || [];
      list.push(file);
      exactDupMap.set(checksum, list);
    } else if (
      !checksum &&
      (file.mimeType || '').startsWith('application/vnd.google-apps.') &&
      file.mimeType !== SHORTCUT_MIME
    ) {
      const normKey = `${(file.name || '').trim().toLowerCase()}|${file.mimeType}`;
      const list = suspectedDupMap.get(normKey) || [];
      list.push(file);
      suspectedDupMap.set(normKey, list);
    }

    // Timeline bucket
    let yearKey = String(nowYear);
    let ageYears = 0;
    if (file.modifiedTime) {
      const d = new Date(file.modifiedTime);
      if (!Number.isNaN(d.getTime())) {
        const y = d.getFullYear();
        ageYears = Math.max(0, nowYear - y);
        const clamped = Math.min(nowYear, Math.max(oldestBucketYear, y));
        yearKey = String(clamped);
      }
    }
    const tBucket = timelineByKey.get(yearKey);
    if (tBucket) {
      tBucket.sizeBytes += bytes;
      tBucket.files += 1;
    }
    if (ageYears >= 3) {
      dormantCount += 1;
      dormantBytes += bytes;
    }

    fileAnnotations.set(file.id, {
      categoryId,
      parentPath,
      risk,
      isPublicEditable,
      yearKey,
      ageYears,
      isExactDup: false,
      isSuspectedDup: false,
    });
  }

  // Finalize Duplicate Groups
  const duplicateGroups = [];
  let exactDupGroupCount = 0;
  let duplicateReclaimableBytes = 0;

  for (const [checksum, groupFiles] of exactDupMap.entries()) {
    if (groupFiles.length < 2) continue;
    exactDupGroupCount += 1;

    // Sort newest modifiedTime first as default keep candidate
    const sorted = [...groupFiles].sort((a, b) => {
      const ta = a.modifiedTime ? new Date(a.modifiedTime).getTime() : 0;
      const tb = b.modifiedTime ? new Date(b.modifiedTime).getTime() : 0;
      return tb - ta;
    });

    const singleBytes = Number(sorted[0].quotaBytesUsed || 0);
    const reclaimBytes = singleBytes * (sorted.length - 1);
    duplicateReclaimableBytes += reclaimBytes;

    for (const f of sorted) {
      const ann = fileAnnotations.get(f.id);
      if (ann) ann.isExactDup = true;
    }

    duplicateGroups.push({
      id: `dup-${checksum.slice(0, 12)}`,
      title: sorted[0].name || '(未命名)',
      reclaimBytes,
      reclaimableLabel: `可空出 ${formatBytes(reclaimBytes)}`,
      plainNote: `這 ${sorted.length} 份內容完全一樣，留一份就好，清掉多餘的可以空出 ${formatBytes(reclaimBytes)}`,
      countLabel: `共 ${sorted.length} 份相同檔案`,
      isSuspected: false,
      items: sorted.map((f, idx) => ({
        id: f.id,
        path: fileAnnotations.get(f.id)?.parentPath || '/根目錄',
        sizeLabel: formatBytes(f.quotaBytesUsed),
        keep: idx === 0,
      })),
    });
  }

  // Sort exact groups by largest reclaimable bytes first
  duplicateGroups.sort((a, b) => b.reclaimBytes - a.reclaimBytes);

  // Append Suspected Google Native Duplicate Groups
  for (const [normKey, groupFiles] of suspectedDupMap.entries()) {
    if (groupFiles.length < 2) continue;

    const sorted = [...groupFiles].sort((a, b) => {
      const ta = a.modifiedTime ? new Date(a.modifiedTime).getTime() : 0;
      const tb = b.modifiedTime ? new Date(b.modifiedTime).getTime() : 0;
      return tb - ta;
    });

    for (const f of sorted) {
      const ann = fileAnnotations.get(f.id);
      if (ann) ann.isSuspectedDup = true;
    }

    duplicateGroups.push({
      id: `sus-${sorted[0].id}`,
      title: sorted[0].name || '(未命名)',
      reclaimBytes: 0,
      reclaimableLabel: '疑似重複',
      plainNote: '檔名與類型相同，線上文件無法比對內容，建議點開確認是否為同一份',
      countLabel: `共 ${sorted.length} 份疑似重複`,
      isSuspected: true,
      items: sorted.map((f, idx) => ({
        id: f.id,
        path: fileAnnotations.get(f.id)?.parentPath || '/根目錄',
        sizeLabel: '線上文件',
        keep: idx === 0,
      })),
    });
  }

  // Finalize Treemap categories sorted by sizeBytes descending
  const totalCatBytes = Array.from(catBuckets.values()).reduce((acc, c) => acc + c.sizeBytes, 0);
  const treemap = Array.from(catBuckets.values())
    .sort((a, b) => b.sizeBytes - a.sizeBytes)
    .map((cat) => {
      const pct = totalCatBytes > 0 ? Number(((cat.sizeBytes / totalCatBytes) * 100).toFixed(1)) : 0;
      const topFolders = Array.from(cat.folderStats.values())
        .sort((a, b) => b.sizeBytes - a.sizeBytes)
        .slice(0, 6);

      const children = topFolders.map((folder, idx) => ({
        id: `${cat.id}-f-${idx}`,
        name: folder.path,
        sizeBytes: folder.sizeBytes,
        sizeLabel: formatBytes(folder.sizeBytes),
        percent: cat.sizeBytes > 0 ? Number(((folder.sizeBytes / cat.sizeBytes) * 100).toFixed(1)) : 0,
        subtitle: `${folder.fileCount.toLocaleString()} 個檔案`,
        colorKey: cat.colorKey,
      }));

      const topFolderNames = topFolders
        .slice(0, 2)
        .map((f) => f.path)
        .join(' · ');

      return {
        id: cat.id,
        name: cat.name,
        sizeBytes: cat.sizeBytes,
        sizeLabel: formatBytes(cat.sizeBytes),
        percent: pct,
        fileCount: cat.fileCount,
        subtitle:
          cat.fileCount > 0
            ? `${topFolderNames ? `${topFolderNames} · ` : ''}${cat.fileCount.toLocaleString()} 個檔案`
            : '0 個檔案',
        colorKey: cat.colorKey,
        children,
      };
    });

  // Identify top 5 largest Channel A files for "占空間前 5 名" tag
  const top5Ids = new Set(
    [...channelAContent]
      .filter((f) => Number(f.quotaBytesUsed || 0) > 0)
      .sort((a, b) => Number(b.quotaBytesUsed || 0) - Number(a.quotaBytesUsed || 0))
      .slice(0, 5)
      .map((f) => f.id)
  );

  // Build File Wall items (Channel A + Channel B)
  const wallFilesA = channelAContent.map((file) => {
    const ann = fileAnnotations.get(file.id);
    const badge = getFileTypeBadge(file);
    const bytes = Number(file.quotaBytesUsed || 0);
    const tags = [];

    if (ann.risk === 'public') {
      tags.push({ text: ann.isPublicEditable ? '公開連結 · 可編輯' : '公開連結', tone: 'danger' });
    } else if (ann.risk === 'external') {
      tags.push({ text: '指定外部對象', tone: 'warn' });
    }
    if (ann.isExactDup) {
      tags.push({ text: '內容重複', tone: 'warn' });
    } else if (ann.isSuspectedDup) {
      tags.push({ text: '疑似重複', tone: 'warn' });
    }
    if (ann.ageYears >= 5) {
      tags.push({ text: '超過 5 年未動', tone: 'danger' });
    } else if (ann.ageYears >= 3) {
      tags.push({ text: '超過 3 年未動', tone: 'neutral' });
    }
    if (top5Ids.has(file.id)) {
      tags.push({ text: '占空間前 5 名', tone: 'info' });
    }

    // Priority score so highest-attention files surface first
    const priorityScore =
      (ann.risk === 'public' ? 1000 : 0) +
      (ann.isPublicEditable ? 500 : 0) +
      (ann.isExactDup ? 300 : 0) +
      (top5Ids.has(file.id) ? 200 : 0) +
      (ann.ageYears >= 3 ? 100 : 0);

    return {
      id: file.id,
      name: file.name || '(未命名)',
      path: ann.parentPath,
      sizeBytes: bytes,
      sizeLabel: formatBytes(bytes),
      modifiedTime: file.modifiedTime || '',
      modifiedDate: formatDateOnly(file.modifiedTime),
      yearKey: ann.yearKey,
      typeLabel: badge.label,
      typeClass: badge.cls,
      filterType: classifyFilterFileType(file),
      categoryId: ann.categoryId,
      channel: 'A',
      shareRisk: ann.risk,
      isPublicEditable: Boolean(ann.isPublicEditable),
      isDuplicate: Boolean(ann.isExactDup),
      isDormant3y: ann.ageYears >= 3,
      tags: tags.slice(0, 2),
      priorityScore,
    };
  });

  wallFilesA.sort((a, b) => b.priorityScore - a.priorityScore || b.sizeBytes - a.sizeBytes);

  const wallFilesB = channelBContent.map((file) => {
    const badge = getFileTypeBadge(file);
    const sharer = file.sharingUser?.displayName || file.sharingUser?.emailAddress || '外部使用者';
    const modDate = file.modifiedTime ? new Date(file.modifiedTime) : null;
    const ageYearsB = modDate && !Number.isNaN(modDate.getTime()) ? nowYear - modDate.getFullYear() : 0;
    return {
      id: file.id,
      name: file.name || '(未命名)',
      path: `分享者：${sharer}`,
      sizeBytes: 0,
      sizeLabel: '不占你的空間',
      modifiedTime: file.modifiedTime || '',
      modifiedDate: formatDateOnly(file.modifiedTime),
      yearKey: '',
      typeLabel: badge.label,
      typeClass: badge.cls,
      filterType: classifyFilterFileType(file),
      categoryId: classifyFileCategory(file),
      channel: 'B',
      shareRisk: 'channel-b',
      isPublicEditable: false,
      isDuplicate: false,
      isDormant3y: ageYearsB >= 3,
      tags: [{ text: '🔒 只能看', tone: 'readonly' }],
      priorityScore: 0,
    };
  });

  return {
    hasSyncedData,
    totalCachedFiles: files.length,
    storage: {
      usedBytes,
      usedLabel: formatBytes(usedBytes),
      limitBytes,
      limitLabel: limitBytes > 0 ? formatBytes(limitBytes) : '—',
      percent: storagePercent,
      channelACount: channelAAll.length,
      channelBCount: channelBAll.length,
      excludedCount: meta?.syncStats?.excludedCount || 0,
    },
    kpis: {
      publicLinkCount: publicCount,
      publicEditableCount,
      duplicateGroupCount: exactDupGroupCount,
      duplicateReclaimableBytes,
      duplicateReclaimableLabel: formatBytes(duplicateReclaimableBytes),
      dormantCount,
      dormantBytes,
      dormantLabel: formatBytes(dormantBytes),
    },
    treemap,
    shareRisk: {
      publicLink: { key: 'public', label: '公開連結', count: publicCount, editableCount: publicEditableCount },
      externalUser: { key: 'external', label: '指定外部對象', count: externalCount },
      internalOrg: { key: 'internal', label: '公司內部共用', count: internalCount },
      channelBSharedWithMe: { count: channelBAll.length },
      permissionsAvailable: Boolean(meta?.syncStats?.permissionsAvailable),
    },
    duplicateGroups,
    timeline: timelineBuckets.map((b) => ({
      ...b,
      sizeCompact: formatBytesCompactGB(b.sizeBytes),
    })),
    files: [...wallFilesA, ...wallFilesB],
  };
}
