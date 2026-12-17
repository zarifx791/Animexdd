'use strict';

const crypto = require('crypto');
const db = require('./supabase-db');
const anilist = require('./providers/anilist-metadata');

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

function langFor(chatId) { return userLanguages.get(String(chatId)) || 'bn'; }
function keyboard(lang) {
  const bn = lang === 'bn';
  return { keyboard: [
    [{ text: bn ? '➕ Anime যোগ করুন' : '➕ Add anime' }, { text: bn ? '🔎 Anime খুঁজুন' : '🔎 Find anime' }],
    [{ text: '📋 Review' }, { text: '📊 Status' }],
    [{ text: '📡 Providers' }, { text: '🇧🇩 বাংলা' }, { text: '🇬🇧 English' }],
    [{ text: '📖 Guide' }],
    [{ text: bn ? '❔ সাহায্য' : '❔ Help' }],
    [{ text: bn ? '❌ বাতিল' : '❌ Cancel' }]
  ], resize_keyboard: true, is_persistent: true };
}
async function sendGuide(chatId, lang) {
  const bn = lang === 'bn';
  const pages = bn ? [
    '📖 Animexd Smart Uploader — সহজ গাইড\n\nএই Bot দিয়ে Anime খোঁজা, অনুমোদিত Provider থেকে episode source খোঁজার job তৈরি, এবং candidate review করা যায়। এটি private admin bot।',
    '➕ Anime যোগ করার নিয়ম\n১) “➕ Anime যোগ করুন” চাপো।\n২) Anime-এর নাম পাঠাও।\n৩) Automatic, Manual বা Both বেছে নাও।\n• Automatic: চালু ও অনুমোদিত Provider-এ খোঁজে।\n• Manual: অনুমোদিত Provider-এর HTTPS URL দিতে হয়।\n• Both: দুই পদ্ধতি ব্যবহার করে।',
    '🔎 Anime খুঁজুন\n“🔎 Anime খুঁজুন” চাপো, তারপর নাম পাঠাও। Bot AniList থেকে poster ও তথ্য দেখাবে। পছন্দ হলে দেখানো AniList ID দিয়ে /createanime ID পাঠিয়ে Anime page তৈরি করো। শুধু search করলেই page তৈরি হয় না।',
    '📋 Review ও নিরাপদ Publish\n“📋 Review” অথবা /review JOB_ID দিয়ে pending candidate দেখো।\n/approve CANDIDATE_ID — candidate approve করে।\n/reject CANDIDATE_ID — candidate reject করে।\nমনে রেখো: approve করা মানেই episode publish নয়; এই version-এ review action নিজে থেকে publish করে না।',
    '📊 Status, Provider ও Job control\n“📊 Status” বা /status দিয়ে job-এর অবস্থা দেখো।\n“📡 Providers” বা /providers দিয়ে configured provider দেখো।\n/pause JOB_ID — job থামাও।\n/resume JOB_ID — paused job চালাও।\n/cancel JOB_ID — job cancel করো।',
    '🆘 দরকারি কমান্ড\n/start — Main menu\n/guide — এই Guide\n/help — Help/menu\n/myid — Telegram ID দেখায়\nকোনো সমস্যা হলে job ID ও error message রেখে Admin-কে জানাও। শুধু permission-confirmed ও অনুমোদিত source ব্যবহার করো।'
  ] : [
    '📖 Animexd Smart Uploader — Quick Guide\n\nUse this bot to search anime, create episode-discovery jobs with approved providers, and review candidates. This is a private admin bot.',
    '➕ Add anime\n1) Tap “➕ Add anime”.\n2) Send the anime title.\n3) Choose Automatic, Manual, or Both.\n• Automatic: searches enabled, approved providers.\n• Manual: requires an HTTPS URL from an approved provider.\n• Both: uses both methods.',
    '🔎 Find anime\nTap “🔎 Find anime” and send a title. The bot shows AniList posters and details. To create a page, use the displayed AniList ID: /createanime ID. Searching alone does not create a page.',
    '📋 Review safely\nUse “📋 Review” or /review JOB_ID to view pending candidates.\n/approve CANDIDATE_ID — marks a candidate approved.\n/reject CANDIDATE_ID — marks it rejected.\nImportant: approval does not publish an episode; this version only records the review decision.',
    '📊 Status, providers, and job controls\nUse “📊 Status” or /status to inspect jobs.\nUse “📡 Providers” or /providers to view configured providers.\n/pause JOB_ID\n/resume JOB_ID\n/cancel JOB_ID',
    '🆘 Useful commands\n/start — Main menu\n/guide — This guide\n/help — Help/menu\n/myid — Show your Telegram ID\nIf something fails, keep the Job ID and error message for the admin. Use only permission-confirmed, authorized sources.'
  ];
  for (const page of pages) await send(chatId, page);
}

