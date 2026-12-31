/**
 * Content Budget Management System - Frontend App
 * All data operations go through window.API (Google Apps Script backend).
 */
(function () {
  "use strict";

  // -------------------- State --------------------
  const state = {
    projects: [],   // {project_id, project_name, event_date, location, notes, ...}
    categories: [], // {category_id, category_name, display_order, is_active, items:[]}
    loading: false,
    connection: "checking", // checking | ok | error | local
    lastUpdated: null,
    currentProjectId: null,
    currentPage: "dashboard",
    search: {
      categories: "",
      summary: "",
      summaryCategory: "all",
    },
    ui: {
      openCategories: new Set(), // category_ids that are expanded
      pending: new Set(), // request keys to prevent double submit
    },
  };

  // -------------------- Helpers --------------------
  const $ = (id) => document.getElementById(id);
  const q = (sel, root = document) => root.querySelector(sel);
  const qa = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function uid() {
    return "tmp_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function toNumber(v) {
    if (v === "" || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function isCostSet(item) {
    // Cost is considered "set" only when unit_cost is a number (including 0) AND was provided.
    // We represent unset as null/empty string.
    return item.unit_cost !== null && item.unit_cost !== "" && item.unit_cost !== undefined && Number.isFinite(Number(item.unit_cost));
  }

  function itemTotal(item) {
    if (!isCostSet(item)) return null;
    const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
    const unit = Number(item.unit_cost) || 0;
    return unit * qty;
  }

  function formatMoney(value) {
    if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "—";
    const n = Number(value);
    return n.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ج.م";
  }

  function formatMoneyPlain(value) {
    const n = Number(value) || 0;
    return n.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function formatDateTime(date) {
    if (!date) return "—";
    const d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleString("ar-EG", {
      year: "numeric", month: "long", day: "numeric",
      hour: "2-digit", minute: "2-digit",
    });
  }

  function todayLabel() {
    const d = new Date();
    return d.toLocaleDateString("ar-EG", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  }

  function debounce(fn, delay) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), delay);
    };
  }

  function setPending(key, val) {
    if (val) state.ui.pending.add(key);
    else state.ui.pending.delete(key);
  }
  function isPending(key) { return state.ui.pending.has(key); }

  function showLoading(show, message) {
    const el = $("loadingOverlay");
    if (!el) return;
    if (message) $("loadingSub").textContent = message;
    el.classList.toggle("is-visible", !!show);
  }

  function setConnection(status, label, meta) {
    state.connection = status;
    const dot = $("connectionDot");
    const lab = $("connectionLabel");
    const m = $("connectionMeta");
    dot.className = "connection-dot" +
      (status === "ok" ? " is-ok" : status === "error" ? " is-error" : status === "warn" ? " is-warn" : "");
    if (lab) lab.textContent = label;
    if (m && meta) m.textContent = meta;
    const sync = $("syncStatus");
    if (sync) sync.textContent = label;
  }

  function toast(message, type = "info") {
    const container = $("toastContainer");
    const el = document.createElement("div");
    el.className = "toast is-" + type;
    const icons = {
      success: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>',
      error: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><path d="m9 9 6 6M15 9l-6 6"/></svg>',
      warn: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10.3 4.5l-7 12.1A2 2 0 0 0 5 19.5h14a2 2 0 0 0 1.7-2.9l-7-12.1a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><circle cx="12" cy="16" r=".8" fill="currentColor" stroke="none"/></svg>',
      info: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><path d="M12 11v5"/><circle cx="12" cy="8" r=".8" fill="currentColor" stroke="none"/></svg>',
    };
    el.innerHTML = `
      <span class="toast-icon">${icons[type] || icons.info}</span>
      <span class="toast-msg">${escapeHtml(message)}</span>
      <button class="toast-close" aria-label="إغلاق" type="button">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    `;
    el.querySelector(".toast-close").addEventListener("click", () => el.remove());
    container.appendChild(el);
    setTimeout(() => { if (el.isConnected) el.remove(); }, 4000);
  }

  function normalizeCategory(raw) {
    return {
      category_id: String(raw.category_id || raw.id || ""),
      category_name: String(raw.category_name || raw.name || ""),
      display_order: Number(raw.display_order ?? 0),
      is_active: raw.is_active !== false && raw.is_active !== "FALSE" && raw.is_active !== 0,
      created_at: raw.created_at || "",
      updated_at: raw.updated_at || "",
      items: Array.isArray(raw.items) ? raw.items.map(normalizeItem) : [],
    };
  }

  function normalizeItem(raw) {
    const unit = (raw.unit_cost === "" || raw.unit_cost === null || raw.unit_cost === undefined) ? null : Number(raw.unit_cost);
    const qtyRaw = (raw.quantity === "" || raw.quantity === null || raw.quantity === undefined) ? 1 : Number(raw.quantity);
    return {
      item_id: String(raw.item_id || raw.id || ""),
      category_id: String(raw.category_id || ""),
      item_name: String(raw.item_name || raw.name || ""),
      description: String(raw.description || ""),
      unit_cost: (unit !== null && Number.isFinite(unit)) ? unit : null,
      quantity: Number.isFinite(qtyRaw) ? Math.max(0, Math.floor(qtyRaw)) : 1,
      notes: String(raw.notes || ""),
      display_order: Number(raw.display_order ?? 0),
      is_active: raw.is_active !== false && raw.is_active !== "FALSE" && raw.is_active !== 0,
      created_at: raw.created_at || "",
      updated_at: raw.updated_at || "",
    };
  }

  function normalizeProject(raw) {
    return {
      project_id: String(raw.project_id || raw.id || ""),
      project_name: String(raw.project_name || raw.name || ""),
      event_date: String(raw.event_date || ""),
      location: String(raw.location || ""),
      notes: String(raw.notes || ""),
      display_order: Number(raw.display_order ?? 0),
      is_active: raw.is_active !== false && raw.is_active !== "FALSE" && raw.is_active !== 0,
      created_at: raw.created_at || "",
      updated_at: raw.updated_at || "",
    };
  }

  // -------------------- Local cache (fast load) --------------------
  function cacheKey(projectId) { return "cbs_cache_v2_" + (projectId || "none"); }
  function persistCache() {
    try {
      if (!state.currentProjectId) return;
      const payload = { projects: state.projects, categories: state.categories, currentProjectId: state.currentProjectId, savedAt: new Date().toISOString() };
      localStorage.setItem(cacheKey(state.currentProjectId), JSON.stringify(payload));
      localStorage.setItem("cbs_cache_v2_last_project", state.currentProjectId);
    } catch (e) { /* ignore quota */ }
  }
  function loadCache(projectId) {
    try {
      const raw = localStorage.getItem(cacheKey(projectId));
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) { return null; }
  }
  function getLastCachedProjectId() {
    try { return localStorage.getItem("cbs_cache_v2_last_project"); } catch (e) { return null; }
  }

  // -------------------- Derived data --------------------
  function getActiveProjects() {
    return state.projects
      .filter(p => p.is_active)
      .sort((a, b) => {
        const da = a.event_date || "9999-99-99";
        const db = b.event_date || "9999-99-99";
        return da.localeCompare(db) || (a.display_order - b.display_order) || a.project_name.localeCompare(b.project_name, "ar");
      });
  }
  function getCurrentProject() {
    if (!state.currentProjectId) return null;
    return state.projects.find(p => p.project_id === state.currentProjectId) || null;
  }
  function getActiveCategories() {
    return state.categories
      .filter(c => c.is_active)
      .sort((a, b) => (a.display_order - b.display_order) || a.category_name.localeCompare(b.category_name, "ar"));
  }
  function getCategoryById(id) {
    return state.categories.find(c => c.category_id === id) || null;
  }
  function getActiveItems(cat) {
    return (cat.items || [])
      .filter(i => i.is_active)
      .sort((a, b) => (a.display_order - b.display_order) || a.item_name.localeCompare(b.item_name, "ar"));
  }
  function getAllActiveItems() {
    const out = [];
    for (const cat of getActiveCategories()) {
      for (const item of getActiveItems(cat)) out.push({ ...item, category_name: cat.category_name });
    }
    return out;
  }
  function computeStats() {
    const cats = getActiveCategories();
    const items = getAllActiveItems();
    let total = 0;
    let priced = 0;
    let unpriced = 0;
    for (const item of items) {
      const t = itemTotal(item);
      if (t === null) unpriced++;
      else { priced++; total += t; }
    }
    return { categories: cats.length, items: items.length, priced, unpriced, total };
  }
  function categoryTotal(cat) {
    let sum = 0;
    for (const item of getActiveItems(cat)) {
      const t = itemTotal(item);
      if (t !== null) sum += t;
    }
    return sum;
  }
  function categoryPricedCount(cat) {
    let n = 0;
    for (const item of getActiveItems(cat)) if (isCostSet(item)) n++;
    return n;
  }

  // -------------------- Navigation --------------------
  function goToPage(page) {
    state.currentPage = page;
    qa(".page").forEach(p => p.classList.toggle("is-active", p.id === "page-" + page));
    qa(".nav-item[data-page]").forEach(btn => btn.classList.toggle("is-active", btn.dataset.page === page));
    const titles = {
      dashboard: "لوحة التحكم",
      categories: "التصنيفات والبنود",
      summary: "الملخص المالي",
      projects: "المشاريع / الأيفنتات",
    };
    $("pageTitle").textContent = titles[page] || "لوحة التحكم";
    // close mobile sidebar
    $("sidebar").classList.remove("is-open");
    $("sidebarOverlay").classList.remove("is-open");
    $("mobileMenuBtn").setAttribute("aria-expanded", "false");
    window.scrollTo({ top: 0, behavior: "smooth" });
    // refresh page-specific render
    if (page === "summary") renderSummary();
    if (page === "projects") renderProjects();
  }

  // -------------------- Render --------------------
  function renderAll() {
    renderTopMeta();
    renderProjectSelect();
    renderStats();
    renderDashboardCategorySummary();
    renderRecentItems();
    renderCategories();
    renderSummaryFilters();
    renderSummary();
    renderProjects();
    $("navCategoryCount").textContent = String(getActiveCategories().length);
    const navProj = $("navProjectCount");
    if (navProj) navProj.textContent = String(getActiveProjects().length);
  }

  function renderTopMeta() {
    $("topbarDate").textContent = todayLabel();
    $("lastUpdated").textContent = state.lastUpdated ? formatDateTime(state.lastUpdated) : "—";
    const proj = getCurrentProject();
    const label = $("currentProjectLabel");
    if (label) {
      if (proj) {
        const parts = [proj.project_name];
        if (proj.event_date) parts.push(proj.event_date);
        label.textContent = parts.join(" · ");
      } else {
        label.textContent = getActiveProjects().length ? "اختر مشروعًا" : "—";
      }
    }
  }

  function renderProjectSelect() {
    const sel = $("projectSelect");
    if (!sel) return;
    const projects = getActiveProjects();
    if (projects.length === 0) {
      sel.innerHTML = '<option value="">لا توجد مشاريع — أضف مشروعًا</option>';
      return;
    }
    const current = state.currentProjectId || "";
    sel.innerHTML = projects.map(p => {
      const date = p.event_date ? " (" + p.event_date + ")" : "";
      return `<option value="${escapeHtml(p.project_id)}" ${p.project_id === current ? "selected" : ""}>${escapeHtml(p.project_name)}${escapeHtml(date)}</option>`;
    }).join("");
    // if current not in list, select first
    if (!current || !projects.find(p => p.project_id === current)) {
      state.currentProjectId = projects[0].project_id;
      sel.value = state.currentProjectId;
    }
  }

  function renderProjects() {
    const container = $("projectsList");
    const countLabel = $("projectsCountLabel");
    if (!container) return;
    const projects = getActiveProjects();
    if (countLabel) countLabel.textContent = projects.length + " مشروع";
    if (projects.length === 0) {
      container.innerHTML = `
        <div class="empty-state project-empty">
          <div class="empty-state-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M8 7V3m8 4V3M4 11h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/></svg>
          </div>
          <p class="empty-state-title">لا توجد مشاريع بعد</p>
          <p class="empty-state-text">أنشئ أول مشروع/أيفنت لتبدأ بإضافة التصنيفات والبنود الخاصة به.</p>
          <button class="btn btn-primary" id="emptyAddProjectBtn" type="button">إضافة مشروع / أيفنت</button>
        </div>`;
      const b = $("emptyAddProjectBtn");
      if (b) b.addEventListener("click", () => openProjectModal());
      return;
    }

    // compute per-project totals from current loaded data only for selected project; for others show dash
    // We'll compute totals by fetching? No. Simpler: show totals only for current project using loaded categories.
    const currentTotals = computeStats();
    container.innerHTML = projects.map(p => {
      const isCurrent = p.project_id === state.currentProjectId;
      const metaParts = [];
      if (p.event_date) metaParts.push(`<span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M8 7V3m8 4V3M4 11h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/></svg>${escapeHtml(p.event_date)}</span>`);
      if (p.location) metaParts.push(`<span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 21s-6-5.4-6-10a6 6 0 1 1 12 0c0 4.6-6 10-6 10Z"/><circle cx="12" cy="11" r="2.5"/></svg>${escapeHtml(p.location)}</span>`);
      if (p.notes) metaParts.push(`<span>${escapeHtml(p.notes).slice(0, 60)}${p.notes.length > 60 ? "…" : ""}</span>`);
      const totalLine = isCurrent ? `<span class="project-badge is-current">المشروع الحالي · ${formatMoneyPlain(currentTotals.total)} ج.م</span>` : `<span class="project-badge">مشروع</span>`;
      return `
        <div class="project-row ${isCurrent ? "is-selected" : ""}" data-project-id="${escapeHtml(p.project_id)}">
          <div class="project-row-main">
            <div class="project-row-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M8 7V3m8 4V3M4 11h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/></svg>
            </div>
            <div style="min-width:0">
              <p class="project-row-name">${escapeHtml(p.project_name)}</p>
              <div class="project-row-meta">
                ${metaParts.join("") || '<span>بدون تاريخ / مكان</span>'}
                ${totalLine}
              </div>
            </div>
          </div>
          <div class="project-row-actions">
            <button class="btn btn-ghost btn-sm" data-action="select-project" data-id="${escapeHtml(p.project_id)}" type="button">${isCurrent ? "مفتوح" : "فتح"}</button>
            <button class="btn btn-ghost btn-sm" data-action="export-project" data-id="${escapeHtml(p.project_id)}" type="button">تصدير Excel</button>
            <button class="cat-action-btn" data-action="edit-project" data-id="${escapeHtml(p.project_id)}" title="تعديل المشروع" aria-label="تعديل المشروع">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 20h4l10.2-10.2a1 1 0 0 0 0-1.4l-2.6-2.6a1 1 0 0 0-1.4 0L4 16v4Z"/></svg>
            </button>
            <button class="cat-action-btn danger" data-action="delete-project" data-id="${escapeHtml(p.project_id)}" title="حذف المشروع" aria-label="حذف المشروع">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 7h14"/><path d="M9 7V5h6v2"/><path d="M7 7l1 12h8l1-12"/></svg>
            </button>
          </div>
        </div>`;
    }).join("");

    // bind actions
    qa('[data-action="select-project"]', container).forEach(btn => btn.addEventListener("click", () => selectProject(btn.dataset.id)));
    qa('[data-action="export-project"]', container).forEach(btn => btn.addEventListener("click", () => exportProjectById(btn.dataset.id)));
    qa('[data-action="edit-project"]', container).forEach(btn => btn.addEventListener("click", () => openProjectModal(btn.dataset.id)));
    qa('[data-action="delete-project"]', container).forEach(btn => btn.addEventListener("click", () => confirmDeleteProject(btn.dataset.id)));
  }

  function renderStats() {
    const s = computeStats();
    $("statTotalBudget").textContent = formatMoneyPlain(s.total);
    $("heroTotalNote").textContent = s.items > 0 ? `محسوب من ${s.items} بند` : "لا توجد بنود بعد";
    $("statCategories").textContent = String(s.categories);
    $("statItems").textContent = String(s.items);
    $("statPriced").textContent = String(s.priced);
    $("statUnpriced").textContent = String(s.unpriced);
    $("categoriesCountLabel").textContent = s.categories + " تصنيف";
  }

  function renderDashboardCategorySummary() {
    const container = $("dashboardCategorySummary");
    const cats = getActiveCategories();
    if (cats.length === 0) {
      container.innerHTML = `
        <div class="empty-state" style="margin:0;border:none;background:transparent;padding:28px 10px;">
          <div class="empty-state-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h5A1.5 1.5 0 0 1 11 6.5v2A1.5 1.5 0 0 1 9.5 10h-5A1.5 1.5 0 0 1 3 8.5v-2Z"/><path d="M13 6.5A1.5 1.5 0 0 1 14.5 5h5A1.5 1.5 0 0 1 21 6.5v2a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 13 8.5v-2Z"/><path d="M3 15.5A1.5 1.5 0 0 1 4.5 14h5a1.5 1.5 0 0 1 1.5 1.5v2A1.5 1.5 0 0 1 9.5 19h-5A1.5 1.5 0 0 1 3 17.5v-2Z"/><path d="M13 15.5a1.5 1.5 0 0 1 1.5-1.5h5a1.5 1.5 0 0 1 1.5 1.5v2a1.5 1.5 0 0 1-1.5 1.5h-5a1.5 1.5 0 0 1-1.5-1.5v-2Z"/></svg>
          </div>
          <p class="empty-state-title">لا توجد تصنيفات بعد</p>
          <p class="empty-state-text">ابدأ بإضافة أول تصنيف لتنظيم ميزانية المحتوى.</p>
          <button class="btn btn-primary" id="emptyAddCategoryBtn" type="button">إضافة تصنيف</button>
        </div>`;
      const b = $("emptyAddCategoryBtn");
      if (b) b.addEventListener("click", () => openCategoryModal());
      return;
    }

    const totals = cats.map(c => ({ cat: c, total: categoryTotal(c), count: getActiveItems(c).length }));
    const max = Math.max(1, ...totals.map(t => t.total));
    const grand = totals.reduce((s, t) => s + t.total, 0);

    container.innerHTML = `
      <div class="summary-list">
        ${totals.map(t => {
          const pct = grand > 0 ? (t.total / max) * 100 : 0;
          return `
            <div class="summary-row">
              <div class="summary-row-top">
                <div>
                  <p class="summary-row-name">${escapeHtml(t.cat.category_name)}</p>
                  <p class="summary-row-meta">${t.count} بند</p>
                </div>
                <p class="summary-row-amount"><span class="num">${formatMoneyPlain(t.total)}</span> <span style="font-size:11px;color:#7a8a97;font-weight:700">ج.م</span></p>
              </div>
              <div class="summary-bar" aria-hidden="true">
                <div class="summary-bar-fill" style="width:${pct.toFixed(2)}%"></div>
              </div>
            </div>`;
        }).join("")}
      </div>`;
  }

  function renderRecentItems() {
    const container = $("recentItemsList");
    const items = getAllActiveItems();
    // show last 6 by created_at/updated_at fallback to order
    const sorted = items.slice().sort((a, b) => {
      const da = new Date(a.updated_at || a.created_at || 0).getTime();
      const db = new Date(b.updated_at || b.created_at || 0).getTime();
      return db - da;
    }).slice(0, 6);

    if (sorted.length === 0) {
      container.innerHTML = `<div class="summary-empty">لا توجد بنود مضافة بعد.</div>`;
      return;
    }
    container.innerHTML = `
      <div class="recent-list">
        ${sorted.map(item => {
          const t = itemTotal(item);
          return `
            <div class="recent-item">
              <div style="min-width:0">
                <p class="recent-item-name">${escapeHtml(item.item_name)}</p>
                <p class="recent-item-cat">${escapeHtml(item.category_name)}</p>
              </div>
              <div class="recent-item-cost ${t === null ? 'is-empty' : ''}">${t === null ? 'غير محدد' : '<span class="num">' + formatMoneyPlain(t) + '</span> ج.م'}</div>
            </div>`;
        }).join("")}
      </div>`;
  }

  function renderCategories() {
    const container = $("categoriesList");
    const cats = getActiveCategories();
    const q = (state.search.categories || "").trim().toLowerCase();

    if (cats.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 5v14M5 12h14"/></svg>
          </div>
          <p class="empty-state-title">ابدأ بإنشاء أول تصنيف</p>
          <p class="empty-state-text">التصنيفات تساعدك على تنظيم بنود الميزانية مثل الهدايا، المواصلات، الأكل وغيرها.</p>
          <button class="btn btn-primary" id="emptyCatsAddBtn" type="button">إضافة تصنيف</button>
        </div>`;
      const b = $("emptyCatsAddBtn");
      if (b) b.addEventListener("click", () => openCategoryModal());
      return;
    }

    // Filter by item name search (show categories that have matching items, or all if no query)
    const filteredCats = cats.map(cat => {
      const items = getActiveItems(cat);
      const matching = q ? items.filter(it => it.item_name.toLowerCase().includes(q)) : items;
      return { cat, items, matching, hasMatch: q ? matching.length > 0 : true };
    }).filter(x => x.hasMatch);

    if (filteredCats.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          </div>
          <p class="empty-state-title">لا توجد نتائج</p>
          <p class="empty-state-text">لم نجد بنوداً تطابق "<strong>${escapeHtml(state.search.categories)}</strong>". جرّب كلمة أخرى.</p>
        </div>`;
      return;
    }

    container.innerHTML = filteredCats.map(({ cat, items, matching }) => {
      const visibleItems = q ? matching : items;
      const isOpen = state.ui.openCategories.has(cat.category_id) || !!q;
      const total = categoryTotal(cat);
      const priced = categoryPricedCount(cat);
      return `
        <article class="category-card ${isOpen ? "is-open" : ""}" data-category-id="${escapeHtml(cat.category_id)}">
          <div class="category-card-header" data-action="toggle-category" data-id="${escapeHtml(cat.category_id)}" role="button" tabindex="0" aria-expanded="${isOpen ? 'true' : 'false'}">
            <div class="category-head-right">
              <span class="category-toggle" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m6 9 6 6 6-6"/></svg>
              </span>
              <span class="category-color-bar" aria-hidden="true"></span>
              <div class="category-title-wrap">
                <h3 class="category-name">${escapeHtml(cat.category_name)}</h3>
                <div class="category-meta-line">
                  <span class="category-meta-pill"><strong>${items.length}</strong> بند</span>
                  <span class="category-meta-pill">محدد التكلفة: <strong>${priced}</strong> / ${items.length}</span>
                </div>
              </div>
            </div>
            <div class="category-head-left">
              <div class="category-total">
                <span class="category-total-label">إجمالي التصنيف</span>
                <span class="category-total-value">${formatMoneyPlain(total)} <span style="font-size:11px;color:#7a8a97;font-weight:700">ج.م</span></span>
              </div>
              <div class="category-actions">
                <button class="cat-action-btn add" data-action="add-item" data-id="${escapeHtml(cat.category_id)}" title="إضافة بند" aria-label="إضافة بند">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 5v14M5 12h14"/></svg>
                </button>
                <button class="cat-action-btn" data-action="edit-category" data-id="${escapeHtml(cat.category_id)}" title="تعديل التصنيف" aria-label="تعديل التصنيف">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 20h4l10.2-10.2a1 1 0 0 0 0-1.4l-2.6-2.6a1 1 0 0 0-1.4 0L4 16v4Z"/></svg>
                </button>
                <button class="cat-action-btn danger" data-action="delete-category" data-id="${escapeHtml(cat.category_id)}" title="حذف التصنيف" aria-label="حذف التصنيف">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 7h14"/><path d="M9 7V5h6v2"/><path d="M7 7l1 12h8l1-12"/></svg>
                </button>
              </div>
            </div>
          </div>

          <div class="category-body">
            <div class="category-body-inner">
              ${visibleItems.length === 0 ? `
                <div class="category-empty">
                  <p class="category-empty-text"><strong>لا توجد بنود بعد.</strong> أضف أول بند لهذا التصنيف.</p>
                  <button class="btn btn-ghost btn-sm" data-action="add-item" data-id="${escapeHtml(cat.category_id)}" type="button">+ إضافة بند</button>
                </div>
              ` : `
                <div class="items-table-wrap">
                  <table class="items-table">
                    <thead>
                      <tr>
                        <th class="col-index">#</th>
                        <th>البند</th>
                        <th class="col-num">تكلفة الوحدة (ج.م)</th>
                        <th class="col-num">الكمية</th>
                        <th class="col-num">الإجمالي</th>
                        <th class="col-actions">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${visibleItems.map((item, idx) => renderItemRow(cat, item, idx)).join("")}
                    </tbody>
                  </table>
                </div>
              `}
              <div class="add-item-row">
                <button class="add-item-inline-btn" data-action="add-item" data-id="${escapeHtml(cat.category_id)}" type="button">
                  <span class="plus" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 5v14M5 12h14"/></svg></span>
                  <span>إضافة بند جديد</span>
                </button>
                <span class="items-count-note">${visibleItems.length} بند ${q ? '(نتيجة البحث)' : 'في هذا التصنيف'}</span>
              </div>
            </div>
          </div>
        </article>`;
    }).join("");

    bindCategoryCardEvents(container);
  }

  function renderItemRow(cat, item, idx) {
    const t = itemTotal(item);
    const costVal = isCostSet(item) ? Number(item.unit_cost) : "";
    const qtyVal = Number.isFinite(Number(item.quantity)) ? Number(item.quantity) : 1;
    return `
      <tr data-item-id="${escapeHtml(item.item_id)}" data-category-id="${escapeHtml(cat.category_id)}">
        <td class="col-index">${idx + 1}</td>
        <td>
          <div class="item-name-cell">${escapeHtml(item.item_name)}</div>
          ${item.description ? `<div class="item-desc-cell">${escapeHtml(item.description)}</div>` : ""}
          ${item.notes ? `<div class="item-notes-cell">ملاحظة: ${escapeHtml(item.notes)}</div>` : ""}
        </td>
        <td class="col-num">
          <input type="number" class="inline-cost-input" data-role="item-unit" data-item-id="${escapeHtml(item.item_id)}" data-cat-id="${escapeHtml(cat.category_id)}" min="0" step="0.01" placeholder="غير محدد" value="${costVal === "" ? "" : escapeHtml(String(costVal))}">
        </td>
        <td class="col-num">
          <input type="number" class="inline-cost-input inline-qty-input" data-role="item-qty" data-item-id="${escapeHtml(item.item_id)}" data-cat-id="${escapeHtml(cat.category_id)}" min="1" step="1" placeholder="1" value="${escapeHtml(String(qtyVal))}">
        </td>
        <td class="col-num">
          <span class="${t === null ? 'cost-empty' : 'total-value'}" data-role="item-total" data-item-id="${escapeHtml(item.item_id)}">${t === null ? '—' : formatMoneyPlain(t) + ' <small style="color:#7a8a97;font-weight:700">ج.م</small>'}</span>
        </td>
        <td class="col-actions">
          <div class="item-row-actions">
            <button class="row-action-btn save" data-action="save-item-inline" data-item-id="${escapeHtml(item.item_id)}" data-cat-id="${escapeHtml(cat.category_id)}" title="حفظ التكلفة" aria-label="حفظ التكلفة">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 5h11l3 3v11H5z"/><path d="M9 5h6v4H9zM9 15h6"/></svg>
            </button>
            <button class="row-action-btn" data-action="edit-item" data-item-id="${escapeHtml(item.item_id)}" data-cat-id="${escapeHtml(cat.category_id)}" title="تعديل البند" aria-label="تعديل البند">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 20h4l10.2-10.2a1 1 0 0 0 0-1.4l-2.6-2.6a1 1 0 0 0-1.4 0L4 16v4Z"/></svg>
            </button>
            <button class="row-action-btn danger" data-action="delete-item" data-item-id="${escapeHtml(item.item_id)}" data-cat-id="${escapeHtml(cat.category_id)}" title="حذف البند" aria-label="حذف البند">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 7h14"/><path d="M9 7V5h6v2"/><path d="M7 7l1 12h8l1-12"/></svg>
            </button>
          </div>
        </td>
      </tr>`;
  }

  function bindCategoryCardEvents(container) {
    // Toggle
    qa('[data-action="toggle-category"]', container).forEach(el => {
      const handler = (e) => {
        // ignore clicks on action buttons
        if (e.target.closest(".category-actions") || e.target.closest("button[data-action]")) return;
        const id = el.dataset.id;
        if (state.ui.openCategories.has(id)) state.ui.openCategories.delete(id);
        else state.ui.openCategories.add(id);
        renderCategories();
      };
      el.addEventListener("click", handler);
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); handler(e); }
      });
    });

    // Action buttons
    qa("[data-action]", container).forEach(btn => {
      if (btn.dataset.action === "toggle-category") return;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        handleAction(btn.dataset);
      });
    });

    // Inline cost/qty inputs: update preview on input (local only)
    qa('[data-role="item-unit"], [data-role="item-qty"]', container).forEach(input => {
      input.addEventListener("input", () => {
        const itemId = input.dataset.itemId;
        const catId = input.dataset.catId;
        const row = input.closest("tr");
        if (!row) return;
        const unitInput = row.querySelector('[data-role="item-unit"]');
        const qtyInput = row.querySelector('[data-role="item-qty"]');
        const totalEl = row.querySelector('[data-role="item-total"]');
        const unitVal = unitInput.value === "" ? null : Number(unitInput.value);
        const qtyVal = qtyInput.value === "" ? null : Math.floor(Number(qtyInput.value));
        if (unitVal === null || !Number.isFinite(unitVal)) {
          totalEl.className = "cost-empty";
          totalEl.innerHTML = "—";
        } else if (qtyVal === null || !Number.isFinite(qtyVal) || qtyVal < 0) {
          totalEl.className = "cost-empty";
          totalEl.innerHTML = "—";
        } else {
          const total = unitVal * qtyVal;
          totalEl.className = "total-value";
          totalEl.innerHTML = formatMoneyPlain(total) + ' <small style="color:#7a8a97;font-weight:700">ج.م</small>';
        }
      });
      // Save on Enter
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          saveInlineItem(input.dataset.catId, input.dataset.itemId);
        }
      });
    });
  }

  function handleAction(ds) {
    const action = ds.action;
    if (action === "add-item") openItemModal(ds.id, null);
    else if (action === "edit-category") openCategoryModal(ds.id);
    else if (action === "delete-category") confirmDeleteCategory(ds.id);
    else if (action === "edit-item") openItemModal(ds.catId, ds.itemId);
    else if (action === "delete-item") confirmDeleteItem(ds.catId, ds.itemId);
    else if (action === "save-item-inline") saveInlineItem(ds.catId, ds.itemId);
  }

  // -------------------- Summary --------------------
  function renderSummaryFilters() {
    const sel = $("summaryCategoryFilter");
    const cats = getActiveCategories();
    const current = state.search.summaryCategory || "all";
    sel.innerHTML = '<option value="all">كل التصنيفات</option>' +
      cats.map(c => `<option value="${escapeHtml(c.category_id)}" ${c.category_id === current ? "selected" : ""}>${escapeHtml(c.category_name)}</option>`).join("");
  }

  function renderSummary() {
    const tbody = $("summaryTableBody");
    const tfoot = $("summaryTableFoot");
    const meta = $("summaryTableMeta");
    const grid = $("categoryBreakdownGrid");
    const cats = getActiveCategories();
    const catFilter = state.search.summaryCategory || "all";
    const q = (state.search.summary || "").trim().toLowerCase();

    let rows = [];
    for (const cat of cats) {
      if (catFilter !== "all" && cat.category_id !== catFilter) continue;
      for (const item of getActiveItems(cat)) {
        if (q && !item.item_name.toLowerCase().includes(q)) continue;
        rows.push({ cat, item });
      }
    }

    const grand = rows.reduce((s, r) => { const t = itemTotal(r.item); return s + (t === null ? 0 : t); }, 0);
    $("summaryGrandTotal").textContent = formatMoneyPlain(grand) + " ج.م";
    meta.textContent = rows.length + " بند";

    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="table-empty">لا توجد بنود مطابقة للفلتر الحالي.</td></tr>`;
      tfoot.innerHTML = "";
    } else {
      tbody.innerHTML = rows.map((r, i) => {
        const t = itemTotal(r.item);
        const set = isCostSet(r.item);
        return `
          <tr>
            <td class="col-index">${i + 1}</td>
            <td>${escapeHtml(r.cat.category_name)}</td>
            <td><span class="item-name-cell">${escapeHtml(r.item.item_name)}</span>${r.item.description ? `<div class="item-desc-cell">${escapeHtml(r.item.description)}</div>` : ""}</td>
            <td class="col-num">${set ? formatMoneyPlain(r.item.unit_cost) : '<span class="cost-empty">—</span>'}</td>
            <td class="col-num">${Number(r.item.quantity) || 0}</td>
            <td class="col-num">${t === null ? '<span class="cost-empty">—</span>' : '<span class="total-value">' + formatMoneyPlain(t) + '</span>'}</td>
            <td class="col-status">
              ${set
                ? '<span class="status-pill is-set"><span class="status-dot"></span>محدد</span>'
                : '<span class="status-pill is-missing"><span class="status-dot"></span>غير محدد</span>'}
            </td>
          </tr>`;
      }).join("");
      tfoot.innerHTML = `
        <tr>
          <td colspan="5" class="tfoot-label">الإجمالي الكلي</td>
          <td class="col-num">${formatMoneyPlain(grand)} ج.م</td>
          <td></td>
        </tr>`;
    }

    // breakdown cards (always based on all categories, not filtered rows except category filter? better show all)
    const allCats = getActiveCategories();
    const grandAll = allCats.reduce((s, c) => s + categoryTotal(c), 0);
    grid.innerHTML = allCats.map(cat => {
      const total = categoryTotal(cat);
      const count = getActiveItems(cat).length;
      const pct = grandAll > 0 ? (total / grandAll) * 100 : 0;
      return `
        <div class="breakdown-card">
          <div class="breakdown-card-top">
            <div>
              <p class="breakdown-name">${escapeHtml(cat.category_name)}</p>
              <p class="breakdown-count">${count} بند</p>
            </div>
            <p class="breakdown-total">${formatMoneyPlain(total)} <small style="font-size:11px;color:#7a8a97">ج.م</small></p>
          </div>
          <div class="breakdown-bar" aria-hidden="true"><div class="breakdown-bar-fill" style="width:${pct.toFixed(2)}%"></div></div>
          <p class="breakdown-share">${pct.toFixed(1)}% من الإجمالي</p>
        </div>`;
    }).join("");
  }

  // -------------------- Modals --------------------
  function openModal(id) {
    const m = $(id);
    if (!m) return;
    m.classList.add("is-open");
    m.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }
  function closeModal(id) {
    const m = $(id);
    if (!m) return;
    m.classList.remove("is-open");
    m.setAttribute("aria-hidden", "true");
    if (!qa(".modal.is-open").length) document.body.style.overflow = "";
  }
  function closeAllModals() { ["projectModal","categoryModal","itemModal","confirmModal"].forEach(closeModal); }

  function clearFieldError(inputId, errorId) {
    const input = $(inputId);
    const err = $(errorId);
    if (input) input.classList.remove("has-error");
    if (err) { err.textContent = ""; err.classList.remove("is-visible"); }
  }
  function showFieldError(inputId, errorId, msg) {
    const input = $(inputId);
    const err = $(errorId);
    if (input) input.classList.add("has-error");
    if (err) { err.textContent = msg; err.classList.add("is-visible"); }
  }

  // Category modal
  function openCategoryModal(categoryId) {
    const cat = categoryId ? getCategoryById(categoryId) : null;
    $("categoryModalTitle").textContent = cat ? "تعديل التصنيف" : "إضافة تصنيف";
    $("categoryIdInput").value = cat ? cat.category_id : "";
    $("categoryNameInput").value = cat ? cat.category_name : "";
    clearFieldError("categoryNameInput","categoryNameError");
    $("categorySaveBtn").disabled = false;
    $("categorySaveBtn").querySelector(".btn-label").textContent = "حفظ";
    openModal("categoryModal");
    setTimeout(() => $("categoryNameInput").focus(), 60);
  }

  function openItemModal(categoryId, itemId) {
    const cat = getCategoryById(categoryId);
    if (!cat) { toast("التصنيف غير موجود.", "error"); return; }
    const item = itemId ? (cat.items || []).find(i => i.item_id === itemId) : null;
    $("itemModalTitle").textContent = item ? "تعديل البند" : "إضافة بند";
    $("itemModalSubtitle").textContent = "ضمن تصنيف: " + cat.category_name;
    $("itemIdInput").value = item ? item.item_id : "";
    $("itemCategoryIdInput").value = cat.category_id;
    $("itemNameInput").value = item ? item.item_name : "";
    $("itemDescInput").value = item ? item.description : "";
    $("itemUnitCostInput").value = item && isCostSet(item) ? String(item.unit_cost) : "";
    $("itemQuantityInput").value = item ? String(item.quantity ?? 1) : "1";
    $("itemNotesInput").value = item ? item.notes : "";
    clearFieldError("itemNameInput","itemNameError");
    clearFieldError("itemUnitCostInput","itemUnitCostError");
    clearFieldError("itemQuantityInput","itemQuantityError");
    updateItemTotalPreview();
    $("itemSaveBtn").disabled = false;
    $("itemSaveBtn").querySelector(".btn-label").textContent = "حفظ";
    openModal("itemModal");
    setTimeout(() => $("itemNameInput").focus(), 60);
  }

  function updateItemTotalPreview() {
    const costRaw = $("itemUnitCostInput").value;
    const qtyRaw = $("itemQuantityInput").value;
    const el = $("itemTotalPreviewValue");
    if (costRaw === "" || costRaw === null) { el.textContent = "—"; return; }
    const cost = Number(costRaw);
    const qty = Math.floor(Number(qtyRaw));
    if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(qty) || qty < 0) { el.textContent = "—"; return; }
    el.textContent = formatMoneyPlain(cost * qty) + " ج.م";
  }

  // Confirm modal
  let confirmHandler = null;
  function openConfirm({ title, message, note, okLabel, onOk }) {
    $("confirmModalTitle").textContent = title;
    $("confirmModalMessage").textContent = message;
    const noteEl = $("confirmModalNote");
    if (note) { noteEl.style.display = "block"; noteEl.textContent = note; } else { noteEl.style.display = "none"; noteEl.textContent = ""; }
    $("confirmOkBtn").querySelector(".btn-label").textContent = okLabel || "حذف";
    confirmHandler = onOk;
    openModal("confirmModal");
  }

  // -------------------- CRUD: Categories --------------------
  async function handleCategorySubmit(e) {
    e.preventDefault();
    clearFieldError("categoryNameInput","categoryNameError");
    const name = $("categoryNameInput").value.trim();
    const id = $("categoryIdInput").value.trim();
    if (!name) { showFieldError("categoryNameInput","categoryNameError","اسم التصنيف مطلوب."); return; }
    if (name.length < 2) { showFieldError("categoryNameInput","categoryNameError","اسم التصنيف قصير جدًا."); return; }

    const key = "cat-save";
    if (isPending(key)) return;
    setPending(key, true);
    const btn = $("categorySaveBtn");
    btn.disabled = true; btn.querySelector(".btn-label").textContent = "جارٍ الحفظ...";

    try {
      if (!window.API.isConfigured()) throw new Error("لم يتم ضبط رابط الـ API بعد. افتح js/config.js وأضف رابط Google Apps Script.");
      if (!state.currentProjectId && !id) throw new Error("أنشئ مشروعًا / أيفنتًا أولاً ثم أضف التصنيفات داخله.");

      if (id) {
        const existing = getCategoryById(id);
        const oldName = existing ? existing.category_name : "";
        // optimistic
        if (existing) { existing.category_name = name; existing.updated_at = new Date().toISOString(); renderAll(); }
        try {
          await window.API.updateCategory({ category_id: id, category_name: name, project_id: state.currentProjectId });
          toast("تم تحديث التصنيف بنجاح.", "success");
        } catch (err) {
          if (existing) { existing.category_name = oldName; renderAll(); }
          throw err;
        }
      } else {
        // optimistic add
        const tempId = "tmp_" + Date.now() + "_" + Math.random().toString(36).slice(2,7);
        const tempCat = normalizeCategory({ category_id: tempId, project_id: state.currentProjectId, category_name: name, display_order: getActiveCategories().length + 1, is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), items: [] });
        state.categories.push(tempCat);
        state.ui.openCategories.add(tempId);
        renderAll();
        closeModal("categoryModal");
        try {
          const res = await window.API.addCategory({ category_name: name, project_id: state.currentProjectId });
          const newId = res && (res.category_id || res.id);
          if (newId) {
            tempCat.category_id = String(newId);
            tempCat.display_order = Number(res.display_order ?? tempCat.display_order);
            state.ui.openCategories.delete(tempId);
            state.ui.openCategories.add(String(newId));
          }
          persistCache();
          renderAll();
          toast("تمت إضافة التصنيف بنجاح.", "success");
        } catch (err) {
          // rollback
          state.categories = state.categories.filter(c => c.category_id !== tempId);
          state.ui.openCategories.delete(tempId);
          renderAll();
          throw err;
        }
        state.lastUpdated = new Date();
        renderTopMeta();
        return;
      }
      state.lastUpdated = new Date();
      renderTopMeta();
      persistCache();
      closeModal("categoryModal");
    } catch (err) {
      toast(err.message || "تعذر حفظ التصنيف.", "error");
    } finally {
      setPending(key, false);
      btn.disabled = false; btn.querySelector(".btn-label").textContent = "حفظ";
    }
  }

  function confirmDeleteCategory(categoryId) {
    const cat = getCategoryById(categoryId);
    if (!cat) return;
    const count = getActiveItems(cat).length;
    openConfirm({
      title: "حذف التصنيف",
      message: `هل تريد حذف تصنيف "${cat.category_name}"؟`,
      note: count > 0
        ? `تنبيه: هذا التصنيف يحتوي على ${count} بند. سيتم حذف التصنيف وكل بنوده المرتبطة به من النظام.`
        : "سيتم حذف التصنيف نهائيًا من النظام.",
      okLabel: "حذف التصنيف",
      onOk: () => deleteCategory(categoryId),
    });
  }

  async function deleteCategory(categoryId) {
    const key = "cat-del-" + categoryId;
    if (isPending(key)) return;
    setPending(key, true);
    const cat = getCategoryById(categoryId);
    if (!cat) { setPending(key, false); return; }
    // optimistic remove
    const snapshot = JSON.parse(JSON.stringify(state.categories));
    cat.is_active = false;
    for (const it of (cat.items || [])) it.is_active = false;
    renderAll();
    closeModal("confirmModal");
    try {
      if (!window.API.isConfigured()) throw new Error("لم يتم ضبط رابط الـ API بعد.");
      await window.API.deleteCategory({ category_id: categoryId, project_id: state.currentProjectId });
      // keep local as deleted (inactive)
      state.lastUpdated = new Date();
      renderTopMeta();
      persistCache();
      toast("تم حذف التصنيف.", "success");
    } catch (err) {
      state.categories = snapshot;
      renderAll();
      toast(err.message || "تعذر حذف التصنيف.", "error");
    } finally {
      setPending(key, false);
    }
  }

  // -------------------- CRUD: Items --------------------
  function validateItemForm() {
    let ok = true;
    const name = $("itemNameInput").value.trim();
    const costRaw = $("itemUnitCostInput").value;
    const qtyRaw = $("itemQuantityInput").value;

    clearFieldError("itemNameInput","itemNameError");
    clearFieldError("itemUnitCostInput","itemUnitCostError");
    clearFieldError("itemQuantityInput","itemQuantityError");

    if (!name) { showFieldError("itemNameInput","itemNameError","اسم البند مطلوب."); ok = false; }
    else if (name.length < 2) { showFieldError("itemNameInput","itemNameError","اسم البند قصير جدًا."); ok = false; }

    if (costRaw !== "") {
      const cost = Number(costRaw);
      if (!Number.isFinite(cost) || cost < 0) { showFieldError("itemUnitCostInput","itemUnitCostError","أدخل تكلفة صحيحة (0 أو أكثر)."); ok = false; }
    }

    if (qtyRaw === "" || qtyRaw === null) { showFieldError("itemQuantityInput","itemQuantityError","الكمية مطلوبة."); ok = false; }
    else {
      const qty = Number(qtyRaw);
      if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty < 1) { showFieldError("itemQuantityInput","itemQuantityError","أدخل كمية صحيحة (رقم صحيح 1 أو أكثر)."); ok = false; }
    }
    return ok;
  }

  function readItemForm() {
    const costRaw = $("itemUnitCostInput").value;
    const qtyRaw = $("itemQuantityInput").value;
    return {
      item_id: $("itemIdInput").value.trim(),
      category_id: $("itemCategoryIdInput").value.trim(),
      item_name: $("itemNameInput").value.trim(),
      description: $("itemDescInput").value.trim(),
      unit_cost: costRaw === "" ? null : Number(costRaw),
      quantity: qtyRaw === "" ? 1 : Math.floor(Number(qtyRaw)),
      notes: $("itemNotesInput").value.trim(),
    };
  }

  async function handleItemSubmit(e) {
    e.preventDefault();
    if (!validateItemForm()) return;
    const data = readItemForm();
    const key = "item-save";
    if (isPending(key)) return;
    setPending(key, true);
    const btn = $("itemSaveBtn");
    btn.disabled = true; btn.querySelector(".btn-label").textContent = "جارٍ الحفظ...";

    try {
      if (!window.API.isConfigured()) throw new Error("لم يتم ضبط رابط الـ API بعد. افتح js/config.js وأضف رابط Google Apps Script.");
      const cat = getCategoryById(data.category_id);
      if (!cat) throw new Error("التصنيف غير موجود.");

      if (data.item_id) {
        const item = (cat.items || []).find(i => i.item_id === data.item_id);
        const snapshot = item ? JSON.parse(JSON.stringify(item)) : null;
        if (item) {
          Object.assign(item, {
            item_name: data.item_name, description: data.description,
            unit_cost: data.unit_cost, quantity: data.quantity, notes: data.notes,
            updated_at: new Date().toISOString(),
          });
          renderAll();
        }
        try {
          await window.API.updateItem({
            item_id: data.item_id,
            category_id: data.category_id,
            project_id: state.currentProjectId,
            item_name: data.item_name,
            description: data.description,
            unit_cost: data.unit_cost, // null means unset
            quantity: data.quantity,
            notes: data.notes,
          });
          toast("تم تحديث البند بنجاح.", "success");
        } catch (err) {
          if (item && snapshot) { Object.assign(item, snapshot); renderAll(); }
          throw err;
        }
      } else {
        // optimistic add
        const tempId = "tmp_" + Date.now() + "_" + Math.random().toString(36).slice(2,7);
        const tempItem = normalizeItem({
          item_id: tempId,
          category_id: data.category_id,
          item_name: data.item_name,
          description: data.description,
          unit_cost: data.unit_cost,
          quantity: data.quantity,
          notes: data.notes,
          display_order: (cat.items || []).length + 1,
          is_active: true,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        if (!cat.items) cat.items = [];
        cat.items.push(tempItem);
        state.ui.openCategories.add(data.category_id);
        renderAll();
        closeModal("itemModal");
        try {
          const res = await window.API.addItem({
            category_id: data.category_id,
            project_id: state.currentProjectId,
            item_name: data.item_name,
            description: data.description,
            unit_cost: data.unit_cost,
            quantity: data.quantity,
            notes: data.notes,
          });
          const newId = res && (res.item_id || res.id);
          if (newId) {
            tempItem.item_id = String(newId);
            if (res.display_order !== undefined) tempItem.display_order = Number(res.display_order);
          }
          persistCache();
          renderAll();
          toast("تمت إضافة البند بنجاح.", "success");
        } catch (err) {
          cat.items = (cat.items || []).filter(i => i.item_id !== tempId);
          renderAll();
          throw err;
        }
        state.lastUpdated = new Date();
        renderTopMeta();
        return;
      }
      state.lastUpdated = new Date();
      renderTopMeta();
      persistCache();
      closeModal("itemModal");
    } catch (err) {
      toast(err.message || "تعذر حفظ البند.", "error");
    } finally {
      setPending(key, false);
      btn.disabled = false; btn.querySelector(".btn-label").textContent = "حفظ";
    }
  }

  function confirmDeleteItem(categoryId, itemId) {
    const cat = getCategoryById(categoryId);
    const item = cat ? (cat.items || []).find(i => i.item_id === itemId) : null;
    if (!cat || !item) return;
    openConfirm({
      title: "حذف البند",
      message: `هل تريد حذف البند "${item.item_name}" من تصنيف "${cat.category_name}"؟`,
      note: "سيتم حذف البند نهائيًا ولن يُحتسب ضمن الإجمالي.",
      okLabel: "حذف البند",
      onOk: () => deleteItem(categoryId, itemId),
    });
  }

  async function deleteItem(categoryId, itemId) {
    const key = "item-del-" + itemId;
    if (isPending(key)) return;
    setPending(key, true);
    const cat = getCategoryById(categoryId);
    if (!cat) { setPending(key, false); return; }
    const snapshot = JSON.parse(JSON.stringify(cat.items || []));
    const item = (cat.items || []).find(i => i.item_id === itemId);
    if (item) item.is_active = false;
    renderAll();
    closeModal("confirmModal");
    try {
      if (!window.API.isConfigured()) throw new Error("لم يتم ضبط رابط الـ API بعد.");
      await window.API.deleteItem({ item_id: itemId, category_id: categoryId, project_id: state.currentProjectId });
      // actually remove from local array to keep clean
      cat.items = (cat.items || []).filter(i => i.item_id !== itemId);
      state.lastUpdated = new Date();
      renderAll();
      persistCache();
      toast("تم حذف البند.", "success");
    } catch (err) {
      cat.items = snapshot;
      renderAll();
      toast(err.message || "تعذر حذف البند.", "error");
    } finally {
      setPending(key, false);
    }
  }

  async function saveInlineItem(categoryId, itemId) {
    const key = "inline-" + itemId;
    if (isPending(key)) return;
    const cat = getCategoryById(categoryId);
    const item = cat ? (cat.items || []).find(i => i.item_id === itemId) : null;
    if (!cat || !item) return;

    const row = document.querySelector(`tr[data-item-id="${CSS.escape(itemId)}"]`);
    if (!row) return;
    const unitInput = row.querySelector('[data-role="item-unit"]');
    const qtyInput = row.querySelector('[data-role="item-qty"]');
    const unitRaw = unitInput.value;
    const qtyRaw = qtyInput.value;

    // validate
    let unit_cost = null;
    if (unitRaw !== "") {
      const n = Number(unitRaw);
      if (!Number.isFinite(n) || n < 0) { toast("تكلفة الوحدة غير صحيحة.", "error"); unitInput.focus(); return; }
      unit_cost = n;
    }
    const qtyNum = Number(qtyRaw);
    if (!Number.isFinite(qtyNum) || !Number.isInteger(qtyNum) || qtyNum < 1) { toast("الكمية يجب أن تكون رقمًا صحيحًا (1 أو أكثر).", "error"); qtyInput.focus(); return; }

    const snapshot = { unit_cost: item.unit_cost, quantity: item.quantity, updated_at: item.updated_at };
    item.unit_cost = unit_cost;
    item.quantity = Math.floor(qtyNum);
    item.updated_at = new Date().toISOString();
    renderAll();
    // keep category open
    state.ui.openCategories.add(categoryId);
    renderCategories();

    setPending(key, true);
    try {
      if (!window.API.isConfigured()) throw new Error("لم يتم ضبط رابط الـ API بعد.");
      await window.API.updateItemCost({
        item_id: itemId,
        category_id: categoryId,
        project_id: state.currentProjectId,
        unit_cost: unit_cost,
        quantity: item.quantity,
      });
      state.lastUpdated = new Date();
      renderTopMeta();
      persistCache();
      toast("تم حفظ التكلفة.", "success");
    } catch (err) {
      // rollback
      const c = getCategoryById(categoryId);
      const it = c ? (c.items || []).find(i => i.item_id === itemId) : null;
      if (it) { it.unit_cost = snapshot.unit_cost; it.quantity = snapshot.quantity; it.updated_at = snapshot.updated_at; }
      renderAll();
      state.ui.openCategories.add(categoryId);
      renderCategories();
      toast(err.message || "تعذر حفظ التكلفة.", "error");
    } finally {
      setPending(key, false);
    }
  }

  // -------------------- Projects --------------------
  function openProjectModal(projectId) {
    const p = projectId ? state.projects.find(x => x.project_id === projectId) : null;
    $("projectModalTitle").textContent = p ? "تعديل المشروع / الأيفنت" : "إضافة مشروع / أيفنت";
    $("projectIdInput").value = p ? p.project_id : "";
    $("projectNameInput").value = p ? p.project_name : "";
    $("projectDateInput").value = p ? (p.event_date || "") : "";
    $("projectLocationInput").value = p ? (p.location || "") : "";
    $("projectNotesInput").value = p ? (p.notes || "") : "";
    clearFieldError("projectNameInput", "projectNameError");
    $("projectSaveBtn").disabled = false;
    $("projectSaveBtn").querySelector(".btn-label").textContent = "حفظ";
    openModal("projectModal");
    setTimeout(() => $("projectNameInput").focus(), 60);
  }

  async function handleProjectSubmit(e) {
    e.preventDefault();
    clearFieldError("projectNameInput", "projectNameError");
    const id = $("projectIdInput").value.trim();
    const name = $("projectNameInput").value.trim();
    const event_date = $("projectDateInput").value.trim();
    const location = $("projectLocationInput").value.trim();
    const notes = $("projectNotesInput").value.trim();
    if (!name) { showFieldError("projectNameInput", "projectNameError", "اسم المشروع / الأيفنت مطلوب."); return; }
    if (name.length < 2) { showFieldError("projectNameInput", "projectNameError", "اسم المشروع قصير جدًا."); return; }

    const key = "project-save";
    if (isPending(key)) return;
    setPending(key, true);
    const btn = $("projectSaveBtn");
    btn.disabled = true; btn.querySelector(".btn-label").textContent = "جارٍ الحفظ...";

    try {
      if (!window.API.isConfigured()) throw new Error("لم يتم ضبط رابط الـ API بعد. افتح js/config.js وأضف رابط Google Apps Script.");
      if (id) {
        const existing = state.projects.find(p => p.project_id === id);
        const snapshot = existing ? { ...existing } : null;
        if (existing) { existing.project_name = name; existing.event_date = event_date; existing.location = location; existing.notes = notes; existing.updated_at = new Date().toISOString(); renderAll(); }
        try {
          await window.API.updateProject({ project_id: id, project_name: name, event_date, location, notes });
          toast("تم تحديث المشروع بنجاح.", "success");
        } catch (err) {
          if (existing && snapshot) Object.assign(existing, snapshot);
          renderAll();
          throw err;
        }
      } else {
        const res = await window.API.addProject({ project_name: name, event_date, location, notes });
        const newId = res && (res.project_id || res.id);
        const newProj = normalizeProject(res && res.project_id ? res : { project_id: newId, project_name: name, event_date, location, notes, is_active: true });
        if (newId) newProj.project_id = String(newId);
        state.projects.push(newProj);
        state.currentProjectId = newProj.project_id;
        state.categories = [];
        state.ui.openCategories.clear();
        closeModal("projectModal");
        renderAll();
        // load in background (no blocking overlay)
        loadInitialData(state.currentProjectId).catch(() => {});
        toast("تمت إضافة المشروع بنجاح.", "success");
        state.lastUpdated = new Date();
        renderTopMeta();
        return;
      }
      state.lastUpdated = new Date();
      renderTopMeta();
      closeModal("projectModal");
    } catch (err) {
      toast(err.message || "تعذر حفظ المشروع.", "error");
    } finally {
      setPending(key, false);
      btn.disabled = false; btn.querySelector(".btn-label").textContent = "حفظ";
    }
  }

  function confirmDeleteProject(projectId) {
    const p = state.projects.find(x => x.project_id === projectId);
    if (!p) return;
    openConfirm({
      title: "حذف المشروع / الأيفنت",
      message: `هل تريد حذف "${p.project_name}"؟`,
      note: "سيتم حذف المشروع وكل التصنيفات والبنود التابعة له نهائيًا من النظام. يمكنك تصدير ملف Excel أولاً كنسخة احتياطية.",
      okLabel: "حذف المشروع",
      onOk: () => deleteProject(projectId),
    });
  }

  async function deleteProject(projectId) {
    const key = "project-del-" + projectId;
    if (isPending(key)) return;
    setPending(key, true);
    const snapshotProjects = JSON.parse(JSON.stringify(state.projects));
    const snapshotCats = JSON.parse(JSON.stringify(state.categories));
    const wasCurrent = state.currentProjectId === projectId;
    state.projects = state.projects.filter(p => p.project_id !== projectId);
    if (wasCurrent) {
      const next = getActiveProjects()[0];
      state.currentProjectId = next ? next.project_id : null;
      state.categories = [];
    }
    renderAll();
    closeModal("confirmModal");
    try {
      if (!window.API.isConfigured()) throw new Error("لم يتم ضبط رابط الـ API بعد.");
      await window.API.deleteProject({ project_id: projectId });
      await loadInitialData(state.currentProjectId);
      toast("تم حذف المشروع.", "success");
    } catch (err) {
      state.projects = snapshotProjects;
      state.categories = snapshotCats;
      if (wasCurrent) state.currentProjectId = projectId;
      renderAll();
      toast(err.message || "تعذر حذف المشروع.", "error");
    } finally {
      setPending(key, false);
    }
  }

  async function selectProject(projectId) {
    if (!projectId) return;
    if (projectId === state.currentProjectId) {
      if (state.currentPage === "projects") goToPage("dashboard");
      return;
    }
    state.currentProjectId = projectId;
    state.ui.openCategories.clear();
    state.categories = [];
    renderAll();
    if (state.currentPage === "projects") goToPage("dashboard");
    await loadInitialData(projectId);
  }

  async function exportProjectById(projectId) {
    const id = projectId || state.currentProjectId;
    const project = state.projects.find(p => p.project_id === id);
    if (!project) { toast("اختر مشروعًا أولاً.", "warn"); return; }
    const key = "export-" + id;
    if (isPending(key)) return;
    setPending(key, true);
    try {
      // load fresh data for this project to ensure export is accurate
      const data = await window.API.getInitialData(id);
      const cats = (data && Array.isArray(data.categories)) ? data.categories.map(normalizeCategory) : [];
      const projects = (data && Array.isArray(data.projects)) ? data.projects.map(normalizeProject) : state.projects;
      const p = projects.find(x => x.project_id === id) || project;
      downloadProjectXlsx(p, cats);
      toast("تم تجهيز ملف Excel.", "success");
    } catch (err) {
      toast(err.message || "تعذر تصدير الملف.", "error");
    } finally {
      setPending(key, false);
    }
  }

  // -------------------- Excel export (.xlsx, no deps) --------------------
  function downloadProjectXlsx(project, categories) {
    const rows = [];
    let grand = 0;
    let priced = 0;
    let unpriced = 0;
    for (const cat of categories.filter(c => c.is_active)) {
      const items = (cat.items || []).filter(i => i.is_active);
      if (items.length === 0) {
        rows.push({ category: cat.category_name, item: "—", description: "", unit: null, qty: null, total: null, status: "لا توجد بنود", notes: "" });
        continue;
      }
      for (const item of items) {
        const hasCost = item.unit_cost !== null && item.unit_cost !== undefined && item.unit_cost !== "" && Number.isFinite(Number(item.unit_cost));
        const unit = hasCost ? Number(item.unit_cost) : null;
        const qty = Number(item.quantity) || 0;
        const total = hasCost ? unit * qty : null;
        if (hasCost) { grand += total; priced++; } else { unpriced++; }
        rows.push({
          category: cat.category_name,
          item: item.item_name || "",
          description: item.description || "",
          unit,
          qty,
          total,
          status: hasCost ? "محدد" : "غير محدد",
          notes: item.notes || ""
        });
      }
    }

    const summaryAoA = [
      ["تقرير ميزانية مشروع / أيفنت"],
      ["اسم المشروع", project.project_name || ""],
      ["التاريخ", project.event_date || ""],
      ["المكان", project.location || ""],
      ["ملاحظات", project.notes || ""],
      ["تاريخ التصدير", new Date().toLocaleString("ar-EG")],
      [],
      ["الإجمالي (ج.م)", grand],
      ["عدد التصنيفات", categories.filter(c=>c.is_active).length],
      ["عدد البنود", priced + unpriced],
      ["بنود محددة التكلفة", priced],
      ["بنود غير محددة التكلفة", unpriced],
    ];
    const itemsAoA = [
      ["#", "التصنيف", "البند", "الوصف", "تكلفة الوحدة (ج.م)", "الكمية", "الإجمالي (ج.م)", "الحالة", "ملاحظات"],
      ...rows.map((r, i) => [i + 1, r.category, r.item, r.description, r.unit, r.qty, r.total, r.status, r.notes]),
      ["", "", "الإجمالي الكلي", "", "", "", grand, "", ""]
    ];

    const xlsxBlob = buildXlsx([
      { name: "ملخص المشروع", aoa: summaryAoA },
      { name: "بنود الميزانية", aoa: itemsAoA },
    ]);
    const safeName = (project.project_name || "project").replace(/[\\/:*?"<>|]+/g, "_").trim() || "project";
    const datePart = project.event_date ? "_" + project.event_date : "";
    downloadBlob(xlsxBlob, safeName + datePart + "_budget.xlsx");
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function xmlEsc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&apos;")
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  }

  function colLetter(n) {
    let s = "";
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }

  function buildSheetXml(aoa) {
    let xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    xml += '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">';
    xml += '<sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews>';
    xml += '<sheetFormatPr defaultRowHeight="18"/>';
    // column widths
    const colCount = Math.max(1, ...aoa.map(r => r.length));
    xml += '<cols>';
    for (let c = 1; c <= colCount; c++) {
      const w = c === 1 ? 6 : c === 2 ? 20 : c === 3 ? 28 : c === 4 ? 28 : 14;
      xml += `<col min="${c}" max="${c}" width="${w}" bestFit="1" customWidth="1"/>`;
    }
    xml += '</cols>';
    xml += '<sheetData>';
    aoa.forEach((row, ri) => {
      const rNum = ri + 1;
      xml += `<row r="${rNum}">`;
      row.forEach((cell, ci) => {
        if (cell === null || cell === undefined || cell === "") return;
        const ref = colLetter(ci + 1) + rNum;
        if (typeof cell === "number" && Number.isFinite(cell)) {
          xml += `<c r="${ref}"><v>${cell}</v></c>`;
        } else {
          xml += `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(cell)}</t></is></c>`;
        }
      });
      xml += '</row>';
    });
    xml += '</sheetData></worksheet>';
    return xml;
  }

  function buildXlsx(sheets) {
    const enc = (s) => new TextEncoder().encode(s);
    const files = [];
    const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    files.push({ path: "[Content_Types].xml", data: enc(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("\n  ")}
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`) });
    files.push({ path: "_rels/.rels", data: enc(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`) });
    files.push({ path: "docProps/app.xml", data: enc(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Content Budget System</Application></Properties>`) });
    files.push({ path: "docProps/core.xml", data: enc(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>Content Budget System</dc:creator><cp:lastModifiedBy>Content Budget System</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`) });
    files.push({ path: "xl/workbook.xml", data: enc(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <bookViews><workbookView activeTab="0"/></bookViews>
  <sheets>
    ${sheets.map((sh, i) => `<sheet name="${xmlEsc(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("\n    ")}
  </sheets>
</workbook>`) });
    files.push({ path: "xl/_rels/workbook.xml.rels", data: enc(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("\n  ")}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`) });
    files.push({ path: "xl/styles.xml", data: enc(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Arial"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>`) });
    sheets.forEach((sh, i) => {
      files.push({ path: `xl/worksheets/sheet${i + 1}.xml`, data: enc(buildSheetXml(sh.aoa)) });
    });
    return makeZip(files);
  }

  function crc32(bytes) {
    // build table
    let c;
    const table = crc32._t || (crc32._t = (() => {
      const t = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        t[n] = c >>> 0;
      }
      return t;
    })());
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = (table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8)) >>> 0;
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function dosDateTime(d) {
    const year = Math.max(1980, d.getFullYear());
    const dosTime = ((d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)) & 0xFFFF;
    const dosDate = (((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF;
    return { dosTime, dosDate };
  }

  function makeZip(files) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    const now = dosDateTime(new Date());
    const enc = new TextEncoder();
    for (const file of files) {
      const nameBytes = enc.encode(file.path);
      const data = file.data;
      const crc = crc32(data);
      const size = data.length;
      const local = new Uint8Array(30 + nameBytes.length);
      const v = new DataView(local.buffer);
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(4, 20, true); // version
      v.setUint16(6, 0, true); // flags
      v.setUint16(8, 0, true); // method store
      v.setUint16(10, now.dosTime, true);
      v.setUint16(12, now.dosDate, true);
      v.setUint32(14, crc, true);
      v.setUint32(18, size, true);
      v.setUint32(22, size, true);
      v.setUint16(26, nameBytes.length, true);
      v.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      localParts.push(local, data);

      const central = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, now.dosTime, true);
      cv.setUint16(14, now.dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      central.set(nameBytes, 46);
      centralParts.push(central);

      offset += local.length + data.length;
    }
    let centralSize = 0;
    for (const p of centralParts) centralSize += p.length;
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);
    return new Blob([...localParts, ...centralParts, eocd], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }

  // -------------------- Data loading --------------------
  async function loadInitialData(preferredProjectId) {
    const requestedProjectId = preferredProjectId || state.currentProjectId || getLastCachedProjectId() || null;

    // show cached data instantly if available
    const cached = requestedProjectId ? loadCache(requestedProjectId) : null;
    const hasUI = state.projects.length > 0 || state.categories.length > 0;
    if (cached && Array.isArray(cached.categories)) {
      state.projects = Array.isArray(cached.projects) ? cached.projects.map(normalizeProject) : state.projects;
      state.categories = cached.categories.map(normalizeCategory);
      state.currentProjectId = requestedProjectId;
      state.lastUpdated = cached.savedAt ? new Date(cached.savedAt) : null;
      setConnection("checking", "جارٍ التحديث...", "Google Sheets");
      renderAll();
      const cats = getActiveCategories();
      if (cats.length > 0 && state.ui.openCategories.size === 0) state.ui.openCategories.add(cats[0].category_id);
      renderCategories();
      showLoading(false);
    } else if (hasUI) {
      // UI already visible (e.g. just created a project) — refresh in background
      setConnection("checking", "جارٍ التحديث...", "Google Sheets");
      showLoading(false);
    } else {
      showLoading(true, "يتم الاتصال بقاعدة البيانات...");
      setConnection("checking", "جارٍ التحقق...", "Google Sheets");
    }

    try {
      if (!window.API.isConfigured()) {
        state.categories = [];
        state.projects = [];
        setConnection("warn", "غير متصل", "أضف رابط API في config.js");
        $("footerStatus").textContent = "وضع الإعداد: لم يتم ربط Google Apps Script بعد";
        renderAll();
        showLoading(false);
        toast("لم يتم ضبط رابط الـ API بعد. افتح js/config.js وأضف رابط Google Apps Script Web App.", "warn");
        showSetupBanner();
        return;
      }

      const data = await window.API.getInitialData(requestedProjectId);
      applyServerData(data);
      state.lastUpdated = new Date();
      setConnection("ok", "متصل", "Google Sheets");
      $("footerStatus").textContent = "متصل بقاعدة البيانات";
      persistCache();
      renderAll();
      // open first category by default for convenience
      const cats = getActiveCategories();
      if (cats.length > 0 && state.ui.openCategories.size === 0) state.ui.openCategories.add(cats[0].category_id);
      renderCategories();
      showLoading(false);
    } catch (err) {
      console.error(err);
      if (state.categories.length > 0 || state.projects.length > 0) {
        // keep cached view
        setConnection("error", "يعمل بدون اتصال", "تعذر التحديث — البيانات المعروضة من آخر نسخة محفوظة");
        $("footerStatus").textContent = "تعذر التحديث (تُعرض آخر نسخة محفوظة)";
        showLoading(false);
        toast("تعذر التحديث من الخادم. يتم عرض آخر نسخة محفوظة.", "warn");
      } else {
        setConnection("error", "تعذر الاتصال", "تحقق من الرابط أو النشر");
        $("footerStatus").textContent = "فشل الاتصال";
        renderAll();
        showLoading(false);
        toast(err.message || "تعذر تحميل البيانات.", "error");
        showSetupBanner(err.message);
      }
    }
  }

  async function reloadDataSilently() {
    if (!window.API.isConfigured()) return;
    const data = await window.API.getInitialData(state.currentProjectId);
    applyServerData(data);
    state.lastUpdated = new Date();
    renderAll();
  }

  function applyServerData(data) {
    // data shape: { projects:[], categories: [ {.., items:[..]} ], selected_project_id }
    const cats = (data && Array.isArray(data.categories)) ? data.categories : [];
    const projects = (data && Array.isArray(data.projects)) ? data.projects : [];
    state.categories = cats.map(normalizeCategory);
    if (projects.length > 0 || Array.isArray(data.projects)) {
      state.projects = projects.map(normalizeProject);
    }
    const selected = data && (data.selected_project_id || data.project_id);
    if (selected) {
      state.currentProjectId = String(selected);
    } else if (!state.currentProjectId && state.projects.length > 0) {
      state.currentProjectId = state.projects[0].project_id;
    }
  }

  function showSetupBanner(message) {
    // show a friendly inline banner in dashboard if not configured or error
    const container = $("dashboardCategorySummary");
    if (!container) return;
    if (window.API.isConfigured() && state.connection === "ok") return;
    const msg = window.API.isConfigured()
      ? (message || "تعذر الاتصال بـ Google Apps Script. تأكد من نشر الـ Web App ومن صلاحيات الوصول.")
      : "لم يتم ربط النظام بـ Google Sheets بعد. أكمل إعداد Google Apps Script ثم ضع رابط الـ Web App في ملف js/config.js.";
    container.innerHTML = `
      <div class="empty-state" style="margin:0;">
        <div class="empty-state-icon" aria-hidden="true" style="background:#fff6e3;color:#c47a00;">
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10.3 4.5l-7 12.1A2 2 0 0 0 5 19.5h14a2 2 0 0 0 1.7-2.9l-7-12.1a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><circle cx="12" cy="16" r=".8" fill="currentColor" stroke="none"/></svg>
        </div>
        <p class="empty-state-title">مطلوب إكمال الربط</p>
        <p class="empty-state-text">${escapeHtml(msg)}</p>
        <p class="empty-state-text" style="margin-top:10px;font-size:12px;color:#6a7a86;">بعد ضبط الرابط، حدّث الصفحة وسيتم إنشاء الجداول والبيانات الأولية تلقائيًا.</p>
      </div>`;
  }

  // -------------------- Events --------------------
  function bindEvents() {
    // Navigation
    qa(".nav-item[data-page]").forEach(btn => {
      btn.addEventListener("click", () => goToPage(btn.dataset.page));
    });
    $("goToSummaryBtn").addEventListener("click", () => goToPage("summary"));
    $("goToCategoriesBtn").addEventListener("click", () => goToPage("categories"));

    // Mobile menu
    $("mobileMenuBtn").addEventListener("click", () => {
      const open = $("sidebar").classList.toggle("is-open");
      $("sidebarOverlay").classList.toggle("is-open", open);
      $("mobileMenuBtn").setAttribute("aria-expanded", String(open));
    });
    $("sidebarOverlay").addEventListener("click", () => {
      $("sidebar").classList.remove("is-open");
      $("sidebarOverlay").classList.remove("is-open");
      $("mobileMenuBtn").setAttribute("aria-expanded", "false");
    });

    // Top add
    $("topAddCategoryBtn").addEventListener("click", () => openCategoryModal());
    $("addCategoryBtn").addEventListener("click", () => openCategoryModal());
    const addProjBtn = $("addProjectBtn");
    if (addProjBtn) addProjBtn.addEventListener("click", () => openProjectModal());

    // Project switcher / export
    const projectSelect = $("projectSelect");
    if (projectSelect) projectSelect.addEventListener("change", (e) => {
      const id = e.target.value;
      if (id) selectProject(id);
    });
    const exportBtn = $("exportProjectBtn");
    if (exportBtn) exportBtn.addEventListener("click", () => exportProjectById(state.currentProjectId));

    // Project modal
    $("projectModalBackdrop").addEventListener("click", () => closeModal("projectModal"));
    $("projectModalClose").addEventListener("click", () => closeModal("projectModal"));
    $("projectCancelBtn").addEventListener("click", () => closeModal("projectModal"));
    $("projectForm").addEventListener("submit", handleProjectSubmit);

    // Category modal
    $("categoryModalBackdrop").addEventListener("click", () => closeModal("categoryModal"));
    $("categoryModalClose").addEventListener("click", () => closeModal("categoryModal"));
    $("categoryCancelBtn").addEventListener("click", () => closeModal("categoryModal"));
    $("categoryForm").addEventListener("submit", handleCategorySubmit);

    // Item modal
    $("itemModalBackdrop").addEventListener("click", () => closeModal("itemModal"));
    $("itemModalClose").addEventListener("click", () => closeModal("itemModal"));
    $("itemCancelBtn").addEventListener("click", () => closeModal("itemModal"));
    $("itemForm").addEventListener("submit", handleItemSubmit);
    $("itemUnitCostInput").addEventListener("input", updateItemTotalPreview);
    $("itemQuantityInput").addEventListener("input", updateItemTotalPreview);

    // Confirm modal
    $("confirmModalBackdrop").addEventListener("click", () => closeModal("confirmModal"));
    $("confirmModalClose").addEventListener("click", () => closeModal("confirmModal"));
    $("confirmCancelBtn").addEventListener("click", () => closeModal("confirmModal"));
    $("confirmOkBtn").addEventListener("click", () => { if (typeof confirmHandler === "function") confirmHandler(); });

    // Escape closes modals
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeAllModals();
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (document.activeElement && document.activeElement.tagName) || "";
        if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
          const inp = $("itemSearchInput");
          if (inp && state.currentPage === "categories") { e.preventDefault(); inp.focus(); }
        }
      }
    });

    // Category page search
    $("itemSearchInput").addEventListener("input", debounce((e) => {
      state.search.categories = e.target.value;
      renderCategories();
    }, 250));

    // Summary filters
    $("summaryCategoryFilter").addEventListener("change", (e) => {
      state.search.summaryCategory = e.target.value;
      renderSummary();
    });
    $("summarySearchInput").addEventListener("input", debounce((e) => {
      state.search.summary = e.target.value;
      renderSummary();
    }, 250));
    $("resetSummaryFilters").addEventListener("click", () => {
      state.search.summary = "";
      state.search.summaryCategory = "all";
      $("summarySearchInput").value = "";
      $("summaryCategoryFilter").value = "all";
      renderSummary();
    });
  }

  // -------------------- Init --------------------
  function init() {
    $("topbarDate").textContent = todayLabel();
    bindEvents();
    goToPage("dashboard");
    loadInitialData();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

})();
