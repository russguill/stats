// Garmin Connect Personal API client.
// Token: POST your key to the token endpoint, get back a 24-hour JWT as plain text.
// Data: GET personal.connectapi.garmin.com with "Authorization: Bearer <token>".

import { getState, setStateStmt } from './db.js';

const BASE = 'https://personal.connectapi.garmin.com';
const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';

export class GarminError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function jwtExpiry(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(atob(payload.padEnd(payload.length + ((4 - (payload.length % 4)) % 4), '=')));
    return typeof json.exp === 'number' ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

async function exchangeKey(apiKey) {
  const res = await fetch(BASE + TOKEN_PATH, {
    method: 'POST',
    headers: { Authorization: `ApiKey ${apiKey}`, Accept: '*/*' },
  });
  const body = (await res.text()).trim();
  if (!res.ok) throw new GarminError(`Token exchange failed (${res.status})`, res.status);
  // The body is normally the bare token. Handle a JSON wrapper too, just in case.
  let token = body;
  if (body.startsWith('{')) {
    const j = JSON.parse(body);
    token = j.access_token || j.accessToken || j.token || '';
  }
  token = token.replace(/^"|"$/g, '');
  if (!token) throw new GarminError('Token exchange returned no token', res.status);
  return token;
}

export class Garmin {
  constructor(env) {
    this.env = env;
    this.db = env.DB;
    this.token = null;
    this.calls = 0;
  }

  async getToken(force = false) {
    if (!this.env.GARMIN_API_KEY) throw new GarminError('GARMIN_API_KEY secret is not set', 0);
    if (!force && this.token) return this.token;
    if (!force) {
      const cached = await getState(this.db, 'token');
      const exp = Number(await getState(this.db, 'token_exp')) || 0;
      // Reuse a cached token while it has more than 30 minutes left.
      if (cached && exp - Date.now() > 30 * 60 * 1000) {
        this.token = cached;
        return cached;
      }
    }
    const token = await exchangeKey(this.env.GARMIN_API_KEY);
    this.calls++;
    const exp = jwtExpiry(token) || Date.now() + 23 * 60 * 60 * 1000;
    await this.db.batch([setStateStmt(this.db, 'token', token), setStateStmt(this.db, 'token_exp', exp)]);
    this.token = token;
    return token;
  }

  async get(path, params) {
    const url = new URL(BASE + path);
    if (params) for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.getToken(attempt > 0);
      this.calls++;
      // Garmin can answer 406 to "Accept: application/json", so ask for anything.
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: '*/*' } });
      if (res.status === 401 && attempt === 0) continue; // token expired early: renew once
      if (res.status === 204) return null;
      if (!res.ok) throw new GarminError(`${path} answered ${res.status}`, res.status);
      const text = await res.text();
      if (!text) return null;
      try {
        return JSON.parse(text);
      } catch {
        throw new GarminError(`${path} returned something other than JSON`, res.status);
      }
    }
    throw new GarminError(`${path} kept answering 401`, 401);
  }

  // Each method covers a date range. Ranges are kept at 28 days or less,
  // which fits every endpoint's documented limit.
  dailySummaries(from, to) {
    return this.get('/usersummary-service/v2/dailysummaries', { startDate: from, endDate: to });
  }
  sleepSummaries(from, to) {
    return this.get('/sleep-service/sleep/dailySleepSummariesByDate', { startDate: from, endDate: to });
  }
  hrv(from, to) {
    return this.get(`/hrv-service/hrv/daily/${from}/${to}`);
  }
  // Lists only days with a weigh-in, and has no limit on the range.
  weight(from, to) {
    return this.get(`/weight-service/weight/range/${from}/${to}`);
  }
  stress(from, to) {
    return this.get(`/usersummary-service/stats/stress/daily/${from}/${to}`);
  }
  bodyBattery(from, to) {
    return this.get('/wellness-service/wellness/bodyBattery/reports/daily', { startDate: from, endDate: to });
  }
  heartRate(date) {
    return this.get('/wellness-service/wellness/dailyHeartRate', { date });
  }
  activities(from, to, limit = 25) {
    return this.get('/activitylist-service/activities/search/activities', {
      start: 0, limit, startDate: from, endDate: to,
    });
  }
}
