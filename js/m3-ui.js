/**
 * Milestone 3 UI Controller — Safety Gate Modal, Upload+Share Modal, History & Undo View
 * Plain Traditional Chinese, strictly enforces secondary whitelist checks before any write API.
 */

import { formatBytes } from './analyzer.js?v=20261228j';
import { getAllFiles, getAllHistory, getAllMeta } from './db.js?v=20261228j';
import {
  getSelectableDestinationFolders,
  validateUploadPlan,
  validateWriteBatch,
} from './safety-gate.js?v=20261228j';
import {
  executeMoveFiles,
  executeRevokePublicShares,
  executeTrashFiles,
  executeUndoHistory,
  executeUploadAndShare,
} from './actions.js?v=20261228j';

let notifyFn = () => {};
let afterMutationFn = async () => {};

// Current Safety Gate modal state
const gateState = {
  actionType: null, // 'trash' | 'move' | 'revoke_public'
  fileIds: [],
  destinationFolderId: '',
  busy: false,
};

// Current Upload modal state
const uploadState = {
  items: [], // { file: File, targetName: string }
  destinationFolderId: '',
  shareMode: 'none', // 'none' | 'email' | 'public'
  shareRole: 'reader',
  shareEmail: '',
  publicDoubleConfirmed: false,
  busy: false,
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ==========================================================================
   1. Safety Gate Confirmation Modal (Trash / Move / Revoke Public Share)
   ========================================================================== */

export async function openSafetyGate(actionType, fileIds) {
  const modal = document.getElementById('safety-gate-modal');
  if (!modal) return;

  const [files, meta] = await Promise.all([getAllFiles(), getAllMeta()]);
  if (!meta.rootId) {
    notifyFn('請先完成一次同步，才能執行整理動作。', 'warn');
    return;
  }

  gateState.actionType = actionType;
  gateState.fileIds = Array.from(new Set(fileIds || []));
  gateState.destinationFolderId = meta.rootId;
  gateState.busy = false;

  const destWrap = document.getElementById('gate-dest-wrap');
  const destSelect = document.getElementById('gate-dest-select');

  if (actionType === 'move') {
    const folders = getSelectableDestinationFolders(files, meta.rootId);
    destSelect.innerHTML = folders
      .map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.path)}</option>`)
      .join('');
    destSelect.value = meta.rootId;
    destWrap.hidden = false;
  } else {
    destWrap.hidden = true;
  }

  renderSafetyGateBody(files, meta.rootId);
  modal.hidden = false;
}

function renderSafetyGateBody(files, rootId) {
  const titleEl = document.getElementById('gate-modal-title');
  const subEl = document.getElementById('gate-modal-subtitle');
  const summaryEl = document.getElementById('gate-summary-box');
  const listEl = document.getElementById('gate-file-list');
  const confirmBtn = document.getElementById('btn-gate-confirm');

  const labels = {
    trash: {
      title: '確認移到垃圾桶',
      sub: '只會移到 Google Drive 垃圾桶，絕不永久刪除；執行後可一鍵復原。',
      btnText: '確認移到垃圾桶',
      danger: true,
    },
    move: {
      title: '確認移到資料夾',
      sub: '只會移動你擁有的檔案到我的雲端硬碟資料夾，執行後可一鍵復原。',
      btnText: '確認移動',
      danger: false,
    },
    revoke_public: {
      title: '確認取消公開連結',
      sub: '會移除「有連結就能看或編輯」的公開權限，執行後可一鍵復原。',
      btnText: '確認取消公開連結',
      danger: false,
    },
  };
  const cfg = labels[gateState.actionType] || labels.trash;
  titleEl.textContent = cfg.title;
  subEl.textContent = cfg.sub;

  const result = validateWriteBatch(gateState.actionType, gateState.fileIds, files, rootId, {
    destinationFolderId: gateState.destinationFolderId,
  });

  const totalBytes = result.allowed.reduce((acc, f) => acc + Number(f.quotaBytesUsed || 0), 0);
  summaryEl.textContent =
    result.allowed.length > 0
      ? `✓ 二次安全檢查通過：共 ${result.allowed.length} 個我擁有的檔案（合計 ${formatBytes(totalBytes)}），0 個電腦同步檔案${result.blocked.length > 0 ? `；已自動擋下 ${result.blocked.length} 個不可動項目` : ''}。`
      : `⚠ 沒有符合條件的檔案可執行（已擋下 ${result.blocked.length} 個項目）。`;

  const allowedHtml = result.allowed
    .map(
      (f) => `
      <li class="gate-file-item">
        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(f.name)}</span>
        <span class="tabular" style="color: var(--text-muted); flex-shrink:0;">${escapeHtml(formatBytes(f.quotaBytesUsed))}</span>
      </li>
    `
    )
    .join('');

  const blockedHtml = result.blocked
    .map(
      (b) => `
      <li class="gate-file-item blocked">
        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(b.name)}</span>
        <span class="gate-blocked-reason">已擋下：${escapeHtml(b.reason)}</span>
      </li>
    `
    )
    .join('');

  listEl.innerHTML = allowedHtml + blockedHtml;

  confirmBtn.disabled = result.allowed.length === 0 || gateState.busy;
  confirmBtn.textContent = gateState.busy ? '執行中…' : `${cfg.btnText}（${result.allowed.length} 個）`;
  confirmBtn.className = cfg.danger ? 'btn btn-danger-outline btn-sm' : 'btn btn-primary btn-sm';
}

function closeSafetyGate() {
  const modal = document.getElementById('safety-gate-modal');
  if (modal) modal.hidden = true;
}

async function handleGateConfirm() {
  if (gateState.busy) return;
  gateState.busy = true;
  const confirmBtn = document.getElementById('btn-gate-confirm');
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = '執行中…';
  }

  try {
    let outcome;
    if (gateState.actionType === 'trash') {
      outcome = await executeTrashFiles(gateState.fileIds);
    } else if (gateState.actionType === 'move') {
      const selectEl = document.getElementById('gate-dest-select');
      const label = selectEl?.options[selectEl.selectedIndex]?.text || '';
      outcome = await executeMoveFiles(gateState.fileIds, gateState.destinationFolderId, label);
    } else if (gateState.actionType === 'revoke_public') {
      outcome = await executeRevokePublicShares(gateState.fileIds);
    }

    closeSafetyGate();
    const okCount = outcome?.succeeded?.length || 0;
    const failCount = outcome?.failed?.length || 0;
    if (failCount > 0) {
      const failNames = outcome.failed.map((f) => f.name).join('、');
      notifyFn(`完成 ${okCount} 個，${failCount} 個失敗（${failNames}），可到「整理紀錄」查看或復原。`, 'warn');
    } else {
      notifyFn(`已完成 ${okCount} 個檔案整理！需要還原可到「整理紀錄」一鍵復原。`, 'safe');
    }

    await afterMutationFn();
  } catch (err) {
    notifyFn(`執行未完成：${err.message}`, 'danger');
  } finally {
    gateState.busy = false;
  }
}

/* ==========================================================================
   2. Upload & Optional Share Modal (Default: No Share; Public = Red 2nd Confirm)
   ========================================================================== */

export async function openUploadModal() {
  const modal = document.getElementById('upload-modal');
  if (!modal) return;

  const [files, meta] = await Promise.all([getAllFiles(), getAllMeta()]);
  if (!meta.rootId) {
    notifyFn('請先一鍵登入並同步，才能選擇「我的雲端硬碟」目的地資料夾。', 'warn');
    return;
  }

  uploadState.items = [];
  uploadState.destinationFolderId = meta.rootId;
  uploadState.shareMode = 'none';
  uploadState.shareRole = 'reader';
  uploadState.shareEmail = '';
  uploadState.publicDoubleConfirmed = false;
  uploadState.busy = false;

  const destSelect = document.getElementById('upload-dest-select');
  const folders = getSelectableDestinationFolders(files, meta.rootId);
  destSelect.innerHTML = folders
    .map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.path)}</option>`)
    .join('');
  destSelect.value = meta.rootId;

  // Reset form controls
  document.getElementById('upload-file-input').value = '';
  document.querySelector('input[name="upload-share-mode"][value="none"]').checked = true;
  document.getElementById('upload-share-email').value = '';
  document.getElementById('upload-public-confirm-chk').checked = false;

  renderUploadModal(files, meta.rootId);
  modal.hidden = false;
}

