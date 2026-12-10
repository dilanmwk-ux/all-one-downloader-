// Klien Upstash Redis (REST) yang dipakai fitur akun.
export function redisConfig() {
  const base = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return base && token ? { base: base.replace(/\/$/, ''), token } : null;
}

// Jalankan satu atau beberapa perintah sekaligus: redis(['GET', 'k'], ['INCR', 'n'])
// Mengembalikan array hasil sesuai urutan perintah. Melempar error kalau gagal.
export async function redis(...commands) {
  const cfg = redisConfig();
  if (!cfg) throw new Error('Redis belum dikonfigurasi');
  const res = await fetch(`${cfg.base}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(4000)
  });
  if (!res.ok) throw new Error(`Upstash HTTP ${res.status}`);
  const out = await res.json();
  return out.map(item => {
    if (item?.error) throw new Error(item.error);
    return item?.result ?? null;
  });
}
