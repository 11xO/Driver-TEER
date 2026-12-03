const functions = require("firebase-functions/v1");
const admin = require("firebase-admin");

admin.initializeApp({
  databaseURL: "https://family-4ff2a-default-rtdb.firebaseio.com",
});

const ORDER_NOTIFICATION = {
  title: "🛵 طلب جديد",
  body: "لديك طلب توصيل جديد بانتظار القبول.",
};

function getOrderCategory(order) {
  const type = String(order.type || "");
  if (type.includes("مشوار") || type.includes("طرد")) return "trip";
  if (type.includes("ماركت") || order.isMarketOrder) return "market";
  if (type.includes("صيدلية")) return "pharma";
  if (type.includes("خضار")) return "grocery";
  if (type.includes("شحنة") || order.isShipping) return "shipping";
  if (
    type.includes("اطلب أي حاجة") ||
    type.includes("مخصصة") ||
    order.orderType === "custom"
  ) {
    return "custom";
  }
  return "other";
}

function driverCanReceiveOrder(driver, orderCategory) {
  const role = String(driver.role || "");
  if (role.includes("توك") || role.includes("مشوار")) {
    return orderCategory === "trip";
  }
  if (role.includes("شحن")) return orderCategory === "shipping";
  return ["market", "pharma", "grocery", "custom"].includes(orderCategory);
}

async function getDriverRecipients(order) {
  const directToken = order.driverToken || order.fcmToken;
  if (directToken) return [{ token: String(directToken) }];

  const area = order.customerArea || order.from;
  if (!area) {
    console.warn("لا توجد منطقة للطلب، تعذر تحديد السائقين.");
    return [];
  }

  const snapshot = await admin.database().ref(`providers/${area}`).get();
  if (!snapshot.exists()) return [];

  const orderCategory = getOrderCategory(order);
  const recipients = [];
  snapshot.forEach((driverSnapshot) => {
    const driver = driverSnapshot.val();
    if (!driver || !driver.fcmToken) return;

    const assignedToDriver =
      (order.driverKey && order.driverKey === driverSnapshot.key) ||
      (order.driverPhone && order.driverPhone === driver.phone);
    if (
      !assignedToDriver &&
      !driverCanReceiveOrder(driver, orderCategory)
    ) {
      return;
    }

    recipients.push({
      token: String(driver.fcmToken),
      ref: driverSnapshot.ref,
    });
  });

  return recipients;
}

exports.sendOrderNotification = functions
  .region("us-central1")
  .database.ref("/orders/{orderId}")
  .onCreate(async (snapshot, context) => {
    const order = snapshot.val();
    if (!order || order.status !== "ready_for_driver") return;
    const recipients = await getDriverRecipients(order);
    const uniqueRecipients = [
      ...new Map(recipients.map((recipient) => [recipient.token, recipient])).values(),
    ];
    if (uniqueRecipients.length === 0) {
      console.log("لا يوجد توكن FCM متاح لسائق مناسب لهذا الطلب.");
      return;
    }

    for (let index = 0; index < uniqueRecipients.length; index += 500) {
      const batch = uniqueRecipients.slice(index, index + 500);
      const response = await admin.messaging().sendEachForMulticast({
        notification: ORDER_NOTIFICATION,
        data: {
          orderId: String(context.params.orderId),
          title: ORDER_NOTIFICATION.title,
          body: ORDER_NOTIFICATION.body,
        },
        tokens: batch.map((recipient) => recipient.token),
      });

      response.responses.forEach((result, resultIndex) => {
        if (!result.success) {
          console.error(
            `فشل إرسال إشعار الطلب إلى السائق ${batch[resultIndex].ref?.key || "غير محدد"}:`,
            result.error
          );
        }
      });
      console.log(
        `نتيجة إرسال الإشعارات: ${response.successCount} ناجح، ${response.failureCount} فاشل.`
      );
    }
  });

