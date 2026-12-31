/**
 * Content Budget Management System - Google Apps Script Backend (v2.0.0)
 * ======================================================================
 * Multi-project / multi-event support + Excel export from frontend.
 *
 * Deploy as Web App:
 *   - Execute as: Me
 *   - Who has access: Anyone (or Anyone within your org for internal use)
 *
 * Then paste the Web App URL into js/config.js (API_URL).
 *
 * Sheets (auto-created / auto-migrated):
 *   - Projects   (one row per event/campaign)
 *   - Categories (scoped by project_id)
 *   - Items      (scoped by project_id and category_id)
 *   - Settings
 */

var APP = {
  SHEETS: {
    PROJECTS: 'Projects',
    CATEGORIES: 'Categories',
    ITEMS: 'Items',
    SETTINGS: 'Settings'
  },
  HEADERS: {
    PROJECTS: ['project_id','project_name','event_date','location','notes','display_order','created_at','updated_at','is_active'],
    CATEGORIES: ['category_id','project_id','category_name','display_order','created_at','updated_at','is_active'],
    ITEMS: ['item_id','project_id','category_id','item_name','description','unit_cost','quantity','total_cost','notes','display_order','created_at','updated_at','is_active'],
    SETTINGS: ['setting_key','setting_value']
  },
  VERSION: '2.0.0',
  DEFAULT_PROJECT_NAME: 'المشروع الرئيسي',
  CACHE_INITIAL: 'initial_data_v2'
};

// -------------------- Entry points --------------------

function doGet(e) {
  return jsonResponse({ success: true, data: { status: 'ok', version: APP.VERSION, time: nowIso() }, message: 'Budget API is running.' });
}

function doPost(e) {
  try {
    var body = parseBody_(e);
    var action = String(body.action || '').trim();
    var payload = body.payload || {};
    if (!action) return jsonResponse(err_('Missing action.'));

    switch (action) {
      case 'health':
        return jsonResponse(ok_({ status: 'ok', version: APP.VERSION, time: nowIso() }, 'OK'));
      case 'getInitialData':
        return jsonResponse(ok_(getInitialData(payload), 'Initial data loaded.'));
      case 'getDashboardData':
        return jsonResponse(ok_(getDashboardData(payload), 'Dashboard data loaded.'));
      case 'getCategories':
        return jsonResponse(ok_(getCategories(payload), 'Categories loaded.'));
      case 'getProjects':
        return jsonResponse(ok_(getProjects(), 'Projects loaded.'));
      case 'addProject':
        return jsonResponse(ok_(addProject(payload), 'Project added.'));
      case 'updateProject':
        return jsonResponse(ok_(updateProject(payload), 'Project updated.'));
      case 'deleteProject':
        return jsonResponse(ok_(deleteProject(payload), 'Project deleted.'));
      case 'addCategory':
        return jsonResponse(ok_(addCategory(payload), 'Category added.'));
      case 'updateCategory':
        return jsonResponse(ok_(updateCategory(payload), 'Category updated.'));
      case 'deleteCategory':
        return jsonResponse(ok_(deleteCategory(payload), 'Category deleted.'));
      case 'reorderCategories':
        return jsonResponse(ok_(reorderCategories(payload), 'Categories reordered.'));
      case 'addItem':
        return jsonResponse(ok_(addItem(payload), 'Item added.'));
      case 'updateItem':
        return jsonResponse(ok_(updateItem(payload), 'Item updated.'));
      case 'deleteItem':
        return jsonResponse(ok_(deleteItem(payload), 'Item deleted.'));
      case 'updateItemCost':
        return jsonResponse(ok_(updateItemCost(payload), 'Item cost updated.'));
      case 'reorderItems':
        return jsonResponse(ok_(reorderItems(payload), 'Items reordered.'));
      default:
        return jsonResponse(err_('Unknown action: ' + action));
    }
  } catch (error) {
    var msg = (error && error.message) ? error.message : String(error);
    return jsonResponse(err_(msg));
  }
}

// -------------------- Core helpers --------------------

function parseBody_(e) {
  if (!e || !e.postData || !e.postData.contents) return {};
  try { return JSON.parse(e.postData.contents); }
  catch (err) { throw new Error('Invalid JSON body.'); }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function ok_(data, message) {
  return { success: true, data: data || {}, message: message || 'Operation completed successfully' };
}
function err_(message, details) {
  return { success: false, data: null, message: message || 'Error', details: details || null };
}

function nowIso() { return new Date().toISOString(); }
function todayDate_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'); }
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function getSheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('Sheet not found: ' + name + '. Run getInitialData() once to initialize.');
  return sh;
}