async function showMenu(chatId, lang) {
  const bn = lang === 'bn';
  return telegram('sendMessage', { chat_id: chatId, text: bn ? 'Animexd Smart Uploader-এ স্বাগতম! নিচের বাটন চাপ দিয়ে কাজ শুরু করো।' : 'Welcome to Animexd Smart Uploader! Tap a button to get started.', reply_markup: keyboard(lang) });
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
    userFlows.set(key, { step: 'mode', title });
    await telegram('sendMessage', { chat_id: chatId, text: bn ? 'Source কীভাবে খুঁজব? লিখো: Automatic, Manual, অথবা Both' : 'Choose source mode: Automatic, Manual, or Both.' , reply_markup: { keyboard: [[{ text: '⚡ Automatic' }, { text: '🔗 Manual' }, { text: '🔄 Both' }], [{ text: bn ? '❌ বাতিল' : '❌ Cancel' }]], resize_keyboard: true, one_time_keyboard: true } });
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
  { command: 'start', description: 'Open Animexd uploader menu' },
  { command: 'help', description: 'Show the main menu' },
  { command: 'guide', description: 'Show the step-by-step user guide' },
  { command: 'newjob', description: 'Create a full-anime discovery job' },
  { command: 'newseason', description: 'Create a season discovery job' },
  { command: 'manual', description: 'Add one approved manual source URL' },
  { command: 'both', description: 'Use automatic and manual sources' },
  { command: 'status', description: 'Show recent jobs or one job' },
  { command: 'review', description: 'Review pending episode candidates' },
  { command: 'approve', description: 'Approve one candidate for review' },
  { command: 'reject', description: 'Reject one candidate' },
  { command: 'providers', description: 'Show configured providers' },
  { command: 'findanime', description: 'Search AniList and preview anime details' },
  { command: 'createanime', description: 'Create an anime page from AniList ID' },
  { command: 'pause', description: 'Pause a job' },
  { command: 'resume', description: 'Resume a paused job' },
  { command: 'cancel', description: 'Cancel a job' },
  { command: 'myid', description: 'Show your Telegram numeric ID' }
];

async function registerBotMenu() {
  await telegram('setMyCommands', { commands: BOT_COMMANDS });
  console.log('Telegram command menu registered.');
}

async function sendPhoto(chatId, photo, caption) {
  return telegram('sendPhoto', { chat_id: chatId, photo, caption, disable_notification: true });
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
    'To create this anime page: /createanime ' + anime.anilistId
  ].filter(Boolean);
  return lines.join('\n').slice(0, 1000);
}

async function findAnimeMetadata(chatId, query) {
  const matches = await anilist.searchAnime(query);
  if (!matches.length) return send(chatId, 'No anime matches found on AniList. Try another title.');
  await send(chatId, 'AniList found ' + matches.length + ' result(s). Review the poster and details below. Nothing is added to Animexd until you send /createanime ANILIST_ID.');
  for (const anime of matches) {
    const caption = metadataCaption(anime);
    if (anime.poster) {
      try { await sendPhoto(chatId, anime.poster, caption); }
      catch (error) { await send(chatId, caption + '\nPoster preview could not be loaded by Telegram.'); }
    } else {
      await send(chatId, caption + '\nNo poster was supplied by AniList; this result cannot be created yet.');
    }
  }
}

async function createAnimeFromMetadata(chatId, actorId, anilistId) {
  const anime = await anilist.getAnimeDetails(anilistId);
  if (!anime.poster) return send(chatId, 'AniList did not provide a poster for this title. No anime page was created.');
  const { data: existing, error: lookupError } = await db.from('anime_series')
    .select('id,title').eq('title', anime.title).limit(1);
  if (lookupError) throw lookupError;
  if (existing?.length) return send(chatId, 'This anime page already exists: ' + existing[0].title + '\nID: ' + existing[0].id);
  const row = anilist.toAnimeSeriesRow(anime, 'anime_' + crypto.randomUUID().replace(/-/g, ''));
  const { data, error } = await db.from('anime_series').insert(row).select('id,title').single();
  if (error) throw error;
  await db.from('uploader_audit_events').insert({
    actor_type: 'telegram', actor_id: String(actorId), event_type: 'anime_metadata_created',
    message: 'Anime page created from AniList metadata.',
    details: { animeSeriesId: data.id, anilistId: anime.anilistId, title: anime.title }
  });
  return send(chatId, 'Anime page created successfully!\n' + data.title + '\nSeries ID: ' + data.id +
    '\nPoster, story, year, genre and studio were added.\nNext: use /newjob ' + anime.title + ' to discover episode candidates.');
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
  const lines = data.map(provider => {
    const state = !provider.permission_confirmed ? 'permission not confirmed' :
      provider.enabled ? 'enabled' : 'registered, adapter/setup pending';
    return provider.name + ' — ' + state + '\nHosts: ' + (provider.allowed_hosts || []).join(', ');
  });
  return send(chatId, 'Configured providers\n\n' + lines.join('\n\n') +
    '\n\nAutomatic mode searches enabled providers. Manual mode uses the URL you provide.');
}

