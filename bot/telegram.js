'use strict';

const crypto = require('crypto');
const db = require('./supabase-db');
const anilist = require('./providers/anilist-metadata');
const youtubeOfficial = require('./providers/youtube-official');
const linkChecker = require('./link-checker');
const affiliateManager = require('./affiliate-manager');
const trendingManager = require('./trending-manager');

const token = process.env.TELEGRAM_BOT_TOKEN;
const allowedIds = new Set(String(process.env.TELEGRAM_ADMIN_IDS || '').split(',').map(x => x.trim()).filter(Boolean));
if (!token || allowedIds.size === 0) {
  console.error('Telegram bot requires TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_IDS.');
  process.exit(1);
}
const api = 'https://api.telegram.org/bot' + token;

async function telegram(method, body) {
  const response = await fetch(api + '/' + method, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.description || 'Telegram API request failed');
  return data.result;
}

async function send(chatId, message) {
  return telegram('sendMessage', { chat_id: chatId, text: message, disable_web_page_preview: true });
}

const userLanguages = new Map();
const userFlows = new Map();
const linkCheckLastRun = new Map();

function langFor(chatId) { return userLanguages.get(String(chatId)) || 'bn'; }
function keyboard(lang) {
  const bn = lang === 'bn';
  return { keyboard: [
    [{ text: bn ? '➕ Anime যোগ করুন' : '➕ Add anime' }, { text: bn ? '🔎 Anime খুঁজুন' : '🔎 Find anime' }],
    [{ text: '📋 Review' }, { text: '🔍 Link Check' }],
    [{ text: '📊 Status' }],
    [{ text: '📡 Providers' }, { text: '📈 Auto Trending' }],
    [{ text: '🇧🇩 বাংলা' }, { text: '🇬🇧 English' }],
    [{ text: '📖 Guide' }],
    [{ text: bn ? '❔ সাহায্য' : '❔ Help' }],
    [{ text: bn ? '❌ বাতিল' : '❌ Cancel' }]
  ], resize_keyboard: true, is_persistent: true };
}
async function sendGuide(chatId, lang) {
  const bn = lang === 'bn';
  const pages = bn ? [
    '📖 MiraAnime Smart Uploader — সহজ গাইড\n\nএই Bot দিয়ে Anime খোঁজা, অনুমোদিত Provider থেকে episode source খোঁজার job তৈরি, এবং candidate review করা যায়। এটি private admin bot।',
    '➕ Anime যোগ করার নিয়ম\n১) “➕ Anime যোগ করুন” চাপো।\n২) Anime-এর নাম পাঠাও।\n৩) Automatic, Manual বা Both বেছে নাও।\n• Automatic: চালু ও অনুমোদিত Provider-এ খোঁজে।\n• Manual: অনুমোদিত Provider-এর HTTPS URL দিতে হয়।\n• Both: দুই পদ্ধতি ব্যবহার করে।',
    '🔎 Anime খুঁজুন\n“🔎 Anime খুঁজুন” চাপো, তারপর নাম পাঠাও। Bot AniList থেকে poster ও তথ্য দেখাবে। পছন্দ হলে দেখানো AniList ID দিয়ে /createanime ID পাঠিয়ে Anime page তৈরি করো। শুধু search করলেই page তৈরি হয় না।',
    '📋 Review ও Batch Publish\n/review JOB_ID — pending candidate দেখো।\n/approve CANDIDATE_ID — একটি candidate approve করে।\n/approve-batch JOB_ID — eligible batch-এর preview দেখায়।\n/approve-batch JOB_ID CONFIRM — যাচাই করা batch approve করে।\n/publish-batch JOB_ID SERIES_ID — approved episode একসঙ্গে publish করে।\nশুধু অনুমতিপ্রাপ্ত source ও সঠিক episode numbering নিশ্চিত হওয়ার পর CONFIRM দেবে।',
    '🔍 Link Check\n“🔍 Link Check” চাপো বা /checklinks পাঠাও। Bot প্রতি বার সর্বোচ্চ ৩০টি published link check করবে। Reachable মানে শুধু server response পাওয়া গেছে; player চলছে কি না নিশ্চিত নয়। CAPTCHA/Cloudflare/403 এলে নিজের browser-এ manually verify করতে হবে।\n\n📊 Status, Provider ও Job control\n“📊 Status” বা /status দিয়ে job-এর অবস্থা দেখো।\n“📡 Providers” বা /providers দিয়ে configured provider দেখো।\n/pause JOB_ID — job থামাও।\n/resume JOB_ID — paused job চালাও।\n/cancel JOB_ID — job cancel করো।',
    '🆘 দরকারি কমান্ড\n/start — Main menu\n/guide — এই Guide\n/help — Help/menu\n/myid — Telegram ID দেখায়\nকোনো সমস্যা হলে job ID ও error message রেখে Admin-কে জানাও। শুধু permission-confirmed ও অনুমোদিত source ব্যবহার করো।'
  ] : [
    '📖 MiraAnime Smart Uploader — Quick Guide\n\nUse this bot to search anime, create episode-discovery jobs with approved providers, and review candidates. This is a private admin bot.',
    '➕ Add anime\n1) Tap “➕ Add anime”.\n2) Send the anime title.\n3) Choose Automatic, Manual, or Both.\n• Automatic: searches enabled, approved providers.\n• Manual: requires an HTTPS URL from an approved provider.\n• Both: uses both methods.',
    '🔎 Find anime\nTap “🔎 Find anime” and send a title. The bot shows AniList posters and details. To create a page, use the displayed AniList ID: /createanime ID. Searching alone does not create a page.',
    '📋 Review and batch publishing\n/review JOB_ID — view pending candidates.\n/approve CANDIDATE_ID — approve one candidate.\n/approve-batch JOB_ID — preview eligible candidates.\n/approve-batch JOB_ID CONFIRM — approve the checked batch.\n/publish-batch JOB_ID SERIES_ID — publish approved episodes in a batch.\nOnly confirm after checking source permission and episode numbering.',
    '🔍 Link Check\nTap “🔍 Link Check” or send /checklinks. Each manual run checks up to 30 published links. Reachable means the server responded; it does not guarantee player playback. CAPTCHA/Cloudflare/403 challenges require manual browser verification.\n\n📊 Status, providers, and job controls\nUse “📊 Status” or /status to inspect jobs.\nUse “📡 Providers” or /providers to view configured providers.\n/pause JOB_ID\n/resume JOB_ID\n/cancel JOB_ID',
    '🆘 Useful commands\n/start — Main menu\n/guide — This guide\n/help — Help/menu\n/myid — Show your Telegram ID\nIf something fails, keep the Job ID and error message for the admin. Use only permission-confirmed, authorized sources.'
  ];
  for (const page of pages) await send(chatId, page);
}