function ensureSetup_() {
  var ss = ss_();
  var projects = ss.getSheetByName(APP.SHEETS.PROJECTS);
  var cats = ss.getSheetByName(APP.SHEETS.CATEGORIES);
  var items = ss.getSheetByName(APP.SHEETS.ITEMS);
  var settings = ss.getSheetByName(APP.SHEETS.SETTINGS);

  if (!projects) {
    projects = ss.insertSheet(APP.SHEETS.PROJECTS);
    projects.appendRow(APP.HEADERS.PROJECTS);
    formatHeader_(projects, APP.HEADERS.PROJECTS.length);
  } else {
    ensureHeaders_(projects, APP.HEADERS.PROJECTS);
  }

  if (!cats) {
    cats = ss.insertSheet(APP.SHEETS.CATEGORIES);
    cats.appendRow(APP.HEADERS.CATEGORIES);
    formatHeader_(cats, APP.HEADERS.CATEGORIES.length);
  } else {
    ensureHeaders_(cats, APP.HEADERS.CATEGORIES);
  }

  if (!items) {
    items = ss.insertSheet(APP.SHEETS.ITEMS);
    items.appendRow(APP.HEADERS.ITEMS);
    formatHeader_(items, APP.HEADERS.ITEMS.length);
  } else {
    ensureHeaders_(items, APP.HEADERS.ITEMS);
  }

  if (!settings) {
    settings = ss.insertSheet(APP.SHEETS.SETTINGS);
    settings.appendRow(APP.HEADERS.SETTINGS);
    formatHeader_(settings, APP.HEADERS.SETTINGS.length);
  } else {
    ensureHeaders_(settings, APP.HEADERS.SETTINGS);
  }

  // Seed initial categories/items once (brand new spreadsheet)
  var seeded = getSetting_('seeded_v1');
  if (seeded !== 'true') {
    seedInitialData_();
    setSetting_('seeded_v1', 'true');
    setSetting_('initialized_at', nowIso());
  }

  // One-time migration to v2: ensure a default project and project_id columns
  if (getSetting_('projects_v2') !== 'true') {
    migrateToProjects_();
    setSetting_('projects_v2', 'true');
  }

  setSetting_('schema_version', APP.VERSION);
  return { projects: projects, categories: cats, items: items, settings: settings };
}

function ensureHeaders_(sheet, expected) {
  var lastCol = Math.max(sheet.getLastColumn(), expected.length);
  var row = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var isEmpty = row.every(function (v) { return v === '' || v === null; });
  if (isEmpty) {
    sheet.getRange(1, 1, 1, expected.length).setValues([expected]);
    formatHeader_(sheet, expected.length);
  }
}

function ensureColumn_(sheet, columnName, fillValue) {
  var lastCol = sheet.getLastColumn();
  if (lastCol < 1) {
    sheet.getRange(1, 1, 1, 1).setValue(columnName);
    formatHeader_(sheet, 1);
    return;
  }
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  if (headers.indexOf(columnName) !== -1) return;
  var col = lastCol + 1;
  sheet.getRange(1, col, 1, 1).setValue(columnName);
  formatHeader_(sheet, col);
  var lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    var vals = [];
    for (var i = 2; i <= lastRow; i++) vals.push([fillValue]);
    sheet.getRange(2, col, lastRow - 1, 1).setValues(vals);
  }
}

function formatHeader_(sheet, cols) {
  var range = sheet.getRange(1, 1, 1, cols);
  range.setFontWeight('bold');
  range.setBackground('#014976');
  range.setFontColor('#FFFFFF');
  sheet.setFrozenRows(1);
}

function getSetting_(key) {
  var sh = getSheet_(APP.SHEETS.SETTINGS);
  var last = sh.getLastRow();
  if (last < 2) return null;
  var values = sh.getRange(2, 1, last - 1, 2).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === String(key)) return String(values[i][1]);
  }
  return null;
}

function setSetting_(key, value) {
  var sh = getSheet_(APP.SHEETS.SETTINGS);
  var last = sh.getLastRow();
  if (last >= 2) {
    var values = sh.getRange(2, 1, last - 1, 2).getValues();
    for (var i = 0; i < values.length; i++) {
      if (String(values[i][0]) === String(key)) {
        sh.getRange(i + 2, 2).setValue(String(value));
        return;
      }
    }
  }
  sh.appendRow([String(key), String(value)]);
}

function newId_(prefix) {
  return prefix + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
}

function asBool_(v) {
  return v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1';
}
function isActiveVal_(v) {
  if (v === '' || v === null || v === undefined) return true;
  return asBool_(v);
}
function toNumberOrNull_(v) {
  if (v === '' || v === null || v === undefined) return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}
function toIntOrDefault_(v, def) {
  if (v === '' || v === null || v === undefined) return def;
  var n = Number(v);
  if (!isFinite(n)) return def;
  return Math.floor(n);
}
function normalizeDateStr_(v) {
  if (v === '' || v === null || v === undefined) return '';
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v).trim().slice(0, 10);
}
function validateDateStr_(v) {
  if (v === '' || v === null || v === undefined) return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v));
}

function readTable_(sheetName) {
  var sh = getSheet_(sheetName);
  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return { headers: [], rows: [] };
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  if (lastRow < 2) return { headers: headers, rows: [] };
  var values = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var rows = values.map(function (r, idx) {
    var obj = { _row: idx + 2 };
    for (var i = 0; i < headers.length; i++) obj[headers[i]] = r[i];
    return obj;
  });
  return { headers: headers, rows: rows };
}

function writeRow_(sheetName, headers, obj) {
  var sh = getSheet_(sheetName);
  var row = headers.map(function (h) { return obj.hasOwnProperty(h) ? obj[h] : ''; });
  sh.appendRow(row);
}

function updateRowById_(sheetName, idField, idValue, updates) {
  var t = readTable_(sheetName);
  var headers = t.headers;
  if (headers.indexOf(idField) === -1) throw new Error('Missing column ' + idField + ' in ' + sheetName);
  for (var i = 0; i < t.rows.length; i++) {
    if (String(t.rows[i][idField]) === String(idValue)) {
      var rowNum = t.rows[i]._row;
      var current = t.rows[i];
      var newRow = headers.map(function (h) {
        if (updates.hasOwnProperty(h)) return updates[h];
        return current[h];
      });
      getSheet_(sheetName).getRange(rowNum, 1, 1, headers.length).setValues([newRow]);
      return true;
    }
  }
  return false;
}

