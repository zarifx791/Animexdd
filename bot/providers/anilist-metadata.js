'use strict';

const ANILIST_API = 'https://graphql.anilist.co';

const SEARCH_QUERY = `query ($search: String, $page: Int!, $perPage: Int!) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { currentPage lastPage hasNextPage total perPage }
    media(search: $search, type: ANIME, isAdult: false, sort: SEARCH_MATCH) {
      id
      title { english romaji native }
      episodes
      seasonYear
      format
      status
      description(asHtml: false)
      bannerImage
      trailer { id site thumbnail }
      startDate { year month day }
      season
      duration
      averageScore
      countryOfOrigin
      source
      coverImage { extraLarge large }
      genres
      studios(isMain: true) { nodes { name } }
      staff(sort: RELEVANCE, perPage: 8) {
        edges { role node { name { full } } }
      }
    }
  }
}`;

const DETAIL_QUERY = `query ($id: Int) {
  Media(id: $id, type: ANIME, isAdult: false) {
    id
    title { english romaji native }
    episodes
    seasonYear
    format
    status
    description(asHtml: false)
    bannerImage
    trailer { id site thumbnail }
    startDate { year month day }
    season
    duration
    averageScore
    countryOfOrigin
    source
    coverImage { extraLarge large }
    genres
    studios(isMain: true) { nodes { name } }
    staff(sort: RELEVANCE, perPage: 8) {
      edges { role node { name { full } } }
    }
  }
}`;

function cleanText(value, max = 3000) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function mapAnime(item) {
  if (!item || !Number.isSafeInteger(Number(item.id)) || Number(item.id) < 1) {
    throw new Error('AniList returned an invalid anime record');
  }
  const title = item.title?.english || item.title?.romaji || item.title?.native || 'Untitled';
  const staff = item.staff?.edges || [];
  const creator = staff.find(edge => /original creator|original story|story|writer/i.test(edge.role || ''));
  return {
    anilistId: Number(item.id),
    title: cleanText(title, 160),
    alternateTitles: [item.title?.english, item.title?.romaji, item.title?.native].filter(Boolean).map(x => cleanText(x, 160)),
    episodeCount: item.episodes != null && Number.isSafeInteger(Number(item.episodes)) ? Number(item.episodes) : null,
    year: item.seasonYear ? String(item.seasonYear) : '',
    format: cleanText(item.format || '', 40),
    status: cleanText(item.status || '', 40),
    overview: cleanText(item.description || '', 3000),
    banner: typeof item.bannerImage === 'string' && item.bannerImage.startsWith('https://') ? item.bannerImage : '',
    trailer: item.trailer && item.trailer.site === 'youtube' && /^[a-zA-Z0-9_-]{6,20}$/.test(String(item.trailer.id || ''))
      ? { site: 'youtube', id: String(item.trailer.id), thumbnail: typeof item.trailer.thumbnail === 'string' && item.trailer.thumbnail.startsWith('https://') ? item.trailer.thumbnail : '' } : null,
    season: cleanText(item.season || '', 20),
    duration: item.duration != null ? Number(item.duration) : null,
    score: item.averageScore != null ? Number(item.averageScore) : null,
    country: cleanText(item.countryOfOrigin || '', 8),
    source: cleanText(item.source || '', 50),
    startDate: item.startDate?.year ? [item.startDate.year, item.startDate.month, item.startDate.day].filter(Boolean).join('-') : '',
    poster: [item.coverImage?.extraLarge, item.coverImage?.large].find(value => typeof value === 'string' && value.startsWith('https://')) || '',
    genre: (item.genres || []).map(x => cleanText(x, 40)).filter(Boolean).join(', ').slice(0, 300),
    studio: (item.studios?.nodes || []).map(x => cleanText(x.name, 100)).filter(Boolean).join(', ').slice(0, 160),
    writer: creator?.node?.name?.full ? cleanText(creator.node.name.full, 160) : ''
  };
}

async function requestAniList(query, variables, fetchImpl = fetch) {
  const response = await fetchImpl(ANILIST_API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ query, variables })
  });
  if (!response.ok) throw new Error('AniList request failed with HTTP ' + response.status);
  const payload = await response.json();
  if (payload.errors?.length) throw new Error('AniList returned a GraphQL error');
  return payload.data;
}

async function searchAnimePage(title, page = 1, fetchImpl = fetch) {
  const search = cleanText(title, 100);
  if (!search) throw new Error('Anime title is required.');
  const currentPage = Number(page);
  if (!Number.isSafeInteger(currentPage) || currentPage < 1 || currentPage > 1000) {
    throw new Error('AniList page must be between 1 and 1000.');
  }
  const perPage = 24;
  const data = await requestAniList(SEARCH_QUERY, { search, page: currentPage, perPage }, fetchImpl);
  const pageData = data?.Page || {};
  const info = pageData.pageInfo || {};
  return {
    items: (pageData.media || []).map(mapAnime),
    pageInfo: {
      currentPage: Number(info.currentPage || currentPage),
      lastPage: Number(info.lastPage || currentPage),
      hasNextPage: Boolean(info.hasNextPage),
      total: Number.isFinite(Number(info.total)) ? Number(info.total) : 0,
      perPage: Number(info.perPage || perPage)
    }
  };
}

async function searchAnime(title, fetchImpl = fetch) {
  const result = await searchAnimePage(title, 1, fetchImpl);
  return result.items;
}

async function getAnimeDetails(anilistId, fetchImpl = fetch) {
  const id = Number(anilistId);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('A valid AniList ID is required');
  const data = await requestAniList(DETAIL_QUERY, { id }, fetchImpl);
  if (!data?.Media) throw new Error('Anime not found on AniList');
  return mapAnime(data.Media);
}

function toAnimeSeriesRow(anime, id) {
  if (!anime?.title || !anime?.poster) throw new Error('Anime title and poster are required');
  return {
    id,
    title: anime.title.slice(0, 160),
    poster: anime.poster.slice(0, 1000),
    overview: (anime.overview || '').slice(0, 3000),
    year: (anime.year || '').slice(0, 10),
    studio: (anime.studio || '').slice(0, 160),
    writer: (anime.writer || '').slice(0, 160),
    genre: (anime.genre || '').slice(0, 300),
    language: '',
    screenshots: []
  };
}

module.exports = { ANILIST_API, searchAnime, searchAnimePage, getAnimeDetails, mapAnime, toAnimeSeriesRow };
