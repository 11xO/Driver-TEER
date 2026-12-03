const { onValueWritten } = require("firebase-functions/v2/database");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");

admin.initializeApp({
  databaseURL: "https://family-4ff2a-default-rtdb.firebaseio.com",
});

const oneSignalRestApiKey = defineSecret("ONESIGNAL_REST_API_KEY");
const ONE_SIGNAL_APP_ID = "77716b51-1e04-4dc1-ab94-6ebe49258ac9";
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

function driverIsAvailable(driver) {
  // Match these flags to the availability field written by the driver app/admin.
  return (
    driver.isOnline === true ||
    driver.available === true ||
    driver.isAvailable === true ||
    driver.status === "online" ||
    driver.status === "available"
  );
}

function getDriverExternalId(area, key) {
  return `driver:${encodeURIComponent(String(area))}:${encodeURIComponent(String(key))}`;
}

async function getAssignedRecipients(area, driverId, driverPhone) {
  // Driver records currently use providers/{area}/{key}; adjust this lookup if the schema changes.
  const providersRef = admin.database().ref("providers");
  const snapshot = area
    ? await providersRef.child(area).get()
    : await providersRef.get();
  const recipients = [];

  function findInArea(areaSnapshot, areaKey) {
    areaSnapshot.forEach((driverSnapshot) => {
      const driver = driverSnapshot.val();
      if (!driver) return;
      const matches = driverId
        ? driverSnapshot.key === driverId || String(driver.id || "") === driverId
        : String(driver.phone || "") === driverPhone;
      if (!matches) return;

      recipients.push(getDriverExternalId(areaKey, driverSnapshot.key));
      return true;
    });
  }

  if (area) {
    if (snapshot.exists()) findInArea(snapshot, area);
  } else {
    snapshot.forEach((areaSnapshot) => {
      findInArea(areaSnapshot, areaSnapshot.key);
      return recipients.length > 0;
    });
  }

  return recipients;
}

async function getDriverRecipients(order) {
  const area = String(order.customerArea || order.area || order.from || "");
  const driverId = String(
    order.driverId || order.driverKey || order.assignedDriverId || ""
  );
  const driverPhone = String(order.driverPhone || "");

  if (driverId || driverPhone) {
    return getAssignedRecipients(area, driverId, driverPhone);
  }
  if (!area) {
    console.warn("لا توجد منطقة للطلب، تعذر تحديد السائقين المتاحين.");
    return [];
  }

  const snapshot = await admin.database().ref(`providers/${area}`).get();
  if (!snapshot.exists()) return [];

  const orderCategory = getOrderCategory(order);
  const recipients = [];
  snapshot.forEach((driverSnapshot) => {
    const driver = driverSnapshot.val();
    if (
      !driver ||
      !driverIsAvailable(driver) ||
      !driverCanReceiveOrder(driver, orderCategory)
    ) {
      return;
    }

    recipients.push(getDriverExternalId(area, driverSnapshot.key));
  });
  return Array.from(new Set(recipients));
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

async function sendOneSignalNotifications(order, orderId) {
  const recipients = await getDriverRecipients(order);
  if (recipients.length === 0) {
    console.log("لا يوجد سائق مستهدف لديه اشتراك OneSignal لهذا الطلب.");
    return;
  }

  const details = getNotificationDetails(order, orderId);
  for (let index = 0; index < recipients.length; index += 20000) {
    const externalIds = recipients.slice(index, index + 20000);
    const response = await fetch("https://api.onesignal.com/notifications", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Key ${oneSignalRestApiKey.value()}`,
      },
      body: JSON.stringify({
        app_id: ONE_SIGNAL_APP_ID,
        target_channel: "push",
        include_aliases: { external_id: externalIds },
        headings: { ar: details.title },
        contents: { ar: details.body },
        url: `${DRIVER_APP_URL}?orderId=${encodeURIComponent(String(orderId))}`,
        chrome_web_icon: `${DRIVER_APP_URL}icon-192.png`,
        data: {
          orderId: String(orderId),
          area: details.area,
          destination: details.destination,
        },
      }),
    });

    const responseText = await response.text();
    if (!response.ok) {
      throw new Error(
        `OneSignal request failed (${response.status}): ${responseText.slice(0, 1000)}`
      );
    }

    const result = responseText ? JSON.parse(responseText) : {};
    if (result.errors) {
      console.error("OneSignal accepted the request with errors:", result.errors);
    } else if (!result.id) {
      console.warn("OneSignal returned no message ID; no subscribed endpoint may match.");
    } else {
      console.log(`OneSignal accepted order notification ${result.id}.`);
    }
  }
}

exports.sendOrderNotification = onValueWritten(
  {
    ref: "/orders/{orderId}",
    region: "us-central1",
    secrets: [oneSignalRestApiKey],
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

    await sendOneSignalNotifications(order, event.params.orderId);
  }
);
