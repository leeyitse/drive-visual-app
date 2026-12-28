/**
 * Visual Dashboard Controller — Real IndexedDB Data (Milestone 2 Phase 2)
 * Consumes output of js/analyzer.js strictly (zero mock data, strictly read-only).
 */

import { filterWallFiles, formatBytes } from './analyzer.js?v=20261228l';

const RING_CIRCUMFERENCE = 2 * Math.PI * 25;
const WALL_PAGE_SIZE = 24;

let currentAnalysis = null;
let hoveredRiskKey = null;
let notifyFn = () => {};
let triggerSignInFn = () => {};
let requestActionFn = () => {};

const visState = {
  drilledCategoryId: null,
  drilledFolderPath: null,
  activeRiskFilter: null,
  activeYearKey: null,
  wallChannel: 'all', // 'all' | 'A' | 'B' (synced with filterStatus)
  filterStatus: 'all',
  filterType: 'all',
  filterTime: 'all',
  filterSize: 'all',
  wallMode: 'cards',
  wallSearch: '',
  wallLimit: WALL_PAGE_SIZE,
  showSuspectedDups: false,
  showAllDups: false,
  selectedIds: new Set(),
  markedDupGroups: new Set(),
  keepSelectionByGroup: {},
  exportMaskEnabled: true,
  exportFormat: 'markdown',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function maskFilename(name, idx) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot) : '';
  return `FILE_${String(idx + 1).padStart(3, '0')}${ext}`;
}

/* ==========================================================================
   0. KPIs & Sidebar Counters
   ========================================================================== */

function renderOverviewKpis() {
  const a = currentAnalysis;
  if (!a) return;

  // Onboarding banner when not synced yet
  const emptyBanner = document.getElementById('overview-empty-banner');
  if (emptyBanner) emptyBanner.hidden = a.hasSyncedData;

  // Storage Ring & KPI 1
  const offset = RING_CIRCUMFERENCE * (1 - a.storage.percent / 100);
  const ringArc = document.getElementById('ov-storage-ring-arc');
  if (ringArc) ringArc.style.strokeDashoffset = String(offset.toFixed(2));

  const pctEl = document.getElementById('ov-storage-pct');
  if (pctEl) pctEl.textContent = `${a.storage.percent}%`;

  const usedEl = document.getElementById('ov-storage-used');
  const usedSubEl = document.getElementById('ov-storage-sub');
  if (usedEl) {
    usedEl.textContent = a.storage.usedLabel;
  }
  if (usedSubEl) {
    usedSubEl.textContent = a.storage.limitBytes > 0
      ? `共 ${a.storage.limitLabel}`
      : '不含電腦同步的檔案';
  }

  // Sync excluded count identically across desktop sidebar and mobile pill
  const excludedText = `${a.storage.excludedCount.toLocaleString()} 個`;
  const sideEx = document.getElementById('sidebar-excluded-count');
  const mobEx = document.getElementById('mobile-excluded-count');
  if (sideEx) sideEx.textContent = excludedText;
  if (mobEx) mobEx.textContent = excludedText;

  // KPI 2: Public Link Alert
  const pubEl = document.getElementById('ov-kpi-public');
  const pubSubEl = document.getElementById('ov-kpi-public-sub');
  if (pubEl) pubEl.innerHTML = `${a.kpis.publicLinkCount.toLocaleString()} <span class="unit">個</span>`;
  if (pubSubEl) {
    pubSubEl.textContent = !a.hasSyncedData
      ? '登入同步後自動檢查'
      : a.kpis.publicEditableCount > 0
        ? `其中 ${a.kpis.publicEditableCount} 個可編輯`
        : '無開放編輯的連結';
  }

  // KPI 3: Duplicate Groups
  const dupEl = document.getElementById('ov-kpi-dups');
  const dupSubEl = document.getElementById('ov-kpi-dups-sub');
  if (dupEl) dupEl.innerHTML = `${a.kpis.duplicateGroupCount.toLocaleString()} <span class="unit">組</span>`;
  if (dupSubEl) {
    dupSubEl.textContent = a.kpis.duplicateGroupCount > 0
      ? `可空出 ${a.kpis.duplicateReclaimableLabel}`
      : '目前沒有重複檔案';
  }

  // KPI 4: 3+ Years Dormant
  const dorEl = document.getElementById('ov-kpi-dormant');
  const dorSubEl = document.getElementById('ov-kpi-dormant-sub');
  if (dorEl) dorEl.innerHTML = `${a.kpis.dormantCount.toLocaleString()} <span class="unit">個</span>`;
  if (dorSubEl) {
    dorSubEl.textContent = a.kpis.dormantCount > 0
      ? `超過 3 年 · 占 ${a.kpis.dormantLabel}`
      : '沒有超過 3 年未動';
  }

  // Sidebar Live Badges
  const pStorage = document.getElementById('nav-pill-storage');
  const pDups = document.getElementById('nav-pill-dups');
  const pDormant = document.getElementById('nav-pill-dormant');
  const pPublic = document.getElementById('nav-pill-public');
  if (pStorage) pStorage.textContent = a.storage.usedLabel;
  if (pDups) pDups.textContent = `${a.kpis.duplicateGroupCount} 組`;
  if (pDormant) pDormant.textContent = `${a.kpis.dormantCount.toLocaleString()} 個`;
  if (pPublic) pPublic.textContent = `${a.kpis.publicLinkCount} 警示`;

  // Mobile Red Callout
  const mobileCallout = document.getElementById('mobile-risk-callout');
  if (mobileCallout) {
    mobileCallout.hidden = !a.hasSyncedData || a.kpis.publicLinkCount === 0;
    const desc = document.getElementById('mobile-risk-desc');
    const btn = document.getElementById('btn-mobile-filter-public');
    if (desc) {
      desc.textContent = `有 ${a.kpis.publicLinkCount} 個檔案只要有連結就能看或編輯，建議先檢查或匯出摘要。`;
    }
    if (btn) btn.textContent = `看這 ${a.kpis.publicLinkCount} 個檔案`;
  }
}

