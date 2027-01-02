const express = require('express');
const session = require('express-session');
const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('node:child_process');
const { createClient } = require('@supabase/supabase-js');
const trendingManager = require('./bot/trending-manager');

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || '').trim();
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const BUCKET = 'animexd-media';

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variable.');
  process.exit(1);
}
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const uploaderDb = supabase;

const anilistMetadata = require('./bot/providers/anilist-metadata');
const discoveryRate = new Map();

app.use(express.json({ limit: '2mb' }));

// Telegram webhook: avoids a permanent getUpdates polling process on Render Free.
const TELEGRAM_WEBHOOK_PATH = '/telegram/webhook';
const telegramWebhookSecret = crypto.createHash('sha256')
  .update(SESSION_SECRET + ':animexd-telegram-webhook').digest('hex');
if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_ADMIN_IDS) {
  const telegramBot = require('./bot/telegram');
  app.post(TELEGRAM_WEBHOOK_PATH, async (req, res) => {
    const updateId = Number.isInteger(req.body?.update_id) ? req.body.update_id : null;
    const supplied = req.get('X-Telegram-Bot-Api-Secret-Token') || '';
    const expected = Buffer.from(telegramWebhookSecret);
    const actual = Buffer.from(supplied);
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
      console.warn('Telegram webhook rejected: invalid secret token.');
      return res.sendStatus(401);
    }
    console.info('Telegram webhook update received:', {
      updateId,
      hasMessage: Boolean(req.body?.message),
      hasText: Boolean(req.body?.message?.text)
    });
    try {
      await telegramBot.handleUpdate(req.body);
      console.info('Telegram webhook update handled:', updateId);
      res.sendStatus(200);
    } catch (error) {
      console.error('Telegram webhook update failed:', {
        updateId,
        message: error.message || String(error)
      });
      res.sendStatus(500);
    }
  });
  telegramBot.initializeWebhook(
    'https://animexdd.onrender.com' + TELEGRAM_WEBHOOK_PATH,
    telegramWebhookSecret
  ).catch(error => console.error('Telegram webhook setup failed:', error.message || error));
}
async function refreshHomepageTrendingIfEnabled() {
  try {
    const settings = await trendingManager.getSettings(supabase);
    if (!settings.auto_enabled) return;
    const result = await trendingManager.refreshTrending(supabase);
    console.info('Homepage trending refreshed:', result);
  } catch (error) {
    console.warn('Homepage trending refresh failed:', error.message || error);
  }
}
// Refresh public AniList metadata on startup and every six hours while enabled.
const trendingStartupTimer = setTimeout(refreshHomepageTrendingIfEnabled, 45 * 1000);
if (typeof trendingStartupTimer.unref === 'function') trendingStartupTimer.unref();
const trendingInterval = setInterval(refreshHomepageTrendingIfEnabled, 6 * 60 * 60 * 1000);
if (typeof trendingInterval.unref === 'function') trendingInterval.unref();

app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 8 *  60 * 60 * 1000 }
}));

const ADMIN_ROUTE = process.env.ADMIN_ROUTE || '/manage-animexd-7f3c9b2d';
app.get('/admin.html', (_req, res) => res.status(404).send('Not found'));
app.get(ADMIN_ROUTE, (_req, res) => res.sendFile(path.join(__dirname, 'private-admin.html')));
app.use(express.static(path.join(__dirname, 'public')));

const adminOnly = (req, res, next) =>
  req.session && req.session.isAdmin ? next() : res.status(401).json({ error: 'Please log in as admin.' });

const videoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.originalname)) cb(null, true);
    else cb(new Error('Video file only (MP4, WEBM, MOV).'));
  }
});
const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 9 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(jpeg|png|webp|gif|avif)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error('Choose JPG, PNG, WEBP, GIF or AVIF images only.'));
  }
});

function extOf(name) {
  return path.extname(name || '').slice(0, 10).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
}
async function uploadObject(file, folder) {
  const objectPath = folder + '/' + crypto.randomUUID() + extOf(file.originalname);
  const { error } = await supabase.storage.from(BUCKET).upload(objectPath, file.buffer, {
    contentType: file.mimetype || 'application/octet-stream',
    upsert: false
  });
  if (error) throw error;
  return 'storage://' + objectPath;
}
async function publicUrl(value) {
  if (!value || typeof value !== 'string' || !value.startsWith('storage://')) return value || '';
  const objectPath = value.slice('storage://'.length);
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(objectPath, 60 * 60);
  if (error) {
    console.error('Could not sign storage URL:', error.message);
    return '';
  }
  return data.signedUrl;
}
async function presentAnime(row) {
  const shots = Array.isArray(row.screenshots) ? row.screenshots : [];
  return {
    id: row.id, title: row.title, poster: await publicUrl(row.poster),
    overview: row.overview || '', year: row.year || '', studio: row.studio || '',
    writer: row.writer || '', genre: row.genre || '', language: row.language || '',
    screenshots: await Promise.all(shots.map(publicUrl)), createdAt: row.created_at
  };
}
async function presentEpisode(row) {
  const url = await publicUrl(row.video_url);
  return {
    id: row.id, title: row.title, description: row.description || '',
    seriesId: row.series_id || '', videoUrl: url, downloadUrl: url,
    videoProvider: row.video_provider || 'direct', videoMode: row.video_mode || 'direct',
    published: row.published, createdAt: row.created_at
  };
}
async function getAnimeRows() {
  const { data, error } = await supabase.from('anime_series').select('*').order('created_at', { ascending: false });
  if (error) throw error;
  const rows = data || [];
  const { data: settings, error: settingsError } = await supabase.from('anime_home_settings')
    .select('auto_enabled').eq('id', 'home').maybeSingle();
  if (settingsError) {
    if (['42P01', 'PGRST205'].includes(settingsError.code)) {
      console.warn('Homepage trending migration is not applied; using normal catalogue order.');
      return rows;
    }
    throw settingsError;
  }
  if (!settings?.auto_enabled) return rows;
  const { data: ranking, error: rankingError } = await supabase.from('anime_home_ranking')
    .select('series_id,rank').order('rank', { ascending: true });
  if (rankingError) {
    if (['42P01', 'PGRST205'].includes(rankingError.code)) {
      console.warn('Homepage trending ranking table is unavailable; using normal catalogue order.');
      return rows;
    }
    throw rankingError;
  }
  const rankById = new Map((ranking || []).map(item => [item.series_id, Number(item.rank)]));
  return rows.sort((a, b) => {
    const ar = rankById.get(a.id);
    const br = rankById.get(b.id);
    if (ar != null && br != null) return ar - br;
    if (ar != null) return -1;
    if (br != null) return 1;
    return new Date(b.created_at || 0) - new Date(a.created_at || 0);
  });
}
async function getEpisodeRows(publishedOnly = false) {
  let query = supabase.from('episodes').select('*').order('created_at', { ascending: false });
  if (publishedOnly) query = query.eq('published', true);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}