async function showMenu(chatId, lang) {
  const bn = lang === 'bn';
  return telegram('sendMessage', { chat_id: chatId, text: bn ? 'MiraAnime Smart Uploader-এ স্বাগতম! নিচের বাটন চাপ দিয়ে কাজ শুরু করো।' : 'Welcome to MiraAnime Smart Uploader! Tap a button to get started.', reply_markup: keyboard(lang) });
}
async function guidedFlow(chatId, actorId, text, lang) {
  const key = String(chatId);
  const flow = userFlows.get(key);
  const bn = lang === 'bn';
  if (!flow || text.startsWith('/')) return false;
  if (text === (bn ? '❌ বাতিল' : '❌ Cancel')) { userFlows.delete(key); await showMenu(chatId, lang); return true; }
  if (flow.step === 'title') {
    const title = safeTitle(text);
    if (!title) { await send(chatId, bn ? 'Anime-এর নাম লিখে পাঠাও।' : 'Please send an anime title.'); return true; }
    userFlows.delete(key);
    await findAnimeMetadata(chatId, title);
    return true;
  }
  if (flow.step === 'mode') {
    const mode = text.toLowerCase().replace(/^⚡ |^🔗 |^🔄 /, '');
    if (!['automatic', 'manual', 'both'].includes(mode)) { await send(chatId, bn ? 'Automatic, Manual অথবা Both বেছে নাও।' : 'Choose Automatic, Manual, or Both.'); return true; }
    if (mode === 'automatic') { userFlows.delete(key); await createJob(chatId, actorId, flow.title, 'full_anime', null, mode, null); await showMenu(chatId, lang); return true; }
    userFlows.set(key, { step: 'url', title: flow.title, mode });
    await send(chatId, bn ? 'অনুমোদিত provider-এর HTTPS source URL পাঠাও।' : 'Send the HTTPS source URL from an approved provider.');
    return true;
  }
  if (flow.step === 'url') { userFlows.delete(key); await createJob(chatId, actorId, flow.title, 'full_anime', null, flow.mode, text); await showMenu(chatId, lang); return true; }
  return false;
}

const BOT_COMMANDS = [
  { command: 'start', description: 'Open MiraAnime uploader menu' },
  { command: 'help', description: 'Show the main menu' },
  { command: 'guide', description: 'Show the step-by-step user guide' },
  { command: 'newjob', description: 'Create a full-anime discovery job' },
  { command: 'newseason', description: 'Create a season discovery job' },
  { command: 'manual', description: 'Add one approved manual source URL' },
  { command: 'both', description: 'Use automatic and manual sources' },
  { command: 'status', description: 'Show recent jobs or one job' },
  { command: 'review', description: 'Review pending episode candidates' },
  { command: 'approve', description: 'Approve one candidate for review' },
  { command: 'approve_batch', description: 'Preview or approve eligible candidates in a batch' },
  { command: 'publish_batch', description: 'Publish approved candidates to an anime page' },
  { command: 'reject', description: 'Reject one candidate' },
  { command: 'providers', description: 'Show configured providers' },
  { command: 'autotrending', description: 'Control automatic AniList trending order' },
  { command: 'checklinks', description: 'Check a batch of published episode links' },
  { command: 'findanime', description: 'Search AniList and preview anime details' },
  { command: 'createanime', description: 'Create an anime page from AniList ID' },
  { command: 'pause', description: 'Pause a job' },
  { command: 'resume', description: 'Resume a paused job' },
  { command: 'cancel', description: 'Cancel a job' },
  { command: 'affiliate', description: 'Show affiliate providers and Auto Product status' },
  { command: 'autoproduct', description: 'Enable or disable automatic product matching' },
  { command: 'productadd', description: 'Add an affiliate tracking link for review' },
  { command: 'products', description: 'List affiliate products and approval status' },
  { command: 'productapprove', description: 'Approve a product from an approved provider' },
  { command: 'myid', description: 'Show your Telegram numeric ID' }
];

async function registerBotMenu() {
  await telegram('setMyCommands', { commands: BOT_COMMANDS });
  console.log('Telegram command menu registered.');
}

