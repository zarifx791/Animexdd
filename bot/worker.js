'use strict';

// Queue monitor scaffold. Provider discovery adapters are intentionally disabled
// until an authorized provider integration is implemented and reviewed.
const { createClient } = require('@supabase/supabase-js');

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const pollMs = Math.max(5000, Number(process.env.UPLOADER_POLL_MS || 15000));

if (!url || !key) {
  console.error('Worker requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
let stopping = false;
let lastSnapshot = '';

async function tick() {
  // Read-only monitoring: do not mutate queued jobs or write repeated audit rows.
  // No external URLs are fetched and no episodes are published in this scaffold.
  const { data: jobs, error } = await db.from('uploader_jobs')
    .select('id,anime_title,status,source_mode')
    .in('status', ['queued', 'paused', 'awaiting_approval'])
    .order('created_at', { ascending: true })
    .limit(50);
  if (error) throw error;

  const snapshot = (jobs || []).map(j => [j.id, j.status, j.source_mode].join(':')).join('|');
  if (snapshot !== lastSnapshot) {
    lastSnapshot = snapshot;
    console.log('Uploader queue snapshot:', (jobs || []).map(j => ({
      id: j.id, anime: j.anime_title, status: j.status, sourceMode: j.source_mode
    })));
  }
}

async function main() {
  console.log('Animexd uploader queue monitor started. Discovery and publishing are disabled.');
  while (!stopping) {
    try { await tick(); }
    catch (error) { console.error('Uploader monitor check failed:', error.message || error); }
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
}

process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });
main();