/* ==========================================================================
   1. 容量地圖（Treemap — 真實比例）
   ========================================================================== */

function renderTreemap() {
  const stage = document.getElementById('treemap-stage');
  const subtitle = document.getElementById('treemap-subtitle');
  const backBtn = document.getElementById('btn-treemap-back');
  if (!stage || !currentAnalysis) return;

  if (!currentAnalysis.hasSyncedData) {
    stage.classList.remove('drilled');
    backBtn.hidden = true;
    subtitle.textContent = '區塊越大占的空間越多，點一下可看裡面的資料夾';
    stage.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <h3>尚未同步資料</h3>
        <p>點右上角「一鍵登入」後，這裡會依實際容量繪製你的空間分佈地圖。</p>
      </div>
    `;
    return;
  }

  const drilledCat = visState.drilledCategoryId
    ? currentAnalysis.treemap.find((c) => c.id === visState.drilledCategoryId)
    : null;

  if (drilledCat) {
    stage.classList.add('drilled');
    backBtn.hidden = false;
    subtitle.textContent = `目前檢視：${drilledCat.name}（${drilledCat.sizeLabel}，占 ${drilledCat.percent}%）`;

    if (drilledCat.children.length === 0) {
      stage.innerHTML = `<div class="empty-state" style="grid-column: 1 / -1;"><h3>這個分類目前沒有檔案</h3></div>`;
      return;
    }

    stage.innerHTML = drilledCat.children
      .map(
        (child) => `
        <button class="tm-block ${child.colorKey} span-full" type="button" data-tm-folder="${escapeHtml(child.name)}">
          <div class="tm-top">
            <span class="tm-name">${escapeHtml(child.name)}</span>
            <span class="tm-pct tabular">${child.percent}%</span>
          </div>
          <div class="tm-bottom">
            <div class="tm-size tabular">${escapeHtml(child.sizeLabel)}</div>
            <div class="tm-sub">${escapeHtml(child.subtitle)}</div>
          </div>
        </button>
      `
      )
      .join('');

    stage.querySelectorAll('[data-tm-folder]').forEach((btn) => {
      btn.addEventListener('click', () => {
        visState.drilledFolderPath = btn.dataset.tmFolder;
        visState.wallLimit = WALL_PAGE_SIZE;
        renderWall();
        notifyFn(`已篩選資料夾 ${btn.dataset.tmFolder}`, 'safe');
        document.getElementById('section-file-wall')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    return;
  }

  stage.classList.remove('drilled');
  backBtn.hidden = true;
  subtitle.textContent = '區塊越大占的空間越多，點一下可看裡面的資料夾';

  // Arrange the 5 real categories sorted by sizeBytes into 3 proportional columns
  const cats = currentAnalysis.treemap;
  const totalBytes = cats.reduce((s, c) => s + c.sizeBytes, 0);

  if (totalBytes === 0) {
    stage.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <h3>目前沒有占用空間的檔案</h3>
        <p>線上文件（Google 文件／試算表／簡報）若不計入空間配額，容量會顯示為 0 B。</p>
      </div>
    `;
    return;
  }

  // Largest takes middle full column; 2nd & 3rd take left; 4th & 5th take right
  const cMid = cats[0];
  const cLeftTop = cats[1];
  const cLeftBot = cats[2];
  const cRightTop = cats[3];
  const cRightBot = cats[4];

  const leftSum = Math.max(1, cLeftTop.sizeBytes + cLeftBot.sizeBytes);
  const midSum = Math.max(1, cMid.sizeBytes);
  const rightSum = Math.max(1, cRightTop.sizeBytes + cRightBot.sizeBytes);

  // Clamp column weights so even heavily skewed Drives (e.g. 96% / 2% / 1.3%) keep every column legible
  const colW1 = Math.min(42, Math.max(28, Math.round((leftSum / totalBytes) * 100)));
  const colW2 = Math.min(48, Math.max(30, Math.round((midSum / totalBytes) * 100)));
  const colW3 = Math.min(36, Math.max(28, Math.round((rightSum / totalBytes) * 100)));
  stage.style.gridTemplateColumns = `minmax(0, ${colW1}fr) minmax(0, ${colW2}fr) minmax(0, ${colW3}fr)`;

  const leftTopFlex = Math.max(30, Math.round((cLeftTop.sizeBytes / leftSum) * 100));
  const leftBotFlex = Math.max(30, 100 - leftTopFlex);
  const rightTopFlex = Math.max(32, Math.round((cRightTop.sizeBytes / rightSum) * 100));
  const rightBotFlex = Math.max(32, 100 - rightTopFlex);

  const blockHtml = (item, flexVal) => `
    <button class="tm-block ${item.colorKey}" style="flex: ${flexVal};" type="button" data-tm-cat="${item.id}">
      <div class="tm-top">
        <span class="tm-name">${escapeHtml(item.name)}</span>
        <span class="tm-pct tabular">${item.percent}%</span>
      </div>
      <div class="tm-bottom">
        <div class="tm-size tabular">${escapeHtml(item.sizeLabel)}</div>
        <div class="tm-sub">${escapeHtml(item.subtitle)}</div>
      </div>
    </button>
  `;

  stage.innerHTML = `
    <div class="treemap-col">
      ${blockHtml(cLeftTop, leftTopFlex)}
      ${blockHtml(cLeftBot, leftBotFlex)}
    </div>
    <div class="treemap-col">
      ${blockHtml(cMid, 1)}
    </div>
    <div class="treemap-col">
      ${blockHtml(cRightTop, rightTopFlex)}
      ${blockHtml(cRightBot, rightBotFlex)}
    </div>
  `;

  stage.querySelectorAll('[data-tm-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      visState.drilledCategoryId = btn.dataset.tmCat;
      visState.drilledFolderPath = null;
      visState.activeRiskFilter = null;
      visState.activeYearKey = null;
      visState.wallChannel = 'A';
      visState.wallLimit = WALL_PAGE_SIZE;
      renderAllVisuals();
    });
  });
}