function findRowById_(table, idField, idValue) {
  for (var i = 0; i < table.rows.length; i++) {
    if (String(table.rows[i][idField]) === String(idValue)) return table.rows[i];
  }
  return null;
}

function bulkSoftDelete_(sheetName, idsSet) {
  if (Object.keys(idsSet).length === 0) return 0;
  var sh = getSheet_(sheetName);
  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return 0;
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  var activeIdx = headers.indexOf('is_active');
  var updatedIdx = headers.indexOf('updated_at');
  if (activeIdx === -1) return 0;
  var values = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var now = nowIso();
  var idField = sheetName === APP.SHEETS.PROJECTS ? 'project_id' : (sheetName === APP.SHEETS.CATEGORIES ? 'category_id' : 'item_id');
  var idIdx = headers.indexOf(idField);
  if (idIdx === -1) return 0;
  var count = 0;
  for (var i = 0; i < values.length; i++) {
    if (Object.prototype.hasOwnProperty.call(idsSet, String(values[i][idIdx])) && isActiveVal_(values[i][activeIdx])) {
      values[i][activeIdx] = false;
      if (updatedIdx > -1) values[i][updatedIdx] = now;
      count++;
    }
  }
  if (count > 0) sh.getRange(2, 1, lastRow - 1, lastCol).setValues(values);
  return count;
}

function invalidateCache_() {
  try {
    var cache = CacheService.getScriptCache();
    var keys = [APP.CACHE_INITIAL, APP.CACHE_INITIAL + '_all', 'initial_data_v1', 'dashboard_v1'];
    // also clear per-project caches
    try {
      var projects = getActiveProjects_();
      for (var i = 0; i < projects.length; i++) keys.push(APP.CACHE_INITIAL + '_' + String(projects[i].project_id));
    } catch (e2) { /* ignore */ }
    cache.removeAll(keys);
  } catch (e) { /* ignore */ }
}

// -------------------- Seed & migration --------------------

function createDefaultProject_() {
  var now = nowIso();
  var project = {
    project_id: newId_('prj'),
    project_name: APP.DEFAULT_PROJECT_NAME,
    event_date: todayDate_(),
    location: '',
    notes: 'المشروع الافتراضي الذي تم ترحيل البيانات الحالية إليه.',
    display_order: 1,
    created_at: now,
    updated_at: now,
    is_active: true
  };
  writeRow_(APP.SHEETS.PROJECTS, readTable_(APP.SHEETS.PROJECTS).headers, project);
  return project;
}

function migrateToProjects_() {
  var projectsTable = readTable_(APP.SHEETS.PROJECTS);
  var defaultProject = null;
  for (var i = 0; i < projectsTable.rows.length; i++) {
    if (isActiveVal_(projectsTable.rows[i].is_active)) {
      defaultProject = normalizeProjectRow_(projectsTable.rows[i]);
      break;
    }
  }
  if (!defaultProject) defaultProject = createDefaultProject_();

  // Ensure project_id columns on pre-existing sheets and backfill with the default project
  ensureColumn_(getSheet_(APP.SHEETS.CATEGORIES), 'project_id', defaultProject.project_id);
  ensureColumn_(getSheet_(APP.SHEETS.ITEMS), 'project_id', defaultProject.project_id);

  // Backfill any blank project_id values on existing rows
  ['CATEGORIES', 'ITEMS'].forEach(function (key) {
    var sh = getSheet_(APP.SHEETS[key]);
    var t = readTable_(APP.SHEETS[key]);
    var colIdx = t.headers.indexOf('project_id');
    if (colIdx === -1) return;
    var lastCol = sh.getLastColumn();
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return;
    var vals = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
    var changed = false;
    for (var r = 0; r < vals.length; r++) {
      if (vals[r][colIdx] === '' || vals[r][colIdx] === null || vals[r][colIdx] === undefined) {
        vals[r][colIdx] = defaultProject.project_id;
        changed = true;
      }
    }
    if (changed) sh.getRange(2, 1, lastRow - 1, lastCol).setValues(vals);
  });

  return defaultProject;
}

function seedInitialData_() {
  var ss = ss_();
  var catSheet = ss.getSheetByName(APP.SHEETS.CATEGORIES);
  var itemSheet = ss.getSheetByName(APP.SHEETS.ITEMS);
  if (catSheet.getLastRow() > 1) return;

  // Ensure a project exists to own the seed rows
  var pTable = readTable_(APP.SHEETS.PROJECTS);
  var activeProject = null;
  for (var p = 0; p < pTable.rows.length; p++) {
    if (isActiveVal_(pTable.rows[p].is_active)) { activeProject = pTable.rows[p]; break; }
  }
  if (!activeProject) activeProject = createDefaultProject_();
  var projectId = String(activeProject.project_id);

  var now = nowIso();
  var categories = [
    { name: 'هدايا', items: ['نوت بوك وقلم', 'فيست', 'استيكر لابتوب وهابي مسدج'] },
    { name: 'مواصلات', items: ['حجز قطار', 'مواصلات عامة', 'تاكسي'] },
    { name: 'الأكل', items: ['فطار + عصير فريش', 'غداء + قهوة', 'عشاء + كوكتيل'] },
    { name: 'المكان', items: ['إيجار غرفة مغلقة', 'إنترنت'] },
    { name: 'مبيت', items: ['فندق ليلة واحدة'] }
  ];

  var catRows = [];
  var itemRows = [];
  for (var c = 0; c < categories.length; c++) {
    var catId = newId_('cat');
    catRows.push([catId, projectId, categories[c].name, c + 1, now, now, true]);
    for (var i = 0; i < categories[c].items.length; i++) {
      itemRows.push([
        newId_('itm'), projectId, catId, categories[c].items[i],
        '', '', 1, '', '', i + 1, now, now, true
      ]);
    }
  }
  if (catRows.length > 0) catSheet.getRange(2, 1, catRows.length, 7).setValues(catRows);
  if (itemRows.length > 0) itemSheet.getRange(2, 1, itemRows.length, 13).setValues(itemRows);
}

