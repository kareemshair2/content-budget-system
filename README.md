# نظام إدارة ميزانية المحتوى
Content Budget Management System

نظام ويب متكامل لإدارة ميزانية المحتوى (تصنيفات + بنود + تكاليف) مع ربط مباشر بـ **Google Sheets** كقاعدة بيانات و **Google Apps Script** كـ Backend API، والواجهة منشورة على **GitHub Pages**.

## المميزات
- لوحة تحكم تعرض إجمالي الميزانية وعدد التصنيفات والبنود وحالة اكتمال التكاليف.
- إدارة التصنيفات: إضافة / تعديل / حذف / (واجهة جاهزة للترتيب، و API يدعم `reorderCategories`).
- إدارة البنود داخل كل تصنيف: إضافة / تعديل / حذف / وصف / تكلفة وحدة / كمية / ملاحظات.
- حساب الإجمالي تلقائياً: `Total Cost = Unit Cost × Quantity`.
- ملخص مالي بجدول ديناميكي + فلترة حسب التصنيف + بحث بالاسم.
- حفظ البيانات فعلياً في Google Sheets (لا LocalStorage، لا Mock).
- منع تكرار الإرسال، حالات تحميل، رسائل نجاح/خطأ (Toast)، وتحديث واجهة مع تراجع (Rollback) عند فشل الحفظ.
- تنسيق العملة بالجنيه المصري (EGP).

## هيكل المشروع
```text
content-budget-system/
├─ index.html                 # واجهة النظام (GitHub Pages)
├─ css/
│  └─ styles.css              # التصميم والهوية البصرية
├─ js/
│  ├─ config.js               # إعدادات الربط (ضع رابط Web App هنا)
│  ├─ api.js                  # طبقة API (كل طلبات الشبكة)
│  └─ app.js                  # منطق الواجهة والحالة
├─ assets/
│  └─ fonts/                  # خطوط Alexandria / Arslan Wessam
├─ apps-script/
│  └─ Code.gs                 # Google Apps Script Backend (API + DB logic)
└─ README.md
```