/* ==========================================================================
   2. 分享狀態（厚環形甜甜圈圖 Donut Chart）
   ========================================================================== */

function renderShareDonut() {
  const wrap = document.getElementById('share-donut-wrap');
  if (!wrap || !currentAnalysis) return;

  const { publicLink, externalUser, internalOrg, channelBSharedWithMe } = currentAnalysis.shareRisk;

  // Update right-side numbers & Channel B bar
  const numPub = document.getElementById('risk-num-public');
  const numExt = document.getElementById('risk-num-external');
  const numInt = document.getElementById('risk-num-internal');
  const chBCount = document.getElementById('channel-b-count');
  if (numPub) numPub.textContent = publicLink.count.toLocaleString();
  if (numExt) numExt.textContent = externalUser.count.toLocaleString();
  if (numInt) numInt.textContent = internalOrg.count.toLocaleString();
  if (chBCount) chBCount.textContent = `${channelBSharedWithMe.count.toLocaleString()} 個`;

  const segments = [
    { key: 'public', label: '公開連結', count: publicLink.count, colorVar: 'var(--risk-public-core)', textVar: 'var(--risk-public-text)' },
    { key: 'external', label: '外部對象', count: externalUser.count, colorVar: 'var(--warn-solid)', textVar: 'var(--risk-external-text)' },
    { key: 'internal', label: '公司內部', count: internalOrg.count, colorVar: 'var(--accent)', textVar: 'var(--risk-internal-text)' },
  ];

  const total = segments.reduce((sum, s) => sum + s.count, 0);
  const r = 64;
  const circumference = 2 * Math.PI * r;

  if (total === 0) {
    wrap.innerHTML = `
      <svg class="donut-svg" viewBox="0 0 180 180" role="img" aria-label="目前沒有對外分享的檔案">
        <circle cx="90" cy="90" r="${r}" fill="none" stroke="var(--ring-track)" stroke-width="21" />
        <text class="donut-center-num tabular" x="90" y="90" fill="var(--text-primary)">0</text>
        <text class="donut-center-label" x="90" y="109">${currentAnalysis.hasSyncedData ? '無外部分享' : '尚未同步'}</text>
      </svg>
    `;
    return;
  }

  const nonZeroSegments = segments.filter((s) => s.count > 0);
  const gapPx = nonZeroSegments.length > 1 ? 4.5 : 0;
  const usable = circumference - gapPx * nonZeroSegments.length;

  let offset = 0;
  const activeKey = hoveredRiskKey || visState.activeRiskFilter;

  const arcsHtml = nonZeroSegments
    .map((seg) => {
      const length = Math.max(6, (seg.count / total) * usable);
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

  const defaultSeg = segments.find((s) => s.count > 0) || segments[0];
  const centerSeg = segments.find((s) => s.key === activeKey) || defaultSeg;
  const centerPct = Math.round((centerSeg.count / total) * 100);

  wrap.innerHTML = `
    <svg class="donut-svg" viewBox="0 0 180 180" role="img" aria-label="分享狀態比例：公開連結 ${publicLink.count}、外部對象 ${externalUser.count}、公司內部 ${internalOrg.count}">
      <circle cx="90" cy="90" r="${r}" fill="none" stroke="var(--ring-track)" stroke-width="21" opacity="0.35" />
      ${arcsHtml}
      <text class="donut-center-num tabular" x="90" y="88" fill="${centerSeg.textVar}">${centerSeg.count.toLocaleString()}</text>
      <text class="donut-center-label" x="90" y="107">${escapeHtml(centerSeg.label)}</text>
      <text class="donut-center-pct tabular" x="90" y="123">占 ${centerPct}%</text>
    </svg>
  `;

  wrap.querySelectorAll('[data-donut-key]').forEach((circle) => {
    circle.addEventListener('click', () => {
      const key = circle.dataset.donutKey;
      visState.activeRiskFilter = visState.activeRiskFilter === key ? null : key;
      visState.wallChannel = 'A';
      visState.wallLimit = WALL_PAGE_SIZE;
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
  const subtitle = document.getElementById('dup-subtitle');
  const moreBtn = document.getElementById('btn-toggle-more-dups');
  if (!container || !currentAnalysis) return;

  const { duplicateGroups, kpis, hasSyncedData } = currentAnalysis;

  if (subtitle) {
    subtitle.textContent = !hasSyncedData
      ? '登入同步後會自動找出內容完全一樣的重複檔案'
      : kpis.duplicateGroupCount > 0
        ? `共 ${kpis.duplicateGroupCount.toLocaleString()} 組，清掉多餘的可空出 ${kpis.duplicateReclaimableLabel}`
        : '太棒了，目前沒有內容完全重複的檔案';
  }

  const filteredGroups = duplicateGroups.filter(
    (g) => visState.showSuspectedDups || !g.isSuspected
  );

  if (moreBtn) {
    moreBtn.hidden = filteredGroups.length <= 2;
    moreBtn.textContent = visState.showAllDups
      ? '收合清單'
      : `看全部 ${filteredGroups.length} 組`;
  }

  if (!hasSyncedData || filteredGroups.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1; padding: 28px 16px;">
        <h3>${hasSyncedData ? '沒有找到重複的檔案' : '尚未同步資料'}</h3>
        <p>${hasSyncedData ? '若想檢查線上文件（文件／簡報）是否有同名重複，可點右上角「看疑似重複」。' : '同步完成後會自動逐組列出可釋放的重複空間。'}</p>
      </div>
    `;
    return;
  }

  const shownGroups = visState.showAllDups ? filteredGroups.slice(0, 20) : filteredGroups.slice(0, 2);

  container.innerHTML = shownGroups
    .map((group) => {
      const keepId = visState.keepSelectionByGroup[group.id] || group.items[0]?.id;
      const isMarked = visState.markedDupGroups.has(group.id);

      const itemsHtml = group.items
        .slice(0, 3)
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
      const group = currentAnalysis?.duplicateGroups?.find((g) => g.id === gid);
      if (!group) return;
      const keepId = visState.keepSelectionByGroup[gid] || group.items[0]?.id;
      const extraIds = group.items.filter((it) => it.id !== keepId).map((it) => it.id);
      if (extraIds.length === 0) {
        notifyFn('這組沒有多餘的檔案可清理。', 'warn');
        return;
      }
      requestActionFn('trash', extraIds);
    });
  });
}

/* ==========================================================================
   4. 久未開啟的檔案（真實年份時間軸）
   ========================================================================== */

function renderTimeline() {
  const chart = document.getElementById('timeline-chart');
  if (!chart || !currentAnalysis) return;

  const buckets = currentAnalysis.timeline;
  const maxBytes = Math.max(...buckets.map((t) => t.sizeBytes), 1);

  chart.innerHTML = buckets
    .map((item) => {
      const barHeight = item.sizeBytes > 0
        ? Math.max(18, Math.round((item.sizeBytes / maxBytes) * 108))
        : 8;
      const isActive = visState.activeYearKey === item.key;
      return `
        <button class="timeline-col-btn ${isActive ? 'active' : ''}" type="button" data-year-filter="${item.key}" aria-pressed="${isActive}">
          <span class="timeline-size tabular">${escapeHtml(item.sizeCompact)}</span>
          <span class="timeline-bar ${item.tier}" style="height: ${barHeight}px; opacity: ${item.files > 0 ? 1 : 0.25};"></span>
          <span class="timeline-year tabular">${escapeHtml(item.year)}</span>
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
      visState.wallLimit = WALL_PAGE_SIZE;
      renderAllVisuals();
    });
  });
}

/* ==========================================================================
   5. 檔案清單（區塊式／條列式 + 搜尋 + 分頁）
   ========================================================================== */

const FILTER_LABELS = {
  status: {
    public: '狀態：公開連結',
    public_edit: '狀態：公開連結可編輯',
    shared_person: '狀態：指定人分享',
    duplicate: '狀態：內容重複',
    dormant3y: '狀態：超過 3 年未動',
    owned: '狀態：我擁有的',
    shared_with_me: '狀態：別人分享給我的（只能看）',
  },
  type: {
    image: '類型：圖片',
    video: '類型：影片',
    slide: '類型：簡報',
    sheet: '類型：試算表',
    doc: '類型：文件',
    archive: '類型：壓縮檔',
    other: '類型：其他',
  },
  time: {
    '30d': '時間：最近 30 天',
    this_year: '時間：今年',
    last_year: '時間：去年',
    over3y: '時間：3 年以上未動',
  },
  size: {
    gt100m: '大小：100 MB 以上',
    '10m_100m': '大小：10–100 MB',
    lt10m: '大小：10 MB 以下',
  },
};

function clearAllWallFilters() {
  visState.drilledCategoryId = null;
  visState.drilledFolderPath = null;
  visState.activeRiskFilter = null;
  visState.activeYearKey = null;
  visState.filterStatus = 'all';
  visState.filterType = 'all';
  visState.filterTime = 'all';
  visState.filterSize = 'all';
  visState.wallChannel = 'all';
  visState.wallSearch = '';
  visState.wallLimit = WALL_PAGE_SIZE;
  const searchEl = document.getElementById('wall-search-input');
  if (searchEl) searchEl.value = '';
}

function getFilteredWallFiles() {
  if (!currentAnalysis) return [];
  return filterWallFiles(currentAnalysis.files, {
    status: visState.filterStatus,
    type: visState.filterType,
    time: visState.filterTime,
    size: visState.filterSize,
    search: visState.wallSearch,
    drilledCategoryId: visState.drilledCategoryId,
    drilledFolderPath: visState.drilledFolderPath,
    activeRiskFilter: visState.activeRiskFilter,
    activeYearKey: visState.activeYearKey,
  });
}

function syncFilterControlsAndChips() {
  const statusEl = document.getElementById('filter-status');
  const typeEl = document.getElementById('filter-type');
  const timeEl = document.getElementById('filter-time');
  const sizeEl = document.getElementById('filter-size');
  const clearAllBtn = document.getElementById('btn-clear-all-filters');
  const chipsContainer = document.getElementById('wall-active-chips');
  const legacyChip = document.getElementById('wall-active-filter');

  if (legacyChip) legacyChip.hidden = true;

  const pairs = [
    [statusEl, visState.filterStatus],
    [typeEl, visState.filterType],
    [timeEl, visState.filterTime],
    [sizeEl, visState.filterSize],
  ];
  for (const [el, val] of pairs) {
    if (!el) continue;
    if (el.value !== val) el.value = val;
    el.closest('.filter-pill-group')?.classList.toggle('is-active', val !== 'all');
  }

  const chips = [];
  if (visState.filterStatus !== 'all' && FILTER_LABELS.status[visState.filterStatus]) {
    chips.push({ key: 'status', text: FILTER_LABELS.status[visState.filterStatus] });
  }
  if (visState.filterType !== 'all' && FILTER_LABELS.type[visState.filterType]) {
    chips.push({ key: 'type', text: FILTER_LABELS.type[visState.filterType] });
  }
  if (visState.filterTime !== 'all' && FILTER_LABELS.time[visState.filterTime]) {
    chips.push({ key: 'time', text: FILTER_LABELS.time[visState.filterTime] });
  }
  if (visState.filterSize !== 'all' && FILTER_LABELS.size[visState.filterSize]) {
    chips.push({ key: 'size', text: FILTER_LABELS.size[visState.filterSize] });
  }
  if (visState.wallSearch.trim()) {
    chips.push({ key: 'search', text: `搜尋：「${visState.wallSearch.trim()}」` });
  }
  if (visState.drilledCategoryId && currentAnalysis) {
    const cat = currentAnalysis.treemap.find((c) => c.id === visState.drilledCategoryId);
    if (cat) chips.push({ key: 'drilledCategoryId', text: `地圖分類：${cat.name}` });
  }
  if (visState.drilledFolderPath) {
    chips.push({ key: 'drilledFolderPath', text: `資料夾：${visState.drilledFolderPath}` });
  }
  if (visState.activeRiskFilter) {
    const riskMap = { public: '公開連結', external: '指定外部對象', internal: '公司內部共用' };
    chips.push({ key: 'activeRiskFilter', text: `分享圖：${riskMap[visState.activeRiskFilter]}` });
  }
  if (visState.activeYearKey && currentAnalysis) {
    const oldest = currentAnalysis.timeline[0]?.key;
    chips.push({
      key: 'activeYearKey',
      text: `年份：${visState.activeYearKey === oldest ? `≤${oldest}` : visState.activeYearKey}`,
    });
  }

  if (clearAllBtn) {
    clearAllBtn.hidden = chips.length === 0;
  }

  if (chipsContainer) {
    chipsContainer.innerHTML = chips
      .map(
        (c) => `
          <span class="active-filter-chip">
            <span>${escapeHtml(c.text)}</span>
            <button type="button" data-remove-chip="${c.key}" aria-label="移除 ${escapeHtml(c.text)}">×</button>
          </span>
        `
      )
      .join('');

    chipsContainer.querySelectorAll('[data-remove-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.removeChip;
        if (key === 'status') {
          visState.filterStatus = 'all';
          visState.wallChannel = 'all';
        } else if (key === 'type') visState.filterType = 'all';
        else if (key === 'time') visState.filterTime = 'all';
        else if (key === 'size') visState.filterSize = 'all';
        else if (key === 'search') {
          visState.wallSearch = '';
          const searchEl = document.getElementById('wall-search-input');
          if (searchEl) searchEl.value = '';
        } else if (key === 'drilledCategoryId') {
          visState.drilledCategoryId = null;
          visState.drilledFolderPath = null;
        } else if (key === 'drilledFolderPath') visState.drilledFolderPath = null;
        else if (key === 'activeRiskFilter') visState.activeRiskFilter = null;
        else if (key === 'activeYearKey') visState.activeYearKey = null;

        visState.wallLimit = WALL_PAGE_SIZE;
        renderAllVisuals();
      });
    });
  }
}