async function sendPhoto(chatId, photo, caption, replyMarkup) {
  return telegram('sendPhoto', {
    chat_id: chatId, photo, caption, disable_notification: true,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
}

function metadataCaption(anime) {
  const lines = [
    anime.title,
    anime.year ? 'Year: ' + anime.year : '',
    anime.format ? 'Format: ' + anime.format : '',
    anime.episodeCount ? 'Episodes: ' + anime.episodeCount : 'Episodes: unknown',
    anime.genre ? 'Genres: ' + anime.genre : '',
    anime.studio ? 'Studio: ' + anime.studio : '',
    anime.overview ? 'Story: ' + anime.overview.slice(0, 320) : '',
    '',
    'AniList ID: ' + anime.anilistId,
    'Choose one of the buttons below to create this Anime page.'
  ].filter(Boolean);
  return lines.join('\n').slice(0, 1000);
}

async function findAnimeMetadata(chatId, query) {
  const matches = await anilist.searchAnime(query);
  if (!matches.length) return send(chatId, 'AniList-এ কোনো মিল পাওয়া যায়নি। নামের spelling বা English/Romaji title দিয়ে আবার চেষ্টা করো।');
  await send(chatId, 'AniList থেকে ফলাফল এসেছে। সঠিক Anime বেছে নিয়ে নিচের button চাপো।');
  for (const anime of matches) {
    const caption = metadataCaption(anime);
    const replyMarkup = anime.poster ? {
      inline_keyboard: [[
        { text: '➕ Create Anime page', callback_data: 'mk:' + anime.anilistId },
        { text: '⚡ Create + find episodes', callback_data: 'go:' + anime.anilistId }
      ]]
    } : null;
    if (anime.poster) {
      try { await sendPhoto(chatId, anime.poster, caption, replyMarkup); }
      catch (error) {
        await telegram('sendMessage', {
          chat_id: chatId, text: caption + '\nPoster preview could not be loaded by Telegram.',
          ...(replyMarkup ? { reply_markup: replyMarkup } : {})
        });
      }
    } else {
      await send(chatId, caption + '\nAniList poster দেয়নি, তাই এই result দিয়ে page তৈরি করা যাচ্ছে না।');
    }
  }
}

async function createAnimeFromMetadata(chatId, actorId, anilistId, discoverAfterCreate = false) {
  const anime = await anilist.getAnimeDetails(anilistId);
  if (!anime.poster) return send(chatId, 'AniList did not provide a poster. No Anime page was created.');
  const { data: existing, error: lookupError } = await db.from('anime_series')
    .select('id,title').eq('title', anime.title).limit(1);
  if (lookupError) throw lookupError;
  let series;
  if (existing?.length) {
    series = existing[0];
    await send(chatId, 'এই Anime page আগে থেকেই আছে: ' + series.title + '\nনতুন duplicate page তৈরি করিনি।');
  } else {
    const row = anilist.toAnimeSeriesRow(anime, 'anime_' + crypto.randomUUID().replace(/-/g, ''));
    const { data, error } = await db.from('anime_series').insert(row).select('id,title').single();
    if (error) throw error;
    series = data;
    await db.from('uploader_audit_events').insert({
      actor_type: 'telegram', actor_id: String(actorId), event_type: 'anime_metadata_created',
      message: 'Anime page created from AniList metadata.',
      details: { animeSeriesId: data.id, anilistId: anime.anilistId, title: anime.title }
    });
    await send(chatId, 'Anime page তৈরি হয়েছে!\n' + data.title + '\nPoster, story, year, genre ও studio যোগ হয়েছে।');
  }
  if (discoverAfterCreate) {
    return createJob(chatId, actorId, series.title, 'full_anime', null, 'automatic', null);
  }
  return send(chatId, 'Series ID: ' + series.id + '\nEpisode source খুঁজতে চাইলে পরের ধাপে Add + find episodes button ব্যবহার করো, অথবা /newjob ' + series.title + ' পাঠাও।');
}

async function handleCallback(query) {
  if (!query?.id || !query.from?.id || !query.message?.chat?.id) return;
  const chatId = query.message.chat.id;
  const actorId = query.from.id;
  await telegram('answerCallbackQuery', { callback_query_id: query.id });
  if (!allowedIds.has(String(actorId))) {
    return send(chatId, 'This bot is private. Your Telegram account is not authorized.');
  }
  const trendMatch = String(query.data || '').match(/^trend:(on|off|refresh)$/);
  if (trendMatch) {
    try { return await manageAutoTrending(chatId, actorId, trendMatch[1]); }
    catch (error) { console.error('Auto Trending callback failed:', error.message || error); return send(chatId, 'Auto Trending update failed. Check that the homepage trending migration has been applied.'); }
  }
  const match = String(query.data || '').match(/^(mk|go):(\d{1,10})$/);
  if (!match) return send(chatId, 'এই button-টি আর valid নেই। আবার Anime search করো।');
  if (query.message?.message_id) {
    try {
      await telegram('editMessageReplyMarkup', {
        chat_id: chatId, message_id: query.message.message_id,
        reply_markup: { inline_keyboard: [] }
      });
    } catch (error) {
      console.warn('Could not disable used AniList buttons:', error.message || error);
    }
  }
  try {
    return await createAnimeFromMetadata(chatId, actorId, match[2], match[1] === 'go');
  } catch (error) {
    console.error('AniList selection callback failed:', error.message || error);
    return send(chatId, 'এই Anime select করা যায়নি: ' + String(error.message || error).slice(0, 250));
  }
}

function safeTitle(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 160);
}

function safeId(value) {
  return /^[a-zA-Z0-9_-]{6,80}$/.test(String(value || ''));
}

async function audit(jobId, actorId, eventType, message) {
  const { error } = await db.from('uploader_audit_events').insert({
    job_id: jobId || null, actor_type: 'telegram', actor_id: String(actorId),
    event_type: eventType, message
  });
  if (error) console.error('Audit write failed:', error.message);
}

async function createJob(chatId, actorId, title, scope, season, sourceMode, manualUrl) {
  const animeTitle = safeTitle(title);
  if (!animeTitle) return send(chatId, 'Anime name is required. Example: /newjob One Piece');
  if (sourceMode !== 'automatic' && !manualUrl) return send(chatId, 'Manual mode needs a source URL.');
  if (manualUrl) {
    let parsed;
    try { parsed = new URL(manualUrl); } catch { return send(chatId, 'That URL is invalid.'); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hostname === 'localhost') {
      return send(chatId, 'Only a public HTTPS URL is accepted.');
    }
    const { data: providers, error } = await db.from('uploader_providers')
      .select('id,allowed_hosts').eq('permission_confirmed', true);
    if (error) throw error;
    const hostAllowed = (providers || []).some(p => (p.allowed_hosts || []).some(h =>
      parsed.hostname === h || parsed.hostname.endsWith('.' + h)
    ));
    if (!hostAllowed) return send(chatId, 'This host is not in the approved provider allowlist yet. Add and verify it in the provider configuration first.');
  }
  const id = 'job_' + crypto.randomUUID().replace(/-/g, '');
  const row = {
    id, anime_title: animeTitle, job_scope: scope, season_number: season || null,
    source_mode: sourceMode, manual_source_url: manualUrl || null,
    publish_mode: 'approval', status: 'queued', requested_by: String(actorId),
    options: { origin: 'telegram', dry_run_first: true }
  };
  const { error } = await db.from('uploader_jobs').insert(row);
  if (error) throw error;
  await audit(id, actorId, 'job_created', 'Job created from Telegram; approval mode enabled.');
  return send(chatId, 'Job created!\nID: ' + id + '\nAnime: ' + animeTitle + '\nScope: ' +
    (scope === 'season' ? 'Season ' + season : 'Full anime') +
    '\nSource: ' + sourceMode + '\nMode: Approval (safe preview)\n\nDiscovery will only use configured, authorized providers.');
}

async function listProviders(chatId) {
  const { data, error } = await db.from('uploader_providers')
    .select('id,name,allowed_hosts,enabled,permission_confirmed,notes')
    .order('name', { ascending: true });
  if (error) throw error;
  if (!data?.length) return send(chatId, 'No providers are configured yet. Run the Smart Uploader Supabase migration first.');

  const websites = data.filter(provider => provider.id !== 'youtube-official');
  const youtube = data.filter(provider => provider.id === 'youtube-official');
  const format = provider => {
    const state = !provider.permission_confirmed ? 'permission not confirmed' :
      provider.enabled ? 'enabled' : 'registered, adapter/setup pending';
    return provider.name + ' — ' + state + '\nHost: ' + (provider.allowed_hosts || []).join(', ') +
      (provider.notes ? '\nNote: ' + provider.notes : '');
  };
  const sections = [];
  sections.push('WEBSITE PROVIDERS (' + websites.length + ')');
  sections.push(websites.length ? websites.map(format).join('\n\n') : 'No website adapters configured.');
  sections.push('YOUTUBE CHANNEL PROVIDERS (' + youtube.length + '; ' + youtubeOfficial.CHANNELS.length + ' official RSS feeds configured in code)');
  sections.push(youtube.length ? youtube.map(format).join('\n\n') : 'No YouTube channel provider configured.');
  sections.push('WEBSITE DIRECTORY (manual visit only; not episode adapters)\n' +
    'Crunchyroll — crunchyroll.com (subscription/catalogue availability varies)\n' +
    'Netflix — netflix.com (subscription/catalogue availability varies)\n' +
    'Anime-Planet — anime-planet.com (legal discovery/partner catalogue; regional availability varies)');
  sections.push('Automatic mode searches only enabled adapters. Directory sites are not crawled or embedded. Manual mode accepts only configured allowlisted hosts. Candidate links still require review; no episode is published automatically.');
  return send(chatId, 'Configured source groups\n\n' + sections.join('\n\n'));
}
async function showAutoTrending(chatId) {
  const settings = await trendingManager.getSettings(db);
  const state = settings.auto_enabled ? 'ON' : 'OFF';
  const refreshed = settings.last_refreshed_at
    ? new Date(settings.last_refreshed_at).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })
    : 'Not refreshed yet';
  return telegram('sendMessage', {
    chat_id: chatId,
    text: 'MiraAnime Auto Trending\nStatus: ' + state +
      '\nLast refresh: ' + refreshed +
      '\n\nThe bot checks AniList public trending/popularity data and ranks only exact, unambiguous matches already in your MiraAnime catalogue. Other catalogue titles stay visible below. It never adds or plays an anime automatically.',
    reply_markup: { inline_keyboard: [
      [{ text: '✅ Enable', callback_data: 'trend:on' }, { text: '⏸ Disable', callback_data: 'trend:off' }],
      [{ text: '🔄 Refresh now', callback_data: 'trend:refresh' }]
    ] }
  });
}

