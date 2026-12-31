/**
 * Content Budget Management System - Frontend App
 * All data operations go through window.API (Google Apps Script backend).
 */
(function () {
  "use strict";

  // -------------------- State --------------------
  const state = {
    categories: [], // {category_id, category_name, display_order, is_active, items:[]}
    loading: false,
    connection: "checking", // checking | ok | error | local
    lastUpdated: null,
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

  // -------------------- Derived data --------------------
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
    };
    $("pageTitle").textContent = titles[page] || "لوحة التحكم";
    // close mobile sidebar
    $("sidebar").classList.remove("is-open");
    $("sidebarOverlay").classList.remove("is-open");
    $("mobileMenuBtn").setAttribute("aria-expanded", "false");
    window.scrollTo({ top: 0, behavior: "smooth" });
    // refresh page-specific render
    if (page === "summary") renderSummary();
  }

  // -------------------- Render --------------------
  function renderAll() {
    renderTopMeta();
    renderStats();
    renderDashboardCategorySummary();
    renderRecentItems();
    renderCategories();
    renderSummaryFilters();
    renderSummary();
    $("navCategoryCount").textContent = String(getActiveCategories().length);
  }

  function renderTopMeta() {
    $("topbarDate").textContent = todayLabel();
    $("lastUpdated").textContent = state.lastUpdated ? formatDateTime(state.lastUpdated) : "—";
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
  function closeAllModals() { ["categoryModal","itemModal","confirmModal"].forEach(closeModal); }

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

      if (id) {
        const existing = getCategoryById(id);
        const oldName = existing ? existing.category_name : "";
        // optimistic
        if (existing) { existing.category_name = name; existing.updated_at = new Date().toISOString(); renderAll(); }
        try {
          await window.API.updateCategory({ category_id: id, category_name: name });
          toast("تم تحديث التصنيف بنجاح.", "success");
        } catch (err) {
          if (existing) { existing.category_name = oldName; renderAll(); }
          throw err;
        }
      } else {
        const res = await window.API.addCategory({ category_name: name });
        // reload to get canonical ID/order
        await reloadDataSilently();
        toast("تمت إضافة التصنيف بنجاح.", "success");
        // open the new category
        const newId = res && (res.category_id || res.id);
        if (newId) state.ui.openCategories.add(String(newId));
        renderCategories();
      }
      state.lastUpdated = new Date();
      renderTopMeta();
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
      await window.API.deleteCategory({ category_id: categoryId });
      // keep local as deleted (inactive)
      state.lastUpdated = new Date();
      renderTopMeta();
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
        await window.API.addItem({
          category_id: data.category_id,
          item_name: data.item_name,
          description: data.description,
          unit_cost: data.unit_cost,
          quantity: data.quantity,
          notes: data.notes,
        });
        await reloadDataSilently();
        state.ui.openCategories.add(data.category_id);
        renderCategories();
        toast("تمت إضافة البند بنجاح.", "success");
      }
      state.lastUpdated = new Date();
      renderTopMeta();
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
      await window.API.deleteItem({ item_id: itemId, category_id: categoryId });
      // actually remove from local array to keep clean
      cat.items = (cat.items || []).filter(i => i.item_id !== itemId);
      state.lastUpdated = new Date();
      renderAll();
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
        unit_cost: unit_cost,
        quantity: item.quantity,
      });
      state.lastUpdated = new Date();
      renderTopMeta();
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

  // -------------------- Data loading --------------------
  async function loadInitialData() {
    showLoading(true, "يتم الاتصال بقاعدة البيانات...");
    setConnection("checking", "جارٍ التحقق...", "Google Sheets");

    try {
      if (!window.API.isConfigured()) {
        // No API configured: show UI but with clear setup warning
        state.categories = [];
        setConnection("warn", "غير متصل", "أضف رابط API في config.js");
        $("footerStatus").textContent = "وضع الإعداد: لم يتم ربط Google Apps Script بعد";
        renderAll();
        showLoading(false);
        toast("لم يتم ضبط رابط الـ API بعد. افتح js/config.js وأضف رابط Google Apps Script Web App.", "warn");
        showSetupBanner();
        return;
      }

      const data = await window.API.getInitialData();
      applyServerData(data);
      state.lastUpdated = new Date();
      setConnection("ok", "متصل", "Google Sheets");
      $("footerStatus").textContent = "متصل بقاعدة البيانات";
      renderAll();
      // open first category by default for convenience
      const cats = getActiveCategories();
      if (cats.length > 0) state.ui.openCategories.add(cats[0].category_id);
      renderCategories();
      showLoading(false);
    } catch (err) {
      console.error(err);
      setConnection("error", "تعذر الاتصال", "تحقق من الرابط أو النشر");
      $("footerStatus").textContent = "فشل الاتصال";
      renderAll();
      showLoading(false);
      toast(err.message || "تعذر تحميل البيانات.", "error");
      showSetupBanner(err.message);
    }
  }

  async function reloadDataSilently() {
    if (!window.API.isConfigured()) return;
    const data = await window.API.getInitialData();
    applyServerData(data);
    state.lastUpdated = new Date();
    renderAll();
  }

  function applyServerData(data) {
    // data shape: { categories: [ {.., items:[..]} ] }
    const cats = (data && Array.isArray(data.categories)) ? data.categories : [];
    state.categories = cats.map(normalizeCategory);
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
