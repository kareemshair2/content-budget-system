/**
 * Content Budget Management System - Google Apps Script Backend
 * ==============================================================
 * Deploy as Web App:
 *   - Execute as: Me
 *   - Who has access: Anyone (or Anyone within your org for internal use)
 *
 * Then paste the Web App URL into js/config.js (API_URL).
 *
 * Sheets (auto-created):
 *   - Categories
 *   - Items
 *   - Settings
 */

var APP = {
  SHEETS: {
    CATEGORIES: 'Categories',
    ITEMS: 'Items',
    SETTINGS: 'Settings'
  },
  VERSION: '1.0.0'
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

    var result;
    switch (action) {
      case 'health':
        result = { status: 'ok', version: APP.VERSION, time: nowIso() };
        return jsonResponse(ok_(result, 'OK'));
      case 'getInitialData':
        result = getInitialData();
        return jsonResponse(ok_(result, 'Initial data loaded.'));
      case 'getDashboardData':
        result = getDashboardData();
        return jsonResponse(ok_(result, 'Dashboard data loaded.'));
      case 'getCategories':
        result = getCategories();
        return jsonResponse(ok_(result, 'Categories loaded.'));
      case 'addCategory':
        result = addCategory(payload);
        return jsonResponse(ok_(result, 'Category added.'));
      case 'updateCategory':
        result = updateCategory(payload);
        return jsonResponse(ok_(result, 'Category updated.'));
      case 'deleteCategory':
        result = deleteCategory(payload);
        return jsonResponse(ok_(result, 'Category deleted.'));
      case 'reorderCategories':
        result = reorderCategories(payload);
        return jsonResponse(ok_(result, 'Categories reordered.'));
      case 'addItem':
        result = addItem(payload);
        return jsonResponse(ok_(result, 'Item added.'));
      case 'updateItem':
        result = updateItem(payload);
        return jsonResponse(ok_(result, 'Item updated.'));
      case 'deleteItem':
        result = deleteItem(payload);
        return jsonResponse(ok_(result, 'Item deleted.'));
      case 'updateItemCost':
        result = updateItemCost(payload);
        return jsonResponse(ok_(result, 'Item cost updated.'));
      case 'reorderItems':
        result = reorderItems(payload);
        return jsonResponse(ok_(result, 'Items reordered.'));
      default:
        return jsonResponse(err_('Unknown action: ' + action));
    }
  } catch (error) {
    var msg = (error && error.message) ? error.message : String(error);
    return jsonResponse(err_(msg));
  }
}

// -------------------- Helpers --------------------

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

function nowIso() {
  return new Date().toISOString();
}

function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function getSheet_(name) {
  var ss = ss_();
  var sh = ss.getSheetByName(name);
  if (!sh) throw new Error('Sheet not found: ' + name + '. Run getInitialData() once to initialize.');
  return sh;
}

function ensureSetup_() {
  var ss = ss_();
  var cats = ss.getSheetByName(APP.SHEETS.CATEGORIES);
  var items = ss.getSheetByName(APP.SHEETS.ITEMS);
  var settings = ss.getSheetByName(APP.SHEETS.SETTINGS);

  if (!cats) {
    cats = ss.insertSheet(APP.SHEETS.CATEGORIES);
    cats.appendRow(['category_id','category_name','display_order','created_at','updated_at','is_active']);
    formatHeader_(cats, 6);
  } else {
    ensureHeaders_(cats, ['category_id','category_name','display_order','created_at','updated_at','is_active']);
  }

  if (!items) {
    items = ss.insertSheet(APP.SHEETS.ITEMS);
    items.appendRow(['item_id','category_id','item_name','description','unit_cost','quantity','total_cost','notes','display_order','created_at','updated_at','is_active']);
    formatHeader_(items, 12);
  } else {
    ensureHeaders_(items, ['item_id','category_id','item_name','description','unit_cost','quantity','total_cost','notes','display_order','created_at','updated_at','is_active']);
  }

  if (!settings) {
    settings = ss.insertSheet(APP.SHEETS.SETTINGS);
    settings.appendRow(['setting_key','setting_value']);
    formatHeader_(settings, 2);
  } else {
    ensureHeaders_(settings, ['setting_key','setting_value']);
  }

  // Seed once
  var seeded = getSetting_('seeded_v1');
  if (seeded !== 'true') {
    seedInitialData_();
    setSetting_('seeded_v1', 'true');
    setSetting_('initialized_at', nowIso());
  }

  setSetting_('schema_version', APP.VERSION);
  return { categories: cats, items: items, settings: settings };
}

