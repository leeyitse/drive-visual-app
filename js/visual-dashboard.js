/**
 * Milestone 2 Visual Dashboard Controller (Mock Data Layout Prototype)
 * Renders and wires:
 * 1. Proportional Treemap with drill-down
 * 2. Share Risk Concentric Ring + Channel B Read-only bar
 * 3. Duplicate Group Cards (per-group keep/mark decisions)
 * 4. Dormant Year Timeline (click year to filter)
 * 5. File Card Wall + Table Mode toggle + Channel A/B switch
 * 6. Advisor De-identified Summary Export Modal (masking ON by default)
 */

import { MOCK_OVERVIEW } from './mock-data.js';

const visState = {
  drilledCategoryId: null,
  activeRiskFilter: null, // 'public' | 'external' | 'internal' | null
  activeYearKey: null, // '2020'..'2026' | null
  wallChannel: 'A', // 'A' | 'B'
  wallMode: 'cards', // 'cards' | 'table'
  showSuspectedDups: false,
  selectedIds: new Set(
    MOCK_OVERVIEW.files.filter((f) => f.defaultSelected).map((f) => f.id)
  ),
  markedDupGroups: new Set(),
  keepSelectionByGroup: Object.fromEntries(
    MOCK_OVERVIEW.duplicateGroups.map((g) => [
      g.id,
      g.items.find((i) => i.keep)?.id || g.items[0].id,
    ])
  ),
  exportMaskEnabled: true,
  exportFormat: 'markdown',
};

let notifyFn = () => {};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytesCompact(bytes) {
  const num = Number(bytes || 0);
  if (num <= 0) return '0 B';
  if (num >= 1e9) return `${(num / 1e9).toFixed(2)} GB`;
  if (num >= 1e6) return `${(num / 1e6).toFixed(1)} MB`;
  return `${Math.round(num / 1e3)} KB`;
}

function maskFilename(name, idx) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot) : '';
  return `FILE_${String(idx + 1).padStart(3, '0')}${ext}`;
}

/* ==========================================================================
   1. Treemap (Proportional Area + Click Drill-Down)
   ========================================================================== */

function renderTreemap() {
  const stage = document.getElementById('treemap-stage');
  const subtitle = document.getElementById('treemap-subtitle');
  const backBtn = document.getElementById('btn-treemap-back');
  if (!stage) return;

  const drilledCat = visState.drilledCategoryId
    ? MOCK_OVERVIEW.treemap.find((c) => c.id === visState.drilledCategoryId)
    : null;

  if (drilledCat) {
    stage.classList.add('drilled');
    backBtn.hidden = false;
    subtitle.textContent = `已鑽入：${drilledCat.name}（${drilledCat.sizeGB} GB · ${drilledCat.percent}%）· 點下方區塊可篩選檔案牆`;

    stage.innerHTML = drilledCat.children
      .map(
        (child) => `
        <button class="tm-block ${child.colorKey} span-full" type="button" data-tm-folder="${escapeHtml(child.name)}">
          <div class="tm-top">
            <span class="tm-name">${escapeHtml(child.name)}</span>
            <span class="tm-pct tabular">${child.percent}%</span>
          </div>
          <div class="tm-bottom">
            <div class="tm-size tabular">${child.sizeGB} GB</div>
            <div class="tm-sub">${escapeHtml(child.subtitle)}</div>
          </div>
        </button>
      `
      )
      .join('');

    stage.querySelectorAll('[data-tm-folder]').forEach((btn) => {
      btn.addEventListener('click', () => {
        notifyFn(`已聚焦資料夾 ${btn.dataset.tmFolder}（下方已篩選對應分類檔案）`, 'safe');
        document.getElementById('section-file-wall')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    return;
  }

  stage.classList.remove('drilled');
  backBtn.hidden = true;
  subtitle.textContent = '面積＝容量大小 · 顏色＝類型 · 點任一區塊鑽進檢視資料夾';

  const byCol = (col) => MOCK_OVERVIEW.treemap.find((c) => c.column === col);
  const archive = byCol('left-top');
  const doc = byCol('left-bottom');
  const video = byCol('middle');
  const image = byCol('right-top');
  const other = byCol('right-bottom');

  const blockHtml = (item, ratioClass) => `
    <button class="tm-block ${item.colorKey} ${ratioClass}" type="button" data-tm-cat="${item.id}">
      <div class="tm-top">
        <span class="tm-name">${escapeHtml(item.name)}</span>
        <span class="tm-pct tabular">${item.percent}%</span>
      </div>
      <div class="tm-bottom">
        <div class="tm-size tabular">${item.sizeGB} GB</div>
        <div class="tm-sub">${escapeHtml(item.subtitle)}</div>
      </div>
    </button>
  `;

  stage.innerHTML = `
    <div class="treemap-col">
      ${blockHtml(archive, 'ratio-58')}
      ${blockHtml(doc, 'ratio-42')}
    </div>
    <div class="treemap-col">
      ${blockHtml(video, 'span-full')}
    </div>
    <div class="treemap-col">
      ${blockHtml(image, 'ratio-66')}
      ${blockHtml(other, 'ratio-34')}
    </div>
  `;

  stage.querySelectorAll('[data-tm-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      visState.drilledCategoryId = btn.dataset.tmCat;
      visState.activeRiskFilter = null;
      visState.activeYearKey = null;
      visState.wallChannel = 'A';
      renderAllVisuals();
    });
  });
}

/* ==========================================================================
   2. Share Risk Concentric Ring & Filter Highlights
   ========================================================================== */

function updateShareRiskHighlights() {
  document.querySelectorAll('.risk-row-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.riskFilter === visState.activeRiskFilter);
  });
}