## 1) إعداد Google Sheets (قاعدة البيانات)
1. افتح [Google Sheets](https://sheets.google.com) وأنشئ جدول جديد (Spreadsheet).
2. سمِّه مثلاً: `Content Budget DB`.
3. لا تحتاج لإنشاء التابات يدوياً — السكربت سينشئها تلقائياً عند أول تشغيل:
   - `Categories`
   - `Items`
   - `Settings`

> سيتم إدخال **البيانات الأولية (Seed Data)** تلقائياً مرة واحدة فقط عند أول تشغيل (الهدايا/المواصلات/الأكل/المكان/مبيت).

## 2) إعداد Google Apps Script (Backend)
1. من داخل Google Sheet: **Extensions → Apps Script**.
2. أنشئ ملف Script باسم `Code.gs` (أو استخدم الملف الافتراضي) والصق محتوى الملف:
   - `apps-script/Code.gs`
3. احفظ المشروع.
4. (اختياري للتأكد) من محرر Apps Script شغّل الدالة:
   - `getInitialData`
   - وافق على صلاحيات الوصول للـ Spreadsheet عند الطلب.
   - ستظهر تابّات الشيت والبيانات الأولية.

### نشر Web App
1. من Apps Script: **Deploy → New deployment**.
2. اختر النوع: **Web app**.
3. الإعدادات المقترحة:
   - **Execute as:** Me
   - **Who has access:**
     - للاستخدام الداخلي داخل نفس حساب Google Workspace: `Anyone within <your org>`
     - للاختبار العام: `Anyone`
4. اضغط **Deploy** ثم انسخ رابط **Web app URL**.

> ملاحظة أمان: إذا كان النظام داخلياً، يُفضّل تقييد الوصول على مستوى المؤسسة بدلاً من `Anyone`. هذا المشروع لا يضع أي Secrets داخل الواجهة.

## 3) ربط الواجهة بالـ Backend
افتح الملف:
- `js/config.js`

وضع رابط الـ Web App:
```js
window.APP_CONFIG = {
  API_URL: "https://script.google.com/macros/s/XXXX/exec",
  ...
};
```

## 4) التشغيل محلياً (للتطوير)
يمكن فتح `index.html` مباشرة، لكن الأفضل تشغيل سيرفر محلي بسيط:

### باستخدام Python
```bash
cd content-budget-system
python -m http.server 5500
```
ثم افتح: `http://localhost:5500`

### باستخدام Node (اختياري)
```bash
npx serve .
```

## 5) النشر على GitHub Pages (Frontend)
1. أنشئ Repository جديد على GitHub.
2. ارفع محتويات مجلد المشروع إلى الفرع `main` (جذر المستودع).
3. من GitHub: **Settings → Pages**.
4. اختر:
   - **Source:** Deploy from a branch
   - **Branch:** `main` / `/ (root)`
5. احفظ. سيظهر رابط الموقع.

> GitHub Pages يستضيف الواجهة فقط. Google Apps Script يظل هو الـ Backend.

## Google Sheets Schema
### Categories
| column | description |
|---|---|
| category_id | معرف فريد ثابت |
| category_name | اسم التصنيف |
| display_order | ترتيب العرض |
| created_at | تاريخ الإنشاء |
| updated_at | تاريخ آخر تعديل |
| is_active | نشط/محذوف (soft delete) |

### Items
| column | description |
|---|---|
| item_id | معرف فريد ثابت |
| category_id | معرف التصنيف |
| item_name | اسم البند |
| description | الوصف |
| unit_cost | تكلفة الوحدة (فارغ = غير محدد) |
| quantity | الكمية |
| total_cost | الإجمالي (محسوب) |
| notes | ملاحظات |
| display_order | ترتيب العرض |
| created_at | تاريخ الإنشاء |
| updated_at | تاريخ آخر تعديل |
| is_active | نشط/محذوف (soft delete) |

### Settings
| key | value |
|---|---|
| seeded_v1 | true بعد إدخال البيانات الأولية مرة واحدة |
| schema_version | إصدار السكيمة |

## API (Google Apps Script)
كل الطلبات `POST` إلى رابط Web App بجسم JSON:
```json
{ "action": "getInitialData", "payload": {} }
```

### الاستجابة الموحدة
Success:
```json
{ "success": true, "data": {}, "message": "..." }
```
Error:
```json
{ "success": false, "data": null, "message": "Error description" }
```

### Actions المدعومة
- `getInitialData()`
- `getDashboardData()`
- `getCategories()`
- `addCategory()`
- `updateCategory()`
- `deleteCategory()`
- `addItem()`
- `updateItem()`
- `deleteItem()`
- `updateItemCost()`
- `reorderCategories()`
- `reorderItems()`
- `health`

## ملاحظات تنفيذية مهمة
- **IDs ثابتة** (لا يتم الاعتماد على رقم الصف).
- **Soft delete** عبر `is_active` للحفاظ على سلامة البيانات.
- **LockService** لمنع تعارض الكتابة.
- **CacheService** لقراءة `getInitialData` مع إبطال الكاش بعد أي تعديل.
- **Validation** في الواجهة والباك إند (منع القيم السالبة، والتحقق من التصنيف قبل إضافة بند).
- تحديث الواجهة **Optimistic UI** مع **Rollback** عند فشل الحفظ.

## استكشاف الأخطاء
- **لا تظهر بيانات / خطأ اتصال**: تأكد من رابط Web App في `js/config.js` وأن النشر تم بصلاحيات صحيحة.
- **خطأ صلاحيات**: أعد نشر Web App وتأكد من `Execute as: Me` ومن صلاحية الوصول.
- **CORS / Preflight**: الواجهة ترسل الطلب كـ `text/plain` لتجنب preflight مع GAS.
- **لم تُنشأ الشيتات**: شغّل `getInitialData` من محرر Apps Script مرة واحدة ووافق على الصلاحيات.