function ensureHeaders_(sheet, expected) {
  var lastCol = Math.max(sheet.getLastColumn(), expected.length);
  var row = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var isEmpty = row.every(function(v){ return v === '' || v === null; });
  if (isEmpty) {
    sheet.getRange(1, 1, 1, expected.length).setValues([expected]);
    formatHeader_(sheet, expected.length);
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
  // default active when blank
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

function readTable_(sheetName) {
  var sh = getSheet_(sheetName);
  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return { headers: [], rows: [] };
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h){ return String(h).trim(); });
  if (lastRow < 2) return { headers: headers, rows: [] };
  var values = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var rows = values.map(function(r, idx) {
    var obj = { _row: idx + 2 };
    for (var i = 0; i < headers.length; i++) obj[headers[i]] = r[i];
    return obj;
  });
  return { headers: headers, rows: rows };
}

function writeRow_(sheetName, headers, obj) {
  var sh = getSheet_(sheetName);
  var row = headers.map(function(h) { return obj.hasOwnProperty(h) ? obj[h] : ''; });
  sh.appendRow(row);
}

function updateRowById_(sheetName, idField, idValue, updates) {
  var t = readTable_(sheetName);
  var headers = t.headers;
  var idIndex = headers.indexOf(idField);
  if (idIndex === -1) throw new Error('Missing column ' + idField + ' in ' + sheetName);
  for (var i = 0; i < t.rows.length; i++) {
    if (String(t.rows[i][idField]) === String(idValue)) {
      var rowNum = t.rows[i]._row;
      var current = t.rows[i];
      // build full updated row
      var newRow = headers.map(function(h) {
        if (updates.hasOwnProperty(h)) return updates[h];
        return current[h];
      });
      var sh = getSheet_(sheetName);
      sh.getRange(rowNum, 1, 1, headers.length).setValues([newRow]);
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

function invalidateCache_() {
  try {
    var cache = CacheService.getScriptCache();
    cache.remove('initial_data_v1');
    cache.remove('dashboard_v1');
  } catch (e) {
    // ignore cache errors
  }
}

function seedInitialData_() {
  var ss = ss_();
  var catSheet = ss.getSheetByName(APP.SHEETS.CATEGORIES);
  var itemSheet = ss.getSheetByName(APP.SHEETS.ITEMS);
  // only seed if categories sheet is empty (header only)
  if (catSheet.getLastRow() > 1) return;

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
    catRows.push([catId, categories[c].name, c + 1, now, now, true]);
    for (var i = 0; i < categories[c].items.length; i++) {
      itemRows.push([
        newId_('itm'),
        catId,
        categories[c].items[i],
        '',
        '',      // unit_cost unset
        1,       // quantity default
        '',      // total_cost empty when unset
        '',
        i + 1,
        now,
        now,
        true
      ]);
    }
  }

  if (catRows.length > 0) {
    catSheet.getRange(2, 1, catRows.length, 6).setValues(catRows);
  }
  if (itemRows.length > 0) {
    itemSheet.getRange(2, 1, itemRows.length, 12).setValues(itemRows);
  }
}

// -------------------- Public API functions --------------------

function getInitialData() {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
  } finally {
    lock.releaseLock();
  }

  // Read (cacheable)
  var cache = CacheService.getScriptCache();
  var cached = cache.get('initial_data_v1');
  if (cached) {
    try { return JSON.parse(cached); } catch (e) { /* ignore */ }
  }

  var data = buildInitialData_();
  try { cache.put('initial_data_v1', JSON.stringify(data), 120); } catch (e) { /* payload maybe too big; ignore */ }
  return data;
}

function buildInitialData_() {
  var catsTable = readTable_(APP.SHEETS.CATEGORIES);
  var itemsTable = readTable_(APP.SHEETS.ITEMS);

  var itemsByCat = {};
  for (var i = 0; i < itemsTable.rows.length; i++) {
    var r = itemsTable.rows[i];
    if (!isActiveVal_(r.is_active)) continue;
    var catId = String(r.category_id || '');
    if (!itemsByCat[catId]) itemsByCat[catId] = [];
    itemsByCat[catId].push(normalizeItemRow_(r));
  }

  var categories = [];
  for (var c = 0; c < catsTable.rows.length; c++) {
    var cr = catsTable.rows[c];
    if (!isActiveVal_(cr.is_active)) continue;
    var catId = String(cr.category_id || '');
    categories.push({
      category_id: catId,
      category_name: String(cr.category_name || ''),
      display_order: toIntOrDefault_(cr.display_order, 0),
      created_at: String(cr.created_at || ''),
      updated_at: String(cr.updated_at || ''),
      is_active: true,
      items: (itemsByCat[catId] || []).sort(function(a,b){ return (a.display_order-b.display_order) || String(a.item_name).localeCompare(String(b.item_name)); })
    });
  }
  categories.sort(function(a,b){ return (a.display_order-b.display_order) || String(a.category_name).localeCompare(String(b.category_name)); });
  return { categories: categories, generated_at: nowIso() };
}

function normalizeItemRow_(r) {
  var unit = toNumberOrNull_(r.unit_cost);
  var qty = toIntOrDefault_(r.quantity, 1);
  if (qty < 0) qty = 0;
  var total = (unit === null) ? null : (unit * qty);
  return {
    item_id: String(r.item_id || ''),
    category_id: String(r.category_id || ''),
    item_name: String(r.item_name || ''),
    description: String(r.description || ''),
    unit_cost: unit, // null when unset
    quantity: qty,
    total_cost: total,
    notes: String(r.notes || ''),
    display_order: toIntOrDefault_(r.display_order, 0),
    created_at: String(r.created_at || ''),
    updated_at: String(r.updated_at || ''),
    is_active: true
  };
}

function getDashboardData() {
  ensureSetup_();
  var data = buildInitialData_();
  var total = 0, itemCount = 0, priced = 0, unpriced = 0;
  for (var i = 0; i < data.categories.length; i++) {
    var cat = data.categories[i];
    var catTotal = 0;
    for (var j = 0; j < cat.items.length; j++) {
      itemCount++;
      var it = cat.items[j];
      if (it.unit_cost === null || it.unit_cost === '') { unpriced++; }
      else { priced++; var t = Number(it.unit_cost) * Number(it.quantity || 0); total += t; catTotal += t; }
    }
    cat.total_cost = catTotal;
    cat.items_count = cat.items.length;
  }
  return {
    total_budget: total,
    categories_count: data.categories.length,
    items_count: itemCount,
    priced_count: priced,
    unpriced_count: unpriced,
    categories: data.categories.map(function(c){
      return { category_id: c.category_id, category_name: c.category_name, total_cost: c.total_cost, items_count: c.items_count };
    }),
    generated_at: nowIso()
  };
}

function getCategories() {
  ensureSetup_();
  var data = buildInitialData_();
  return data.categories;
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
    // prevent duplicate active name (case-insensitive trim)
    for (var i = 0; i < table.rows.length; i++) {
      var r = table.rows[i];
      if (isActiveVal_(r.is_active) && String(r.category_name).trim().toLowerCase() === name.toLowerCase()) {
        throw new Error('يوجد تصنيف بنفس الاسم بالفعل.');
      }
    }
    var maxOrder = 0;
    for (var j = 0; j < table.rows.length; j++) {
      if (isActiveVal_(table.rows[j].is_active)) {
        var o = toIntOrDefault_(table.rows[j].display_order, 0);
        if (o > maxOrder) maxOrder = o;
      }
    }
    var now = nowIso();
    var cat = {
      category_id: newId_('cat'),
      category_name: name,
      display_order: maxOrder + 1,
      created_at: now,
      updated_at: now,
      is_active: true
    };
    writeRow_(APP.SHEETS.CATEGORIES, ['category_id','category_name','display_order','created_at','updated_at','is_active'], cat);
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
    // duplicate name check
    for (var i = 0; i < table.rows.length; i++) {
      var r = table.rows[i];
      if (String(r.category_id) !== id && isActiveVal_(r.is_active) && String(r.category_name).trim().toLowerCase() === name.toLowerCase()) {
        throw new Error('يوجد تصنيف آخر بنفس الاسم.');
      }
    }
    var ok = updateRowById_(APP.SHEETS.CATEGORIES, 'category_id', id, {
      category_name: name,
      updated_at: nowIso()
    });
    if (!ok) throw new Error('تعذر تحديث التصنيف.');
    invalidateCache_();
    return { category_id: id, category_name: name };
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

    // Soft-delete category
    updateRowById_(APP.SHEETS.CATEGORIES, 'category_id', id, {
      is_active: false,
      updated_at: nowIso()
    });

    // Soft-delete items belonging to category
    var items = readTable_(APP.SHEETS.ITEMS);
    var now = nowIso();
    var itemIds = [];
    for (var i = 0; i < items.rows.length; i++) {
      var r = items.rows[i];
      if (String(r.category_id) === id && isActiveVal_(r.is_active)) {
        itemIds.push(String(r.item_id));
      }
    }
    // update each matching item (batch-ish by rows; small dataset)
    for (var k = 0; k < itemIds.length; k++) {
      updateRowById_(APP.SHEETS.ITEMS, 'item_id', itemIds[k], { is_active: false, updated_at: now });
    }

    invalidateCache_();
    return { category_id: id, deleted_items: itemIds.length };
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

function addItem(payload) {
  payload = payload || {};
  var categoryId = String(payload.category_id || '').trim();
  var name = String(payload.item_name || '').trim();
  var description = String(payload.description || '').trim();
  var notes = String(payload.notes || '').trim();
  var unitCost = payload.unit_cost; // null or number
  var quantity = payload.quantity;

  if (!categoryId) throw new Error('معرف التصنيف مفقود.');
  if (!name) throw new Error('اسم البند مطلوب.');
  if (name.length > 120) throw new Error('اسم البند طويل جدًا.');

  // validate cost
  var costVal = null;
  if (unitCost !== '' && unitCost !== null && unitCost !== undefined) {
    costVal = Number(unitCost);
    if (!isFinite(costVal) || costVal < 0) throw new Error('تكلفة الوحدة يجب أن تكون رقمًا صحيحًا (0 أو أكثر).');
  }

  // validate quantity
  var qtyVal = 1;
  if (quantity !== '' && quantity !== null && quantity !== undefined) {
    qtyVal = Number(quantity);
    if (!isFinite(qtyVal) || Math.floor(qtyVal) !== qtyVal || qtyVal < 1) throw new Error('الكمية يجب أن تكون رقمًا صحيحًا (1 أو أكثر).');
    qtyVal = Math.floor(qtyVal);
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    // verify category exists and active
    var cats = readTable_(APP.SHEETS.CATEGORIES);
    var cat = findRowById_(cats, 'category_id', categoryId);
    if (!cat || !isActiveVal_(cat.is_active)) throw new Error('التصنيف غير موجود أو محذوف.');

    // display order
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
    writeRow_(APP.SHEETS.ITEMS, ['item_id','category_id','item_name','description','unit_cost','quantity','total_cost','notes','display_order','created_at','updated_at','is_active'], item);
    invalidateCache_();
    return {
      item_id: item.item_id,
      category_id: categoryId,
      item_name: name,
      description: description,
      unit_cost: costVal,
      quantity: qtyVal,
      total_cost: (costVal === null) ? null : totalCost,
      notes: notes,
      display_order: item.display_order,
      created_at: now,
      updated_at: now,
      is_active: true
    };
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
  var unitCost = payload.unit_cost;
  var quantity = payload.quantity;

  if (!itemId) throw new Error('معرف البند مفقود.');
  if (!categoryId) throw new Error('معرف التصنيف مفقود.');
  if (!name) throw new Error('اسم البند مطلوب.');
  if (name.length > 120) throw new Error('اسم البند طويل جدًا.');

  var costVal = null;
  if (unitCost !== '' && unitCost !== null && unitCost !== undefined) {
    costVal = Number(unitCost);
    if (!isFinite(costVal) || costVal < 0) throw new Error('تكلفة الوحدة يجب أن تكون رقمًا صحيحًا (0 أو أكثر).');
  }
  var qtyVal = 1;
  if (quantity !== '' && quantity !== null && quantity !== undefined) {
    qtyVal = Number(quantity);
    if (!isFinite(qtyVal) || Math.floor(qtyVal) !== qtyVal || qtyVal < 1) throw new Error('الكمية يجب أن تكون رقمًا صحيحًا (1 أو أكثر).');
    qtyVal = Math.floor(qtyVal);
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var items = readTable_(APP.SHEETS.ITEMS);
    var item = findRowById_(items, 'item_id', itemId);
    if (!item || !isActiveVal_(item.is_active)) throw new Error('البند غير موجود.');
    if (String(item.category_id) !== categoryId) {
      // also allow if caller sent wrong category; but better enforce integrity
      // verify the item actually belongs to a category
      // we enforce match
      throw new Error('البند لا ينتمي إلى هذا التصنيف.');
    }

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
    return { item_id: itemId };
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
  var unitCost = payload.unit_cost;
  var quantity = payload.quantity;

  if (!itemId) throw new Error('معرف البند مفقود.');

  var costVal = null;
  if (unitCost !== '' && unitCost !== null && unitCost !== undefined) {
    costVal = Number(unitCost);
    if (!isFinite(costVal) || costVal < 0) throw new Error('تكلفة الوحدة يجب أن تكون رقمًا صحيحًا (0 أو أكثر).');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureSetup_();
    var items = readTable_(APP.SHEETS.ITEMS);
    var item = findRowById_(items, 'item_id', itemId);
    if (!item || !isActiveVal_(item.is_active)) throw new Error('البند غير موجود.');
    if (categoryId && String(item.category_id) !== categoryId) throw new Error('البند لا ينتمي إلى هذا التصنيف.');

    // quantity: use provided, else keep existing
    var qtyVal = toIntOrDefault_(item.quantity, 1);
    if (quantity !== '' && quantity !== null && quantity !== undefined) {
      var qn = Number(quantity);
      if (!isFinite(qn) || Math.floor(qn) !== qn || qn < 1) throw new Error('الكمية يجب أن تكون رقمًا صحيحًا (1 أو أكثر).');
      qtyVal = Math.floor(qn);
    }
    if (qtyVal < 1) qtyVal = 1;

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
    // Verify items belong to category
    var table = readTable_(APP.SHEETS.ITEMS);
    for (var i = 0; i < orderedIds.length; i++) {
      var id = String(orderedIds[i]).trim();
      if (!id) continue;
      var row = findRowById_(table, 'item_id', id);
      if (!row) continue;
      if (String(row.category_id) !== categoryId) throw new Error('أحد البنود لا ينتمي إلى هذا التصنيف.');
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