async function refreshUploadModal() {
  const [files, meta] = await Promise.all([getAllFiles(), getAllMeta()]);
  renderUploadModal(files, meta.rootId);
}

function renderUploadModal(files, rootId) {
  const listEl = document.getElementById('upload-file-list');
  const warnEl = document.getElementById('upload-validation-msg');
  const emailWrap = document.getElementById('upload-email-wrap');
  const redBox = document.getElementById('upload-public-red-box');
  const roleWrap = document.getElementById('upload-role-wrap');
  const submitBtn = document.getElementById('btn-upload-submit');

  emailWrap.hidden = uploadState.shareMode !== 'email';
  redBox.hidden = uploadState.shareMode !== 'public';
  roleWrap.hidden = uploadState.shareMode === 'none';

  const check = validateUploadPlan(
    uploadState.items.map((it) => ({ name: it.file.name, targetName: it.targetName })),
    uploadState.destinationFolderId,
    files,
    rootId,
    {
      mode: uploadState.shareMode,
      email: uploadState.shareEmail,
      role: uploadState.shareRole,
      publicDoubleConfirmed: uploadState.publicDoubleConfirmed,
    }
  );

  const collisionSet = new Set((check.collisions || []).map((n) => n.toLowerCase()));

  if (uploadState.items.length === 0) {
    listEl.innerHTML = `<p class="card-subtitle" style="margin: 6px 0 12px;">尚未選擇檔案（不會自動覆蓋同名檔案）。</p>`;
  } else {
    listEl.innerHTML = uploadState.items
      .map((item, idx) => {
        const isCol = collisionSet.has(item.targetName.trim().toLowerCase());
        return `
          <div class="upload-file-row ${isCol ? 'collision' : ''}">
            <input class="form-input" type="text" data-upload-rename="${idx}" value="${escapeHtml(item.targetName)}" aria-label="上傳檔名" style="flex:1; padding:5px 9px;" />
            <span class="tabular" style="color: var(--text-muted); white-space:nowrap;">${escapeHtml(formatBytes(item.file.size))}</span>
            ${isCol ? '<span class="tag warn">同名，請改名</span>' : ''}
            <button class="btn btn-sm" type="button" data-upload-remove="${idx}">移除</button>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-upload-rename]').forEach((input) => {
      input.addEventListener('input', (e) => {
        const idx = Number(input.dataset.uploadRename);
        if (uploadState.items[idx]) {
          uploadState.items[idx].targetName = e.target.value;
          refreshUploadModal();
        }
      });
    });

    listEl.querySelectorAll('[data-upload-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.uploadRemove);
        uploadState.items.splice(idx, 1);
        refreshUploadModal();
      });
    });
  }

  if (!check.ok && uploadState.items.length > 0) {
    warnEl.hidden = false;
    warnEl.textContent = check.reason;
  } else {
    warnEl.hidden = true;
  }

  submitBtn.disabled = !check.ok || uploadState.busy;
  submitBtn.textContent = uploadState.busy
    ? '上傳中…'
    : `確認上傳（${uploadState.items.length} 個檔案）`;
}

function closeUploadModal() {
  const modal = document.getElementById('upload-modal');
  if (modal) modal.hidden = true;
}

async function handleUploadSubmit() {
  if (uploadState.busy) return;
  uploadState.busy = true;
  await refreshUploadModal();

  try {
    const selectEl = document.getElementById('upload-dest-select');
    const destLabel = selectEl?.options[selectEl.selectedIndex]?.text || '';
    const outcome = await executeUploadAndShare(
      uploadState.items,
      uploadState.destinationFolderId,
      destLabel,
      {
        mode: uploadState.shareMode,
        email: uploadState.shareEmail,
        role: uploadState.shareRole,
        publicDoubleConfirmed: uploadState.publicDoubleConfirmed,
      }
    );

    closeUploadModal();
    const okCount = outcome.succeeded.length;
    const failCount = outcome.failed.length;
    if (failCount > 0) {
      notifyFn(`上傳成功 ${okCount} 個，${failCount} 個失敗，可到「整理紀錄」檢視或復原。`, 'warn');
    } else {
      notifyFn(`已上傳 ${okCount} 個檔案！已寫入「整理紀錄」支援一鍵復原。`, 'safe');
    }

    await afterMutationFn();
  } catch (err) {
    notifyFn(`上傳未完成：${err.message}`, 'danger');
  } finally {
    uploadState.busy = false;
  }
}

/* ==========================================================================
   3. History & One-Click Undo View (#view-history)
   ========================================================================== */

export async function renderHistoryView() {
  const listEl = document.getElementById('history-list-container');
  const pillEl = document.getElementById('nav-pill-history');
  if (!listEl) return;

  const history = await getAllHistory();
  if (pillEl) pillEl.textContent = `${history.length} 筆`;

  if (history.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state">
        <h3>還沒有整理紀錄</h3>
        <p>之後執行的移到垃圾桶、移到資料夾、取消公開連結或上傳分享，都會記在這裡並支援一鍵復原。</p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = history
    .map((entry) => {
      const names = (entry.items || [])
        .slice(0, 5)
        .map((it) => it.name)
        .join('、');
      const moreCount = Math.max(0, (entry.items || []).length - 5);
      const partialFail =
        entry.undoResult?.failed?.length > 0
          ? `<div style="margin-top:6px; font-size:12px; color:var(--danger-text);">部份復原失敗：${escapeHtml(
              entry.undoResult.failed.map((f) => `${f.name}（${f.reason}）`).join('、')
            )}</div>`
          : '';

      return `
        <article class="history-card">
          <div style="flex:1; min-width:220px;">
            <div style="font-size:14.5px; font-weight:600; color:var(--text-primary);">${escapeHtml(entry.title)}</div>
            <div class="history-meta tabular">${escapeHtml(formatDateTime(entry.createdAt))}${entry.undoNote ? ` · ${escapeHtml(entry.undoNote)}` : ''}</div>
            <div class="history-files-preview">項目：${escapeHtml(names)}${moreCount > 0 ? ` 等共 ${entry.items.length} 個` : ''}</div>
            ${partialFail}
          </div>
          <div>
            ${
              entry.undone
                ? '<span class="tag safe"><span class="tag-dot"></span>已復原</span>'
                : `<button class="btn btn-sm" type="button" data-undo-id="${escapeHtml(entry.id)}">一鍵復原</button>`
            }
          </div>
        </article>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-undo-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const entry = history.find((h) => h.id === btn.dataset.undoId);
      if (!entry) return;
      btn.disabled = true;
      btn.textContent = '復原中…';
      try {
        const res = await executeUndoHistory(entry);
        if (res.failed.length > 0) {
          notifyFn(
            `已復原 ${res.succeeded.length} 個，${res.failed.length} 個失敗（已於紀錄中列出明細）。`,
            'warn'
          );
        } else {
          notifyFn(`已完成一鍵復原（${res.succeeded.length} 個項目）！`, 'safe');
        }
        await afterMutationFn();
      } catch (err) {
        notifyFn(`復原失敗：${err.message}`, 'danger');
        btn.disabled = false;
        btn.textContent = '一鍵復原';
      }
    });
  });
}

