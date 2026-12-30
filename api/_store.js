// Upstash Redis over REST in production, plain memory for local preview and tests.
const PREFIX = 'nodi:', TTL = 180 * 86400;
// Replaces a value only if nobody changed it since it was read.
const SWAP = "local c=redis.call('GET',KEYS[1]) if not c or string.match(c,'^%d+')~=ARGV[1] then return 0 end redis.call('SET',KEYS[1],ARGV[2],'EX',ARGV[3]) return 1";

export function findRedisEnv(env = process.env) {
  const pick = pattern => Object.keys(env).filter(k => pattern.test(k) && !/READ_ONLY/.test(k) && env[k]).map(k => env[k])[0];
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || pick(/(KV_REST_API_URL|REDIS_REST_URL)$/);
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || pick(/(KV_REST_API_TOKEN|REDIS_REST_TOKEN)$/);
  return url && token ? { url, token } : null;
}

export function redisStore({ url, token }) {
  const run = async (...command) => {
    const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(command), signal: AbortSignal.timeout(8000) });
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(`redis ${res.status} ${data.error || ''}`);
    return data.result;
  };
  return {
    get: key => run('GET', PREFIX + key),
    set: (key, value) => run('SET', PREFIX + key, value, 'EX', TTL),
    add: async (key, value) => await run('SET', PREFIX + key, value, 'EX', TTL, 'NX') === 'OK',
    swap: async (key, version, value, ttl = TTL) => await run('EVAL', SWAP, 1, PREFIX + key, String(version), value, ttl) === 1,
    drop: (...keys) => run('DEL', ...keys.map(k => PREFIX + k)),
    hit: async (key, seconds) => { const k = PREFIX + key, n = await run('INCR', k); if (n === 1) await run('EXPIRE', k, seconds); return n; },
  };
}

export function memoryStore() {
  const map = new Map(), hits = new Map();
  return {
    get: async key => map.get(key) ?? null,
    set: async (key, value) => { map.set(key, value); },
    add: async (key, value) => !map.has(key) && Boolean(map.set(key, value)),
    swap: async (key, version, value) => parseInt(map.get(key), 10) === version && Boolean(map.set(key, value)),
    drop: async (...keys) => { keys.forEach(k => map.delete(k)); },
    hit: async (key, seconds) => { const now = Date.now(), h = hits.get(key); if (!h || h.until < now) { hits.set(key, { n: 1, until: now + seconds * 1000 }); return 1; } return ++h.n; },
  };
}

let shared = null;
export function getStore() {
  if (shared) return shared;
  const env = findRedisEnv();
  if (env) return shared = redisStore(env);
  // Separate function instances do not share memory, so never pretend on Vercel.
  return process.env.VERCEL ? null : shared = memoryStore();
}
