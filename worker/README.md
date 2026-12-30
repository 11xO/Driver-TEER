# وسيط إشعارات السائقين المجاني (Cloudflare Workers + FCM HTTP v1)

هذا الوسيط يرسل **إشعارات خارجية (Web Push / Android Push)** إلى تطبيق [Driver-TEER](https://github.com/11xO/Driver-TEER) فور إنشاء طلب جديد من عميل، باستخدام **خطة Cloudflare Workers المجانية (بدون بطاقة بنكية)** و**خطة Firebase Spark المجانية** — دون أي حاجة لـ Firebase Cloud Functions أو خطة Blaze.

كما يضمن عدم وضع مفتاح **Service Account** داخل متصفح العميل أو ملف APK مستقبلاً.

## كيف يعمل؟
1. تطبيق العميل يحفظ الطلب في Firebase Realtime Database (`family-4ff2a-default-rtdb`) بدون إظهار أي إشعار على جهاز العميل.
2. بعد نجاح الحفظ، يرسل تطبيق العميل `{ orderId }` فقط في الخلفية إلى `POST /api/notify-drivers`.
3. يتحقق الوسيط من مصدر الطلب (`Origin`)، ثم يقرأ الطلب مباشرة من Realtime Database بصلاحيات الخادم ويتأكد أن حالته `ready_for_driver` وأنه لم يُرسَل له إشعار سابقاً (`driverPushSentAt`).
4. يجلب السائقين في نفس منطقة العميل من `providers/{area}`، ويستبعد الموقوفين أو المحظورين في `blacklist`، ويطابق نوع الطلب مع تخصص السائق (نفس منطق `Driver-TEER`).
5. يوقّع JWT (RS256) عبر Web Crypto API ويرسل إشعار **FCM HTTP v1** بأولوية عالية (`Urgency: high`) مع صورة الإشعار (`notification-image.jpg`) وأيقونة الشارة (`badge-96.png`) وعنوان مقسّم حسب نوع الطلب (مشوار / ماركت / صيدلية / خضار / شحن / طلب خاص) وأزرار إجراء (`عرض الطلب` / `إغلاق`) إلى كل `fcmToken` مؤهل (يعمل حتى لو تطبيق السائق مغلق، وجاهز أيضاً للعمل مع APK لاحقاً).
6. ينظف أي `fcmToken` منتهي الصلاحية تلقائياً إذا أرجع FCM خطأ `UNREGISTERED`.

## خطوات النشر المجاني (مرة واحدة فقط)

1. أنشئ حساباً مجانياً على Cloudflare (لا يطلب بطاقة بنكية لـ Workers Free).
2. من **Firebase Console** → مشروع `family-4ff2a` → **Project Settings** → **Service accounts** → **Generate new private key** (حمّل ملف JSON واحفظه في مكان آمن ولا ترفعه إلى GitHub أبداً).
3. من جهازك، ادخل مجلد `worker` وسجّل الدخول ثم ارفع الوسيط:

   ```sh
   npx wrangler login
   npx wrangler deploy --config worker/wrangler.toml
   ```

4. أضف مفتاح Service Account كـ Secret داخل Cloudflare (آمن ومشفّر):

   ```sh
   npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON --config worker/wrangler.toml
   ```

   ثم الصق محتوى ملف الـ JSON بالكامل واضغط Enter.

5. انسخ رابط الـ Worker الذي سيظهر لك (مثال: `https://teer-driver-push.<your-subdomain>.workers.dev`)، وأضفه في مستودع GitHub (`11xO/TEER`):
   - **Settings → Secrets and variables → Actions → Variables**
   - أضف متغيراً باسم: `VITE_PUSH_WORKER_URL`
   - القيمة: رابط الـ Worker بدون `/` في النهاية.

6. أعد تشغيل نشر GitHub Pages (أو ادفع أي تحديث على `main`) ليتم تضمين الرابط في واجهة العميل تلقائياً.

## عند بناء APK لاحقاً
- نفس الوسيط يعمل مع تطبيق Android APK (Capacitor/FCM) بدون أي تغيير في المنطق؛ فقط أضف `https://localhost` (مضاف بالفعل في `ALLOWED_ORIGINS`) أو أي دومين إضافي داخل `worker/wrangler.toml`.
- وتأكد أن كل سائق مفعّل الإشعارات داخل `Driver-TEER` حتى يتم حفظ `fcmToken` في `providers/{area}/{driverKey}/fcmToken`.

## الفحص السريع بعد النشر
افتح في المتصفح:
`https://<your-worker-url>/api/health`
ويجب أن ترى:
`{"status":"ok","service":"teer-driver-push","configured":true}`