async function status(chatId, id) {
  let query = db.from('uploader_jobs').select('id,anime_title,job_scope,season_number,source_mode,status,total_candidates,published_count,error_count,created_at')
    .order('created_at', { ascending: false }).limit(5);
  if (id) query = db.from('uploader_jobs').select('id,anime_title,job_scope,season_number,source_mode,status,total_candidates,published_count,error_count,created_at').eq('id', id).limit(1);
  const { data, error } = await query;
  if (error) throw error;
  if (!data?.length) return send(chatId, id ? 'Job not found.' : 'No uploader jobs yet.');
  const lines = data.map(j => j.id + '\n' + j.anime_title + ' — ' + j.status +
    '\nCandidates: ' + j.total_candidates + ' | Published: ' + j.published_count + ' | Errors: ' + j.error_count);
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
    .select('id,anime_title,status,total_candidates')
    .eq('id', selectedJobId).limit(1);
  if (jobError) throw jobError;
  const job = jobRows?.[0];
  if (!job) return send(chatId, 'Job not found. Send /status to see recent jobs.');
  const { data, error } = await db.from('uploader_candidates')
    .select('id,episode_number,episode_title,language_label,source_host,source_url,validation_status')
    .eq('job_id', job.id).eq('review_status', 'pending')
    .order('episode_number', { ascending: true }).limit(8);
  if (error) throw error;
  if (!data?.length) return send(chatId, job.anime_title + ': no pending candidates. Job status: ' + job.status);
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
  if (txt === (lang === 'bn' ? '➕ Anime যোগ করুন' : '➕ Add anime')) { userFlows.set(key, { step: 'title' }); return send(chatId, lang === 'bn' ? 'কোন Anime-এর episode খুঁজব? নাম লিখে পাঠাও।' : 'Which anime should I search episodes for? Send its title.'); }
  if (txt === (lang === 'bn' ? '🔎 Anime খুঁজুন' : '🔎 Find anime')) { userFlows.set(key, { step: 'find' }); return send(chatId, lang === 'bn' ? 'Anime-এর নাম লিখে পাঠাও।' : 'Send an anime title to search on AniList.'); }
  if (txt === '📋 Review') {
    try { return await reviewQueue(chatId); }
    catch (error) {
      console.error('Telegram review button failed:', error.message || error);
      return send(chatId, 'Could not load the review queue. Please try /review or /status.');
    }
  }
  if (txt === '📊 Status') return status(chatId);
  if (txt === '📡 Providers') return listProviders(chatId);
  if (userFlows.get(key)?.step === 'find' && !txt.startsWith('/')) { userFlows.delete(key); await findAnimeMetadata(chatId, txt); return showMenu(chatId, lang); }
  if (await guidedFlow(chatId, actorId, txt, lang)) return;
  const [commandRaw, ...args] = message.text.trim().split(/\s+/);
  const command = commandRaw.split('@')[0].toLowerCase();
  try {
    if (command === '/start' || command === '/help') {
      return await send(chatId,
        'Animexd Smart Uploader\n\n' +
        '/findanime Anime Name — search AniList and preview posters/details\n' +
        '/createanime ANILIST_ID — create anime page after preview\n' +
        '/newjob Anime Name — full anime, automatic approved providers\n' +
        '/newseason SeasonNumber Anime Name — one season\n' +
        '/manual Anime Name | https://approved-host/... — manual source\n' +
        '/both Anime Name | https://approved-host/... — approved providers + manual source\n' +
        '/myid — show your numeric Telegram ID for the private admin allowlist\n' +
        '/status — latest jobs\n/status JOB_ID — one job\n' +
        '/review JOB_ID — show pending candidates\n/approve CANDIDATE_ID\n/reject CANDIDATE_ID\n' +
        '/pause JOB_ID\n/resume JOB_ID\n/cancel JOB_ID\n\n' +
        'Jobs start in Approval Mode. No episode is published automatically by this first version.');
    }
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
    if (command === '/providers') return await listProviders(chatId);
    if (command === '/review') return await reviewQueue(chatId, args[0]);
    if (command === '/approve' || command === '/reject') return await reviewCandidate(chatId, actorId, args[0], command.slice(1));
    if (command === '/status') return await status(chatId, args[0]);
    if (['/pause', '/resume', '/cancel'].includes(command)) return await setJobStatus(chatId, actorId, args[0], command.slice(1));
    return await send(chatId, 'Unknown command. Send /help for commands.');
  } catch (error) {
    console.error('Telegram command failed:', error.message || error);
    return await send(chatId, error?.message && /Usage:/.test(error.message)
      ? error.message
      : 'Could not complete that command. Please try again.');
  }
}

async function initializeWebhook(webhookUrl, secretToken) {
  await telegram('setWebhook', {
    url: webhookUrl,
    secret_token: secretToken,
    allowed_updates: ['message'],
    drop_pending_updates: false
  });
  await registerBotMenu();
  console.log('Telegram webhook configured.');
}

async function handleUpdate(update) {
  return handle(update?.message);
}

module.exports = { initializeWebhook, handleUpdate };