/* ==========================================================================
   Init Wiring
   ========================================================================== */

export function initM3Ui({ onNotify, onAfterMutation } = {}) {
  if (typeof onNotify === 'function') notifyFn = onNotify;
  if (typeof onAfterMutation === 'function') afterMutationFn = onAfterMutation;

  // Safety Gate modal controls
  document.getElementById('btn-close-gate-modal')?.addEventListener('click', closeSafetyGate);
  document.getElementById('btn-gate-cancel')?.addEventListener('click', closeSafetyGate);
  document.getElementById('btn-gate-confirm')?.addEventListener('click', handleGateConfirm);
  document.getElementById('safety-gate-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'safety-gate-modal') closeSafetyGate();
  });
  document.getElementById('gate-dest-select')?.addEventListener('change', async (e) => {
    gateState.destinationFolderId = e.target.value;
    const [files, meta] = await Promise.all([getAllFiles(), getAllMeta()]);
    renderSafetyGateBody(files, meta.rootId);
  });

  // Upload modal triggers & controls
  document.getElementById('btn-open-upload')?.addEventListener('click', openUploadModal);
  document.getElementById('btn-more-upload')?.addEventListener('click', openUploadModal);
  document.getElementById('btn-close-upload-modal')?.addEventListener('click', closeUploadModal);
  document.getElementById('btn-upload-cancel')?.addEventListener('click', closeUploadModal);
  document.getElementById('btn-upload-submit')?.addEventListener('click', handleUploadSubmit);
  document.getElementById('upload-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'upload-modal') closeUploadModal();
  });

  const dropzone = document.getElementById('upload-dropzone');
  const fileInput = document.getElementById('upload-file-input');

  const addSelectedFiles = (fileList) => {
    for (const file of Array.from(fileList || [])) {
      uploadState.items.push({ file, targetName: file.name });
    }
    refreshUploadModal();
  };

  dropzone?.addEventListener('click', () => fileInput?.click());
  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    addSelectedFiles(e.dataTransfer?.files);
  });
  fileInput?.addEventListener('change', (e) => {
    addSelectedFiles(e.target.files);
    e.target.value = '';
  });

  document.getElementById('upload-dest-select')?.addEventListener('change', (e) => {
    uploadState.destinationFolderId = e.target.value;
    refreshUploadModal();
  });

  document.querySelectorAll('input[name="upload-share-mode"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      uploadState.shareMode = e.target.value;
      uploadState.publicDoubleConfirmed = false;
      const chk = document.getElementById('upload-public-confirm-chk');
      if (chk) chk.checked = false;
      refreshUploadModal();
    });
  });

  document.getElementById('upload-share-email')?.addEventListener('input', (e) => {
    uploadState.shareEmail = e.target.value;
    refreshUploadModal();
  });

  document.getElementById('upload-share-role')?.addEventListener('change', (e) => {
    uploadState.shareRole = e.target.value;
  });

  document.getElementById('upload-public-confirm-chk')?.addEventListener('change', (e) => {
    uploadState.publicDoubleConfirmed = e.target.checked;
    refreshUploadModal();
  });
}
