// Legacy FCM worker retained for old installations.
// New order notifications are delivered directly by app.js through the shared
// Firebase Realtime Database and forwarded to sw.js with postMessage.
// This file intentionally does not register an FCM background listener.