// -------------------- Normalizers --------------------

function normalizeProjectRow_(r) {
  return {
    project_id: String(r.project_id || ''),
    project_name: String(r.project_name || ''),
    event_date: normalizeDateStr_(r.event_date),
    location: String(r.location || ''),
    notes: String(r.notes || ''),
    display_order: toIntOrDefault_(r.display_order, 0),
    created_at: String(r.created_at || ''),
    updated_at: String(r.updated_at || ''),
    is_active: true
  };
}

function normalizeItemRow_(r) {
  var unit = toNumberOrNull_(r.unit_cost);
  var qty = toIntOrDefault_(r.quantity, 1);
  if (qty < 0) qty = 0;
  var total = (unit === null) ? null : (unit * qty);
  return {
    item_id: String(r.item_id || ''),
    project_id: String(r.project_id || ''),
    category_id: String(r.category_id || ''),
    item_name: String(r.item_name || ''),
    description: String(r.description || ''),
    unit_cost: unit,
    quantity: qty,
    total_cost: total,
    notes: String(r.notes || ''),
    display_order: toIntOrDefault_(r.display_order, 0),
    created_at: String(r.created_at || ''),
    updated_at: String(r.updated_at || ''),
    is_active: true
  };
}

function getActiveProjects_() {
  var t = readTable_(APP.SHEETS.PROJECTS);
  var out = [];
  for (var i = 0; i < t.rows.length; i++) {
    if (isActiveVal_(t.rows[i].is_active)) out.push(normalizeProjectRow_(t.rows[i]));
  }
  out.sort(function (a, b) {
    var da = a.event_date || '9999-99-99';
    var db = b.event_date || '9999-99-99';
    return String(da).localeCompare(String(db)) || (a.display_order - b.display_order);
  });
  return out;
}

function buildInitialData_(projectId) {
  var projects = getActiveProjects_();
  var catTable = readTable_(APP.SHEETS.CATEGORIES);
  var itemsTable = readTable_(APP.SHEETS.ITEMS);

  var itemsByCat = {};
  for (var i = 0; i < itemsTable.rows.length; i++) {
    var r = itemsTable.rows[i];
    if (!isActiveVal_(r.is_active)) continue;
    if (projectId && String(r.project_id || '') !== String(projectId)) continue;
    var catId = String(r.category_id || '');
    if (!itemsByCat[catId]) itemsByCat[catId] = [];
    itemsByCat[catId].push(normalizeItemRow_(r));
  }

  var categories = [];
  for (var c = 0; c < catTable.rows.length; c++) {
    var cr = catTable.rows[c];
    if (!isActiveVal_(cr.is_active)) continue;
    if (projectId && String(cr.project_id || '') !== String(projectId)) continue;
    var id = String(cr.category_id || '');
    categories.push({
      category_id: id,
      project_id: String(cr.project_id || ''),
      category_name: String(cr.category_name || ''),
      display_order: toIntOrDefault_(cr.display_order, 0),
      created_at: String(cr.created_at || ''),
      updated_at: String(cr.updated_at || ''),
      is_active: true,
      items: (itemsByCat[id] || []).sort(function (a, b) {
        return (a.display_order - b.display_order) || String(a.item_name).localeCompare(String(b.item_name));
      })
    });
  }
  categories.sort(function (a, b) {
    return (a.display_order - b.display_order) || String(a.category_name).localeCompare(String(b.category_name));
  });

  return { projects: projects, categories: categories, generated_at: nowIso() };
}

// -------------------- Read API --------------------

function ensureSetupFast_() {
  // Fast path: skip heavy setup if already initialized (cached for 6 hours)
  try {
    var cache = CacheService.getScriptCache();
    if (cache.get('setup_ok_v2') === '1') return;
  } catch (e) {}
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    try { CacheService.getScriptCache().put('setup_ok_v2', '1', 21600); } catch (e2) {}
  } finally {
    lock.releaseLock();
  }
}

function getInitialData(payload) {
  payload = payload || {};
  ensureSetupFast_();

  var requestedId = payload.project_id ? String(payload.project_id).trim() : '';
  var projects = getActiveProjects_();
  var selectedId = requestedId;
  if (!selectedId && projects.length > 0) selectedId = String(projects[0].project_id);
  // validate requested id belongs to active projects
  if (selectedId) {
    var found = false;
    for (var i = 0; i < projects.length; i++) { if (String(projects[i].project_id) === selectedId) { found = true; break; } }
    if (!found && projects.length > 0) selectedId = String(projects[0].project_id);
    else if (!found) selectedId = '';
  }

  var cache = CacheService.getScriptCache();
  var key = selectedId ? (APP.CACHE_INITIAL + '_' + selectedId) : (APP.CACHE_INITIAL + '_all');
  var cached = cache.get(key);
  if (cached) {
    try {
      var parsed = JSON.parse(cached);
      parsed.selected_project_id = selectedId || null;
      parsed.projects = projects; // always include fresh project list
      return parsed;
    } catch (e) { /* ignore */ }
  }
  var data = buildInitialData_(selectedId || null);
  data.selected_project_id = selectedId || null;
  data.projects = projects;
  try { cache.put(key, JSON.stringify(data), 120); } catch (e) { /* ignore */ }
  return data;
}