async function manageAutoTrending(chatId, actorId, action) {
  if (action === 'on') await trendingManager.setEnabled(db, true);
  else if (action === 'off') await trendingManager.setEnabled(db, false);
  else if (action !== 'refresh') return send(chatId, 'Usage: /autotrending on | off | refresh | status');

  if (action === 'off') {
    await audit(null, actorId, 'auto_trending_disabled', 'Automatic homepage trending order disabled.');
    return send(chatId, 'Auto Trending OFF. Main Page is back to the normal catalogue order.');
  }
  try {
    const result = await trendingManager.refreshTrending(db);
    await audit(null, actorId, 'auto_trending_refreshed',
      'AniList trending refresh matched ' + result.matched + ' local catalogue titles.');
    return send(chatId, 'Auto Trending ' + (action === 'on' ? 'ON' : 'refreshed') +
      '\nAniList results checked: ' + result.fetched +
      '\nExact local catalogue matches ranked: ' + result.matched +
      '\nUnmatched/ambiguous titles were not added. Other anime remain below the ranked titles.');
  } catch (error) {
    if (action === 'on') await trendingManager.setEnabled(db, false);
    throw error;
  }
}

async function checkLinksNow(chatId, actorId) {
  const key = String(chatId);
  const now = Date.now();
  const lastRun = linkCheckLastRun.get(key) || 0;
  if (now - lastRun < 30_000) return send(chatId, 'Link Check বারবার চালানোর আগে ৩০ সেকেন্ড বিরতি দাও।');
  linkCheckLastRun.set(key, now);
  await send(chatId, 'Published episode link check শুরু করছি। একবারে সর্বোচ্চ ৩০টি enabled ও permission-confirmed provider link পরীক্ষা হবে।');
  const report = await linkChecker.checkBatch(db, { limit: 30, force: true });
  if (!report.checked) {
    return send(chatId, 'এই batch-এ check করার মতো allowlisted published link পাওয়া যায়নি। নতুন provider যোগ করতে হলে তার official integration method ও permission confirm করতে হবে।');
  }
  const c = report.summary || {};
  const count = key => Number(c[key] || 0);
  const details = report.items.filter(item => item.status !== 'reachable').slice(0, 3)
    .map(item => '• ' + item.title + ' — ' + item.status +
      (item.httpStatus ? ' (HTTP ' + item.httpStatus + ')' : '') + '\n' + String(item.sourceUrl || '').slice(0, 240))
    .join('\n');
  await audit(null, actorId, 'episode_link_check',
    'Manual link check completed for ' + report.checked + ' published episode(s).');
  return send(chatId,
    'MiraAnime Link Check Report\n' +
    'Checked: ' + report.checked + ' | Available eligible links: ' + report.availableForChecking +
    '\nReachable: ' + count('reachable') +
    '\nUnavailable: ' + count('unavailable') +
    '\nVerification required: ' + count('verification_required') +
    '\nRate limited: ' + count('rate_limited') +
    '\nRedirect: ' + count('redirect') +
    '\nTemporary error: ' + count('temporary_error') +
    '\nOther/uncertain: ' + count('unknown_response') +
    (details ? '\n\nNeeds attention:\n' + details : '') +
    '\n\nNote: HTTP reachable মানেই actual playback confirmed নয়। Verification challenge এলে browser-এ manually check করো। কোনো episode auto-delete/unpublish করা হয়নি।');
}

async function status(chatId, id) {
  const fields = 'id,anime_title,job_scope,season_number,source_mode,status,total_candidates,published_count,error_count,created_at,options,last_error';
  let query = db.from('uploader_jobs').select(fields)
    .order('created_at', { ascending: false }).limit(5);
  if (id) query = db.from('uploader_jobs').select(fields).eq('id', id).limit(1);
  const { data, error } = await query;
  if (error) throw error;
  if (!data?.length) return send(chatId, id ? 'Job not found.' : 'No uploader jobs yet.');
  const lines = data.map(j => {
    const notes = Array.isArray(j.options?.workerNotes) ? j.options.workerNotes.slice(0, 3) : [];
    return j.id + '\n' + j.anime_title + ' — ' + j.status +
      '\nCandidates: ' + (j.total_candidates ?? 0) + ' | Published: ' + (j.published_count ?? 0) + ' | Errors: ' + (j.error_count ?? 0) +
      (j.last_error ? '\nError: ' + String(j.last_error).slice(0, 300) : '') +
      (notes.length ? '\nDetails:\n' + notes.map(note => '• ' + String(note).slice(0, 220)).join('\n') : '');
  });
  return send(chatId, lines.join('\n\n'));
}

