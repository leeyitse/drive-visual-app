/**
 * Visual Dashboard Controller (Plain Traditional Chinese Copy, Mock Layout Preview)
 */

import { MOCK_OVERVIEW } from './mock-data.js';

const visState = {
  drilledCategoryId: null,
  activeRiskFilter: null,
  activeYearKey: null,
  wallChannel: 'A',
  wallMode: 'cards',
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
   1. 容量地圖（Treemap）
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
    subtitle.textContent = `目前檢視：${drilledCat.name}（${drilledCat.sizeGB} GB，占 ${drilledCat.percent}%）`;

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
        notifyFn(`已篩選資料夾 ${btn.dataset.tmFolder}`, 'safe');
        document.getElementById('section-file-wall')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    return;
  }

  stage.classList.remove('drilled');
  backBtn.hidden = true;
  subtitle.textContent = '區塊越大占的空間越多，點一下可看裡面的資料夾';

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
   2. 分享狀態（厚環形甜甜圈圖 Donut Chart）
   ========================================================================== */

let hoveredRiskKey = null;

function renderShareDonut() {
  const wrap = document.getElementById('share-donut-wrap');
  if (!wrap) return;

  const { publicLink, externalUser, internalOrg } = MOCK_OVERVIEW.shareRisk;
  const segments = [
    { key: 'public', label: '公開連結', count: publicLink.count, colorVar: 'var(--risk-public-core)', textVar: 'var(--risk-public-text)' },
    { key: 'external', label: '外部對象', count: externalUser.count, colorVar: 'var(--warn-solid)', textVar: 'var(--risk-external-text)' },
    { key: 'internal', label: '公司內部', count: internalOrg.count, colorVar: 'var(--accent)', textVar: 'var(--risk-internal-text)' },
  ];

  const total = segments.reduce((sum, s) => sum + s.count, 0) || 1;
  const r = 64;
  const circumference = 2 * Math.PI * r;
  const gapPx = 4.5;
  const usable = circumference - gapPx * segments.length;

  let offset = 0;
  const activeKey = hoveredRiskKey || visState.activeRiskFilter;

  const arcsHtml = segments
    .map((seg) => {
      const length = Math.max(4, (seg.count / total) * usable);
      const dashArray = `${length.toFixed(2)} ${(circumference - length).toFixed(2)}`;
      const dashOffset = (-offset).toFixed(2);
      offset += length + gapPx;

      const isFocused = activeKey === seg.key;
      const isDimmed = Boolean(activeKey) && !isFocused;

      return `
        <circle
          class="donut-segment ${isFocused ? 'focused' : ''} ${isDimmed ? 'dimmed' : ''}"
          data-donut-key="${seg.key}"
          cx="90"
          cy="90"
          r="${r}"
          fill="none"
          stroke="${seg.colorVar}"
          stroke-width="${isFocused ? 25 : 21}"
          stroke-dasharray="${dashArray}"
          stroke-dashoffset="${dashOffset}"
          transform="rotate(-90 90 90)"
        />
      `;
    })
    .join('');

  // Center readout: focused segment if selected/hovered, else default highlight (public link alert)
  const centerSeg = segments.find((s) => s.key === activeKey) || segments[0];
  const centerPct = Math.round((centerSeg.count / total) * 100);

  wrap.innerHTML = `
    <svg class="donut-svg" viewBox="0 0 180 180" role="img" aria-label="分享狀態比例：公開連結 ${publicLink.count}、外部對象 ${externalUser.count}、公司內部 ${internalOrg.count}">
      <circle cx="90" cy="90" r="${r}" fill="none" stroke="var(--ring-track)" stroke-width="21" opacity="0.35" />
      ${arcsHtml}
      <text class="donut-center-num tabular" x="90" y="88" fill="${centerSeg.textVar}">${centerSeg.count}</text>
      <text class="donut-center-label" x="90" y="107">${escapeHtml(centerSeg.label)}</text>
      <text class="donut-center-pct tabular" x="90" y="123">占 ${centerPct}%</text>
    </svg>
  `;

  wrap.querySelectorAll('[data-donut-key]').forEach((circle) => {
    circle.addEventListener('click', () => {
      const key = circle.dataset.donutKey;
      visState.activeRiskFilter = visState.activeRiskFilter === key ? null : key;
      visState.wallChannel = 'A';
      renderAllVisuals();
    });
    circle.addEventListener('mouseenter', () => {
      hoveredRiskKey = circle.dataset.donutKey;
      renderShareDonut();
    });
    circle.addEventListener('mouseleave', () => {
      hoveredRiskKey = null;
      renderShareDonut();
    });
  });
}

