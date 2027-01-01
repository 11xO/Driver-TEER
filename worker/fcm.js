const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/firebase.messaging',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/firebase.database',
].join(' ');
const TOKEN_REFRESH_MARGIN_MS = 60_000;

let cachedAccessToken = null;
const importedKeys = new Map();

function base64UrlEncode(input) {
  const bytes = input instanceof Uint8Array ? input : new TextEncoder().encode(input);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function pemToArrayBuffer(pem) {
  const body = pem
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function parseServiceAccount(raw) {
  if (!raw || typeof raw !== 'string') throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not configured.');
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must be valid JSON.'); }
  for (const field of ['project_id', 'client_email', 'private_key']) {
    if (typeof parsed?.[field] !== 'string' || !parsed[field].trim()) {
      throw new Error(`Service account JSON is missing "${field}".`);
    }
  }
  return {
    projectId: parsed.project_id.trim(),
    clientEmail: parsed.client_email.trim(),
    privateKey: parsed.private_key.replaceAll('\\n', '\n'),
    tokenUri: typeof parsed.token_uri === 'string' && parsed.token_uri.startsWith('https://')
      ? parsed.token_uri
      : GOOGLE_OAUTH_TOKEN_URL,
  };
}

async function importPrivateKey(pem) {
  const existing = importedKeys.get(pem);
  if (existing) return existing;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(pem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  importedKeys.set(pem, key);
  return key;
}

export async function createServiceAccountJwt(serviceAccount, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(JSON.stringify({
    iss: serviceAccount.clientEmail,
    scope: OAUTH_SCOPES,
    aud: serviceAccount.tokenUri,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  }));
  const signingInput = `${header}.${claim}`;
  const key = await importPrivateKey(serviceAccount.privateKey);
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput)));
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export async function getAccessToken(serviceAccount, { fetchImpl = fetch, nowMs = Date.now, useCache = true } = {}) {
  const now = nowMs();
  if (
    useCache &&
    cachedAccessToken &&
    cachedAccessToken.clientEmail === serviceAccount.clientEmail &&
    cachedAccessToken.expiresAt > now + TOKEN_REFRESH_MARGIN_MS
  ) {
    return cachedAccessToken.token;
  }
  const assertion = await createServiceAccountJwt(serviceAccount, Math.floor(now / 1000));
  const response = await fetchImpl(serviceAccount.tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Failed to obtain Google OAuth token (${response.status}): ${detail.slice(0, 200)}`);
  }
  const data = await response.json();
  if (typeof data?.access_token !== 'string') throw new Error('OAuth response did not include access_token.');
  const expiresInMs = Math.max(60, Number(data.expires_in) || 3600) * 1000;
  if (useCache) {
    cachedAccessToken = {
      clientEmail: serviceAccount.clientEmail,
      token: data.access_token,
      expiresAt: now + expiresInMs,
    };
  }
  return data.access_token;
}

export function clearAccessTokenCache() {
  cachedAccessToken = null;
}

export function isInvalidTokenError(status, payload) {
  if (status !== 404 && status !== 400) return false;
  const details = Array.isArray(payload?.error?.details) ? payload.error.details : [];
  return details.some((item) => item?.errorCode === 'UNREGISTERED' || item?.errorCode === 'INVALID_ARGUMENT')
    || (status === 404 && payload?.error?.status === 'NOT_FOUND');
}

export function rtdbUrl(databaseUrl, segments) {
  const base = databaseUrl.replace(/\/+$/, '');
  const encodedPath = segments.map((segment) => encodeURIComponent(segment)).join('/');
  return `${base}/${encodedPath}.json`;
}

export async function readRtdb(databaseUrl, segments, accessToken, fetchImpl = fetch) {
  const response = await fetchImpl(rtdbUrl(databaseUrl, segments), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) throw new Error(`RTDB read failed (${response.status})`);
  return response.json();
}

export async function patchRtdb(databaseUrl, segments, value, accessToken, fetchImpl = fetch) {
  const response = await fetchImpl(rtdbUrl(databaseUrl, segments), {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(value),
  });
  if (!response.ok) throw new Error(`RTDB patch failed (${response.status})`);
  return response.json();
}

export async function batchClearStaleProviderTokens(databaseUrl, area, staleKeys, accessToken, fetchImpl = fetch) {
  const uniqueKeys = [...new Set((staleKeys || []).filter((k) => typeof k === 'string' && k.trim()))];
  if (!uniqueKeys.length) return null;
  const updates = {};
  for (const key of uniqueKeys) {
    updates[`${key}/fcmToken`] = null;
    updates[`${key}/fcmTokenUpdatedAt`] = null;
    updates[`${key}/fcmTopic`] = null;
  }
  return patchRtdb(databaseUrl, ['providers', area], updates, accessToken, fetchImpl);
}

export async function batchClearStaleAdminTokens(databaseUrl, staleKeys, accessToken, fetchImpl = fetch) {
  const uniqueKeys = [...new Set((staleKeys || []).filter((k) => typeof k === 'string' && k.trim()))];
  if (!uniqueKeys.length) return null;
  const updates = {};
  for (const key of uniqueKeys) {
    updates[key] = null;
  }
  return patchRtdb(databaseUrl, ['admin_push_tokens'], updates, accessToken, fetchImpl);
}

export async function batchClearStaleCustomerTokens(databaseUrl, stalePhones, accessToken, fetchImpl = fetch) {
  const uniquePhones = [...new Set((stalePhones || []).filter((p) => typeof p === 'string' && p.trim()))];
  if (!uniquePhones.length) return null;
  const updates = {};
  for (const phone of uniquePhones) {
    updates[`${phone}/fcmToken`] = null;
    updates[`${phone}/fcmTokenUpdatedAt`] = null;
  }
  return patchRtdb(databaseUrl, ['customers'], updates, accessToken, fetchImpl);
}

export async function sendFcmV1({ projectId, accessToken, message, fetchImpl = fetch }) {
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(message),
  });
  if (response.ok) return { ok: true, status: response.status, invalidToken: false };
  const payload = await response.json().catch(() => ({}));
  return {
    ok: false,
    status: response.status,
    invalidToken: isInvalidTokenError(response.status, payload),
    code: payload?.error?.status || 'UNKNOWN',
  };
}

export async function subscribeTokenToTopic({ projectId, accessToken, token, topic, fetchImpl = fetch }) {
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/registrations/${encodeURIComponent(token)}/topicSubscriptions?topicName=${encodeURIComponent(topic)}`;
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  if (response.ok || response.status === 409) {
    return { ok: true, status: response.status, invalidToken: false };
  }
  const payload = await response.json().catch(() => ({}));
  return {
    ok: false,
    status: response.status,
    invalidToken: isInvalidTokenError(response.status, payload),
    code: payload?.error?.status || 'UNKNOWN',
  };
}

export async function unsubscribeTokenFromTopic({ projectId, accessToken, token, topic, fetchImpl = fetch }) {
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/registrations/${encodeURIComponent(token)}/topicSubscriptions/${encodeURIComponent(topic)}`;
  const response = await fetchImpl(endpoint, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (response.ok || response.status === 404) {
    return { ok: true, status: response.status, invalidToken: false };
  }
  const payload = await response.json().catch(() => ({}));
  return {
    ok: false,
    status: response.status,
    invalidToken: isInvalidTokenError(response.status, payload),
    code: payload?.error?.status || 'UNKNOWN',
  };
}