function getDashboardData(payload) {
  payload = payload || {};
  ensureSetupFast_();

  var data = buildInitialData_(payload.project_id ? String(payload.project_id) : null);
  var total = 0, itemCount = 0, priced = 0, unpriced = 0;
  for (var i = 0; i < data.categories.length; i++) {
    var cat = data.categories[i];
    var catTotal = 0;
    for (var j = 0; j < cat.items.length; j++) {
      itemCount++;
      var it = cat.items[j];
      if (it.unit_cost === null) { unpriced++; }
      else { priced++; total += Number(it.unit_cost) * Number(it.quantity || 0); catTotal += Number(it.unit_cost) * Number(it.quantity || 0); }
    }
    cat.total_cost = catTotal;
    cat.items_count = cat.items.length;
  }
  return {
    project_id: payload.project_id || null,
    total_budget: total,
    categories_count: data.categories.length,
    items_count: itemCount,
    priced_count: priced,
    unpriced_count: unpriced,
    projects: data.projects,
    categories: data.categories.map(function (c) {
      return { category_id: c.category_id, project_id: c.project_id, category_name: c.category_name, total_cost: c.total_cost, items_count: c.items_count };
    }),
    generated_at: nowIso()
  };
}

function getCategories(payload) {
  payload = payload || {};
  ensureSetupFast_();
  return buildInitialData_(payload.project_id ? String(payload.project_id) : null).categories;
}

function getProjects() {
  ensureSetupFast_();
  return getActiveProjects_();
}

// -------------------- Project CRUD --------------------

function addProject(payload) {
  payload = payload || {};
  var name = String(payload.project_name || '').trim();
  var eventDate = String(payload.event_date || '').trim();
  var location = String(payload.location || '').trim();
  var notes = String(payload.notes || '').trim();
  if (!name) throw new Error('اسم المشروع / الأيفنت مطلوب.');
  if (name.length > 120) throw new Error('اسم المشروع طويل جدًا.');
  if (!validateDateStr_(eventDate)) throw new Error('صيغة التاريخ غير صحيحة (YYYY-MM-DD).');
  if (location.length > 120) throw new Error('اسم المكان طويل جدًا.');
  if (notes.length > 500) throw new Error('الملاحظات طويلة جدًا.');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var table = readTable_(APP.SHEETS.PROJECTS);
    var maxOrder = 0;
    for (var i = 0; i < table.rows.length; i++) {
      if (isActiveVal_(table.rows[i].is_active)) {
        var o = toIntOrDefault_(table.rows[i].display_order, 0);
        if (o > maxOrder) maxOrder = o;
      }
    }
    var now = nowIso();
    var project = {
      project_id: newId_('prj'),
      project_name: name,
      event_date: eventDate,
      location: location,
      notes: notes,
      display_order: maxOrder + 1,
      created_at: now,
      updated_at: now,
      is_active: true
    };
    writeRow_(APP.SHEETS.PROJECTS, table.headers, project);
    invalidateCache_();
    return project;
  } finally {
    lock.releaseLock();
  }
}

function updateProject(payload) {
  payload = payload || {};
  var id = String(payload.project_id || '').trim();
  if (!id) throw new Error('معرف المشروع مفقود.');
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var table = readTable_(APP.SHEETS.PROJECTS);
    var existing = findRowById_(table, 'project_id', id);
    if (!existing || !isActiveVal_(existing.is_active)) throw new Error('المشروع غير موجود.');

    var updates = { updated_at: nowIso() };
    if (payload.project_name !== undefined) {
      var name = String(payload.project_name || '').trim();
      if (!name) throw new Error('اسم المشروع / الأيفنت مطلوب.');
      if (name.length > 120) throw new Error('اسم المشروع طويل جدًا.');
      updates.project_name = name;
    }
    if (payload.event_date !== undefined) {
      var d = String(payload.event_date || '').trim();
      if (!validateDateStr_(d)) throw new Error('صيغة التاريخ غير صحيحة (YYYY-MM-DD).');
      updates.event_date = d;
    }
    if (payload.location !== undefined) {
      var loc = String(payload.location || '').trim();
      if (loc.length > 120) throw new Error('اسم المكان طويل جدًا.');
      updates.location = loc;
    }
    if (payload.notes !== undefined) {
      var notes = String(payload.notes || '').trim();
      if (notes.length > 500) throw new Error('الملاحظات طويلة جدًا.');
      updates.notes = notes;
    }
    var ok = updateRowById_(APP.SHEETS.PROJECTS, 'project_id', id, updates);
    if (!ok) throw new Error('تعذر تحديث المشروع.');
    invalidateCache_();
    return { project_id: id, project_name: updates.project_name || String(existing.project_name || ''), event_date: updates.event_date !== undefined ? updates.event_date : normalizeDateStr_(existing.event_date) };
  } finally {
    lock.releaseLock();
  }
}

