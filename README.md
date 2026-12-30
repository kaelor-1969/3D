# مکعب | Cube

مکعب یک ویرایشگر سه‌بعدی آفلاین با رابط فارسی و راست‌چین است. برای اصلاح مش، بررسی تداخل، کاهش مثلث و پیش‌نمایش ترمیم به سرویس ابری نیاز ندارد.

در بخش «فرمان فارسی آفلاین» می‌توانید مدل را وارد کنید، تداخل یا انیمیشن را بررسی کنید، کاهش مثلث را با پیش‌نمایش انجام دهید و GLB بگیرید. ابزار «ساخت حجم از دورخط دو نما» برای دارایی‌های ثابت پیش‌نمایش و بستهٔ Godot با دو سطح جزئیات دارد. ابزار «اسکلت اولیهٔ انسان‌نما» برای یک مش متقارن در حالت T، با تنظیم نقاط راهنما اسکلت و وزن اولیه می‌سازد.

## اجرا و ساخت

از صفحهٔ [خروجی مکعب](outputs/Cube.html) گزینهٔ **Download raw file** را بزنید و فایل HTML را در مرورگر باز کنید.

برای ساخت از ریشهٔ مخزن، Node.js را اجرا کنید.

```sh
node work/assemble.cjs
```

خروجی در `outputs/Cube.html` ساخته می‌شود. وابستگی‌های لازم برای ساخت در مخزن هستند.

## بررسی کد

| مسیر | محتوا |
| --- | --- |
| [work/page.html](work/page.html)، [editor.js](work/editor.js) و [editor.css](work/editor.css) | رابط و نمایش سه‌بعدی |
| [work/collision.js](work/collision.js)، [region.js](work/region.js)، [solid-repair.js](work/solid-repair.js) و [exterior-repair.js](work/exterior-repair.js) | تشخیص تداخل و ترمیم مش |
| [work/glb.js](work/glb.js)، [glb-validation.js](work/glb-validation.js) و [simplify.js](work/simplify.js) | GLB، اسکلت و Morph، کاهش مثلث |
| [work/model-files.js](work/model-files.js) و [project.js](work/project.js) | ورود مدل، فرمان فارسی، پردازش گروهی و پروژهٔ مکعب |
| [work/READINESS.md](work/READINESS.md) | نتایج آزمون‌ها، محدودیت‌ها و منابع |
| [outputs/](outputs/) | فایل اجرایی و نمونه‌های همراه پروژه |

## آزمون محلی

برای اجرای آزمون‌ها در Chrome آفلاین، از ریشهٔ مخزن اجرا کنید.

```sh
npm install
npm run build
npm test
```

Chrome باید نصب باشد. برای استفاده از نصب موجود Playwright، مسیر آن را در `CUBE_PLAYWRIGHT_PATH` تعیین کنید. فایل‌های اختیاری آزمون را می‌توان از منابع ثبت‌شده در گزارش آمادگی دریافت کرد. مجوزهای وابستگی‌ها کنار فایل‌هایشان قرار دارند.