function renderWall() {
  const container = document.getElementById('wall-content');
  const selectionBar = document.getElementById('wall-selection-bar');
  const summaryEl = document.getElementById('wall-selection-summary');
  const filterSummaryEl = document.getElementById('wall-filter-summary');
  const selectAllBtn = document.getElementById('btn-wall-select-all-filtered');
  if (!container || !currentAnalysis) return;

  // Keep quick channel tabs aligned with filterStatus
  const activeChannelTab =
    visState.filterStatus === 'owned'
      ? 'A'
      : visState.filterStatus === 'shared_with_me'
        ? 'B'
        : visState.filterStatus === 'all'
          ? 'all'
          : 'A';
  visState.wallChannel = activeChannelTab;

  document.querySelectorAll('[data-wall-channel]').forEach((btn) => {
    const active = btn.dataset.wallChannel === activeChannelTab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('[data-wall-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.wallMode === visState.wallMode);
  });

  syncFilterControlsAndChips();

  const allFiltered = getFilteredWallFiles();
  const filteredTotalBytes = allFiltered.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
  const selectableFiltered = allFiltered.filter((f) => f.channel === 'A');
  const selectableFilteredIds = new Set(selectableFiltered.map((f) => f.id));

  // Strictly scope selection to current filtered Channel A results (never act on filtered-out files!)
  for (const id of Array.from(visState.selectedIds)) {
    if (!selectableFilteredIds.has(id)) {
      visState.selectedIds.delete(id);
    }
  }

  if (filterSummaryEl) {
    filterSummaryEl.textContent = currentAnalysis.hasSyncedData
      ? `符合 ${allFiltered.length.toLocaleString()} 個檔案，共 ${formatBytes(filteredTotalBytes)}`
      : '尚未同步資料';
  }

  const allSelectableChecked =
    selectableFiltered.length > 0 && selectableFiltered.every((f) => visState.selectedIds.has(f.id));

  if (selectAllBtn) {
    selectAllBtn.hidden = !currentAnalysis.hasSyncedData || selectableFiltered.length === 0;
    selectAllBtn.textContent = allSelectableChecked
      ? `取消全選（${selectableFiltered.length.toLocaleString()}）`
      : `全選符合結果（${selectableFiltered.length.toLocaleString()}）`;
  }

  const visibleFiles = allFiltered.slice(0, visState.wallLimit);
  const onlyChannelB = visState.filterStatus === 'shared_with_me';

  if (!currentAnalysis.hasSyncedData) {
    container.innerHTML = `
      <div class="empty-state">
        <h3>尚未同步任何檔案</h3>
        <p>點右上角「一鍵登入」即可開始同步你的 Google Drive，同步後離線也能瀏覽。</p>
      </div>
    `;
  } else if (visibleFiles.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h3>這個條件下沒有符合的檔案</h3>
        <p>試著放寬狀態、類型、時間或大小條件，或直接清除全部篩選條件。</p>
        <button class="btn btn-sm" type="button" id="btn-empty-clear-filters" style="margin-top: 12px;">清除全部篩選</button>
      </div>
    `;
    document.getElementById('btn-empty-clear-filters')?.addEventListener('click', () => {
      clearAllWallFilters();
      renderAllVisuals();
    });
  } else if (visState.wallMode === 'cards') {
    container.innerHTML = `
      <div class="wall-grid">
        ${visibleFiles
          .map((file) => {
            const isReadOnlyB = file.channel === 'B';
            const isSelected = !isReadOnlyB && visState.selectedIds.has(file.id);
            const tagsHtml = file.tags
              .map((t) => `<span class="tag ${t.tone}"><span class="tag-dot"></span>${escapeHtml(t.text)}</span>`)
              .join('');

            return `
              <article class="wall-card ${isSelected ? 'selected' : ''}">
                <div class="wall-card-top">
                  <span class="file-type-badge ${file.typeClass}">${escapeHtml(file.typeLabel)}</span>
                  ${
                    isReadOnlyB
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
    const desktopRowsHtml = visibleFiles
      .map((file) => {
        const isReadOnlyB = file.channel === 'B';
        const isSelected = !isReadOnlyB && visState.selectedIds.has(file.id);
        const tagsHtml = file.tags
          .map((t) => `<span class="tag ${t.tone}"><span class="tag-dot"></span>${escapeHtml(t.text)}</span>`)
          .join(' ');
        return `
          <tr>
            ${
              onlyChannelB
                ? ''
                : `<td>${
                    isReadOnlyB
                      ? '<span title="別人分享給我的檔案只能看">🔒</span>'
                      : `<input class="wall-checkbox" type="checkbox" data-wall-select="${file.id}" ${isSelected ? 'checked' : ''} aria-label="勾選 ${escapeHtml(file.name)}" />`
                  }</td>`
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
      .join('');

    const mobileRowsHtml = visibleFiles
      .map((file) => {
        const isReadOnlyB = file.channel === 'B';
        const isSelected = !isReadOnlyB && visState.selectedIds.has(file.id);
        const tagsHtml = file.tags
          .map((t) => `<span class="tag ${t.tone}"><span class="tag-dot"></span>${escapeHtml(t.text)}</span>`)
          .join('');
        const checkHtml = onlyChannelB
          ? ''
          : isReadOnlyB
          ? '<span class="wall-m-lock" title="別人分享給我的檔案只能看">🔒</span>'
          : `<label class="wall-m-check-wrap"><input class="wall-checkbox" type="checkbox" data-wall-select="${file.id}" ${isSelected ? 'checked' : ''} aria-label="勾選 ${escapeHtml(file.name)}" /></label>`;
        return `
          <article class="wall-m-item ${isSelected ? 'is-selected' : ''}">
            <div class="wall-m-row1">
              ${checkHtml}
              <span class="file-type-badge ${file.typeClass} wall-m-type">${escapeHtml(file.typeLabel)}</span>
              <span class="wall-m-name">${escapeHtml(file.name)}</span>
            </div>
            <div class="wall-m-row2">
              <span class="wall-m-path">${escapeHtml(file.path)}</span>
              <span class="wall-m-meta-nums">
                <span class="wall-m-size tabular">${escapeHtml(file.sizeLabel)}</span>
                <span class="wall-m-dot" aria-hidden="true">·</span>
                <span class="wall-m-date tabular">${escapeHtml(file.modifiedDate)}</span>
              </span>
            </div>
            ${tagsHtml ? `<div class="wall-m-row3">${tagsHtml}</div>` : ''}
          </article>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="wall-table-wrap">
        <table class="wall-table">
          <thead>
            <tr>
              ${
                onlyChannelB
                  ? ''
                  : `<th style="width: 40px;"><input class="wall-checkbox" id="chk-wall-table-select-all" data-wall-select-all type="checkbox" ${allSelectableChecked ? 'checked' : ''} aria-label="全選目前篩選結果" /></th>`
              }
              <th>類型</th>
              <th>檔案名稱</th>
              <th>位置 / 分享者</th>
              <th>大小</th>
              <th>最後修改</th>
              <th>狀態</th>
            </tr>
          </thead>
          <tbody>
            ${desktopRowsHtml}
          </tbody>
        </table>
      </div>
      <div class="wall-mobile-list" aria-label="檔案條列清單">
        ${
          onlyChannelB
            ? ''
            : `<label class="wall-m-select-all">
                <input class="wall-checkbox" data-wall-select-all type="checkbox" ${allSelectableChecked ? 'checked' : ''} />
                <span>全選目前篩選結果</span>
              </label>`
        }
        ${mobileRowsHtml}
      </div>
    `;

    container.querySelectorAll('[data-wall-select-all]').forEach((el) => {
      el.addEventListener('change', (e) => {
        if (e.target.checked) {
          for (const f of selectableFiltered) visState.selectedIds.add(f.id);
        } else {
          for (const f of selectableFiltered) visState.selectedIds.delete(f.id);
        }
        renderWall();
      });
    });
  }

  if (allFiltered.length > visibleFiles.length) {
    const remaining = allFiltered.length - visibleFiles.length;
    const moreWrap = document.createElement('div');
    moreWrap.style.cssText = 'display:flex; justify-content:center; margin-top:14px;';
    moreWrap.innerHTML = `<button class="btn btn-sm" type="button" id="btn-wall-load-more">顯示更多（還有 ${remaining.toLocaleString()} 個檔案）</button>`;
    container.appendChild(moreWrap);
    document.getElementById('btn-wall-load-more')?.addEventListener('click', () => {
      visState.wallLimit += WALL_PAGE_SIZE;
      renderWall();
    });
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
    selectionBar.hidden = onlyChannelB || !currentAnalysis.hasSyncedData || selectableFiltered.length === 0;
    if (!selectionBar.hidden && summaryEl) {
      const selectedFiles = selectableFiltered.filter((f) => visState.selectedIds.has(f.id));
      const totalBytes = selectedFiles.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
      summaryEl.textContent = `已選 ${selectedFiles.length} 個檔案（共 ${formatBytes(totalBytes)}）`;
    }
  }
}

/* ==========================================================================
   6. 匯出摘要視窗（真實資料，預設隱藏真實檔名）
   ========================================================================== */

function buildExportContent() {
  const a = currentAnalysis;
  if (!a || !a.hasSyncedData) {
    return '尚未同步任何 Google Drive 資料，請先一鍵登入並同步後再匯出摘要。';
  }

  const mask = visState.exportMaskEnabled;
  const publicFiles = a.files
    .filter((f) => f.channel === 'A' && f.shareRisk === 'public')
    .slice(0, 30)
    .map((f, idx) => ({
      name: mask ? maskFilename(f.name, idx) : f.name,
      size: f.sizeLabel,
      status: f.tags.map((t) => t.text).join(', '),
    }));

  const payload = {
    generatedAt: new Date().toISOString(),
    filenameMasked: mask,
    storageSummary: {
      myDriveUsed: a.storage.usedLabel,
      quotaLimit: a.storage.limitLabel,
      myFilesCount: a.storage.channelACount,
      sharedWithMeCount: a.storage.channelBCount,
      excludedComputersSyncCount: a.storage.excludedCount,
    },
    categories: a.treemap.map((c) => ({
      category: c.name,
      size: c.sizeLabel,
      percent: c.percent,
      fileCount: c.fileCount,
    })),
    shareSummary: {
      publicLink: a.shareRisk.publicLink.count,
      publicEditable: a.shareRisk.publicLink.editableCount,
      externalUsers: a.shareRisk.externalUser.count,
      internalOrg: a.shareRisk.internalOrg.count,
      samplePublicFiles: publicFiles,
    },
    duplicateGroups: {
      exactGroups: a.kpis.duplicateGroupCount,
      reclaimable: a.kpis.duplicateReclaimableLabel,
    },
    dormant3YearsPlus: {
      count: a.kpis.dormantCount,
      size: a.kpis.dormantLabel,
    },
  };

  if (visState.exportFormat === 'json') {
    return JSON.stringify(payload, null, 2);
  }

  return [
    `# Google Drive 空間健檢摘要（${mask ? '已隱藏真實檔名' : '顯示原始檔名'}）`,
    `- 範圍：我的雲端硬碟（電腦同步的檔案已自動排除 ${a.storage.excludedCount.toLocaleString()} 個）`,
    `- 已用空間：${payload.storageSummary.myDriveUsed} / ${payload.storageSummary.quotaLimit}`,
    `- 檔案數量：我擁有的 ${payload.storageSummary.myFilesCount.toLocaleString()} 個｜別人分享給我的 ${payload.storageSummary.sharedWithMeCount.toLocaleString()} 個`,
    '',
    '## 1. 各類型占用的空間',
    ...payload.categories.map((c) => `- ${c.category}：${c.size}（${c.percent}%，${c.fileCount.toLocaleString()} 個檔案）`),
    '',
    '## 2. 分享狀態',
    `- 公開連結：${payload.shareSummary.publicLink} 個（其中 ${payload.shareSummary.publicEditable} 個可編輯）`,
    `- 指定外部對象：${payload.shareSummary.externalUsers} 個`,
    `- 公司內部共用：${payload.shareSummary.internalOrg} 個`,
    ...publicFiles.map((f) => `  - \`${f.name}\`（${f.size} · ${f.status}）`),
    '',
    '## 3. 重複與久未開啟的檔案',
    `- 重複的檔案：${payload.duplicateGroups.exactGroups} 組（可空出 ${payload.duplicateGroups.reclaimable}）`,
    `- 超過 3 年未動：${payload.dormant3YearsPlus.count} 個（共占 ${payload.dormant3YearsPlus.size}）`,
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
   Public API: Update from Real Sync Data + One-time Init
   ========================================================================== */

function renderAllVisuals() {
  renderOverviewKpis();
  renderTreemap();
  updateShareRiskHighlights();
  renderDuplicateCards();
  renderTimeline();
  renderWall();
}

export function updateVisualDashboard(analysis) {
  currentAnalysis = analysis;

  // Prune stale selections if files were removed or cache cleared
  const validIds = new Set(analysis.files.map((f) => f.id));
  for (const id of visState.selectedIds) {
    if (!validIds.has(id)) visState.selectedIds.delete(id);
  }

  // Reset drill-down if cache was cleared
  if (!analysis.hasSyncedData) {
    visState.drilledCategoryId = null;
    visState.drilledFolderPath = null;
    visState.activeRiskFilter = null;
    visState.activeYearKey = null;
    visState.selectedIds.clear();
    visState.markedDupGroups.clear();
  }

  renderAllVisuals();
}

export function initVisualDashboard({ onNotify, onTriggerSignIn, onRequestAction } = {}) {
  if (typeof onNotify === 'function') notifyFn = onNotify;
  if (typeof onTriggerSignIn === 'function') triggerSignInFn = onTriggerSignIn;
  if (typeof onRequestAction === 'function') requestActionFn = onRequestAction;

  document.getElementById('btn-onboarding-signin')?.addEventListener('click', () => {
    triggerSignInFn();
  });

  document.getElementById('btn-treemap-back')?.addEventListener('click', () => {
    visState.drilledCategoryId = null;
    visState.drilledFolderPath = null;
    renderAllVisuals();
  });

  document.querySelectorAll('[data-risk-filter]').forEach((el) => {
    el.addEventListener('click', () => {
      const key = el.dataset.riskFilter;
      visState.activeRiskFilter = visState.activeRiskFilter === key ? null : key;
      visState.wallChannel = 'A';
      visState.wallLimit = WALL_PAGE_SIZE;
      renderAllVisuals();
    });
  });

  document.getElementById('btn-jump-channel-b')?.addEventListener('click', () => {
    visState.filterStatus = 'shared_with_me';
    visState.wallChannel = 'B';
    visState.wallLimit = WALL_PAGE_SIZE;
    renderAllVisuals();
    document.getElementById('section-file-wall')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  document.getElementById('btn-mobile-filter-public')?.addEventListener('click', () => {
    visState.activeRiskFilter = null;
    visState.filterStatus = 'public';
    visState.wallChannel = 'A';
    visState.wallLimit = WALL_PAGE_SIZE;
    document.documentElement.dataset.mobileTab = 'share';
    document.querySelectorAll('.mobile-nav [data-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === 'share');
    });
    renderAllVisuals();
    document.getElementById('section-file-wall')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  document.getElementById('btn-toggle-suspected')?.addEventListener('click', (e) => {
    visState.showSuspectedDups = !visState.showSuspectedDups;
    e.currentTarget.textContent = visState.showSuspectedDups ? '隱藏疑似重複' : '看疑似重複';
    renderDuplicateCards();
  });

  document.getElementById('btn-toggle-more-dups')?.addEventListener('click', () => {
    visState.showAllDups = !visState.showAllDups;
    renderDuplicateCards();
  });

  document.querySelectorAll('[data-wall-channel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ch = btn.dataset.wallChannel;
      visState.wallChannel = ch;
      if (ch === 'all') visState.filterStatus = 'all';
      else if (ch === 'A') visState.filterStatus = 'owned';
      else if (ch === 'B') visState.filterStatus = 'shared_with_me';
      visState.wallLimit = WALL_PAGE_SIZE;
      renderWall();
    });
  });

  document.getElementById('filter-status')?.addEventListener('change', (e) => {
    visState.filterStatus = e.target.value;
    visState.wallLimit = WALL_PAGE_SIZE;
    renderWall();
  });

  document.getElementById('filter-type')?.addEventListener('change', (e) => {
    visState.filterType = e.target.value;
    visState.wallLimit = WALL_PAGE_SIZE;
    renderWall();
  });

  document.getElementById('filter-time')?.addEventListener('change', (e) => {
    visState.filterTime = e.target.value;
    visState.wallLimit = WALL_PAGE_SIZE;
    renderWall();
  });

  document.getElementById('filter-size')?.addEventListener('change', (e) => {
    visState.filterSize = e.target.value;
    visState.wallLimit = WALL_PAGE_SIZE;
    renderWall();
  });

  document.getElementById('btn-clear-all-filters')?.addEventListener('click', () => {
    clearAllWallFilters();
    renderAllVisuals();
  });

  document.getElementById('btn-wall-select-all-filtered')?.addEventListener('click', () => {
    const selectableFiltered = getFilteredWallFiles().filter((f) => f.channel === 'A');
    const allChecked =
      selectableFiltered.length > 0 && selectableFiltered.every((f) => visState.selectedIds.has(f.id));
    if (allChecked) {
      for (const f of selectableFiltered) visState.selectedIds.delete(f.id);
    } else {
      for (const f of selectableFiltered) visState.selectedIds.add(f.id);
    }
    renderWall();
  });

  document.querySelectorAll('[data-wall-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      visState.wallMode = btn.dataset.wallMode;
      renderWall();
    });
  });

  document.getElementById('wall-search-input')?.addEventListener('input', (e) => {
    visState.wallSearch = e.target.value;
    visState.wallLimit = WALL_PAGE_SIZE;
    renderWall();
  });

  document.getElementById('btn-clear-wall-filter')?.addEventListener('click', () => {
    clearAllWallFilters();
    renderAllVisuals();
  });

  document.querySelectorAll('[data-m3-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const actionType = btn.dataset.m3Action;
      const allowedFilteredIds = new Set(
        getFilteredWallFiles()
          .filter((f) => f.channel === 'A')
          .map((f) => f.id)
      );
      const ids = Array.from(visState.selectedIds).filter((id) => allowedFilteredIds.has(id));
      if (ids.length === 0) {
        notifyFn('請先勾選至少一個「我擁有的檔案」。', 'warn');
        return;
      }
      requestActionFn(actionType, ids);
    });
  });

  document.getElementById('btn-export-advisor')?.addEventListener('click', openExportModal);
  document.getElementById('btn-mobile-export')?.addEventListener('click', openExportModal);
  document.getElementById('btn-mobile-export-risk')?.addEventListener('click', openExportModal);
  document.getElementById('btn-more-export')?.addEventListener('click', openExportModal);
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
}