function deleteProject(payload) {
  payload = payload || {};
  var id = String(payload.project_id || '').trim();
  if (!id) throw new Error('معرف المشروع مفقود.');
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var projects = readTable_(APP.SHEETS.PROJECTS);
    var project = findRowById_(projects, 'project_id', id);
    if (!project || !isActiveVal_(project.is_active)) throw new Error('المشروع غير موجود.');

    var cats = readTable_(APP.SHEETS.CATEGORIES);
    var catMap = {};
    for (var i = 0; i < cats.rows.length; i++) {
      if (String(cats.rows[i].project_id || '') === id) catMap[String(cats.rows[i].category_id)] = true;
    }
    var deletedCats = bulkSoftDelete_(APP.SHEETS.CATEGORIES, catMap);
    var now = nowIso();
    var itemSheet = getSheet_(APP.SHEETS.ITEMS);
    var itTable = readTable_(APP.SHEETS.ITEMS);
    var updatedItems = 0;
    if (itTable.rows.length > 0) {
      var headers = itTable.headers;
      var values = itemSheet.getRange(2, 1, itTable.rows.length, headers.length).getValues();
      var activeIdx = headers.indexOf('is_active');
      var updatedIdx = headers.indexOf('updated_at');
      var projIdx = headers.indexOf('project_id');
      var catIdx = headers.indexOf('category_id');
      for (var r = 0; r < values.length; r++) {
        var belongs = (projIdx > -1 && String(values[r][projIdx]) === id) || (catIdx > -1 && Object.prototype.hasOwnProperty.call(catMap, String(values[r][catIdx])));
        if (belongs && (activeIdx === -1 || isActiveVal_(values[r][activeIdx]))) {
          if (activeIdx > -1) values[r][activeIdx] = false;
          if (updatedIdx > -1) values[r][updatedIdx] = now;
          updatedItems++;
        }
      }
      if (updatedItems > 0) itemSheet.getRange(2, 1, itTable.rows.length, headers.length).setValues(values);
    }
    updateRowById_(APP.SHEETS.PROJECTS, 'project_id', id, { is_active: false, updated_at: now });
    invalidateCache_();
    return { project_id: id, deleted_categories: deletedCats, deleted_items: updatedItems };
  } finally {
    lock.releaseLock();
  }
}

// -------------------- Category CRUD --------------------

function resolveProjectForCategory_(payload, catsTable) {
  var pid = String(payload.project_id || '').trim();
  if (pid) {
    var projects = readTable_(APP.SHEETS.PROJECTS);
    var p = findRowById_(projects, 'project_id', pid);
    if (!p || !isActiveVal_(p.is_active)) throw new Error('المشروع غير موجود.');
    return pid;
  }
  // Backward compatibility: attach to first active project
  var active = getActiveProjects_();
  if (active.length === 0) throw new Error('لا يوجد مشروع نشط. أنشئ مشروعاً أولاً.');
  return active[0].project_id;
}

function addCategory(payload) {
  payload = payload || {};
  var name = String(payload.category_name || '').trim();
  if (!name) throw new Error('اسم التصنيف مطلوب.');
  if (name.length > 80) throw new Error('اسم التصنيف طويل جدًا.');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var table = readTable_(APP.SHEETS.CATEGORIES);
    var projectId = resolveProjectForCategory_(payload, table);
    for (var i = 0; i < table.rows.length; i++) {
      var r = table.rows[i];
      if (isActiveVal_(r.is_active) && String(r.project_id || '') === projectId && String(r.category_name).trim().toLowerCase() === name.toLowerCase()) {
        throw new Error('يوجد تصنيف بنفس الاسم بالفعل في هذا المشروع.');
      }
    }
    var maxOrder = 0;
    for (var j = 0; j < table.rows.length; j++) {
      if (isActiveVal_(table.rows[j].is_active) && String(table.rows[j].project_id || '') === projectId) {
        var o = toIntOrDefault_(table.rows[j].display_order, 0);
        if (o > maxOrder) maxOrder = o;
      }
    }
    var now = nowIso();
    var cat = {
      category_id: newId_('cat'),
      project_id: projectId,
      category_name: name,
      display_order: maxOrder + 1,
      created_at: now,
      updated_at: now,
      is_active: true
    };
    writeRow_(APP.SHEETS.CATEGORIES, table.headers, cat);
    invalidateCache_();
    return cat;
  } finally {
    lock.releaseLock();
  }
}

function updateCategory(payload) {
  payload = payload || {};
  var id = String(payload.category_id || '').trim();
  var name = String(payload.category_name || '').trim();
  if (!id) throw new Error('معرف التصنيف مفقود.');
  if (!name) throw new Error('اسم التصنيف مطلوب.');
  if (name.length > 80) throw new Error('اسم التصنيف طويل جدًا.');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var table = readTable_(APP.SHEETS.CATEGORIES);
    var exists = findRowById_(table, 'category_id', id);
    if (!exists || !isActiveVal_(exists.is_active)) throw new Error('التصنيف غير موجود.');
    var pid = String(exists.project_id || '');
    if (payload.project_id && String(payload.project_id) !== pid) throw new Error('التصنيف لا ينتمي إلى هذا المشروع.');
    for (var i = 0; i < table.rows.length; i++) {
      var r = table.rows[i];
      if (String(r.category_id) !== id && isActiveVal_(r.is_active) && String(r.project_id || '') === pid && String(r.category_name).trim().toLowerCase() === name.toLowerCase()) {
        throw new Error('يوجد تصنيف آخر بنفس الاسم في هذا المشروع.');
      }
    }
    var ok = updateRowById_(APP.SHEETS.CATEGORIES, 'category_id', id, { category_name: name, updated_at: nowIso() });
    if (!ok) throw new Error('تعذر تحديث التصنيف.');
    invalidateCache_();
    return { category_id: id, project_id: pid, category_name: name };
  } finally {
    lock.releaseLock();
  }
}