/* ==========================================================================
   3. Duplicate Group Cards
   ========================================================================== */

function renderDuplicateCards() {
  const container = document.getElementById('dup-cards-container');
  if (!container) return;

  const visibleGroups = MOCK_OVERVIEW.duplicateGroups.filter(
    (g) => visState.showSuspectedDups || !g.isSuspected
  );

  container.innerHTML = visibleGroups
    .map((group) => {
      const keepId = visState.keepSelectionByGroup[group.id];
      const isMarked = visState.markedDupGroups.has(group.id);

      const itemsHtml = group.items
        .map((item) => {
          const isKeep = item.id === keepId;
          return `
            <button class="dup-item-row ${isKeep ? 'keep' : ''}" type="button" data-dup-group="${group.id}" data-dup-keep="${item.id}">
              <span>${isKeep ? '✓ 保留：' : '□ 清理：'}${escapeHtml(item.path)}</span>
              <span class="tabular">${escapeHtml(item.sizeLabel)}</span>
            </button>
          `;
        })
        .join('');

      return `
        <article class="dup-group-card ${group.isSuspected ? 'suspected' : ''}">
          <div class="dup-group-head">
            <span class="dup-group-title" title="${escapeHtml(group.title)}">${escapeHtml(group.title)}</span>
            <span class="dup-reclaim tabular">${escapeHtml(group.reclaimableLabel)}</span>
          </div>
          ${itemsHtml}
          <div class="dup-group-foot">
            <span class="mono">${escapeHtml(group.checksumLabel)}</span>
            <button class="btn-amber ${isMarked ? 'marked' : ''}" type="button" data-dup-mark="${group.id}">
              ${isMarked ? '✓ 已標記' : '加入清理'}
            </button>
          </div>
        </article>
      `;
    })
    .join('');

  container.querySelectorAll('[data-dup-keep]').forEach((btn) => {
    btn.addEventListener('click', () => {
      visState.keepSelectionByGroup[btn.dataset.dupGroup] = btn.dataset.dupKeep;
      renderDuplicateCards();
    });
  });

  container.querySelectorAll('[data-dup-mark]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const gid = btn.dataset.dupMark;
      if (visState.markedDupGroups.has(gid)) {
        visState.markedDupGroups.delete(gid);
      } else {
        visState.markedDupGroups.add(gid);
        notifyFn('已標記為待清理清單（M2 僅預覽，實際移至垃圾桶將於 M3 開放）。', 'safe');
      }
      renderDuplicateCards();
    });
  });
}

