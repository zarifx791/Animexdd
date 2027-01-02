'use strict';

const PLAYERS = Object.freeze([
  Object.freeze({ id: 'anime-embed', name: 'AnimeEmbed', role: 'Main player', status: 'available', detail: 'Uses the episode embed URL. Playback controls remain inside the embed host.' }),
  Object.freeze({ id: 'mira-web', name: 'Mira Web Player', role: 'Backup player', status: 'available', detail: 'Uses the existing website engine for direct video, HLS and DASH when the source and browser support them.' }),
  Object.freeze({ id: 'evox', name: 'Evox Player', role: 'Candidate integration', status: 'awaiting-apk-review', detail: 'Not enabled yet. APK inspection is needed to identify its actual components and confirm web compatibility and third-party terms.' })
]);

function listPlayers() {
  return PLAYERS.map(player => ({ ...player }));
}

function formatPlayerStatus() {
  const lines = PLAYERS.map(player => {
    const state = player.status === 'available' ? 'AVAILABLE' : 'WAITING FOR APK REVIEW';
    return '• ' + player.name + ' — ' + player.role + ' [' + state + ']\\n' + player.detail;
  });
  return ['MiraAnime Player Manager', '', ...lines, '',
    'Evox will only be enabled after its APK components are inspected. Android-only playback code cannot be dropped directly into a website; compatible features can be rebuilt for web where permitted.',
    'This screen is a status view only. It does not claim that Evox is installed or active.'
  ].join('\\n');
}

module.exports = { listPlayers, formatPlayerStatus };