const newId = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');

app.get('/api/anime', async (_req, res, next) => {
  try { res.json(await Promise.all((await getAnimeRows()).map(presentAnime))); }
  catch (e) { next(e); }
});
app.get('/api/discover/anime', async (req, res, next) => {
  try {
    const query = String(req.query.q || '').trim().slice(0, 100);
    if (!query) return res.status(400).json({ error: 'Search title is required.' });
    const now = Date.now();
    const key = String(req.ip || req.socket?.remoteAddress || 'unknown');
    let state = discoveryRate.get(key);
    if (!state || now - state.startedAt >= 60_000) {
      state = { startedAt: now, count: 0 };
      discoveryRate.set(key, state);
    }
    state.count += 1;
    if (state.count > 12) return res.status(429).json({ error: 'Too many searches. Please wait a minute.' });
    if (discoveryRate.size > 2000) {
      for (const [ip, item] of discoveryRate) if (now - item.startedAt >= 60_000) discoveryRate.delete(ip);
    }
    const page = Number(req.query.page || 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000) {
      return res.status(400).json({ error: 'Page must be a number between 1 and 1000.' });
    }
    const result = await anilistMetadata.searchAnimePage(query, page);
    res.set('Cache-Control', 'public, max-age=180');
    res.json(result);
  } catch (error) { next(error); }
});

app.get('/api/discover/anime/:id', async (req, res, next) => {
  try {
    const item = await anilistMetadata.getAnimeDetails(req.params.id);
    res.set('Cache-Control', 'public, max-age=3600');
    res.json(item);
  } catch (error) { next(error); }
});

app.get('/api/anime/:id', async (req, res, next) => {
  try {
    const { data, error } = await supabase.from('anime_series').select('*').eq('id', req.params.id).maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Anime not found.' });
    const { data: eps, error: epError } = await supabase.from('episodes').select('*')
      .eq('series_id', req.params.id).eq('published', true).order('created_at', { ascending: true });
    if (epError) throw epError;
    res.json({ ...(await presentAnime(data)), episodes: await Promise.all((eps || []).map(presentEpisode)) });
  } catch (e) { next(e); }
});


async function presentManga(row, includeChapters = false) {
  const result = {
    id: row.id, title: row.title, poster: await publicUrl(row.poster),
    overview: row.overview || '', author: row.author || '', genre: row.genre || '',
    published: row.published !== false, createdAt: row.created_at
  };
  if (includeChapters) {
    const { data, error } = await supabase.from('manga_chapters').select('*')
      .eq('manga_id', row.id).eq('published', true).order('chapter_number', { ascending: true });
    if (error) throw error;
    result.chapters = (data || []).map(ch => ({
      id: ch.id, number: Number(ch.chapter_number), title: ch.title,
      readerUrl: ch.reader_url, readerMode: ch.reader_mode, createdAt: ch.created_at
    }));
  }
  return result;
}