function updateShareRiskHighlights() {
  renderShareDonut();
  document.querySelectorAll('.risk-row-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.riskFilter === visState.activeRiskFilter);
  });
}

/* ==========================================================================
   3. 重複的檔案（白話，不顯示 MD5 編號）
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
              <span class="dup-item-path">${isKeep ? '✓ 保留：' : '多餘：'}${escapeHtml(item.path)}</span>
              <span class="dup-item-size tabular">${escapeHtml(item.sizeLabel)}</span>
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
          <p class="dup-plain-note">${escapeHtml(group.plainNote)}</p>
          <div class="dup-items-list">${itemsHtml}</div>
          <div class="dup-group-foot">
            <span class="dup-count-label">${escapeHtml(group.countLabel)}</span>
            <button class="btn-amber ${isMarked ? 'marked' : ''}" type="button" data-dup-mark="${group.id}">
              ${isMarked ? '✓ 已加入' : '加入清理'}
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
        notifyFn('已加入待清理清單（目前只能看，實際清理功能之後才開放）。', 'safe');
      }
      renderDuplicateCards();
    });
  });
}

/* ==========================================================================
   4. 久未開啟的檔案（年份時間軸）
   ========================================================================== */

function renderTimeline() {
  const chart = document.getElementById('timeline-chart');
  if (!chart) return;

  const maxGB = Math.max(...MOCK_OVERVIEW.timeline.map((t) => t.sizeGB), 1);

  chart.innerHTML = MOCK_OVERVIEW.timeline
    .map((item) => {
      const barHeight = Math.max(22, Math.round((item.sizeGB / maxGB) * 108));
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
   5. 檔案清單（區塊式／條列式）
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
    const riskMap = { public: '公開連結', external: '指定外部對象', internal: '公司內部共用' };
    parts.push(`分享：${riskMap[visState.activeRiskFilter]}`);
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
        <h3>這個條件下沒有符合的檔案</h3>
        <p>點上方「×」清除篩選，就能看到全部檔案。</p>
      </div>
    `;
  } else if (visState.wallMode === 'cards') {
    container.innerHTML = `
      <div class="wall-grid">
        ${files
          .map((file) => {
            const isSelected = !isChannelB && visState.selectedIds.has(file.id);
            const tagsHtml = file.tags
              .map((t) => `<span class="tag ${t.tone}"><span class="tag-dot"></span>${escapeHtml(t.text)}</span>`)
              .join('');

            return `
              <article class="wall-card ${isSelected ? 'selected' : ''}">
                <div class="wall-card-top">
                  <span class="file-type-badge ${file.typeClass}">${escapeHtml(file.typeLabel)}</span>
                  ${
                    isChannelB
                      ? '<span class="tag readonly">🔒 只能看</span>'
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
              ${isChannelB ? '' : '<th style="width: 40px;">選</th>'}
              <th>類型</th>
              <th>檔案名稱</th>
              <th>位置 / 分享者</th>
              <th>大小</th>
              <th>最後修改</th>
              <th>狀態</th>
            </tr>
          </thead>
          <tbody>
            ${files
              .map((file) => {
                const isSelected = !isChannelB && visState.selectedIds.has(file.id);
                const tagsHtml = file.tags
                  .map((t) => `<span class="tag ${t.tone}"><span class="tag-dot"></span>${escapeHtml(t.text)}</span>`)
                  .join(' ');
                return `
                  <tr>
                    ${
                      isChannelB
                        ? ''
                        : `<td><input class="wall-checkbox" type="checkbox" data-wall-select="${file.id}" ${isSelected ? 'checked' : ''} aria-label="勾選 ${escapeHtml(file.name)}" /></td>`
                    }
                    <td><span class="file-type-badge ${file.typeClass}" style="height:24px; min-width:40px;">${escapeHtml(file.typeLabel)}</span></td>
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

  if (selectionBar) {
    selectionBar.hidden = isChannelB;
    if (!isChannelB && summaryEl) {
      const selectedFiles = MOCK_OVERVIEW.files.filter(
        (f) => f.channel === 'A' && visState.selectedIds.has(f.id)
      );
      const totalBytes = selectedFiles.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
      summaryEl.textContent = `已選 ${selectedFiles.length} 個檔案（共 ${formatBytesCompact(totalBytes)}）`;
    }
  }
}

/* ==========================================================================
   6. 匯出摘要視窗（預設隱藏真實檔名）
   ========================================================================== */

function buildExportContent() {
  const mask = visState.exportMaskEnabled;
  const publicFiles = MOCK_OVERVIEW.files
    .filter((f) => f.channel === 'A' && f.shareRisk === 'public')
    .map((f, idx) => ({
      name: mask ? maskFilename(f.name, idx) : f.name,
      size: f.sizeLabel,
      status: f.tags.map((t) => t.text).join(', '),
    }));

  const payload = {
    generatedAt: new Date().toISOString(),
    note: '舉例資料版式預覽',
    filenameMasked: mask,
    storageSummary: {
      myDriveUsedGB: MOCK_OVERVIEW.storage.usedGB,
      quotaLimitGB: MOCK_OVERVIEW.storage.limitGB,
      myFilesCount: MOCK_OVERVIEW.storage.channelACount,
      sharedWithMeCount: MOCK_OVERVIEW.storage.channelBCount,
    },
    categories: MOCK_OVERVIEW.treemap.map((c) => ({
      category: c.name,
      sizeGB: c.sizeGB,
      percent: c.percent,
    })),
    shareSummary: {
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

  return [
    `# Google Drive 空間健檢摘要（${mask ? '已隱藏真實檔名' : '顯示原始檔名'}）`,
    `- 範圍：我的雲端硬碟（電腦同步的檔案已自動排除）`,
    `- 已用空間：${payload.storageSummary.myDriveUsedGB} GB / ${payload.storageSummary.quotaLimitGB} GB`,
    `- 檔案數量：我擁有的 ${payload.storageSummary.myFilesCount.toLocaleString()} 個｜別人分享給我的 ${payload.storageSummary.sharedWithMeCount} 個`,
    '',
    '## 1. 各類型占用的空間',
    ...payload.categories.map((c) => `- ${c.category}：${c.sizeGB} GB（${c.percent}%）`),
    '',
    '## 2. 分享狀態',
    `- 公開連結：${payload.shareSummary.publicLink} 個（其中 ${payload.shareSummary.publicEditable} 個可編輯）`,
    `- 指定外部對象：${payload.shareSummary.externalUsers} 個`,
    `- 公司內部共用：${payload.shareSummary.internalOrg} 個`,
    ...publicFiles.map((f) => `  - \`${f.name}\`（${f.size} · ${f.status}）`),
    '',
    '## 3. 重複與久未開啟的檔案',
    `- 重複的檔案：${payload.duplicateGroups.totalGroups} 組（可空出 ${payload.duplicateGroups.reclaimableGB} GB）`,
    `- 超過 3 年未動：${payload.dormant3YearsPlus.count} 個（共占 ${payload.dormant3YearsPlus.sizeGB} GB）`,
  ].join('\n');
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

  document.getElementById('btn-treemap-back')?.addEventListener('click', () => {
    visState.drilledCategoryId = null;
    renderAllVisuals();
  });

  document.querySelectorAll('[data-risk-filter]').forEach((el) => {
    el.addEventListener('click', () => {
      const key = el.dataset.riskFilter;
      visState.activeRiskFilter = visState.activeRiskFilter === key ? null : key;
      visState.wallChannel = 'A';
      renderAllVisuals();
    });
  });

  document.getElementById('btn-jump-channel-b')?.addEventListener('click', () => {
    visState.wallChannel = 'B';
    renderAllVisuals();
    document.getElementById('section-file-wall')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  document.getElementById('btn-mobile-filter-public')?.addEventListener('click', () => {
    visState.activeRiskFilter = 'public';
    visState.wallChannel = 'A';
    renderAllVisuals();
    document.getElementById('section-file-wall')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  document.getElementById('btn-toggle-suspected')?.addEventListener('click', (e) => {
    visState.showSuspectedDups = !visState.showSuspectedDups;
    e.currentTarget.textContent = visState.showSuspectedDups ? '隱藏疑似重複' : '看疑似重複';
    renderDuplicateCards();
  });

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

  document.querySelectorAll('[data-m3-preview]').forEach((btn) => {
    btn.addEventListener('click', () => {
      notifyFn(
        `「${btn.dataset.m3Preview}」之後才會開放，目前只能看、不能改。`,
        'warn'
      );
    });
  });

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
      notifyFn('已複製摘要，不會自動外傳。', 'safe');
    } catch {
      notifyFn('無法自動複製，請手動選取上方文字。', 'warn');
    }
  });

  document.getElementById('btn-download-export')?.addEventListener('click', () => {
    const ext = visState.exportFormat === 'json' ? 'json' : 'md';
    const blob = new Blob([buildExportContent()], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `drive-summary.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    notifyFn(`已下載 drive-summary.${ext}。`, 'safe');
  });

  renderAllVisuals();
}