/* ==========================================================================
   4. Dormant Year Timeline
   ========================================================================== */

function renderTimeline() {
  const chart = document.getElementById('timeline-chart');
  if (!chart) return;

  const maxGB = Math.max(...MOCK_OVERVIEW.timeline.map((t) => t.sizeGB), 1);

  chart.innerHTML = MOCK_OVERVIEW.timeline
    .map((item) => {
      const barHeight = Math.max(20, Math.round((item.sizeGB / maxGB) * 92));
      const isActive = visState.activeYearKey === item.key;
      return `
        <button class="timeline-col-btn ${isActive ? 'active' : ''}" type="button" data-year-filter="${item.key}" aria-pressed="${isActive}">
          <span class="timeline-size tabular">${item.sizeGB}G</span>
          <span class="timeline-bar ${item.tier}" style="height: ${barHeight}px;"></span>
          <span class="timeline-year tabular">${item.year}</span>
          <span class="timeline-count tabular">${item.files.toLocaleString()}</span>
        </button>
      `;
    })
    .join('');

  chart.querySelectorAll('[data-year-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const yr = btn.dataset.yearFilter;
      visState.activeYearKey = visState.activeYearKey === yr ? null : yr;
      visState.wallChannel = 'A';
      renderAllVisuals();
    });
  });
}

/* ==========================================================================
   5. File Card Wall & Table Mode
   ========================================================================== */

function getFilteredWallFiles() {
  return MOCK_OVERVIEW.files.filter((file) => {
    if (file.channel !== visState.wallChannel) return false;
    if (visState.wallChannel === 'A') {
      if (visState.drilledCategoryId && file.categoryId !== visState.drilledCategoryId) return false;
      if (visState.activeRiskFilter && file.shareRisk !== visState.activeRiskFilter) return false;
      if (visState.activeYearKey && file.yearKey !== visState.activeYearKey) return false;
    }
    return true;
  });
}

function renderActiveFilterChip() {
  const chip = document.getElementById('wall-active-filter');
  const text = document.getElementById('wall-active-filter-text');
  if (!chip || !text) return;

  const parts = [];
  if (visState.drilledCategoryId) {
    const cat = MOCK_OVERVIEW.treemap.find((c) => c.id === visState.drilledCategoryId);
    if (cat) parts.push(`分類：${cat.name}`);
  }
  if (visState.activeRiskFilter) {
    const riskMap = { public: '連結公開紅標', external: '指定外部人員', internal: '內部共用' };
    parts.push(`分享風險：${riskMap[visState.activeRiskFilter]}`);
  }
  if (visState.activeYearKey) {
    parts.push(`年份：${visState.activeYearKey === '2020' ? '≤2020' : visState.activeYearKey}`);
  }

  if (parts.length === 0 || visState.wallChannel === 'B') {
    chip.hidden = true;
  } else {
    chip.hidden = false;
    text.textContent = parts.join(' · ');
  }
}