async function reviewQueue(chatId, jobId) {
  let selectedJobId = jobId;
  if (selectedJobId && !safeId(selectedJobId)) {
    return send(chatId, 'Invalid Job ID. Use /status to copy the full Job ID.');
  }
  if (!selectedJobId) {
    const { data: pendingRows, error: pendingError } = await db.from('uploader_candidates')
      .select('job_id').eq('review_status', 'pending')
      .order('created_at', { ascending: false }).limit(1);
    if (pendingError) throw pendingError;
    selectedJobId = pendingRows?.[0]?.job_id;
    if (!selectedJobId) {
      return send(chatId, 'No candidates are waiting for review. Send /status to see recent jobs.');
    }
  }
  const { data: jobRows, error: jobError } = await db.from('uploader_jobs')
    .select('id,anime_title,status,total_candidates,options,last_error')
    .eq('id', selectedJobId).limit(1);
  if (jobError) throw jobError;
  const job = jobRows?.[0];
  if (!job) return send(chatId, 'Job not found. Send /status to see recent jobs.');
  const { data, error } = await db.from('uploader_candidates')
    .select('id,episode_number,episode_title,language_label,source_host,source_url,validation_status')
    .eq('job_id', job.id).eq('review_status', 'pending')
    .order('episode_number', { ascending: true }).limit(8);
  if (error) throw error;
  if (!data?.length) {
    const notes = Array.isArray(job.options?.workerNotes) ? job.options.workerNotes.slice(0, 5) : [];
    return send(chatId, job.anime_title + ': no pending candidates.\nJob status: ' + job.status +
      (job.last_error ? '\nError: ' + String(job.last_error).slice(0, 300) : '') +
      (notes.length ? '\n\nDiscovery details:\n' + notes.map(note => '• ' + String(note).slice(0, 220)).join('\n') : '') +
      '\n\nTry /status ' + job.id + ' for the latest job details.');
  }
  const lines = data.map((c, i) =>
    (i + 1) + '. Episode ' + (c.episode_number ?? 'unmapped') +
    (c.episode_title ? ' — ' + c.episode_title : '') +
    '\n' + (c.language_label || 'Language unknown') + ' | ' + c.source_host +
    '\n' + c.source_url +
    '\nID: ' + c.id + ' | Check: ' + c.validation_status
  );
  return send(chatId, 'Approval Queue — ' + job.anime_title +
    '\nPending shown: ' + data.length + ' (max 8 per view)' +
    '\n\n' + lines.join('\n\n') +
    '\n\nApprove: /approve CANDIDATE_ID' +
    '\nReject: /reject CANDIDATE_ID' +
    '\nReview next batch with /review ' + selectedJobId +
    '\nApproval only records your review; it does not publish episodes.');
}

async function reviewCandidate(chatId, actorId, candidateId, decision) {
  if (!/^cand_[a-f0-9]{32}$/.test(String(candidateId || ''))) {
    return send(chatId, 'Invalid candidate ID. Copy the full ID from /review JOB_ID.');
  }
  const { data: candidate, error: readError } = await db.from('uploader_candidates')
    .select('id,job_id,episode_number,source_host,review_status')
    .eq('id', candidateId).maybeSingle();
  if (readError) throw readError;
  if (!candidate) return send(chatId, 'Candidate not found.');
  if (candidate.review_status !== 'pending') return send(chatId, 'Already reviewed: ' + candidate.review_status);
  const next = decision === 'approve' ? 'approved' : 'rejected';
  const { data: changed, error } = await db.from('uploader_candidates')
    .update({ review_status: next, updated_at: new Date().toISOString() })
    .eq('id', candidateId).eq('review_status', 'pending')
    .select('id').maybeSingle();
  if (error) throw error;
  if (!changed) return send(chatId, 'This candidate was already reviewed by another action.');
  await audit(candidate.job_id, actorId, 'candidate_' + next,
    'Candidate ' + candidateId + ' marked ' + next + '; no publishing was performed.');
  return send(chatId, 'Candidate ' + next.toUpperCase() +
    '\nEpisode: ' + (candidate.episode_number ?? 'unmapped') +
    '\nSource: ' + candidate.source_host +
    '\nNo episode was published.');
}

async function approveBatch(chatId, actorId, jobId, confirmation) {
  if (!/^job_[a-f0-9]{32}$/.test(String(jobId || ''))) {
    return send(chatId, 'Usage: /approve-batch JOB_ID [CONFIRM]');
  }
  const { data: job, error: jobError } = await db.from('uploader_jobs')
    .select('id,anime_title').eq('id', jobId).maybeSingle();
  if (jobError) throw jobError;
  if (!job) return send(chatId, 'Job not found.');

  const { data: candidates, error: candidateError } = await db.from('uploader_candidates')
    .select('id,provider_id,episode_number,language_label,source_url,validation_status,review_status')
    .eq('job_id', jobId).eq('review_status', 'pending')
    .order('episode_number', { ascending: true }).limit(500);
  if (candidateError) throw candidateError;
  if (!candidates?.length) return send(chatId, 'No pending candidates in this job.');

  const { data: providers, error: providerError } = await db.from('uploader_providers')
    .select('id,allowed_hosts').eq('permission_confirmed', true);
  if (providerError) throw providerError;
  const providerMap = new Map((providers || []).map(p => [p.id, p]));
  const grouped = new Map();
  let skipped = 0;
  for (const c of candidates) {
    let url;
    try { url = new URL(c.source_url); } catch { skipped++; continue; }
    const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
    const provider = providerMap.get(c.provider_id);
    const hostAllowed = provider && (provider.allowed_hosts || []).some(h => {
      const allowed = String(h).toLowerCase().replace(/^www\./, '');
      return host === allowed || host.endsWith('.' + allowed);
    });
    const badValidation = ['invalid', 'unavailable', 'blocked', 'duplicate'].includes(c.validation_status);
    const episode = Number(c.episode_number);
    if (url.protocol !== 'https:' || !hostAllowed || badValidation || !Number.isFinite(episode) || episode <= 0) {
      skipped++;
      continue;
    }
    const key = episode + '|' + String(c.language_label || '').toLowerCase();
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(c);
  }
  const eligible = [];
  for (const group of grouped.values()) {
    if (group.length === 1) eligible.push(group[0]);
    else skipped += group.length;
  }
  if (!eligible.length) {
    return send(chatId, job.anime_title + '\nNo unambiguous, permission-allowlisted candidates are eligible for batch approval. Skipped: ' + skipped + '.');
  }
  if (String(confirmation || '').toUpperCase() !== 'CONFIRM') {
    return send(chatId, 'Batch approval preview — ' + job.anime_title +
      '\nPending: ' + candidates.length + ' | Eligible: ' + eligible.length + ' | Skipped: ' + skipped +
      '\n\nThis will approve candidates with unique episode number/language pairs and a permission-confirmed provider host. Invalid, unavailable, blocked, duplicate, unmapped, or ambiguous candidates are skipped.' +
      '\n\nOnly continue if you have checked source authorization and episode numbering:' +
      '\n/approve-batch ' + jobId + ' CONFIRM');
  }
  const ids = eligible.map(c => c.id);
  const { data: changed, error } = await db.from('uploader_candidates')
    .update({ review_status: 'approved', updated_at: new Date().toISOString() })
    .in('id', ids).eq('review_status', 'pending').select('id');
  if (error) throw error;
  const approved = changed?.length || 0;
  await audit(jobId, actorId, 'candidate_batch_approved',
    'Batch approval recorded for ' + approved + ' candidates; ' + skipped + ' candidates skipped.');
  return send(chatId, 'Batch approval complete — ' + job.anime_title +
    '\nApproved: ' + approved + ' | Skipped: ' + skipped +
    '\nNo episodes have been published yet.' +
    '\nNext: /publish-batch ' + jobId + ' SERIES_ID');
}