function deleteCategory(payload) {
  payload = payload || {};
  var id = String(payload.category_id || '').trim();
  if (!id) throw new Error('معرف التصنيف مفقود.');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var cats = readTable_(APP.SHEETS.CATEGORIES);
    var cat = findRowById_(cats, 'category_id', id);
    if (!cat || !isActiveVal_(cat.is_active)) throw new Error('التصنيف غير موجود.');
    if (payload.project_id && String(payload.project_id) !== String(cat.project_id || '')) throw new Error('التصنيف لا ينتمي إلى هذا المشروع.');

    updateRowById_(APP.SHEETS.CATEGORIES, 'category_id', id, { is_active: false, updated_at: nowIso() });
    var itemSheet = getSheet_(APP.SHEETS.ITEMS);
    var itTable = readTable_(APP.SHEETS.ITEMS);
    var now = nowIso();
    var deletedItems = 0;
    if (itTable.rows.length > 0) {
      var headers = itTable.headers;
      var values = itemSheet.getRange(2, 1, itTable.rows.length, headers.length).getValues();
      var catIdx = headers.indexOf('category_id');
      var activeIdx = headers.indexOf('is_active');
      var updatedIdx = headers.indexOf('updated_at');
      for (var i = 0; i < values.length; i++) {
        if (catIdx > -1 && String(values[i][catIdx]) === id && isActiveVal_(activeIdx > -1 ? values[i][activeIdx] : true)) {
          if (activeIdx > -1) values[i][activeIdx] = false;
          if (updatedIdx > -1) values[i][updatedIdx] = now;
          deletedItems++;
        }
      }
      if (deletedItems > 0) itemSheet.getRange(2, 1, itTable.rows.length, headers.length).setValues(values);
    }
    invalidateCache_();
    return { category_id: id, deleted_items: deletedItems };
  } finally {
    lock.releaseLock();
  }
}

function reorderCategories(payload) {
  payload = payload || {};
  var orderedIds = payload.ordered_ids || payload.category_ids || [];
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) throw new Error('قائمة الترتيب مطلوبة.');
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var now = nowIso();
    for (var i = 0; i < orderedIds.length; i++) {
      var id = String(orderedIds[i]).trim();
      if (!id) continue;
      updateRowById_(APP.SHEETS.CATEGORIES, 'category_id', id, { display_order: i + 1, updated_at: now });
    }
    invalidateCache_();
    return { reordered: orderedIds.length };
  } finally {
    lock.releaseLock();
  }
}

// -------------------- Item CRUD --------------------

function parseCost_(unitCost) {
  if (unitCost === '' || unitCost === null || unitCost === undefined) return null;
  var n = Number(unitCost);
  if (!isFinite(n) || n < 0) throw new Error('تكلفة الوحدة يجب أن تكون رقمًا صحيحًا (0 أو أكثر).');
  return n;
}

function parseQty_(quantity, def) {
  if (quantity === '' || quantity === null || quantity === undefined) return def;
  var n = Number(quantity);
  if (!isFinite(n) || Math.floor(n) !== n || n < 1) throw new Error('الكمية يجب أن تكون رقمًا صحيحًا (1 أو أكثر).');
  return Math.floor(n);
}

function assertCategoryProject_(catRow, projectId) {
  if (projectId && String(catRow.project_id || '') !== String(projectId)) {
    throw new Error('التصنيف لا ينتمي إلى هذا المشروع.');
  }
  return String(catRow.project_id || '');
}

function addItem(payload) {
  payload = payload || {};
  var categoryId = String(payload.category_id || '').trim();
  var name = String(payload.item_name || '').trim();
  var description = String(payload.description || '').trim();
  var notes = String(payload.notes || '').trim();
  if (!categoryId) throw new Error('معرف التصنيف مفقود.');
  if (!name) throw new Error('اسم البند مطلوب.');
  if (name.length > 120) throw new Error('اسم البند طويل جدًا.');
  var costVal = parseCost_(payload.unit_cost);
  var qtyVal = parseQty_(payload.quantity, 1);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var cats = readTable_(APP.SHEETS.CATEGORIES);
    var cat = findRowById_(cats, 'category_id', categoryId);
    if (!cat || !isActiveVal_(cat.is_active)) throw new Error('التصنيف غير موجود أو محذوف.');
    var projectId = assertCategoryProject_(cat, String(payload.project_id || '').trim());

    var items = readTable_(APP.SHEETS.ITEMS);
    var maxOrder = 0;
    for (var i = 0; i < items.rows.length; i++) {
      var r = items.rows[i];
      if (String(r.category_id) === categoryId && isActiveVal_(r.is_active)) {
        var o = toIntOrDefault_(r.display_order, 0);
        if (o > maxOrder) maxOrder = o;
      }
    }
    var now = nowIso();
    var totalCost = (costVal === null) ? '' : (costVal * qtyVal);
    var item = {
      item_id: newId_('itm'),
      project_id: projectId,
      category_id: categoryId,
      item_name: name,
      description: description,
      unit_cost: (costVal === null) ? '' : costVal,
      quantity: qtyVal,
      total_cost: totalCost,
      notes: notes,
      display_order: maxOrder + 1,
      created_at: now,
      updated_at: now,
      is_active: true
    };
    writeRow_(APP.SHEETS.ITEMS, items.headers, item);
    invalidateCache_();
    return normalizeItemRow_(item);
  } finally {
    lock.releaseLock();
  }
}

