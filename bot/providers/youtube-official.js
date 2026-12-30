'use strict';

const CHANNELS = [
  { name: 'Muse India', handle: '@MuseIndiaChannel', channelId: 'UCYYhAzgWuxPauRXdPpLAX3Q' },
  { name: 'Muse Hindi Dub', handle: '@Muse_HindiDub', channelId: 'UCA9nLwuoOjfMJMNt6fG5Rlw' },
  { name: 'Muse Asia', handle: '@MuseAsia', channelId: 'UCGbshtvS9t-8CW11W7TooQg' },
  { name: 'Ani-One Asia', handle: '@AniOneAsia', channelId: 'UC0wNSTMWIL3qaorLx0jie6A' },
  { name: 'Ani-One India', handle: '@AniOneIN', channelId: 'UC67pLBZ_z4Gd46t6mW7uHjA' },
  { name: 'Muse Indonesia', handle: '@MuseIndonesia', channelId: 'UCxxnxya_32jcKj4yN1_kD7A' },
  { name: 'Ani-One Indonesia', handle: '@AniOneID', channelId: 'UCUn0hEbVJc273anl_0ozDMQ' }
];
const HOST = 'youtube.com';

function decodeXml(value) {
  return String(value || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function normalize(value) {
  return String(value || '').toLocaleLowerCase()
    .normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function parseEpisode(title) {
  const patterns = [
    /\bepisode\s*[-:#.]?\s*(\d+(?:\.\d+)?)/i,
    /\bep\s*[-:#.]?\s*(\d+(?:\.\d+)?)/i,
    /\b#\s*(\d+(?:\.\d+)?)/i
  ];
  for (const pattern of patterns) {
    const match = String(title || '').match(pattern);
    if (match) {
      const number = Number(match[1]);
      if (Number.isFinite(number) && number > 0 && number <= 999999) return number;
    }
  }
  return null;
}

function parseFeed(xml, channel) {
  const entries = String(xml || '').match(/<entry>[\s\S]*?<\/entry>/g) || [];
  return entries.map(entry => {
    const id = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1];
    const rawTitle = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1];
    const title = decodeXml(rawTitle);
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id) || !title) return null;
    return {
      providerId: 'youtube-official',
      animeTitle: title,
      episodeNumber: parseEpisode(title),
      episodeTitle: title,
      languageLabel: 'Official YouTube upload',
      sourceUrl: 'https://www.youtube.com/embed/' + id,
      sourceHost: HOST,
      videoMode: 'embed',
      validationStatus: 'needs_review',
      metadata: { channelName: channel.name, channelHandle: channel.handle, youtubeVideoId: id }
    };
  }).filter(Boolean);
}

async function fetchChannelFeed(channel, fetchImpl = fetch) {
  const url = 'https://www.youtube.com/feeds/videos.xml?channel_id=' + encodeURIComponent(channel.channelId);
  const response = await fetchImpl(url, { headers: { accept: 'application/atom+xml, application/xml, text/xml' } });
  if (!response.ok) throw new Error(channel.name + ' feed failed with HTTP ' + response.status);
  return parseFeed(await response.text(), channel);
}

async function discover({ animeTitle } = {}, fetchImpl = fetch) {
  const query = normalize(animeTitle);
  if (!query) throw new Error('Anime title is required');
  const feeds = await Promise.allSettled(CHANNELS.map(channel => fetchChannelFeed(channel, fetchImpl)));
  const candidates = [];
  const errors = [];
  feeds.forEach((result, index) => {
    if (result.status === 'rejected') {
      errors.push(CHANNELS[index].name + ': ' + String(result.reason?.message || result.reason));
      return;
    }
    for (const item of result.value) {
      const title = normalize(item.episodeTitle);
      if (title.includes(query) && item.episodeNumber !== null) candidates.push(item);
    }
  });
  const unique = new Map(candidates.map(item => [item.metadata.youtubeVideoId, item]));
  return {
    status: 'candidates_ready_for_review',
    candidates: [...unique.values()],
    feedsSucceeded: feeds.filter(result => result.status === 'fulfilled').length,
    notes: ['Searches only the latest public RSS uploads from the seven configured official channels.', 'Older catalogue titles may not appear in the latest-upload feeds.', 'YouTube region restrictions and playback availability are not verified.', ...errors]
  };
}

async function isOfficialVideo(videoId, fetchImpl = fetch) {
  if (!/^[A-Za-z0-9_-]{11}$/.test(String(videoId || ''))) return false;
  const feeds = await Promise.allSettled(CHANNELS.map(channel => fetchChannelFeed(channel, fetchImpl)));
  return feeds.some(result => result.status === 'fulfilled' &&
    result.value.some(item => item.metadata.youtubeVideoId === videoId));
}

function parseVideoId(input) {
  let url;
  try { url = new URL(input); } catch { return null; }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'youtu.be') return url.pathname.slice(1).split('/')[0] || null;
  if (host !== 'youtube.com' && host !== 'm.youtube.com' && host !== 'www.youtube.com') return null;
  if (url.pathname === '/watch') return url.searchParams.get('v');
  const match = url.pathname.match(/^\/(?:embed|shorts)\/([A-Za-z0-9_-]{11})/);
  return match?.[1] || null;
}

module.exports = { CHANNELS, HOST, normalize, parseEpisode, parseFeed, fetchChannelFeed, discover, isOfficialVideo, parseVideoId };
