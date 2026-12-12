'use strict';

// Queue worker scaffold. Provider discovery adapters are intentionally not enabled
// until an authorized provider's documented integration and hostnames are configured.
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

async function logEvent(jobId, type, message, details = {}) {
  const { error } = await db.from('uploader_audit_events').insert({
    job_id: jobId, actor_type: 'system', event_type: type, message, details
  });
  if (error) console.error('Could not write audit event:', error.message);
}

async function tick() {
  // This first worker only reports readiness and preserves durable queue state.
  // It does not fetch arbitrary websites, parse third-party pages, or publish episodes.
  const { data: jobs, error } = await db.from('uploader_jobs')
    .select('id,anime_title,status,source_mode,created_at')
    .in('status', ['queued'])
    .order('created_at', { ascending: true })
    .limit(10);
  if (error) throw error;
  if (!jobs?.length) return;
  const { data: providers, error: providerError } = await db.from('uploader_providers')
    .select('id,adapter_key,allowed_hosts')
    .eq('enabled', true).eq('permission_confirmed', true);
  if (providerError) throw providerError;

  for (const job of jobs) {
    const hasProvider = (providers || []).length > 0;
    await logEvent(job.id, 'worker_checked_job',
      hasProvider
        ? 'Approved provider configuration exists; discovery adapter execution is not enabled in this scaffold.'
        : 'Job is queued, but no authorized provider is enabled yet. No source discovery was attempted.',
      { enabled_provider_count: (providers || []).length, worker_stage: 'scaffold' });
  }
}

async function main() {
  console.log('Animexd uploader worker started. Provider adapters are disabled by default.');
  while (!stopping) {
    try { await tick(); }
    catch (error) { console.error('Uploader worker tick failed:', error.message || error); }
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
}
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });
main();
