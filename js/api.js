/**
 * API Layer - all communication with Google Apps Script backend goes through here.
 * No direct fetch calls elsewhere in the app.
 */
(function () {
  "use strict";

  const CFG = () => window.APP_CONFIG;

  function getApiUrl() {
    const url = (CFG().API_URL || "").trim();
    return url;
  }

  function isConfigured() {
    const url = getApiUrl();
    return url.length > 0 && url.includes("script.google.com");
  }

  function withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("انتهت مهلة الاتصال. تحقق من الشبكة ثم حاول مرة أخرى.")), ms);
    });
    return Promise.race([promise.finally(() => clearTimeout(timer)), timeout]);
  }

  /**
   * Core request.
   * Uses POST with text/plain body to avoid CORS preflight issues with GAS.
   * GAS doPost reads JSON from e.postData.contents.
   */
  async function request(action, payload = {}) {
    const url = getApiUrl();
    if (!isConfigured()) {
      const err = new Error("لم يتم ضبط رابط الـ API بعد. افتح ملف js/config.js وأضف رابط Google Apps Script Web App.");
      err.code = "NOT_CONFIGURED";
      throw err;
    }

    const body = JSON.stringify({ action, payload });

    const res = await withTimeout(
      fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain;charset=utf-8",
        },
        body,
        redirect: "follow",
      }),
      CFG().REQUEST_TIMEOUT || 20000
    );

    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      // Sometimes GAS returns HTML error pages
      const snippet = text.slice(0, 160).replace(/\s+/g, " ");
      throw new Error("استجابة غير متوقعة من الخادم. تأكد من نشر Web App بشكل صحيح. (" + snippet + ")");
    }

    if (!json || json.success !== true) {
      const msg = (json && json.message) ? json.message : "حدث خطأ غير معروف.";
      const err = new Error(msg);
      err.details = json && json.details;
      throw err;
    }

    return json.data;
  }

  // Public API
  const api = {
    isConfigured,
    getInitialData: (projectId) => request("getInitialData", projectId ? { project_id: projectId } : {}),
    getDashboardData: (projectId) => request("getDashboardData", projectId ? { project_id: projectId } : {}),
    getCategories: (projectId) => request("getCategories", projectId ? { project_id: projectId } : {}),
    getProjects: () => request("getProjects"),
    addProject: (data) => request("addProject", data),
    updateProject: (data) => request("updateProject", data),
    deleteProject: (data) => request("deleteProject", data),
    addCategory: (data) => request("addCategory", data),
    updateCategory: (data) => request("updateCategory", data),
    deleteCategory: (data) => request("deleteCategory", data),
    reorderCategories: (data) => request("reorderCategories", data),
    addItem: (data) => request("addItem", data),
    updateItem: (data) => request("updateItem", data),
    deleteItem: (data) => request("deleteItem", data),
    updateItemCost: (data) => request("updateItemCost", data),
    reorderItems: (data) => request("reorderItems", data),
    health: () => request("health"),
  };

  window.API = api;
})();