async function publishBatch(chatId, actorId, jobId, seriesId) {
  if (!/^job_[a-f0-9]{32}$/.test(String(jobId || '')) || !safeId(seriesId)) {
    return send(chatId, 'Usage: /publish-batch JOB_ID SERIES_ID');
  }
  const { data: series, error: seriesError } = await db.from('anime_series')
    .select('id,title').eq('id', seriesId).maybeSingle();
  if (seriesError) throw seriesError;
  if (!series) return send(chatId, 'Anime page not found. Use the Series ID returned by /createanime.');

  const { data: candidates, error } = await db.from('uploader_candidates')
    .select('id,episode_number,validation_status')
    .eq('job_id', jobId).eq('review_status', 'approved')
    .order('episode_number', { ascending: true }).limit(500);
  if (error) throw error;
  if (!candidates?.length) return send(chatId, 'No approved candidates are ready to publish for this job.');
  const ready = candidates.filter(c => Number.isFinite(Number(c.episode_number)) &&
    Number(c.episode_number) > 0 &&
    !['invalid', 'unavailable', 'blocked', 'duplicate'].includes(c.validation_status));
  const skipped = candidates.length - ready.length;
  if (!ready.length) return send(chatId, 'No approved candidates have a valid episode number. Skipped: ' + skipped + '.');

  await send(chatId, 'Publishing batch to "' + series.title + '"…\nReady: ' + ready.length + ' | Skipped: ' + skipped);
  let cursor = 0;
  let published = 0;
  let alreadyPublished = 0;
  let failed = 0;
  const errors = [];
  async function worker() {
    while (cursor < ready.length) {
      const item = ready[cursor++];
      let result;
      try {
        result = await db.rpc('publish_uploader_candidate', {
          p_candidate_id: item.id,
          p_series_id: seriesId,
          p_episode_number: Number(item.episode_number)
        });
      } catch (error) {
        failed++;
        if (errors.length < 5) errors.push('Episode ' + item.episode_number + ': ' + String(error?.message || error));
        continue;
      }
      if (result.error) {
        failed++;
        if (errors.length < 5) errors.push('Episode ' + item.episode_number + ': ' + result.error.message);
      } else if (result.data?.alreadyPublished) {
        alreadyPublished++;
      } else if (result.data?.published) {
        published++;
      } else {
        failed++;
        if (errors.length < 5) errors.push('Episode ' + item.episode_number + ': unexpected publish response');
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, ready.length) }, () => worker()));
  const { data: job, error: readJobError } = await db.from('uploader_jobs')
    .select('error_count').eq('id', jobId).maybeSingle();
  if (readJobError) throw readJobError;
  const hasIssues = failed > 0 || skipped > 0;
  const { error: updateError } = await db.from('uploader_jobs').update({
    status: hasIssues ? 'completed_with_errors' : 'completed',
    error_count: Number(job?.error_count || 0) + failed,
    finished_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  }).eq('id', jobId);
  if (updateError) throw updateError;
  await audit(jobId, actorId, 'candidate_batch_published',
    'Batch publish finished: ' + published + ' new, ' + alreadyPublished + ' already published, ' + failed + ' failed, ' + skipped + ' skipped.');
  return send(chatId, 'Batch publish report — ' + series.title +
    '\nNewly published: ' + published +
    '\nAlready published: ' + alreadyPublished +
    '\nFailed: ' + failed +
    '\nSkipped: ' + skipped +
    (errors.length ? '\n\nFirst errors:\n' + errors.join('\n') : ''));
}

async function setJobStatus(chatId, actorId, id, action) {
  if (!safeId(id)) return send(chatId, 'Please provide a valid job ID.');
  const allowed = { pause: ['queued', 'discovering', 'validating'], resume: ['paused'], cancel: ['queued', 'paused', 'awaiting_approval', 'discovering', 'validating'] };
  const next = { pause: 'paused', resume: 'queued', cancel: 'cancelled' }[action];
  const { data: current, error: readError } = await db.from('uploader_jobs').select('id,status').eq('id', id).maybeSingle();
  if (readError) throw readError;
  if (!current) return send(chatId, 'Job not found.');
  if (!allowed[action].includes(current.status)) return send(chatId, 'Cannot ' + action + ' a job while it is ' + current.status + '.');
  const { error } = await db.from('uploader_jobs').update({ status: next, updated_at: new Date().toISOString() }).eq('id', id).eq('status', current.status);
  if (error) throw error;
  await audit(id, actorId, 'job_' + action, 'Job status changed to ' + next + ' from Telegram.');
  return send(chatId, 'Job ' + action + ' requested. Current state: ' + next + '.');
}


