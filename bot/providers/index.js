'use strict';

const { createProviderRegistry } = require('../provider-registry');
const aniembed = require('./aniembed');
const youtubeOfficial = require('./youtube-official');

function createConfiguredProviderRegistry() {
  const registry = createProviderRegistry();
  registry.register({
    id: 'aniembed',
    permissionConfirmed: true,
    allowedHosts: [aniembed.HOST],
    discover: async ({ animeTitle, anilistId, episodeCount, language = 'sub' } = {}) => {
      if (!anilistId) {
        return { status: 'selection_required', matches: await aniembed.searchAnime(animeTitle) };
      }
      const selected = {
        anilistId,
        title: animeTitle,
        episodeCount
      };
      return {
        status: 'candidates_ready_for_review',
        candidates: aniembed.buildEpisodeCandidates(selected, language)
      };
    }
  });
  registry.register({
    id: 'youtube-official',
    permissionConfirmed: true,
    allowedHosts: ['youtube.com', 'youtu.be'],
    discover: youtubeOfficial.discover
  });
  return registry;
}

module.exports = { createConfiguredProviderRegistry };
