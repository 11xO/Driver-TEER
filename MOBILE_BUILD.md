# إخراج APK

تم تجهيز تطبيق السائق كـ Capacitor Android باستخدام ملفات المشروع الحالية مباشرة.

```powershell
npm install
npm run android:add       # مرة واحدة فقط
npm run android:apk       # APK debug
npm run android:apk:release
```

يتطلب ذلك Android Studio/SDK وJava، وتكون ملفات Android داخل `android/` وملف debug داخل `android/app/build/outputs/apk/debug/`.

إشعارات الطلبات داخل التطبيق تصل مباشرة من قاعدة Realtime Database عبر `driver_notifications/{area}`. وللإشعارات الخارجية عند إغلاق التطبيق تم تجهيز OneSignal باستخدام App ID المخصص للتطبيق. يجب إرسال الرسائل من خادم آمن عبر OneSignal REST API؛ لا تضع REST API Key داخل `app.js` أو ملفات الواجهة.

يستدعي تطبيق العميل المسار `/api/notifications/driver-order`، ويقوم خادم TEER بإرسال الإشعار إلى سائقي المنطقة عبر OneSignal.
