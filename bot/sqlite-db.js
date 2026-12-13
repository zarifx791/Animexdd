'use strict';

// SQLite-backed storage for Smart Uploader only.
// The main Animexd catalogue/media can continue using its existing storage.
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const filename = path.resolve(process.env.UPLOADER_SQLITE_PATH || './data/animexd-uploader.sqlite');
fs.mkdirSync(path.dirname(filename), { recursive: true });
const sqlite = new Database(filename);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('busy_timeout = 5000');

sqlite.exec(`
CREATE TABLE IF NOT EXISTS uploader_providers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, adapter_key TEXT NOT NULL UNIQUE,
  allowed_hosts TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
  permission_confirmed INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS uploader_jobs (
  id TEXT PRIMARY KEY, anime_title TEXT NOT NULL, anime_series_id TEXT,
  job_scope TEXT NOT NULL CHECK(job_scope IN ('full_anime','season')),
  season_number INTEGER, source_mode TEXT NOT NULL CHECK(source_mode IN ('automatic','manual','both')),
  manual_source_url TEXT, publish_mode TEXT NOT NULL DEFAULT 'approval',
  status TEXT NOT NULL DEFAULT 'queued', requested_by TEXT,
  total_candidates INTEGER NOT NULL DEFAULT 0, approved_count INTEGER NOT NULL DEFAULT 0,
  published_count INTEGER NOT NULL DEFAULT 0, rejected_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0, options TEXT NOT NULL DEFAULT '{}',
  last_error TEXT, started_at TEXT, finished_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS uploader_jobs_status_created_idx ON uploader_jobs(status, created_at);
CREATE TABLE IF NOT EXISTS uploader_candidates (
  id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES uploader_jobs(id) ON DELETE CASCADE,
  provider_id TEXT REFERENCES uploader_providers(id) ON DELETE SET NULL,
  episode_number REAL, episode_title TEXT NOT NULL DEFAULT '', language_label TEXT NOT NULL DEFAULT '',
  season_number INTEGER, source_url TEXT NOT NULL, source_host TEXT NOT NULL,
  video_mode TEXT NOT NULL DEFAULT 'embed', validation_status TEXT NOT NULL DEFAULT 'needs_review',
  review_status TEXT NOT NULL DEFAULT 'pending', published_episode_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE, metadata TEXT NOT NULL DEFAULT '{}',
  validation_message TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS uploader_candidates_job_review_idx ON uploader_candidates(job_id, review_status, created_at);
CREATE INDEX IF NOT EXISTS uploader_candidates_job_episode_idx ON uploader_candidates(job_id, episode_number);
CREATE TABLE IF NOT EXISTS uploader_audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT REFERENCES uploader_jobs(id) ON DELETE SET NULL,
  candidate_id TEXT REFERENCES uploader_candidates(id) ON DELETE SET NULL,
  actor_type TEXT NOT NULL, actor_id TEXT, event_type TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS uploader_audit_job_created_idx ON uploader_audit_events(job_id, created_at);
`);

const now = new Date().toISOString();
const seed = sqlite.prepare(`INSERT INTO uploader_providers
(id,name,adapter_key,allowed_hosts,enabled,permission_confirmed,notes,created_at,updated_at)
VALUES (@id,@name,@adapter_key,@allowed_hosts,@enabled,@permission_confirmed,@notes,@created_at,@updated_at)
ON CONFLICT(id) DO UPDATE SET name=excluded.name, adapter_key=excluded.adapter_key,
allowed_hosts=excluded.allowed_hosts, permission_confirmed=excluded.permission_confirmed,
notes=excluded.notes, updated_at=excluded.updated_at`);
seed.run({ id:'animehd', name:'AnimeHD', adapter_key:'animehd', allowed_hosts:JSON.stringify(['animahd.com']),
  enabled:0, permission_confirmed:1, notes:'Owner-confirmed permission. Automatic adapter pending supported integration details.',
  created_at:now, updated_at:now });
seed.run({ id:'aniembed', name:'AniEmbed', adapter_key:'aniembed', allowed_hosts:JSON.stringify(['aniembed.se']),
  enabled:1, permission_confirmed:1, notes:'Documented embed candidate generation only; playback is not verified and admin review is required.',
  created_at:now, updated_at:now });

const JSON_COLUMNS = new Set(['options','metadata','details']);
const ARRAY_COLUMNS = new Set(['allowed_hosts']);
const BOOL_COLUMNS = new Set(['enabled','permission_confirmed']);
function encodeValue(column, value) {
  if (JSON_COLUMNS.has(column) || ARRAY_COLUMNS.has(column)) return JSON.stringify(value ?? (ARRAY_COLUMNS.has(column) ? [] : {}));
  if (BOOL_COLUMNS.has(column)) return value ? 1 : 0;
  return value;
}
function decodeRow(row) {
  if (!row) return row;
  const out = { ...row };
  for (const key of Object.keys(out)) {
    if (JSON_COLUMNS.has(key) || ARRAY_COLUMNS.has(key)) {
      try { out[key] = JSON.parse(out[key]); } catch { out[key] = JSON_COLUMNS.has(key) ? {} : []; }
    } else if (BOOL_COLUMNS.has(key)) out[key] = Boolean(out[key]);
  }
  return out;
}
function quoteIdentifier(value) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(value)) throw new Error('Invalid database column.');
  return '"' + value + '"';
}

