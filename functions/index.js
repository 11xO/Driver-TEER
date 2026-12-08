const { onValueWritten } = require("firebase-functions/v2/database");
const admin = require("firebase-admin");

admin.initializeApp({
  databaseURL: "https://family-4ff2a-default-rtdb.firebaseio.com",
});

const DRIVER_APP_URL = "https://11xo.github.io/Driver-TEER/";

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

async function getDriverTokens(order) {
  const area = String(order.customerArea || order.area || order.from || "");
  if (!area) {
    console.warn("لا توجد منطقة للطلب، تعذر تحديد السائقين المتاحين.");
    return [];
  }

  const snapshot = await admin.database().ref(`providers/${area}`).get();
  if (!snapshot.exists()) return [];

  const orderCategory = getOrderCategory(order);
  const tokens = [];
  snapshot.forEach((driverSnapshot) => {
    const driver = driverSnapshot.val();
    if (
      !driver ||
      !driver.fcmToken ||
      (driver.role && !driverCanReceiveOrder(driver, orderCategory))
    ) {
      return;
    }

    tokens.push({ token: String(driver.fcmToken), ref: driverSnapshot.ref });
  });
  return tokens;
}

function getAssignedIdentity(order) {
  return [
    String(order.driverId || order.driverKey || order.assignedDriverId || ""),
    String(order.driverPhone || ""),
  ].join("|");
}

function getNotificationDetails(order, orderId) {
  const area = String(order.customerArea || order.area || order.from || "غير محددة");
  const destination = String(
    order.to || order.toAddr || order.destination || order.destinationAddress || "غير محددة"
  );
  const number = String(order.orderNumber || order.orderNo || orderId);
  return {
    area,
    destination,
    title: `🛵 طلب جديد - ${area}`,
    body: `الوجهة: ${destination} • رقم الطلب: ${number}`,
  };
}

async function sendFcmNotifications(order, orderId) {
  const recipients = await getDriverTokens(order);
  if (recipients.length === 0) {
    console.log("لا يوجد سائق في منطقة الطلب لديه FCM token.");
    return;
  }

  const details = getNotificationDetails(order, orderId);
  for (let index = 0; index < recipients.length; index += 500) {
    const batch = recipients.slice(index, index + 500);
    const result = await admin.messaging().sendEachForMulticast({
      tokens: batch.map((recipient) => recipient.token),
      data: {
        title: details.title,
        body: details.body,
        orderId: String(orderId),
        area: details.area,
        destination: details.destination,
        url: `${DRIVER_APP_URL}?orderId=${encodeURIComponent(String(orderId))}`,
        tag: `teer-${orderId}`,
      },
      webpush: {
        fcmOptions: {
          link: `${DRIVER_APP_URL}?orderId=${encodeURIComponent(String(orderId))}`,
        },
      },
    });

    const invalidTokenUpdates = {};
    result.responses.forEach((response, responseIndex) => {
      const code = response.error && response.error.code;
      if (!response.success && (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token")) {
        invalidTokenUpdates["fcmToken"] = null;
        invalidTokenUpdates["fcmTokenUpdatedAt"] = null;
        batch[responseIndex].ref.update(invalidTokenUpdates).catch((error) => {
          console.error("Failed to remove invalid FCM token:", error);
        });
      }
    }
    );
    console.log(`Sent ${result.successCount}/${batch.length} order notifications for area ${details.area}.`);
  }
}

exports.sendOrderNotification = onValueWritten(
  {
    ref: "/orders/{orderId}",
    region: "us-central1",
  },
  async (event) => {
    const before = event.data.before.val();
    const order = event.data.after.val();
    if (!order || order.status !== "ready_for_driver") return;

    const isNewOrder = !event.data.before.exists();
    const previousIdentity = before ? getAssignedIdentity(before) : "|";
    const currentIdentity = getAssignedIdentity(order);
    const isNewlyAssigned =
      currentIdentity !== "|" && previousIdentity !== currentIdentity;
    const becameAvailable =
      before && before.status !== "ready_for_driver" && currentIdentity === "|";
    if (!isNewOrder && !isNewlyAssigned && !becameAvailable) return;

    await sendFcmNotifications(order, event.params.orderId);
  }
);
