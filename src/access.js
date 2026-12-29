// Second lock behind Cloudflare Access.
//
// Access already blocks anyone who isn't you before a request reaches the Worker.
// As a backstop, the API refuses any request that didn't come through Access.
// If ACCESS_TEAM_DOMAIN and ACCESS_AUD are set, it also checks the sign-in
// token's signature and audience against your Access application.

let certCache = { domain: null, keys: null, fetched: 0 };

function b64urlToBytes(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/').padEnd(s.length + ((4 - (s.length % 4)) % 4), '=');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function getKeys(domain) {
  const fresh = Date.now() - certCache.fetched < 60 * 60 * 1000;
  if (certCache.domain === domain && certCache.keys && fresh) return certCache.keys;
  const res = await fetch(`https://${domain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error('Could not load Access signing keys');
  const { keys } = await res.json();
  certCache = { domain, keys, fetched: Date.now() };
  return keys;
}

async function verifyJwt(token, domain, aud) {
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) return false;
  const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(h)));
  const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(p)));
  const jwk = (await getKeys(domain)).find((k) => k.kid === header.kid);
  if (!jwk) return false;
  const key = await crypto.subtle.importKey(
    'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']
  );
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`)
  );
  if (!ok) return false;
  const now = Date.now() / 1000;
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  return payload.exp > now && auds.includes(aud) && payload.iss === `https://${domain}`;
}

export async function isAllowed(request, env) {
  // Local testing only: `wrangler dev` reads LOCAL_DEV=1 from a .dev.vars file,
  // which never gets deployed (it's in .gitignore).
  if (env.LOCAL_DEV === '1') return true;

  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) return false;

  const domain = (env.ACCESS_TEAM_DOMAIN || '').trim();
  const aud = (env.ACCESS_AUD || '').trim();
  if (!domain || !aud) return true; // Access sent its token; full check not configured yet

  try {
    return await verifyJwt(token, domain, aud);
  } catch {
    return false;
  }
}