app.get('/api/manga', async (_req, res, next) => {
  try {
    const { data, error } = await supabase.from('manga_series').select('*')
      .eq('published', true).order('created_at', { ascending: false });
    if (error) throw error;
    res.json(await Promise.all((data || []).map(row => presentManga(row))));
  } catch (e) { next(e); }
});
app.get('/api/manga/:id', async (req, res, next) => {
  try {
    const { data, error } = await supabase.from('manga_series').select('*')
      .eq('id', req.params.id).eq('published', true).maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Manga not found.' });
    res.json(await presentManga(data, true));
  } catch (e) { next(e); }
});
app.get('/api/admin/manga', adminOnly, async (_req, res, next) => {
  try {
    const { data, error } = await supabase.from('manga_series').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    res.json(await Promise.all((data || []).map(row => presentManga(row))));
  } catch (e) { next(e); }
});
app.post('/api/admin/manga', adminOnly, imageUpload.single('posterFile'), async (req, res, next) => {
  try {
    const title = String(req.body.title || '').trim();
    if (!title) return res.status(400).json({ error: 'Manga title is required.' });
    const id = newId();
    let poster = String(req.body.poster || '').trim().slice(0, 1000);
    if (req.file) poster = await uploadObject(req.file, 'manga/' + id + '/poster');
    const row = {
      id, title: title.slice(0, 160), poster,
      overview: String(req.body.overview || '').trim().slice(0, 3000),
      author: String(req.body.author || '').trim().slice(0, 160),
      genre: String(req.body.genre || '').trim().slice(0, 300),
      published: req.body.published !== 'false'
    };
    const { data, error } = await supabase.from('manga_series').insert(row).select().single();
    if (error) throw error;
    res.status(201).json(await presentManga(data));
  } catch (e) { next(e); }
});
app.post('/api/admin/manga/:id/chapters/bulk', adminOnly, async (req, res, next) => {
  try {
    const mangaId = String(req.params.id || '').trim().slice(0, 100);
    const urls = Array.isArray(req.body?.urls) ? req.body.urls : [];
    const startNumber = Number(req.body?.startNumber);
    const step = Number(req.body?.step || 1);
    const prefix = String(req.body?.titlePrefix || 'Chapter').trim().slice(0, 100) || 'Chapter';
    if (!urls.length || urls.length > 1000) return res.status(400).json({ error: 'Provide between 1 and 1000 chapter links.' });
    if (!Number.isFinite(startNumber) || startNumber < 0 || !Number.isFinite(step) || step <= 0 || step > 100) {
      return res.status(400).json({ error: 'Chapter numbering must be a valid positive sequence.' });
    }
    const { data: manga, error: mangaError } = await supabase.from('manga_series')
      .select('id').eq('id', mangaId).maybeSingle();
    if (mangaError) throw mangaError;
    if (!manga) return res.status(404).json({ error: 'Manga not found.' });
    const rows = [];
    for (let i = 0; i < urls.length; i++) {
      const raw = String(urls[i] || '').trim();
      const iframe = raw.match(/<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i);
      const candidate = (iframe ? iframe[1].replace(/&amp;/g, '&') : raw).trim();
      let parsed;
      try { parsed = new URL(candidate); } catch {
        return res.status(400).json({ error: 'Line ' + (i + 1) + ' is not a valid reader URL or iframe embed.' });
      }
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password ||
          ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname.toLowerCase())) {
        return res.status(400).json({ error: 'Line ' + (i + 1) + ' must be a public HTTPS reader/embed URL.' });
      }
      const number = Number((startNumber + i * step).toFixed(2));
      rows.push({
        id: newId(), manga_id: mangaId, chapter_number: number,
        title: prefix + ' ' + number, reader_url: parsed.href,
        reader_mode: 'embed', published: true
      });
    }
    const { data, error } = await supabase.from('manga_chapters').upsert(rows, {
      onConflict: 'manga_id,chapter_number'
    }).select('id');
    if (error) throw error;
    res.status(201).json({ ok: true, added: data?.length || rows.length });
  } catch (e) { next(e); }
});
app.delete('/api/admin/manga/:id', adminOnly, async (req, res, next) => {
  try {
    const { data, error } = await supabase.from('manga_series').delete()
      .eq('id', req.params.id).select('id');
    if (error) throw error;
    if (!data?.length) return res.status(404).json({ error: 'Manga not found.' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

async function presentMovie(row) {
  return {
    id: row.id, title: row.title, poster: await publicUrl(row.poster),
    overview: row.overview || '', year: row.year || '', genre: row.genre || '',
    duration: row.duration || '', videoUrl: await publicUrl(row.video_url),
    videoProvider: row.video_provider || 'other', videoMode: row.video_mode || 'embed',
    published: row.published !== false, createdAt: row.created_at
  };
}

app.get('/api/movies', async (_req, res, next) => {
  try {
    const { data, error } = await supabase.from('movies').select('*')
      .eq('published', true).order('created_at', { ascending: false });
    if (error) throw error;
    res.json(await Promise.all((data || []).map(presentMovie)));
  } catch (e) { next(e); }
});

app.get('/api/movies/:id', async (req, res, next) => {
  try {
    const { data, error } = await supabase.from('movies').select('*')
      .eq('id', req.params.id).eq('published', true).maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Movie not found.' });
    res.json(await presentMovie(data));
  } catch (e) { next(e); }
});

app.get('/api/admin/movies', adminOnly, async (_req, res, next) => {
  try {
    const { data, error } = await supabase.from('movies').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    res.json(await Promise.all((data || []).map(presentMovie)));
  } catch (e) { next(e); }
});

app.post('/api/admin/movies', adminOnly, imageUpload.single('posterFile'), async (req, res, next) => {
  try {
    const title = String(req.body.title || '').trim();
    const videoUrl = String(req.body.videoUrl || '').trim();
    if (!title) return res.status(400).json({ error: 'Movie title is required.' });
    if (!videoUrl.startsWith('https://')) return res.status(400).json({ error: 'Use an authorized HTTPS video or embed URL.' });
    const id = newId();
    let poster = String(req.body.poster || '').trim().slice(0, 1000);
    if (req.file) poster = await uploadObject(req.file, 'movies/' + id + '/poster');
    const row = {
      id, title: title.slice(0, 160), poster,
      overview: String(req.body.overview || '').trim().slice(0, 3000),
      year: String(req.body.year || '').trim().slice(0, 10),
      genre: String(req.body.genre || '').trim().slice(0, 300),
      duration: String(req.body.duration || '').trim().slice(0, 40),
      video_url: videoUrl, video_provider: String(req.body.videoProvider || 'other').slice(0, 30),
      video_mode: req.body.videoMode === 'direct' ? 'direct' : 'embed',
      published: req.body.published !== 'false'
    };
    const { data, error } = await supabase.from('movies').insert(row).select().single();
    if (error) throw error;
    res.json(await presentMovie(data));
  } catch (e) { next(e); }
});

app.patch('/api/admin/movies/:id', adminOnly, async (req, res, next) => {
  try {
    const update = {};
    const limits = { title: 160, overview: 3000, year: 10, genre: 300, duration: 40, poster: 1000, videoProvider: 30 };
    for (const key of ['title', 'overview', 'year', 'genre', 'duration', 'poster']) {
      if (typeof req.body[key] === 'string') update[key] = req.body[key].trim().slice(0, limits[key]);
    }
    if (typeof req.body.videoUrl === 'string') {
      const url = req.body.videoUrl.trim();
      if (!url.startsWith('https://')) return res.status(400).json({ error: 'Use an authorized HTTPS video or embed URL.' });
      update.video_url = url;
      update.video_provider = String(req.body.videoProvider || 'other').slice(0, 30);
      update.video_mode = req.body.videoMode === 'direct' ? 'direct' : 'embed';
    }
    if (typeof req.body.published === 'boolean') update.published = req.body.published;
    if (update.title !== undefined && !update.title) return res.status(400).json({ error: 'Movie title is required.' });
    const { data, error } = await supabase.from('movies').update(update).eq('id', req.params.id).select().maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Movie not found.' });
    res.json(await presentMovie(data));
  } catch (e) { next(e); }
});

app.delete('/api/admin/movies/:id', adminOnly, async (req, res, next) => {
  try {
    const { data: item, error: findError } = await supabase.from('movies').select('poster').eq('id', req.params.id).maybeSingle();
    if (findError) throw findError;
    if (!item) return res.status(404).json({ error: 'Movie not found.' });
    if (item.poster?.startsWith('storage://')) {
      const { error: storageError } = await supabase.storage.from(BUCKET).remove([item.poster.slice('storage://'.length)]);
      if (storageError) console.error('Movie poster cleanup failed:', storageError.message);
    }
    const { error } = await supabase.from('movies').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/admin/anime', adminOnly,
  imageUpload.fields([{ name: 'posterFile', maxCount: 1 }, { name: 'screenshotFiles', maxCount: 8 }]),
  async (req, res, next) => {
    try {
      const title = String(req.body.title || '').trim();
      if (!title) return res.status(400).json({ error: 'Anime title is required.' });
      const id = newId();
      let poster = String(req.body.poster || '').trim().slice(0, 1000);
      if (req.files?.posterFile?.[0]) poster = await uploadObject(req.files.posterFile[0], 'anime/' + id + '/poster');
      const uploadedShots = await Promise.all((req.files?.screenshotFiles || []).map(f => uploadObject(f, 'anime/' + id + '/screenshots')));
      const typedShots = String(req.body.screenshots || '').split(/\n|,/).map(x => x.trim()).filter(Boolean);
      const row = {
        id, title: title.slice(0, 160), poster,
        overview: String(req.body.overview || '').trim().slice(0, 3000),
        year: String(req.body.year || '').slice(0, 10),
        studio: String(req.body.studio || '').trim().slice(0, 160),
        writer: String(req.body.writer || '').trim().slice(0, 160),
        genre: String(req.body.genre || '').trim().slice(0, 300),
        language: String(req.body.language || '').trim().slice(0, 100),
        screenshots: [...uploadedShots, ...typedShots].slice(0, 8)
      };
      const { data, error } = await supabase.from('anime_series').insert(row).select().single();
      if (error) throw error;
      res.json(await presentAnime(data));
    } catch (e) { next(e); }
  });

app.patch('/api/admin/anime/:id', adminOnly, async (req, res, next) => {
  try {
    const allowed = ['title','overview','year','studio','writer','genre','language','poster'];
    const update = {};
    for (const key of allowed) {
      if (typeof req.body[key] === 'string') update[key] = req.body[key].trim().slice(0, key === 'overview' ? 3000 : key === 'genre' ? 300 : key === 'language' ? 100 : 160);
    }
    if (update.title !== undefined && !update.title) return res.status(400).json({ error: 'Anime title is required.' });
    const { data, error } = await supabase.from('anime_series').update(update).eq('id', req.params.id).select().maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Anime not found.' });
    res.json(await presentAnime(data));
  } catch (e) { next(e); }
});

app.delete('/api/admin/anime/:id', adminOnly, async (req, res, next) => {
  try {
    const { data, error } = await supabase.from('anime_series').delete().eq('id', req.params.id).select('id');
    if (error) throw error;
    if (!data?.length) return res.status(404).json({ error: 'Anime not found.' });
    // Schema uses ON DELETE SET NULL, so episodes remain as standalone items.
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.get('/api/episodes', async (_req, res, next) => {
  try { res.json(await Promise.all((await getEpisodeRows(true)).map(presentEpisode))); }
  catch (e) { next(e); }
});
app.get('/api/admin/status', (_req, res) => {
  res.json({ passwordConfigured: Boolean(ADMIN_PASSWORD), sessionSecretConfigured: Boolean(process.env.SESSION_SECRET) });
});

app.post('/api/admin/login', (req, res) => {
  if (!ADMIN_PASSWORD) return res.status(503).json({ error: 'Admin password is not configured. Set ADMIN_PASSWORD in the hosting environment.' });
  const suppliedPassword = Buffer.from(String(req.body?.password || '').trim());
  const expectedPassword = Buffer.from(ADMIN_PASSWORD);
  const passwordMatches = suppliedPassword.length === expectedPassword.length &&
    crypto.timingSafeEqual(suppliedPassword, expectedPassword);
  if (passwordMatches) {
    req.session.isAdmin = true;
    return req.session.save(err => {
      if (err) return res.status(500).json({ error: 'Could not save admin session. Please try again.' });
      res.json({ ok: true });
    });
  }
  res.status(401).json({ error: 'Wrong password.' });
});
app.post('/api/admin/logout', adminOnly, (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get('/api/admin/episodes', adminOnly, async (_req, res, next) => {
  try { res.json(await Promise.all((await getEpisodeRows(false)).map(presentEpisode))); }
  catch (e) { next(e); }
});
app.post('/api/admin/episodes', adminOnly, videoUpload.single('video'), async (req, res, next) => {
  try {
    const title = String(req.body.title || '').trim();
    if (!title) return res.status(400).json({ error: 'Episode title is required.' });
    let videoUrl = String(req.body.videoUrl || '').trim();
    let provider = String(req.body.videoProvider || 'direct').slice(0, 30);
    let mode = req.body.videoMode === 'embed' ? 'embed' : 'direct';
    if (req.file) {
      videoUrl = await uploadObject(req.file, 'episodes/' + newId());
      provider = 'supabase-storage';
      mode = 'direct';
    }
    if (!videoUrl) return res.status(400).json({ error: 'Upload a video or provide a video URL.' });
    if (!videoUrl.startsWith('storage://') && !videoUrl.startsWith('https://'))
      return res.status(400).json({ error: 'Use a secure HTTPS video or embed URL.' });
    const row = {
      id: newId(), title: title.slice(0, 160),
      description: String(req.body.description || '').slice(0, 2000),
      series_id: String(req.body.seriesId || '').trim().slice(0, 100) || null,
      video_url: videoUrl, video_provider: provider, video_mode: mode,
      published: req.body.published !== 'false'
    };
    const { data, error } = await supabase.from('episodes').insert(row).select().single();
    if (error) throw error;
    res.json(await presentEpisode(data));
  } catch (e) { next(e); }
});
app.post('/api/admin/episodes/bulk', adminOnly, async (req, res, next) => {
  try {
    const seriesId = String(req.body?.seriesId || '').trim().slice(0, 100);
    const urls = Array.isArray(req.body?.urls) ? req.body.urls : [];
    const startNumber = Number(req.body?.startNumber);
    const titlePrefix = String(req.body?.titlePrefix || 'Episode').trim().slice(0, 120) || 'Episode';
    if (!seriesId) return res.status(400).json({ error: 'Choose an anime page first.' });
    if (!Number.isSafeInteger(startNumber) || startNumber < 1 || startNumber + urls.length - 1 > 999999) {
      return res.status(400).json({ error: 'Episode numbering must be a valid positive range.' });
    }
    if (!urls.length || urls.length > 1000) {
      return res.status(400).json({ error: 'Provide between 1 and 1000 episode URLs.' });
    }
    const { data: series, error: seriesError } = await supabase.from('anime_series')
      .select('id').eq('id', seriesId).maybeSingle();
    if (seriesError) throw seriesError;
    if (!series) return res.status(404).json({ error: 'Anime page not found.' });

    const normalizedUrls = [];
    for (let i = 0; i < urls.length; i++) {
      let parsed;
      try { parsed = new URL(String(urls[i] || '').trim()); } catch {
        return res.status(400).json({ error: 'Line ' + (i + 1) + ' is not a valid URL.' });
      }
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password ||
          ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname.toLowerCase())) {
        return res.status(400).json({ error: 'Line ' + (i + 1) + ' must be a public HTTPS URL.' });
      }
      normalizedUrls.push(parsed.href);
    }
    const rows = normalizedUrls.map((videoUrl, index) => ({
      id: newId(),
      title: titlePrefix + ' — Episode ' + (startNumber + index),
      description: '',
      series_id: seriesId,
      video_url: videoUrl,
      video_provider: 'other',
      video_mode: 'embed',
      published: true
    }));
    const { data, error } = await supabase.from('episodes').insert(rows).select('id');
    if (error) throw error;
    res.status(201).json({ ok: true, added: data?.length || rows.length });
  } catch (e) { next(e); }
});

app.patch('/api/admin/episodes/:id', adminOnly, async (req, res, next) => {
  try {
    const update = {};
    if (typeof req.body.published === 'boolean') update.published = req.body.published;
    if (typeof req.body.title === 'string') {
      const title = req.body.title.trim().slice(0, 160);
      if (!title) return res.status(400).json({ error: 'Episode title is required.' });
      update.title = title;
    }
    if (typeof req.body.description === 'string') update.description = req.body.description.trim().slice(0, 2000);
    if (typeof req.body.videoUrl === 'string') {
      const videoUrl = req.body.videoUrl.trim();
      if (!videoUrl.startsWith('https://')) return res.status(400).json({ error: 'Use a secure HTTPS video or embed URL.' });
      update.video_url = videoUrl;
      update.video_provider = String(req.body.videoProvider || 'other').slice(0, 30);
      update.video_mode = req.body.videoMode === 'direct' ? 'direct' : 'embed';
    }
    const { data, error } = await supabase.from('episodes').update(update).eq('id', req.params.id).select().maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Episode not found.' });
    res.json(await presentEpisode(data));
  } catch (e) { next(e); }
});
app.delete('/api/admin/episodes/:id', adminOnly, async (req, res, next) => {
  try {
    const { data: item, error: findError } = await supabase.from('episodes').select('video_url').eq('id', req.params.id).maybeSingle();
    if (findError) throw findError;
    if (!item) return res.status(404).json({ error: 'Episode not found.' });
    if (item.video_url?.startsWith('storage://')) {
      const { error: storageError } = await supabase.storage.from(BUCKET).remove([item.video_url.slice('storage://'.length)]);
      if (storageError) console.error('Storage cleanup failed:', storageError.message);
    }
    const { error } = await supabase.from('episodes').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (e) { next(e); }
});


// Smart Uploader review and publishing endpoints use the shared Supabase database.
app.get('/api/admin/uploader/jobs', adminOnly, async (_req, res, next) => {
  try {
    const { data, error } = await uploaderDb.from('uploader_jobs')
      .select('id,anime_title,job_scope,season_number,source_mode,status,total_candidates,created_at')
      .order('created_at', { ascending: false }).limit(50);
    if (error) throw error;
    res.json(data || []);
  } catch (e) { next(e); }
});

app.get('/api/admin/uploader/jobs/:jobId/candidates', adminOnly, async (req, res, next) => {
  try {
    const { data, error } = await uploaderDb.from('uploader_candidates')
      .select('id,job_id,episode_number,episode_title,language_label,source_url,source_host,video_mode,validation_status,review_status,published_episode_id,metadata,created_at')
      .eq('job_id', req.params.jobId).in('review_status', ['pending', 'approved'])
      .order('episode_number', { ascending: true }).limit(500);
    if (error) throw error;
    res.json(data || []);
  } catch (e) { next(e); }
});

app.patch('/api/admin/uploader/candidates/:candidateId', adminOnly, async (req, res, next) => {
  try {
    const candidateId = String(req.params.candidateId || '');
    if (!/^cand_[a-f0-9]{32}$/.test(candidateId)) {
      return res.status(400).json({ error: 'Invalid candidate ID.' });
    }
    const decision = req.body?.decision;
    if (!['approved', 'rejected'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be approved or rejected.' });
    }
    const { data, error } = await uploaderDb.from('uploader_candidates')
      .update({ review_status: decision, updated_at: new Date().toISOString() })
      .eq('id', candidateId).eq('review_status', 'pending')
      .select('id,job_id,episode_number,source_host,review_status').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(409).json({ error: 'Candidate not found or already reviewed.' });
    const { error: auditError } = await uploaderDb.from('uploader_audit_events').insert({
      job_id: data.job_id, candidate_id: data.id, actor_type: 'admin',
      actor_id: 'web-admin', event_type: 'candidate_' + decision,
      message: 'Candidate marked ' + decision + ' from the private web admin. No publishing was performed.'
    });
    if (auditError) console.error('Uploader review audit failed:', auditError.message);
    res.json({ ok: true, candidate: data, published: false });
  } catch (e) { next(e); }
});


// Publish an approved uploader candidate into the selected anime gallery.
// The database function performs the insert + candidate state update atomically.
app.post('/api/admin/uploader/candidates/:candidateId/publish', adminOnly, async (req, res, next) => {
  try {
    const candidateId = String(req.params.candidateId || '');
    if (!/^cand_[a-f0-9]{32}$/.test(candidateId)) {
      return res.status(400).json({ error: 'Invalid candidate ID.' });
    }
    const seriesId = String(req.body?.seriesId || '').trim().slice(0, 100);
    if (!seriesId) return res.status(400).json({ error: 'Choose the Animexd anime page first.' });
    let episodeNumber = null;
    if (req.body?.episodeNumber !== undefined && req.body?.episodeNumber !== null && req.body?.episodeNumber !== '') {
      episodeNumber = Number(req.body.episodeNumber);
      if (!Number.isFinite(episodeNumber) || episodeNumber <= 0 || episodeNumber > 999999) {
        return res.status(400).json({ error: 'Episode number must be a positive number.' });
      }
    }
    const { data, error } = await supabase.rpc('publish_uploader_candidate', {
      p_candidate_id: candidateId,
      p_series_id: seriesId,
      p_episode_number: episodeNumber
    });
    if (error) {
      if (/episode mapping|required|not approved|not allowed|not found|invalid|blocked|duplicate/i.test(error.message || '')) {
        return res.status(400).json({ error: error.message });
      }
      throw error;
    }
    res.json({ ok: true, ...data });
  } catch (e) { next(e); }
});




const affiliateManager = require('./bot/affiliate-manager');

// Affiliate catalogue: partner integrations remain pending until separately approved.
app.get('/api/admin/affiliate/providers', adminOnly, async (_req, res, next) => {
  try {
    const { data, error } = await supabase.from('affiliate_providers').select('*').order('region').order('name');
    if (error) throw error;
    res.json(data || []);
  } catch (e) { next(e); }
});
app.patch('/api/admin/affiliate/providers/:id', adminOnly, async (req, res, next) => {
  try {
    const id = String(req.params.id || '').toLowerCase();
    const update = {};
    if (['pending', 'approved', 'disabled'].includes(req.body?.status)) update.status = req.body.status;
    if (['manual', 'feed', 'api'].includes(req.body?.integrationMode)) update.integration_mode = req.body.integrationMode;
    if (typeof req.body?.notes === 'string') update.notes = req.body.notes.slice(0, 1000);
    if (!Object.keys(update).length) return res.status(400).json({ error: 'No valid provider settings supplied.' });
    update.updated_at = new Date().toISOString();
    const { data, error } = await supabase.from('affiliate_providers').update(update).eq('id', id).select().maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Affiliate provider not found.' });
    res.json(data);
  } catch (e) { next(e); }
});
app.get('/api/admin/affiliate/products', adminOnly, async (_req, res, next) => {
  try {
    const { data, error } = await supabase.from('affiliate_products').select('id,provider_id,title,product_url,image_url,category,keywords,description,active,approved,created_at,click_count').order('created_at', { ascending: false }).limit(300);
    if (error) throw error;
    res.json(data || []);
  } catch (e) { next(e); }
});
app.post('/api/admin/affiliate/products', adminOnly, async (req, res, next) => {
  try {
    const providerId = String(req.body?.providerId || '').toLowerCase();
    const title = String(req.body?.title || '').trim().slice(0, 180);
    const productUrl = String(req.body?.productUrl || '').trim();
    if (!title || !affiliateManager.isSafeHttpsUrl(productUrl)) {
      return res.status(400).json({ error: 'A product title and public HTTPS tracking URL are required.' });
    }
    const { data: provider, error: providerError } = await supabase.from('affiliate_providers').select('id,status').eq('id', providerId).maybeSingle();
    if (providerError) throw providerError;
    if (!provider) return res.status(404).json({ error: 'Affiliate provider not found.' });
    const keywords = Array.isArray(req.body?.keywords)
      ? req.body.keywords.map(x => String(x).trim().slice(0, 60)).filter(Boolean).slice(0, 30)
      : String(req.body?.keywords || '').split(',').map(x => x.trim().slice(0, 60)).filter(Boolean).slice(0, 30);
    const row = {
      id: newId(), provider_id: providerId, title, product_url: productUrl,
      image_url: affiliateManager.isSafeHttpsUrl(req.body?.imageUrl) ? String(req.body.imageUrl).slice(0, 1000) : '',
      category: String(req.body?.category || '').trim().slice(0, 80),
      keywords, description: String(req.body?.description || '').trim().slice(0, 500),
      active: true, approved: false, created_by: 'web-admin'
    };
    const { data, error } = await supabase.from('affiliate_products').insert(row).select('id,provider_id,title,product_url,category,keywords,active,approved,created_at').single();
    if (error) throw error;
    res.status(201).json({ ...data, providerStatus: provider.status, message: 'Product saved for admin review; it will not appear until approved.' });
  } catch (e) { next(e); }
});
app.patch('/api/admin/affiliate/products/:id', adminOnly, async (req, res, next) => {
  try {
    const update = {};
    if (typeof req.body?.approved === 'boolean') update.approved = req.body.approved;
    if (typeof req.body?.active === 'boolean') update.active = req.body.active;
    if (typeof req.body?.title === 'string' && req.body.title.trim()) update.title = req.body.title.trim().slice(0, 180);
    if (typeof req.body?.productUrl === 'string') {
      if (!affiliateManager.isSafeHttpsUrl(req.body.productUrl)) return res.status(400).json({ error: 'Product URL must be public HTTPS.' });
      update.product_url = req.body.productUrl.trim();
    }
    if (!Object.keys(update).length) return res.status(400).json({ error: 'No valid product changes supplied.' });
    update.updated_at = new Date().toISOString();
    const { data, error } = await supabase.from('affiliate_products').update(update).eq('id', req.params.id).select('id,provider_id,title,product_url,active,approved,click_count').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Affiliate product not found.' });
    res.json(data);
  } catch (e) { next(e); }
});
app.delete('/api/admin/affiliate/products/:id', adminOnly, async (req, res, next) => {
  try {
    const { data, error } = await supabase.from('affiliate_products').delete().eq('id', req.params.id).select('id');
    if (error) throw error;
    if (!data?.length) return res.status(404).json({ error: 'Affiliate product not found.' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});
app.get('/api/admin/affiliate/settings', adminOnly, async (_req, res, next) => {
  try {
    const { data, error } = await supabase.from('affiliate_settings').select('value').eq('key', 'auto_product').maybeSingle();
    if (error) throw error;
    res.json(data?.value || { enabled: false, max_products_per_episode: 3, require_approval: true });
  } catch (e) { next(e); }
});
app.patch('/api/admin/affiliate/settings', adminOnly, async (req, res, next) => {
  try {
    const { data: current, error: readError } = await supabase.from('affiliate_settings').select('value').eq('key', 'auto_product').maybeSingle();
    if (readError) throw readError;
    const value = {
      ...(current?.value || {}),
      enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : Boolean(current?.value?.enabled),
      max_products_per_episode: Math.max(1, Math.min(5, Number(req.body?.maxProductsPerEpisode || current?.value?.max_products_per_episode || 3))),
      require_approval: true
    };
    const { error } = await supabase.from('affiliate_settings').upsert({ key: 'auto_product', value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (error) throw error;
    res.json(value);
  } catch (e) { next(e); }
});
app.get('/api/episodes/:id/products', async (req, res, next) => {
  try {
    const { data: setting, error: settingError } = await supabase.from('affiliate_settings').select('value').eq('key', 'auto_product').maybeSingle();
    if (settingError) throw settingError;
    const settings = setting?.value || {};
    if (!settings.enabled) return res.json([]);
    const { data: episode, error: episodeError } = await supabase.from('episodes').select('id,title,series_id,published').eq('id', req.params.id).eq('published', true).maybeSingle();
    if (episodeError) throw episodeError;
    if (!episode) return res.status(404).json({ error: 'Episode not found.' });
    let seriesTitle = '';
    if (episode.series_id) {
      const { data: series, error } = await supabase.from('anime_series').select('title,genre').eq('id', episode.series_id).maybeSingle();
      if (error) throw error;
      seriesTitle = [series?.title, series?.genre].filter(Boolean).join(' ');
    }
    const [{ data: products, error: productsError }, { data: approvedProviders, error: providersError }] = await Promise.all([
      supabase.from('affiliate_products')
        .select('id,provider_id,title,product_url,image_url,category,keywords,description,active,approved')
        .eq('active', true).eq('approved', true).limit(500),
      supabase.from('affiliate_providers').select('id').eq('status', 'approved')
    ]);
    if (productsError) throw productsError;
    if (providersError) throw providersError;
    const approvedProviderIds = new Set((approvedProviders || []).map(provider => provider.id));
    const eligibleProducts = (products || []).filter(product => approvedProviderIds.has(product.provider_id));
    const matches = affiliateManager.matchProducts(eligibleProducts, [seriesTitle, episode.title].join(' '), settings.max_products_per_episode || 3);
    res.json(matches.map(({ match_score, ...product }) => ({
      id: product.id, provider: product.provider_id, title: product.title,
      imageUrl: product.image_url, category: product.category, description: product.description,
      url: '/api/affiliate/click/' + encodeURIComponent(product.id) + '?episodeId=' + encodeURIComponent(episode.id)
    })));
  } catch (e) { next(e); }
});
app.get('/api/affiliate/click/:id', async (req, res, next) => {
  try {
    const { data: product, error } = await supabase.from('affiliate_products')
      .select('id,product_url,active,approved,click_count').eq('id', req.params.id).maybeSingle();
    if (error) throw error;
    if (!product || !product.active || !product.approved || !affiliateManager.isSafeHttpsUrl(product.product_url)) {
      return res.status(404).send('Product link unavailable.');
    }
    const episodeId = String(req.query.episodeId || '').slice(0, 100);
    const { error: clickError } = await supabase.from('affiliate_clicks').insert({ product_id: product.id, episode_id: episodeId });
    if (clickError) console.error('Affiliate click log failed:', clickError.message);
    const { error: countError } = await supabase.from('affiliate_products').update({ click_count: (Number(product.click_count) || 0) + 1 }).eq('id', product.id);
    if (countError) console.error('Affiliate click counter failed:', countError.message);
    return res.redirect(302, product.product_url);
  } catch (e) { next(e); }
});


const aiGuideRequests = new Map();
app.post('/api/ai-guide', async (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const recent = (aiGuideRequests.get(ip) || []).filter(t => now - t < 60_000);
    if (recent.length >= 20) return res.status(429).json({ error: 'Please wait a moment and try again.' });
    recent.push(now);
    aiGuideRequests.set(ip, recent);

    const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages.slice(-8) : [];
    const last = [...rawMessages].reverse().find(m => m && m.role === 'user' && typeof m.content === 'string');
    const question = String(last?.content || '').trim().slice(0, 800);
    if (!question) return res.status(400).json({ error: 'Please enter a question first.' });

    const [animeResult, episodeResult] = await Promise.all([
      supabase.from('anime_series').select('id,title,genre,year,overview,studio').order('created_at', { ascending: false }).limit(100),
      supabase.from('episodes').select('title,series_id').eq('published', true).limit(500)
    ]);
    if (animeResult.error) throw animeResult.error;
    const animeRows = animeResult.data || [];
    const episodeRows = episodeResult.error ? [] : (episodeResult.data || []);
    const q = question.toLowerCase();
    const bangla = false;
    const counts = new Map();
    for (const ep of episodeRows) if (ep.series_id) counts.set(ep.series_id, (counts.get(ep.series_id) || 0) + 1);
    const terms = q.split(/[^a-z0-9\\u0980-\\u09ff]+/i).filter(t => t.length > 2);
    const matches = animeRows.map(a => { const hay = [a.title,a.genre,a.overview,a.studio].join(' ').toLowerCase(); const score = hay.includes(q) ? 100 : terms.reduce((n,t) => n + (hay.includes(t) ? 1 : 0), 0); return { a, score }; }).filter(x => x.score > 0).sort((a,b) => b.score-a.score).slice(0,6).map(x => x.a);
    const showList = rows => rows.map(a => '• ' + a.title + (a.genre ? ' — ' + a.genre : '') + ' (' + (counts.get(a.id) || 0) + ' published episode)').join('\\n');

    let reply = '';
    if (/hello|hi\\b|hey|assalamu|salam|হ্যালো|আসসালামু|সালাম/.test(q)) {
      reply = bangla ? 'হ্যালো! আমি MiraAnime Guide 😊 Anime খোঁজা, episode দেখা, gallery ব্যবহার বা website-এর সমস্যা নিয়ে জিজ্ঞেস করতে পারো।' : 'Hello! I’m MiraAnime Guide. Ask me to find anime in the catalogue, explain episodes, or help you use the website.';
    } else if (/anime|অ্যানিমে|নাম|title|khuj|search|খুঁজ/.test(q) && matches.length) {
      reply = (bangla ? 'তোমার প্রশ্নের সঙ্গে মিলে এমন Anime পেয়েছি:\\n' : 'Here are catalogue matches:\\n') + showList(matches);
    } else if (/recommend|suggest|ki dekh|কী দেখ|দেখার|ভালো anime|valo anime/.test(q)) {
      const recs = animeRows.slice(0,5);
      reply = recs.length ? (bangla ? 'MiraAnime catalogue থেকে কয়েকটি Anime দেখতে পারো:\\n' : 'A few titles from the MiraAnime catalogue:\\n') + showList(recs) : (bangla ? 'এখনো catalogue-এ Anime যোগ হয়নি। পরে আবার দেখো।' : 'The catalogue is empty right now. Check back after titles are added.');
    } else if (/episode|পর্ব|ep\b|gallery|গ্যালারি/.test(q)) {
      reply = bangla ? 'কোনো Anime-এর episode দেখতে: Home page থেকে Anime poster-এ চাপ দাও, তার detail/gallery page খুলবে। সেখানে প্রকাশিত episode থাকলে Watch চাপ দাও।' : 'To watch an episode, tap an anime poster on the home page. Its detail/gallery page shows published episodes; tap Watch to play one.';
      if (matches.length) reply += '\\n\\n' + (bangla ? 'মিলে যাওয়া title:\\n' : 'Matching title:\\n') + showList(matches);
    } else if (/upload|আপলোড|admin|এডমিন/.test(q)) {
      reply = bangla ? 'Anime বা episode upload শুধু site admin করতে পারবে। Private admin page-এ login করে আগে Anime তৈরি করো, তারপর সেই Anime-এর gallery/series নির্বাচন করে episode যোগ করো। কেবল নিজের বা upload করার অনুমতি আছে এমন video ব্যবহার করবে। Password বা secret key chat-এ দিও না।' : 'Only the site admin can upload. Sign in to the private admin page, create the anime first, then select that series when adding episodes. Upload only videos you own or are authorized to distribute. Never share passwords or secret keys in chat.';
    } else if (/watch|play|দেখব|চালাব|ভিডিও|video/.test(q)) {
      reply = bangla ? 'Anime দেখতে Home page থেকে poster নির্বাচন করো, gallery page-এ episode বেছে Watch চাপ দাও। ভিডিও না চললে page refresh করো; তবুও সমস্যা হলে episode-এর নামসহ admin-কে জানাও।' : 'Choose an anime poster on the home page, open its gallery, select an episode, and tap Watch. If playback fails, refresh and report the episode title to the site admin.';
    } else if (/website|কিভাবে|কীভাবে|help|সাহায্য|guide|কোথায়/.test(q)) {
      reply = bangla ? 'আমি Animexd ব্যবহার শেখাতে পারি। Home page-এ search দিয়ে title খুঁজবে, poster চাপলে anime gallery খুলবে, আর episode card থেকে Watch করবে। কোন ধাপে আটকে গেছো বলো।' : 'Use the home-page search to find a title, tap its poster to open the anime gallery, then choose an episode and press Watch. Tell me which step is confusing.';
    } else if (matches.length) {
      reply = (bangla ? 'এই title-গুলো catalogue-এ মিলে গেছে:\\n' : 'These catalogue titles may match:\\n') + showList(matches);
    } else {
      reply = bangla ? 'আমি এখন ফ্রি MiraAnime Guide—সীমিত প্রশ্নের উত্তর দিতে পারি। Anime-এর নাম লিখে খুঁজতে বলো, অথবা website, gallery, episode বা upload নিয়ে প্রশ্ন করো। এই title catalogue-এ না থাকলে এখনো যোগ করা হয়নি।' : 'I’m the free MiraAnime Guide, so I can answer a limited set of anime and website questions. Ask me to search a title or help with the gallery, episodes, or uploads. If a title is not listed, it may not have been added yet.';
    }
    res.json({ reply, mode: 'free-guide' });
  } catch (error) {
    console.error('AI Guide error:', error.message || error);
    res.status(500).json({ error: 'I cannot respond right now. Please try again later.' });
  }
});

app.use((err, _req, res, _next) => {
  console.error('Request error:', err.message || err);
  const status = err instanceof multer.MulterError ? 400 : 500;
  res.status(status).json({ error: err.message || 'Request failed.' });
});
const uploaderChildren = [];
function startUploaderChild(script, enabled) {
  if (!enabled) return;
  const child = spawn(process.execPath, [path.join(__dirname, script)], {
    cwd: __dirname, env: process.env, stdio: 'inherit'
  });
  uploaderChildren.push(child);
  child.on('exit', code => console.error(script + ' exited with code ' + code));
}
// Telegram runs through the authenticated webhook route above; never start getUpdates polling here.
startUploaderChild('bot/worker.js', process.env.RUN_UPLOADER_WORKER === 'true');

const httpServer = app.listen(PORT, () => console.log('MiraAnime running on port ' + PORT));
function shutdown() {
  httpServer.close();
  for (const child of uploaderChildren) child.kill('SIGTERM');
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
