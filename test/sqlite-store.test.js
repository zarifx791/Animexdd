'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'animexd-uploader-'));
process.env.UPLOADER_SQLITE_PATH = path.join(dir, 'uploader.sqlite');
const db = require('../bot/sqlite-db');

test('SQLite uploader store seeds providers and supports the bot/worker query patterns', async () => {
  const providers = await db.from('uploader_providers')
    .select('id,allowed_hosts,enabled,permission_confirmed').eq('id', 'aniembed').maybeSingle();
  assert.equal(providers.error, null);
  assert.deepEqual(providers.data.allowed_hosts, ['aniembed.se']);
  assert.equal(providers.data.enabled, true);
  assert.equal(providers.data.permission_confirmed, true);

  const job = {
    id: 'job_test123456', anime_title: 'Example Anime', job_scope: 'full_anime',
    season_number: null, source_mode: 'automatic', manual_source_url: null,
    publish_mode: 'approval', status: 'queued', requested_by: '12345',
    options: { language: 'sub' }
  };
  const inserted = await db.from('uploader_jobs').insert(job);
  assert.equal(inserted.error, null);

  const candidate = {
    id: 'cand_0123456789abcdef0123456789abcdef', job_id: job.id,
    provider_id: 'aniembed', episode_number: 1, episode_title: 'Episode 1',
    language_label: 'Sub', source_url: 'https://aniembed.se/e/123/1',
    source_host: 'aniembed.se', video_mode: 'embed', validation_status: 'needs_review',
    review_status: 'pending', idempotency_key: 'test-idempotency-key',
    metadata: { anilistId: 123 }
  };
  const upserted = await db.from('uploader_candidates').upsert([candidate], {
    onConflict: 'idempotency_key', ignoreDuplicates: true
  });
  assert.equal(upserted.error, null);

  const count = await db.from('uploader_candidates')
    .select('id', { count: 'exact', head: true }).eq('job_id', job.id);
  assert.equal(count.count, 1);

  const changed = await db.from('uploader_candidates')
    .update({ review_status: 'approved', updated_at: new Date().toISOString() })
    .eq('id', candidate.id).eq('review_status', 'pending')
    .select('id,review_status').maybeSingle();
  assert.equal(changed.error, null);
  assert.equal(changed.data.review_status, 'approved');

  const audit = await db.from('uploader_audit_events').insert({
    job_id: job.id, candidate_id: candidate.id, actor_type: 'admin',
    actor_id: 'test-admin', event_type: 'candidate_approved', message: 'Reviewed.'
  });
  assert.equal(audit.error, null);

  const auditRows = await db.from('uploader_audit_events')
    .select('*').eq('job_id', job.id).limit(5);
  assert.equal(auditRows.data.length, 1);
  assert.equal(auditRows.data[0].event_type, 'candidate_approved');

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