class Query {
  constructor(table) {
    if (!['uploader_providers','uploader_jobs','uploader_candidates','uploader_audit_events'].includes(table)) {
      throw new Error('Unknown uploader table.');
    }
    this.table = table; this.action = 'select'; this.columns = '*'; this.values = null;
    this.filters = []; this.sort = null; this.max = null; this.returning = false;
    this.countMode = false; this.head = false; this.conflict = null; this.ignoreDuplicates = false;
  }
  select(columns='*', options={}) {
    this.columns = columns || '*'; this.returning = this.action !== 'select';
    this.countMode = options.count === 'exact'; this.head = options.head === true;
    return this;
  }
  withTimestamps(row) {
    const now = new Date().toISOString();
    const value = { ...row };
    if (['uploader_jobs', 'uploader_candidates'].includes(this.table)) {
      if (!value.created_at) value.created_at = now;
      if (!value.updated_at) value.updated_at = now;
    }
    return value;
  }
  insert(values) { this.action='insert'; this.values=(Array.isArray(values)?values:[values]).map(row=>this.withTimestamps(row)); return this; }
  upsert(values, options={}) { this.action='upsert'; this.values=(Array.isArray(values)?values:[values]).map(row=>this.withTimestamps(row)); this.conflict=options.onConflict || 'id'; this.ignoreDuplicates=options.ignoreDuplicates===true; return this; }
  update(values) { this.action='update'; this.values=values; return this; }
  delete() { this.action='delete'; return this; }
  eq(column,value) { this.filters.push([column,value]); return this; }
  order(column,options={}) { this.sort=[column,options.ascending===false?'DESC':'ASC']; return this; }
  limit(value) { this.max=Math.max(0,Math.min(10000,Number(value)||0)); return this; }
  maybeSingle() { return this.execute(true); }
  single() { return this.execute(true); }
  then(resolve,reject) { return this.execute(false).then(resolve,reject); }
  async execute(single) {
    try {
      const where = this.filters.length ? ' WHERE '+this.filters.map(([k])=>quoteIdentifier(k)+' = ?').join(' AND ') : '';
      const params = this.filters.map(([column,v])=>encodeValue(column,v));
      let data = null, count = null;
      if (this.action === 'select') {
        const countRow = this.countMode ? sqlite.prepare('SELECT COUNT(*) AS n FROM '+this.table+where).get(...params) : null;
        count = countRow ? countRow.n : null;
        const cols = this.head ? '1' : (this.columns === '*' ? '*' : this.columns.split(',').map(s=>quoteIdentifier(s.trim())).join(','));
        let sql = 'SELECT '+cols+' FROM '+this.table+where;
        if (this.sort) sql += ' ORDER BY '+quoteIdentifier(this.sort[0])+' '+this.sort[1];
        if (this.max !== null) sql += ' LIMIT '+this.max;
        data = this.head ? [] : sqlite.prepare(sql).all(...params).map(decodeRow);
      } else if (this.action === 'insert' || this.action === 'upsert') {
        const rows = this.values || [];
        const run = sqlite.transaction(() => rows.map(row => {
          const keys=Object.keys(row); const cols=keys.map(quoteIdentifier).join(',');
          const vals=keys.map(k=>encodeValue(k,row[k]));
          let sql='INSERT '+(this.action==='upsert' && this.ignoreDuplicates?'OR IGNORE ':'')+'INTO '+this.table+' ('+cols+') VALUES ('+keys.map(()=>'?').join(',')+')';
          if (this.action==='upsert' && !this.ignoreDuplicates) {
            const updates=keys.filter(k=>k!==this.conflict).map(k=>quoteIdentifier(k)+'=excluded.'+quoteIdentifier(k));
            sql+=' ON CONFLICT('+quoteIdentifier(this.conflict)+') DO UPDATE SET '+(updates.length?updates.join(','):'DO NOTHING');
          } else if (this.action==='upsert') sql+=' ON CONFLICT('+quoteIdentifier(this.conflict)+') DO NOTHING';
          const info=sqlite.prepare(sql).run(...vals);
          return info.changes ? row : null;
        }));
        const inserted=run().filter(Boolean);
        data=this.returning?inserted.map(decodeRow):null;
      } else if (this.action === 'update') {
        const keys=Object.keys(this.values||{});
        const sets=keys.map(k=>quoteIdentifier(k)+' = ?').join(',');
        const vals=keys.map(k=>encodeValue(k,this.values[k]));
        const info=sqlite.prepare('UPDATE '+this.table+' SET '+sets+where).run(...vals,...params);
        if (this.returning && info.changes) {
          const rows=sqlite.prepare('UPDATE '+this.table+' SET '+sets+where+' RETURNING *').all(...vals,...params).map(decodeRow);
          data=rows.length ? rows.map(row => {
            if (this.columns === '*') return row;
            const selected = {};
            for (const column of this.columns.split(',').map(value => value.trim())) selected[column] = row[column];
            return selected;
          }) : null;
        }
      } else if (this.action === 'delete') {
        const info=sqlite.prepare('DELETE FROM '+this.table+where).run(...params);
        data={ count:info.changes };
      }
      if (single) {
        const item=Array.isArray(data)?(data[0]||null):data;
        return { data:item, error:null, count };
      }
      return { data, error:null, count };
    } catch (error) {
      return { data:null, error, count:null };
    }
  }
}

const db = Object.freeze({ from: table => new Query(table), close: () => sqlite.close(), filename });
module.exports = db;
