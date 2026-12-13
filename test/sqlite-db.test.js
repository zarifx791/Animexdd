'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'animexd-uploader-'));
process.env.UPLOADER_SQLITE_PATH = path.join(tempDir, 'uploader.sqlite');
const db = require('../bot/sqlite-db');

test('SQLite uploader supports boolean filters, JSON fields, and timestamped jobs/candidates', async t => {
  t.after(() => {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
    delete process.env.UPLOADER_SQLITE_PATH;
  });

  const providers = await db.from('uploader_providers')
    .select('id,allowed_hosts,enabled,permission_confirmed')
    .eq('permission_confirmed', true);
  assert.equal(providers.error, null);
  assert.ok(providers.data.some(p => p.id === 'aniembed' && p.enabled === true));
  assert.deepEqual(providers.data.find(p => p.id === 'aniembed').allowed_hosts, ['aniembed.se']);

  const jobId = 'job_test_sqlite_001';
  const inserted = await db.from('uploader_jobs').insert({
    id: jobId, anime_title: 'Example Anime', job_scope: 'full_anime',
    source_mode: 'automatic', publish_mode: 'approval', status: 'queued',
    options: { origin: 'test' }
  });
  assert.equal(inserted.error, null);

  const job = await db.from('uploader_jobs').select('*').eq('id', jobId).maybeSingle();
  assert.equal(job.error, null);
  assert.deepEqual(job.data.options, { origin: 'test' });
  assert.ok(job.data.created_at);
  assert.ok(job.data.updated_at);

  const candidate = await db.from('uploader_candidates').upsert({
    id: 'cand_0123456789abcdef0123456789abcdef',
    job_id: jobId, provider_id: 'aniembed', episode_number: 1,
    source_url: 'https://aniembed.se/e/123/1', source_host: 'aniembed.se',
    idempotency_key: 'sqlite-test-key', metadata: { anilistId: 123 },
    review_status: 'pending', validation_status: 'needs_review'
  }, { onConflict: 'idempotency_key', ignoreDuplicates: true });
  assert.equal(candidate.error, null);

  const updated = await db.from('uploader_candidates')
    .update({ review_status: 'approved' })
    .eq('id', 'cand_0123456789abcdef0123456789abcdef')
    .eq('review_status', 'pending')
    .select('id,review_status').maybeSingle();
  assert.equal(updated.error, null);
  assert.equal(updated.data.review_status, 'approved');
});