function renderWall() {
  const container = document.getElementById('wall-content');
  const selectionBar = document.getElementById('wall-selection-bar');
  const summaryEl = document.getElementById('wall-selection-summary');
  if (!container) return;

  // Update channel & mode tabs
  document.querySelectorAll('[data-wall-channel]').forEach((btn) => {
    const active = btn.dataset.wallChannel === visState.wallChannel;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('[data-wall-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.wallMode === visState.wallMode);
  });

  renderActiveFilterChip();

  const files = getFilteredWallFiles();
  const isChannelB = visState.wallChannel === 'B';

  if (files.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h3>此篩選條件下沒有範例檔案</h3>
        <p>點上方「×」清除篩選條件，或切換其他年份／分類區塊檢視。</p>
      </div>
    `;
  } else if (visState.wallMode === 'cards') {
    container.innerHTML = `
      <div class="wall-grid">
        ${files
          .map((file) => {
            const isSelected = !isChannelB && visState.selectedIds.has(file.id);
            const tagsHtml = file.tags
              .map((t) => `<span class="tag ${t.tone}">${escapeHtml(t.text)}</span>`)
              .join('');

            return `
              <article class="wall-card ${isSelected ? 'selected' : ''}">
                <div class="wall-card-top">
                  <span class="file-type-badge ${file.typeClass}">${escapeHtml(file.typeLabel)}</span>
                  ${
                    isChannelB
                      ? '<span class="tag readonly">🔒 僅檢視</span>'
                      : `<input class="wall-checkbox" type="checkbox" data-wall-select="${file.id}" ${isSelected ? 'checked' : ''} aria-label="勾選 ${escapeHtml(file.name)}" />`
                  }
                </div>
                <div class="file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</div>
                <div class="wall-path" title="${escapeHtml(file.path)}">${escapeHtml(file.path)}</div>
                <div class="file-meta">
                  <strong class="tabular">${escapeHtml(file.sizeLabel)}</strong>
                  <span class="tabular">${escapeHtml(file.modifiedDate)}</span>
                </div>
                <div class="file-tags">${tagsHtml}</div>
              </article>
            `;
          })
          .join('')}
      </div>
    `;
  } else {
    container.innerHTML = `
      <div class="wall-table-wrap">
        <table class="wall-table">
          <thead>
            <tr>
              ${isChannelB ? '' : '<th style="width: 36px;">選</th>'}
              <th>類型</th>
              <th>檔案名稱</th>
              <th>路徑 / 分享來源</th>
              <th>容量（quotaBytesUsed）</th>
              <th>最後修改</th>
              <th>標籤</th>
            </tr>
          </thead>
          <tbody>
            ${files
              .map((file) => {
                const isSelected = !isChannelB && visState.selectedIds.has(file.id);
                const tagsHtml = file.tags
                  .map((t) => `<span class="tag ${t.tone}">${escapeHtml(t.text)}</span>`)
                  .join(' ');
                return `
                  <tr>
                    ${
                      isChannelB
                        ? ''
                        : `<td><input class="wall-checkbox" type="checkbox" data-wall-select="${file.id}" ${isSelected ? 'checked' : ''} aria-label="勾選 ${escapeHtml(file.name)}" /></td>`
                    }
                    <td><span class="file-type-badge ${file.typeClass}" style="height:24px; min-width:38px;">${escapeHtml(file.typeLabel)}</span></td>
                    <td><strong>${escapeHtml(file.name)}</strong></td>
                    <td style="color: var(--text-muted);">${escapeHtml(file.path)}</td>
                    <td class="tabular">${escapeHtml(file.sizeLabel)}</td>
                    <td class="tabular">${escapeHtml(file.modifiedDate)}</td>
                    <td>${tagsHtml}</td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  container.querySelectorAll('[data-wall-select]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = cb.dataset.wallSelect;
      if (cb.checked) visState.selectedIds.add(id);
      else visState.selectedIds.delete(id);
      renderWall();
    });
  });

  // Update selection bar (Channel B has NO write/selection bar per spec v2!)
  if (selectionBar) {
    selectionBar.hidden = isChannelB;
    if (!isChannelB && summaryEl) {
      const selectedFiles = MOCK_OVERVIEW.files.filter(
        (f) => f.channel === 'A' && visState.selectedIds.has(f.id)
      );
      const totalBytes = selectedFiles.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
      summaryEl.textContent = `已勾選 ${selectedFiles.length} 筆（合計 ${formatBytesCompact(totalBytes)}）`;
    }
  }
}

/* ==========================================================================
   6. Advisor Summary Export Modal (Default Masked)
   ========================================================================== */

function buildExportContent() {
  const mask = visState.exportMaskEnabled;
  const publicFiles = MOCK_OVERVIEW.files
    .filter((f) => f.channel === 'A' && f.shareRisk === 'public')
    .map((f, idx) => ({
      name: mask ? maskFilename(f.name, idx) : f.name,
      size: f.sizeLabel,
      risk: f.tags.map((t) => t.text).join(', '),
    }));

  const payload = {
    generatedAt: new Date().toISOString(),
    dataSource: 'M2_MOCK_LAYOUT_PREVIEW',
    scope: 'drive.metadata.readonly (電腦同步區已 100% 排除)',
    filenameMasked: mask,
    storageSummary: {
      myDriveUsedGB: MOCK_OVERVIEW.storage.usedGB,
      quotaLimitGB: MOCK_OVERVIEW.storage.limitGB,
      channelACount: MOCK_OVERVIEW.storage.channelACount,
      channelBReadOnlyCount: MOCK_OVERVIEW.storage.channelBCount,
    },
    categories: MOCK_OVERVIEW.treemap.map((c) => ({
      category: c.name,
      sizeGB: c.sizeGB,
      percent: c.percent,
    })),
    shareRiskSummary: {
      publicLink: MOCK_OVERVIEW.shareRisk.publicLink.count,
      publicEditable: MOCK_OVERVIEW.shareRisk.publicLink.editableCount,
      externalUsers: MOCK_OVERVIEW.shareRisk.externalUser.count,
      internalOrg: MOCK_OVERVIEW.shareRisk.internalOrg.count,
      samplePublicFiles: publicFiles,
    },
    duplicateGroups: {
      totalGroups: MOCK_OVERVIEW.kpis.duplicateGroupCount,
      reclaimableGB: MOCK_OVERVIEW.kpis.duplicateReclaimableGB,
    },
    dormant3YearsPlus: {
      count: MOCK_OVERVIEW.kpis.dormantCount,
      sizeGB: MOCK_OVERVIEW.kpis.dormantGB,
    },
  };

  if (visState.exportFormat === 'json') {
    return JSON.stringify(payload, null, 2);
  }

  const lines = [
    `# Google Drive 健檢摘要（${mask ? '已去識別化遮罩' : '原始檔名'}）`,
    `- 範圍：我的雲端硬碟通道 A（電腦同步區已整區排除）`,
    `- 已用空間：${payload.storageSummary.myDriveUsedGB} GB / ${payload.storageSummary.quotaLimitGB} GB（口徑：quotaBytesUsed）`,
    `- 檔案數：通道 A ${payload.storageSummary.channelACount.toLocaleString()} 檔｜通道 B（僅檢視）${payload.storageSummary.channelBReadOnlyCount} 檔`,
    '',
    '## 1. 容量分類佔比',
    ...payload.categories.map((c) => `- ${c.category}：${c.sizeGB} GB（${c.percent}%）`),
    '',
    '## 2. 分享風險分佈',
    `- 連結公開紅標：${payload.shareRiskSummary.publicLink} 筆（其中 ${payload.shareRiskSummary.publicEditable} 筆可編輯）`,
    `- 指定外部人員：${payload.shareRiskSummary.externalUsers} 筆`,
    `- 內部共用：${payload.shareRiskSummary.internalOrg} 筆`,
    ...publicFiles.map((f) => `  - \`${f.name}\`（${f.size} · ${f.risk}）`),
    '',
    '## 3. 重複檔與多年未動',
    `- MD5 精準重複：${payload.duplicateGroups.totalGroups} 組（可釋放 ${payload.duplicateGroups.reclaimableGB} GB）`,
    `- 3 年以上未異動：${payload.dormant3YearsPlus.count} 檔（佔用 ${payload.dormant3YearsPlus.sizeGB} GB）`,
  ];
  return lines.join('\n');
}

function renderExportModal() {
  const pre = document.getElementById('export-preview-text');
  if (pre) pre.textContent = buildExportContent();
  document.querySelectorAll('[data-export-format]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.exportFormat === visState.exportFormat);
  });
}

function openExportModal() {
  const modal = document.getElementById('export-modal');
  if (!modal) return;
  modal.hidden = false;
  renderExportModal();
}

function closeExportModal() {
  const modal = document.getElementById('export-modal');
  if (modal) modal.hidden = true;
}

/* ==========================================================================
   Init & Event Wiring
   ========================================================================== */

function renderAllVisuals() {
  renderTreemap();
  updateShareRiskHighlights();
  renderDuplicateCards();
  renderTimeline();
  renderWall();
}

export function initVisualDashboard({ onNotify } = {}) {
  if (typeof onNotify === 'function') notifyFn = onNotify;

  // Treemap Back
  document.getElementById('btn-treemap-back')?.addEventListener('click', () => {
    visState.drilledCategoryId = null;
    renderAllVisuals();
  });

  // Share Risk Concentric Circles + List Rows
  document.querySelectorAll('[data-risk-filter]').forEach((el) => {
    el.addEventListener('click', () => {
      const key = el.dataset.riskFilter;
      visState.activeRiskFilter = visState.activeRiskFilter === key ? null : key;
      visState.wallChannel = 'A';
      renderAllVisuals();
    });
  });

  // Jump to Channel B
  document.getElementById('btn-jump-channel-b')?.addEventListener('click', () => {
    visState.wallChannel = 'B';
    renderAllVisuals();
    document.getElementById('section-file-wall')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Mobile quick risk filter
  document.getElementById('btn-mobile-filter-public')?.addEventListener('click', () => {
    visState.activeRiskFilter = 'public';
    visState.wallChannel = 'A';
    renderAllVisuals();
    document.getElementById('section-file-wall')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Toggle suspected Google native duplicate group
  document.getElementById('btn-toggle-suspected')?.addEventListener('click', (e) => {
    visState.showSuspectedDups = !visState.showSuspectedDups;
    e.currentTarget.textContent = visState.showSuspectedDups ? '隱藏疑似組' : '顯示疑似組';
    renderDuplicateCards();
  });

  // Wall channel & view mode switches
  document.querySelectorAll('[data-wall-channel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      visState.wallChannel = btn.dataset.wallChannel;
      renderWall();
    });
  });

  document.querySelectorAll('[data-wall-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      visState.wallMode = btn.dataset.wallMode;
      renderWall();
    });
  });

  document.getElementById('btn-clear-wall-filter')?.addEventListener('click', () => {
    visState.drilledCategoryId = null;
    visState.activeRiskFilter = null;
    visState.activeYearKey = null;
    renderAllVisuals();
  });

  // M3 Read-only Preview buttons
  document.querySelectorAll('[data-m3-preview]').forEach((btn) => {
    btn.addEventListener('click', () => {
      notifyFn(
        `「${btn.dataset.m3Preview}」屬 M3 寫入功能；目前為 M2 唯讀視覺版式預覽，不會對 Drive 執行任何異動。`,
        'warn'
      );
    });
  });

  // Advisor Export Modal
  document.getElementById('btn-export-advisor')?.addEventListener('click', openExportModal);
  document.getElementById('btn-mobile-export')?.addEventListener('click', openExportModal);
  document.getElementById('btn-close-export-modal')?.addEventListener('click', closeExportModal);
  document.getElementById('export-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'export-modal') closeExportModal();
  });

  document.getElementById('chk-mask-filenames')?.addEventListener('change', (e) => {
    visState.exportMaskEnabled = e.target.checked;
    renderExportModal();
  });

  document.querySelectorAll('[data-export-format]').forEach((btn) => {
    btn.addEventListener('click', () => {
      visState.exportFormat = btn.dataset.exportFormat;
      renderExportModal();
    });
  });

  document.getElementById('btn-copy-export')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(buildExportContent());
      notifyFn('已複製健檢摘要至剪貼簿（無自動外傳）。', 'safe');
    } catch {
      notifyFn('無法存取剪貼簿，請直接手動選取上方文字複製。', 'warn');
    }
  });

  document.getElementById('btn-download-export')?.addEventListener('click', () => {
    const ext = visState.exportFormat === 'json' ? 'json' : 'md';
    const blob = new Blob([buildExportContent()], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `drive-health-summary.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    notifyFn(`已下載 drive-health-summary.${ext}。`, 'safe');
  });

  renderAllVisuals();
}