async function affiliateStatus(chatId) {
  const [providers, setting] = await Promise.all([
    db.from('affiliate_providers').select('id,name,region,status,integration_mode').order('region').order('name'),
    db.from('affiliate_settings').select('value').eq('key', 'auto_product').maybeSingle()
  ]);
  if (providers.error) throw providers.error;
  if (setting.error) throw setting.error;
  const enabled = Boolean(setting.data?.value?.enabled);
  const lines = (providers.data || []).map(p => '• ' + p.name + ' (' + p.region + '): ' + p.status + ' / ' + p.integration_mode);
  return send(chatId, 'MiraAnime Affiliate Manager\nAuto Product: ' + (enabled ? 'ON' : 'OFF') +
    '\nApproval required: YES\n\nProviders:\n' + (lines.join('\n') || 'No providers configured') +
    '\n\nPartners stay pending until account/site approval is confirmed.');
}

async function setAutoProduct(chatId, value) {
  if (!['on', 'off'].includes(String(value || '').toLowerCase())) {
    return send(chatId, 'Usage: /autoproduct on OR /autoproduct off');
  }
  const enabled = String(value).toLowerCase() === 'on';
  const { data: current, error: readError } = await db.from('affiliate_settings')
    .select('value').eq('key', 'auto_product').maybeSingle();
  if (readError) throw readError;
  const settings = {
    ...(current?.value || {}),
    enabled,
    max_products_per_episode: 3,
    require_approval: true
  };
  const { error } = await db.from('affiliate_settings').upsert({
    key: 'auto_product', value: settings, updated_at: new Date().toISOString()
  }, { onConflict: 'key' });
  if (error) throw error;
  return send(chatId, 'Auto Product is now ' + (enabled ? 'ON' : 'OFF') +
    '. Only active, approved products from approved providers can appear.');
}

async function addAffiliateProduct(chatId, actorId, raw) {
  const parts = String(raw || '').split('|').map(x => x.trim());
  if (parts.length < 3 || !parts[0] || !parts[1] || !affiliateManager.isSafeHttpsUrl(parts[2])) {
    return send(chatId, 'Usage:\n/productadd provider | product title | https://affiliate-tracking-link | keyword1, keyword2\nExample: /productadd techohut | Anime desk lamp | https://shop.example/track | anime, lamp');
  }
  const providerId = parts[0].toLowerCase();
  const { data: provider, error: providerError } = await db.from('affiliate_providers')
    .select('id,name,status').eq('id', providerId).maybeSingle();
  if (providerError) throw providerError;
  if (!provider) return send(chatId, 'Unknown provider. Use /affiliate to see provider IDs.');
  const keywords = String(parts[3] || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 30);
  const { data, error } = await db.from('affiliate_products').insert({
    id: 'prod_' + crypto.randomBytes(12).toString('hex'),
    provider_id: providerId,
    title: parts[1].slice(0, 180),
    product_url: parts[2],
    keywords,
    active: true,
    approved: false,
    created_by: String(actorId)
  }).select('id,title').single();
  if (error) throw error;
  return send(chatId, 'Product saved for review.\n' + data.title + '\nID: ' + data.id +
    '\nProvider: ' + provider.name + ' (' + provider.status + ')' +
    '\nIt will not appear on the website until the provider and product are approved.');
}

async function listAffiliateProducts(chatId) {
  const { data, error } = await db.from('affiliate_products')
    .select('id,title,provider_id,active,approved,click_count').order('created_at', { ascending: false }).limit(15);
  if (error) throw error;
  if (!data?.length) return send(chatId, 'No affiliate products yet. Add one with /productadd.');
  const lines = data.map(p => p.title + '\nID: ' + p.id + ' | ' + p.provider_id +
    ' | ' + (p.approved ? 'approved' : 'pending') + ' | clicks: ' + (p.click_count || 0));
  return send(chatId, 'Recent affiliate products\n\n' + lines.join('\n\n'));
}

async function approveAffiliateProduct(chatId, id) {
  if (!/^prod_[a-f0-9]{24}$/.test(String(id || ''))) return send(chatId, 'Usage: /productapprove PRODUCT_ID');
  const { data: product, error: readError } = await db.from('affiliate_products')
    .select('id,title,provider_id').eq('id', id).maybeSingle();
  if (readError) throw readError;
  if (!product) return send(chatId, 'Product not found.');
  const { data: provider, error: providerError } = await db.from('affiliate_providers')
    .select('status').eq('id', product.provider_id).maybeSingle();
  if (providerError) throw providerError;
  if (provider?.status !== 'approved') return send(chatId, 'Cannot approve this product yet: its affiliate provider is not approved. Confirm the partner account and terms first.');
  const { error } = await db.from('affiliate_products').update({
    approved: true, updated_at: new Date().toISOString()
  }).eq('id', id);
  if (error) throw error;
  return send(chatId, 'Approved: ' + product.title + '. It can be matched when Auto Product is ON.');
}