function updateItem(payload) {
  payload = payload || {};
  var itemId = String(payload.item_id || '').trim();
  var categoryId = String(payload.category_id || '').trim();
  var name = String(payload.item_name || '').trim();
  var description = String(payload.description || '').trim();
  var notes = String(payload.notes || '').trim();
  if (!itemId || !categoryId) throw new Error('معرف البند أو التصنيف مفقود.');
  if (!name) throw new Error('اسم البند مطلوب.');
  if (name.length > 120) throw new Error('اسم البند طويل جدًا.');
  var costVal = parseCost_(payload.unit_cost);
  var qtyVal = parseQty_(payload.quantity, 1);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var items = readTable_(APP.SHEETS.ITEMS);
    var item = findRowById_(items, 'item_id', itemId);
    if (!item || !isActiveVal_(item.is_active)) throw new Error('البند غير موجود.');
    if (String(item.category_id) !== categoryId) throw new Error('البند لا ينتمي إلى هذا التصنيف.');
    var cats = readTable_(APP.SHEETS.CATEGORIES);
    var cat = findRowById_(cats, 'category_id', categoryId);
    if (!cat) throw new Error('التصنيف غير موجود.');
    assertCategoryProject_(cat, String(payload.project_id || '').trim());

    var totalCost = (costVal === null) ? '' : (costVal * qtyVal);
    var ok = updateRowById_(APP.SHEETS.ITEMS, 'item_id', itemId, {
      item_name: name,
      description: description,
      unit_cost: (costVal === null) ? '' : costVal,
      quantity: qtyVal,
      total_cost: totalCost,
      notes: notes,
      updated_at: nowIso()
    });
    if (!ok) throw new Error('تعذر تحديث البند.');
    invalidateCache_();
    return { item_id: itemId, category_id: categoryId, project_id: String(item.project_id || ''), total_cost: (costVal === null) ? null : totalCost };
  } finally {
    lock.releaseLock();
  }
}

function deleteItem(payload) {
  payload = payload || {};
  var itemId = String(payload.item_id || '').trim();
  var categoryId = String(payload.category_id || '').trim();
  if (!itemId) throw new Error('معرف البند مفقود.');
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var items = readTable_(APP.SHEETS.ITEMS);
    var item = findRowById_(items, 'item_id', itemId);
    if (!item || !isActiveVal_(item.is_active)) throw new Error('البند غير موجود.');
    if (categoryId && String(item.category_id) !== categoryId) throw new Error('البند لا ينتمي إلى هذا التصنيف.');
    if (payload.project_id && String(item.project_id || '') !== String(payload.project_id)) throw new Error('البند لا ينتمي إلى هذا المشروع.');
    var ok = updateRowById_(APP.SHEETS.ITEMS, 'item_id', itemId, { is_active: false, updated_at: nowIso() });
    if (!ok) throw new Error('تعذر حذف البند.');
    invalidateCache_();
    return { item_id: itemId };
  } finally {
    lock.releaseLock();
  }
}

function updateItemCost(payload) {
  payload = payload || {};
  var itemId = String(payload.item_id || '').trim();
  var categoryId = String(payload.category_id || '').trim();
  if (!itemId) throw new Error('معرف البند مفقود.');
  var costVal = parseCost_(payload.unit_cost);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var items = readTable_(APP.SHEETS.ITEMS);
    var item = findRowById_(items, 'item_id', itemId);
    if (!item || !isActiveVal_(item.is_active)) throw new Error('البند غير موجود.');
    if (categoryId && String(item.category_id) !== categoryId) throw new Error('البند لا ينتمي إلى هذا التصنيف.');
    if (payload.project_id && String(item.project_id || '') !== String(payload.project_id)) throw new Error('البند لا ينتمي إلى هذا المشروع.');
    var qtyVal = parseQty_(payload.quantity, Math.max(1, toIntOrDefault_(item.quantity, 1)));
    var totalCost = (costVal === null) ? '' : (costVal * qtyVal);
    var ok = updateRowById_(APP.SHEETS.ITEMS, 'item_id', itemId, {
      unit_cost: (costVal === null) ? '' : costVal,
      quantity: qtyVal,
      total_cost: totalCost,
      updated_at: nowIso()
    });
    if (!ok) throw new Error('تعذر تحديث التكلفة.');
    invalidateCache_();
    return { item_id: itemId, unit_cost: costVal, quantity: qtyVal, total_cost: (costVal === null) ? null : totalCost };
  } finally {
    lock.releaseLock();
  }
}

function reorderItems(payload) {
  payload = payload || {};
  var categoryId = String(payload.category_id || '').trim();
  var orderedIds = payload.ordered_ids || payload.item_ids || [];
  if (!categoryId) throw new Error('معرف التصنيف مفقود.');
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) throw new Error('قائمة الترتيب مطلوبة.');
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var now = nowIso();
    var table = readTable_(APP.SHEETS.ITEMS);
    for (var i = 0; i < orderedIds.length; i++) {
      var id = String(orderedIds[i]).trim();
      if (!id) continue;
      var row = findRowById_(table, 'item_id', id);
      if (!row) continue;
      if (String(row.category_id) !== categoryId) throw new Error('أحد البنود لا ينتمي إلى هذا التصنيف.');
      if (payload.project_id && String(row.project_id || '') !== String(payload.project_id)) throw new Error('أحد البنود لا ينتمي إلى هذا المشروع.');
      updateRowById_(APP.SHEETS.ITEMS, 'item_id', id, { display_order: i + 1, updated_at: now });
    }
    invalidateCache_();
    return { reordered: orderedIds.length };
  } finally {
    lock.releaseLock();
  }
}

// Manual helper to reset seed (for development only) - DO NOT expose via API
function resetSeedFlag_FOR_DEV_ONLY() {
  setSetting_('seeded_v1', 'false');
}