async function handle(message) {
  if (!message?.text || !message.chat?.id) return;
  const chatId = message.chat.id;
  const actorId = message.from?.id;
  const rawCommand = message.text.trim().split(/\s+/)[0].split('@')[0].toLowerCase();
  if (rawCommand === '/myid') {
    return await send(chatId, 'Your Telegram ID: ' + String(actorId) + '\nAdd this number to TELEGRAM_ADMIN_IDS in Render.');
  }
  if (!allowedIds.has(String(actorId))) {
    await send(chatId, 'This bot is private. Your Telegram account is not authorized.');
    return;
  }
  const key = String(chatId);
  if (message.text.trim() === '🇧🇩 বাংলা') { userLanguages.set(key, 'bn'); userFlows.delete(key); return showMenu(chatId, 'bn'); }
  if (message.text.trim() === '🇬🇧 English') { userLanguages.set(key, 'en'); userFlows.delete(key); return showMenu(chatId, 'en'); }
  const lang = langFor(chatId);
  const txt = message.text.trim();
  if (txt === '/guide' || txt === '📖 Guide') { userFlows.delete(key); return sendGuide(chatId, lang); }
  if (txt === '/start' || txt === '/help' || txt === (lang === 'bn' ? '❔ সাহায্য' : '❔ Help')) { userFlows.delete(key); return showMenu(chatId, lang); }
  if (txt === (lang === 'bn' ? '➕ Anime যোগ করুন' : '➕ Add anime')) { userFlows.set(key, { step: 'title' }); return send(chatId, lang === 'bn' ? 'Anime-এর নাম পাঠাও। AniList থেকে সঠিক title বেছে নিলে এক button-এ page তৈরি + episode খোঁজা শুরু হবে।' : 'Send an anime title. Choose the correct AniList result, then one button can create its page and start episode discovery.'); }
  if (txt === (lang === 'bn' ? '🔎 Anime খুঁজুন' : '🔎 Find anime')) { userFlows.set(key, { step: 'find' }); return send(chatId, lang === 'bn' ? 'Anime-এর নাম লিখে পাঠাও।' : 'Send an anime title to search on AniList.'); }
  if (txt === '🔍 Link Check') {
    try { return await checkLinksNow(chatId, actorId); }
    catch (error) {
      console.error('Telegram link check button failed:', error.message || error);
      return send(chatId, 'Link Check চালানো যায়নি। একটু পরে /checklinks দিয়ে আবার চেষ্টা করো।');
    }
  }
  if (txt === '📋 Review') {
    try { return await reviewQueue(chatId); }
    catch (error) {
      console.error('Telegram review button failed:', error.message || error);
      return send(chatId, 'Could not load the review queue. Please try /review or /status.');
    }
  }
  if (txt === '📊 Status') {
    try { return await status(chatId); }
    catch (error) {
      console.error('Telegram status button failed:', error.message || error);
      return send(chatId, 'Could not load status. Please try /status again.');
    }
  }
  if (txt === '📈 Auto Trending') {
    try { return await showAutoTrending(chatId); }
    catch (error) { console.error('Auto Trending menu failed:', error.message || error); return send(chatId, 'Auto Trending is not ready yet. Apply the homepage trending migration first.'); }
  }
  if (txt === '📡 Providers') {
    try { return await listProviders(chatId); }
    catch (error) {
      console.error('Telegram providers button failed:', error.message || error);
      return send(chatId, 'Could not load providers. Please try /providers again.');
    }
  }
  if (userFlows.get(key)?.step === 'find' && !txt.startsWith('/')) { userFlows.delete(key); await findAnimeMetadata(chatId, txt); return showMenu(chatId, lang); }
  if (await guidedFlow(chatId, actorId, txt, lang)) return;
  const [commandRaw, ...args] = message.text.trim().split(/\s+/);
  const command = commandRaw.split('@')[0].toLowerCase().replace(/_/g, '-');
  try {
    if (command === '/start' || command === '/help') {
      return await send(chatId,
        'MiraAnime Smart Uploader\n\n' +
        '/findanime Anime Name — search AniList and preview posters/details\n' +
        '/createanime ANILIST_ID — create anime page after preview\n' +
        '/newjob Anime Name — full anime, automatic approved providers\n' +
        '/newseason SeasonNumber Anime Name — one season\n' +
        '/manual Anime Name | https://approved-host/... — manual source\n' +
        '/both Anime Name | https://approved-host/... — approved providers + manual source\n' +
        '/myid — show your numeric Telegram ID for the private admin allowlist\n' +
        '/status — latest jobs\n/status JOB_ID — one job\n' +
        '/review JOB_ID — show pending candidates\n/approve CANDIDATE_ID\n/approve-batch JOB_ID [CONFIRM]\n/publish-batch JOB_ID SERIES_ID\n/reject CANDIDATE_ID\n' +
        '/pause JOB_ID\n/resume JOB_ID\n/cancel JOB_ID\n\n' +
        'Jobs start in Approval Mode. No episode is published automatically by this first version.');
    }
    if (command === '/affiliate') return await affiliateStatus(chatId);
    if (command === '/autoproduct') return await setAutoProduct(chatId, args[0]);
    if (command === '/productadd') return await addAffiliateProduct(chatId, actorId, message.text.slice(commandRaw.length).trim());
    if (command === '/products') return await listAffiliateProducts(chatId);
    if (command === '/productapprove') return await approveAffiliateProduct(chatId, args[0]);
    if (command === '/findanime') return await findAnimeMetadata(chatId, args.join(' '));
    if (command === '/createanime') return await createAnimeFromMetadata(chatId, actorId, args[0]);
    if (command === '/newjob') return await createJob(chatId, actorId, args.join(' '), 'full_anime', null, 'automatic', null);
    if (command === '/newseason') {
      const season = Number(args[0]);
      if (!Number.isInteger(season) || season < 1 || season > 99) return await send(chatId, 'Usage: /newseason 2 Anime Name');
      return await createJob(chatId, actorId, args.slice(1).join(' '), 'season', season, 'automatic', null);
    }
    if (command === '/manual' || command === '/both') {
      const parts = message.text.slice(commandRaw.length).trim().split('|');
      if (parts.length !== 2) return await send(chatId, 'Usage: /' + command.slice(1) + ' Anime Name | https://approved-host/path');
      return await createJob(chatId, actorId, parts[0], 'full_anime', null, command === '/both' ? 'both' : 'manual', parts[1].trim());
    }
    if (command === '/autotrending') {
      const action = String(args[0] || 'status').toLowerCase();
      if (action === 'status') return await showAutoTrending(chatId);
      return await manageAutoTrending(chatId, actorId, action);
    }
    if (command === '/providers') return await listProviders(chatId);
    if (command === '/checklinks') return await checkLinksNow(chatId, actorId);
    if (command === '/review') return await reviewQueue(chatId, args[0]);
    if (command === '/approve-batch') return await approveBatch(chatId, actorId, args[0], args[1]);
    if (command === '/publish-batch') return await publishBatch(chatId, actorId, args[0], args[1]);
    if (command === '/approve' || command === '/reject') return await reviewCandidate(chatId, actorId, args[0], command.slice(1));
    if (command === '/status') return await status(chatId, args[0]);
    if (['/pause', '/resume', '/cancel'].includes(command)) return await setJobStatus(chatId, actorId, args[0], command.slice(1));
    return await send(chatId, 'Unknown command. Send /help for commands.');
  } catch (error) {
    console.error('Telegram command failed:', {
      name: error?.name || 'Error',
      message: error?.message || String(error),
      cause: error?.cause ? {
        name: error.cause.name,
        message: error.cause.message,
        code: error.cause.code,
        errno: error.cause.errno,
        syscall: error.cause.syscall,
        hostname: error.cause.hostname
      } : null,
      stack: error?.stack
    });
    return await send(chatId, error?.message && /Usage:/.test(error.message)
      ? error.message
      : 'Could not complete that command. Please try again.');
  }
}

async function initializeWebhook(webhookUrl, secretToken) {
  await telegram('setWebhook', {
    url: webhookUrl,
    secret_token: secretToken,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: false
  });
  await registerBotMenu();
  console.log('Telegram webhook configured.');
}

async function handleUpdate(update) {
  if (update?.callback_query) return handleCallback(update.callback_query);
  return handle(update?.message);
}

module.exports = { initializeWebhook, handleUpdate };
