import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { createArenaApp } from '../server/app.js';
import { createSignedOAuthState } from '../server/discord.js';

function startServer(opts) {
  const { app, db, service, shutdownResources } = createArenaApp(opts);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        db,
        service,
        close: () =>
          new Promise((res) => {
            server.close(async () => {
              await shutdownResources();
              res();
            });
          })
      });
    });
  });
}

async function api(baseUrl, pathUrl, { method = 'GET', body, token, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (body !== undefined) reqHeaders['Content-Type'] = 'application/json';
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${pathUrl}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual'
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

async function loadPes13FrontendModules() {
  const tmpCompileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp4-pes13-ui-'));
  const filesToCompile = [
    { src: 'src/types.ts', out: 'types.mjs' },
    { src: 'src/api.ts', out: 'api.mjs' },
    { src: 'src/components/PlayerAvatar.tsx', out: 'PlayerAvatar.mjs' },
    { src: 'src/components/TopHeader.tsx', out: 'TopHeader.mjs' },
    { src: 'src/components/MatchResultsTable.tsx', out: 'MatchResultsTable.mjs' },
    { src: 'src/components/RacingSection.tsx', out: 'RacingSection.mjs' },
    { src: 'src/components/FriendlyMatchModal.tsx', out: 'FriendlyMatchModal.mjs' },
    { src: 'src/components/Dialogs.tsx', out: 'Dialogs.mjs' },
    { src: 'src/screens/HomeScreen.tsx', out: 'HomeScreen.mjs' },
    { src: 'src/screens/PlayersScreen.tsx', out: 'PlayersScreen.mjs' }
  ];

  for (const item of filesToCompile) {
    const fullSrc = path.resolve(process.cwd(), item.src);
    let source = fs.readFileSync(fullSrc, 'utf8');
    source = source
      .replaceAll("from '../types'", "from './types.mjs'")
      .replaceAll("from '../api'", "from './api.mjs'")
      .replaceAll("from './PlayerAvatar'", "from './PlayerAvatar.mjs'")
      .replaceAll("from '../components/PlayerAvatar'", "from './PlayerAvatar.mjs'")
      .replaceAll("from './TopHeader'", "from './TopHeader.mjs'")
      .replaceAll("from '../components/TopHeader'", "from './TopHeader.mjs'")
      .replaceAll("from '../components/MatchResultsTable'", "from './MatchResultsTable.mjs'")
      .replaceAll("from '../components/RacingSection'", "from './RacingSection.mjs'")
      .replaceAll("from './FriendlyMatchModal'", "from './FriendlyMatchModal.mjs'");

    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true
      }
    });
    fs.writeFileSync(path.join(tmpCompileDir, item.out), transpiled.outputText, 'utf8');
  }

  fs.symlinkSync(path.resolve(process.cwd(), 'node_modules'), path.join(tmpCompileDir, 'node_modules'), 'dir');

  const typesMod = await import(pathToFileURL(path.join(tmpCompileDir, 'types.mjs')).href);
  const dialogsMod = await import(pathToFileURL(path.join(tmpCompileDir, 'Dialogs.mjs')).href);
  const homeMod = await import(pathToFileURL(path.join(tmpCompileDir, 'HomeScreen.mjs')).href);
  const playersMod = await import(pathToFileURL(path.join(tmpCompileDir, 'PlayersScreen.mjs')).href);

  return {
    ...typesMod,
    ...dialogsMod,
    ...homeMod,
    ...playersMod,
    cleanup: () => fs.rmSync(tmpCompileDir, { recursive: true, force: true })
  };
}

test('PES 13 backend: football catalog parity, zero ElysiumNet/XeMoNet requirement/exposure, season leaderboard, exports & Discord notifications', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp4-pes13-backend-'));
  const dbPath = path.join(tmpDir, 'arena.db');
  const uploadsDir = path.join(tmpDir, 'uploads');

  const ADMIN_CH = '111222333444555666';
  const PUBLIC_CH = '999888777666555444';
  const sentMessages = [];

  const mockDiscordAdapter = {
    getStatus: () => ({
      oauthConfigured: true,
      botConfigured: true,
      guildIdConfigured: true,
      guildConfigured: true,
      adminChannelConfigured: true,
      publicChannelConfigured: true
    }),
    getNotificationChannelIds: () => ({
      adminChannelId: ADMIN_CH,
      publicChannelId: PUBLIC_CH
    }),
    buildAuthorizeUrl: ({ state }) =>
      `https://discord.com/oauth2/authorize?client_id=mock&state=${encodeURIComponent(state)}`,
    exchangeCodeForUser: async (code) => {
      if (code === 'user1_code') {
        return {
          discordUserId: '100000000000000001',
          username: 'pes_star_1',
          displayName: 'نجم بيس 1',
          avatarUrl: 'https://cdn.discordapp.com/avatars/100000000000000001/u1.png'
        };
      }
      if (code === 'user2_code') {
        return {
          discordUserId: '100000000000000002',
          username: 'pes_star_2',
          displayName: 'نجم بيس 2',
          avatarUrl: 'https://cdn.discordapp.com/avatars/100000000000000002/u2.png'
        };
      }
      throw new Error('INVALID_CODE');
    },
    fetchGuildMembers: async () => [],
    sendChannelMessage: async (msg) => {
      sentMessages.push(msg);
      return { ok: true, status: 200 };
    }
  };

  const srv = await startServer({ dbPath, uploadsDir, discordAdapter: mockDiscordAdapter });
  try {
    const setupRes = await api(srv.baseUrl, '/api/admin/setup-head', {
      method: 'POST',
      body: { username: 'HeadAdmin', displayName: 'Djilali', pin: '482913', keepSignedIn: true }
    });
    assert.equal(setupRes.status, 201);
    const headToken = setupRes.json.token;

    const initialState = await api(srv.baseUrl, '/api/state');
    assert.equal(initialState.status, 200);
    const catalog = initialState.json.gameCatalog;
    const fifaItem = catalog.find((g) => g.label === 'FIFA 22');
    const pes13Item = catalog.find((g) => g.label === 'PES 13');
    assert.ok(fifaItem, 'FIFA 22 catalog entry should exist');
    assert.ok(pes13Item, 'PES 13 catalog entry should exist');
    assert.equal(pes13Item.categoryAr, fifaItem.categoryAr);
    assert.equal(pes13Item.categoryType, 'FOOTBALL');
    assert.equal(pes13Item.scoreUnitLabel, 'هدف');
    assert.deepEqual(pes13Item.supportedFormats, fifaItem.supportedFormats);
    assert.deepEqual(pes13Item.supportedPlayModes, fifaItem.supportedPlayModes);
    assert.equal(pes13Item.requiresNetworkIds, false);
    assert.equal(fifaItem.requiresNetworkIds, true);

    // Log in two Discord users:
    // User 1 has NO ElysiumNet/XeMoNet IDs at all.
    // User 2 HAS saved ElysiumNet & XeMoNet IDs on their global profile (from FIFA 22) — PES 13 must still hide them!
    const st1 = createSignedOAuthState(srv.db.sessionSecret, { origin: 'http://127.0.0.1:5173', returnTo: '/' });
    const cb1 = await api(srv.baseUrl, `/api/discord/oauth/callback?code=user1_code&state=${encodeURIComponent(st1)}`);
    const cookie1 = (cb1.headers.get('set-cookie') || '').match(/cp4_discord_session=([^;]+)/)[1];
    const user1Cookie = `cp4_discord_session=${cookie1}`;

    const st2 = createSignedOAuthState(srv.db.sessionSecret, { origin: 'http://127.0.0.1:5173', returnTo: '/' });
    const cb2 = await api(srv.baseUrl, `/api/discord/oauth/callback?code=user2_code&state=${encodeURIComponent(st2)}`);
    const cookie2 = (cb2.headers.get('set-cookie') || '').match(/cp4_discord_session=([^;]+)/)[1];
    const user2Cookie = `cp4_discord_session=${cookie2}`;

    const saveIdsRes = await api(srv.baseUrl, '/api/discord/session/profile', {
      method: 'PATCH',
      headers: { Cookie: user2Cookie },
      body: { elysiumNetId: 'ELY_FIFA_SECRET', xeMoNetId: 'XEMO_FIFA_SECRET' }
    });
    assert.equal(saveIdsRes.status, 200);

    // FIFA 22 still rejects empty elysiumNetId
    const fifaTid = initialState.json.tournament.id;
    const fifaFailReg = await api(srv.baseUrl, '/api/players/register', {
      method: 'POST',
      headers: { Cookie: user1Cookie },
      body: {
        tournamentId: fifaTid,
        name: 'نجم بيس 1',
        elysiumNetId: '',
        useDiscordIdentity: true
      }
    });
    assert.equal(fifaFailReg.status, 400);

    // Create PES 13 tournament with same football formats
    const createPesRes = await api(srv.baseUrl, '/api/tournaments', {
      method: 'POST',
      token: headToken,
      body: {
        name: 'كأس PES 13 الرسمي',
        gameTitle: 'PES 13',
        gameCategory: 'كرة قدم',
        scoreUnitLabel: 'هدف',
        format: 'DIRECT_KNOCKOUT',
        playMode: 'SOLO_1V1',
        maxParticipants: 8,
        knockoutTieRule: 'SINGLE_MATCH_PENALTIES'
      }
    });
    assert.equal(createPesRes.status, 201);
    const pesTid = createPesRes.json.tournament.id;

    sentMessages.length = 0;

    // Register User 1 (no ElysiumNet) & User 2 (has ElysiumNet in global profile) into PES 13
    const reg1 = await api(srv.baseUrl, '/api/players/register', {
      method: 'POST',
      headers: { Cookie: user1Cookie },
      body: {
        tournamentId: pesTid,
        name: 'نجم بيس 1',
        elysiumNetId: '',
        xeMoNetId: '',
        clubName: 'Real Madrid',
        useDiscordIdentity: true
      }
    });
    assert.equal(reg1.status, 201);
    assert.equal(reg1.json.player.elysiumNetId, '');
    assert.equal(reg1.json.player.xeMoNetId, '');

    const reg2 = await api(srv.baseUrl, '/api/players/register', {
      method: 'POST',
      headers: { Cookie: user2Cookie },
      body: {
        tournamentId: pesTid,
        name: 'نجم بيس 2',
        clubName: 'Barcelona',
        useDiscordIdentity: true
      }
    });
    assert.equal(reg2.status, 201);
    assert.equal(reg2.json.player.elysiumNetId, '');
    assert.equal(reg2.json.player.xeMoNetId, '');

    // Verify global profile for User 2 was NOT wiped by registering in PES 13
    const profile2Row = srv.db.prepare('SELECT elysium_net_id, xemonet_id FROM player_profiles WHERE discord_user_id = ?').get('100000000000000002');
    assert.equal(profile2Row.elysium_net_id, 'ELY_FIFA_SECRET');
    assert.equal(profile2Row.xemonet_id, 'XEMO_FIFA_SECRET');

    // Approve both -> verify Discord notifications omit ElysiumNet and XeMoNet completely
    const app1 = await api(srv.baseUrl, `/api/players/${reg1.json.player.id}/status`, {
      method: 'PATCH',
      token: headToken,
      body: { status: 'APPROVED' }
    });
    assert.equal(app1.status, 200);
    const app2 = await api(srv.baseUrl, `/api/players/${reg2.json.player.id}/status`, {
      method: 'PATCH',
      token: headToken,
      body: { status: 'APPROVED' }
    });
    assert.equal(app2.status, 200);

    // Admin add & bulk import work without ElysiumNet/XeMoNet in PES 13
    const adminAddRes = await api(srv.baseUrl, `/api/tournaments/${pesTid}/players`, {
      method: 'POST',
      token: headToken,
      body: {
        name: 'لاعب يدوي بيس',
        elysiumNetId: '',
        xeMoNetId: '',
        clubName: 'Milan',
        status: 'APPROVED'
      }
    });
    assert.equal(adminAddRes.status, 201);
    assert.equal(adminAddRes.json.player.elysiumNetId, '');

    const bulkRes = await api(srv.baseUrl, `/api/tournaments/${pesTid}/players/bulk`, {
      method: 'POST',
      token: headToken,
      body: {
        linesText: 'مستورد بيس | Inter\nمستورد ثاني',
        status: 'APPROVED'
      }
    });
    assert.equal(bulkRes.status, 201);
    assert.equal(bulkRes.json.importedCount, 2);

    const editRes = await api(srv.baseUrl, `/api/players/${adminAddRes.json.player.id}`, {
      method: 'PATCH',
      token: headToken,
      body: {
        name: 'لاعب يدوي محدث',
        elysiumNetId: 'SHOULD_NOT_SAVE',
        clubName: 'Arsenal',
        level: 'PRO',
        ovrRating: 87
      }
    });
    assert.equal(editRes.status, 200);

    // Check /api/state hides network IDs on all players in PES 13
    const pesState = await api(srv.baseUrl, `/api/state?t=${pesTid}`);
    assert.equal(pesState.status, 200);
    assert.equal(pesState.json.approvedPlayers.length, 5);
    const updatedManual = pesState.json.approvedPlayers.find((p) => p.id === adminAddRes.json.player.id);
    assert.equal(updatedManual?.name, 'لاعب يدوي محدث');
    for (const p of pesState.json.players) {
      assert.equal(p.elysiumNetId, '', `Expected empty elysiumNetId for ${p.name}`);
      assert.equal(p.xeMoNetId, '', `Expected empty xeMoNetId for ${p.name}`);
    }

    // Verify all Discord bot messages emitted during PES 13 registration/approval mention users & omit ElysiumNet/XeMoNet
    assert.equal(sentMessages.length, 4);
    for (const msg of sentMessages) {
      assert.ok(!/ElysiumNet/i.test(msg.content), `Notification leaked ElysiumNet: ${msg.content}`);
      assert.ok(!/XeMoNet/i.test(msg.content), `Notification leaked XeMoNet: ${msg.content}`);
      assert.ok(!msg.content.includes('ELY_FIFA_SECRET'));
      assert.ok(!msg.content.includes('XEMO_FIFA_SECRET'));
    }

    // Verify Season Leaderboard still tracks PES 13 champion and wins even with empty elysiumNetId
    const drawRes = await api(srv.baseUrl, `/api/tournaments/${pesTid}/draw`, {
      method: 'POST',
      token: headToken,
      body: {}
    });
    assert.equal(drawRes.status, 200);

    const pesAfterDraw = await api(srv.baseUrl, `/api/state?t=${pesTid}`);
    const firstMatch = pesAfterDraw.json.knockoutMatches.find((m) => m.player1Id && m.player2Id);
    assert.ok(firstMatch);
    const winRes = await api(srv.baseUrl, `/api/matches/${firstMatch.id}/score`, {
      method: 'PATCH',
      token: headToken,
      body: { leg1Score1: 3, leg1Score2: 1 }
    });
    assert.equal(winRes.status, 200);

    const crownRes = await api(srv.baseUrl, `/api/tournaments/${pesTid}/champion`, {
      method: 'POST',
      token: headToken,
      body: { playerId: firstMatch.player1Id }
    });
    assert.equal(crownRes.status, 200);

    const pesFinalState = await api(srv.baseUrl, `/api/state?t=${pesTid}`);
    const winnerEntry = pesFinalState.json.seasonLeaderboard.find((e) => e.displayName === pesFinalState.json.players.find((p) => p.id === firstMatch.player1Id).name);
    assert.ok(winnerEntry, 'Winner from PES 13 must appear on seasonLeaderboard even without ElysiumNet');
    assert.ok(winnerEntry.titles >= 1);
    assert.ok(winnerEntry.wins >= 1);

    // Export share text must omit #ElysiumNet and empty parentheses
    const exportRes = await api(srv.baseUrl, `/api/tournaments/${pesTid}/export`);
    assert.equal(exportRes.status, 200);
    assert.ok(!exportRes.json.socialText.includes('#ElysiumNet'));
    assert.ok(!exportRes.json.fullText.includes('()'));
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PES 13 frontend: RegisterPlayerModal, NextMatchSpotlightCard, PlayersScreen hide ElysiumNet/XeMoNet while AccountSettingsModal stays untouched', async () => {
  const {
    isPes13Game,
    RegisterPlayerModal,
    NextMatchSpotlightCard,
    PlayersScreen,
    cleanup
  } = await loadPes13FrontendModules();
  try {
    assert.equal(isPes13Game('PES 13'), true);
    assert.equal(isPes13Game('pes13'), true);
    assert.equal(isPes13Game('FIFA 22'), false);

    const profileNoIds = {
      id: 50,
      cp4Id: 'CP4-000050',
      name: 'AhmedPES',
      avatarUrl: null,
      elysiumNetId: '',
      xeMoNetId: '',
      discordUserId: '900000000000000050',
      createdAt: 1700000000000
    };

    // RegisterPlayerModal for PES 13: NO ElysiumNet/XeMoNet inputs, 1-click direct registration enabled
    const regPesHtml = renderToStaticMarkup(
      React.createElement(RegisterPlayerModal, {
        gameTitle: 'PES 13',
        tournamentName: 'دوري PES 13',
        discordProfile: profileNoIds,
        onStartDiscordLogin: () => {},
        onClose: () => {},
        onSubmit: async () => {}
      })
    );
    assert.ok(!regPesHtml.includes('register_elysium_input'));
    assert.ok(!/ElysiumNet/i.test(regPesHtml));
    assert.ok(!/XeMoNet/i.test(regPesHtml));
    assert.ok(regPesHtml.includes('register_direct_saved_btn'));

    // RegisterPlayerModal for FIFA 22: DOES show ElysiumNet & XeMoNet inputs
    const regFifaHtml = renderToStaticMarkup(
      React.createElement(RegisterPlayerModal, {
        gameTitle: 'FIFA 22',
        tournamentName: 'دوري FIFA 22',
        discordProfile: profileNoIds,
        onStartDiscordLogin: () => {},
        onClose: () => {},
        onSubmit: async () => {}
      })
    );
    assert.ok(regFifaHtml.includes('register_elysium_input'));
    assert.ok(regFifaHtml.includes('ElysiumNet'));
    assert.ok(regFifaHtml.includes('XeMoNet'));

    // NextMatchSpotlightCard with hideNetworkIds=true (PES 13) hides opponent ElysiumNet/XeMoNet boxes
    const myPlayer = {
      id: 1,
      tournamentId: 10,
      profileId: 50,
      cp4Id: 'CP4-000050',
      discordUserId: '900000000000000050',
      name: 'AhmedPES',
      elysiumNetId: '',
      xeMoNetId: '',
      avatarUrl: null,
      level: 'PRO',
      ovrRating: 86,
      clubName: 'Real Madrid',
      status: 'APPROVED',
      groupId: null,
      seedOrder: 1,
      registeredAt: 1700000000000
    };
    const oppPlayer = {
      ...myPlayer,
      id: 2,
      profileId: 51,
      cp4Id: 'CP4-000051',
      name: 'KarimPES',
      elysiumNetId: 'SHOULD_STAY_HIDDEN',
      xeMoNetId: 'HIDDEN_XEMO',
      clubName: 'Barcelona'
    };
    const pesMatch = {
      id: 99,
      tournamentId: 10,
      stage: 'FINAL',
      groupId: null,
      roundNumber: 1,
      bracketIndex: 0,
      player1Id: 1,
      player2Id: 2,
      leg1Score1: null,
      leg1Score2: null,
      leg2Score1: null,
      leg2Score2: null,
      penaltyScore1: null,
      penaltyScore2: null,
      isTwoLegged: false,
      isCompleted: false,
      winnerId: null,
      nextMatchId: null,
      nextMatchSlot: 1,
      scheduledLabel: '21:00',
      scheduledAtMillis: null,
      isWalkover: false,
      walkoverReason: '',
      p1CheckedIn: false,
      p2CheckedIn: false,
      predictionVotesP1: 0,
      predictionVotesP2: 0,
      disputeStatus: 'NONE',
      disputeNotes: ''
    };
    const nextPesHtml = renderToStaticMarkup(
      React.createElement(NextMatchSpotlightCard, {
        info: { myPlayer, match: pesMatch, opponent: oppPlayer, groupName: null },
        bestOf: 1,
        allMatchesCount: 1,
        reminder: null,
        hideNetworkIds: true
      })
    );
    assert.ok(nextPesHtml.includes('KarimPES'));
    assert.ok(!nextPesHtml.includes('next_match_copy_elysium'));
    assert.ok(!nextPesHtml.includes('next_match_copy_xemonet'));
    assert.ok(!nextPesHtml.includes('SHOULD_STAY_HIDDEN'));
    assert.ok(!nextPesHtml.includes('HIDDEN_XEMO'));

    // PlayersScreen in PES 13 omits ElysiumNet/XeMoNet from placeholder and cards
    const playersPesHtml = renderToStaticMarkup(
      React.createElement(PlayersScreen, {
        state: {
          tournament: {
            id: 10,
            name: 'كأس PES 13',
            gameTitle: 'PES 13',
            gameCategory: 'كرة قدم',
            scoreUnitLabel: 'هدف',
            description: '',
            bannerUrl: null,
            startDateTime: '',
            maxParticipants: 16,
            format: 'DIRECT_KNOCKOUT',
            groupCount: 4,
            qualifiersPerGroup: 2,
            drawMode: 'RANDOM',
            knockoutTieRule: 'SINGLE_MATCH_PENALTIES',
            matchDurationMinutes: 12,
            targetGoalsRule: '',
            isRegistrationClosedManual: false,
            playMode: 'SOLO_1V1',
            teamSize: 1,
            bestOf: 1,
            racingPointsConfig: [25, 18, 15],
            status: 'REGISTRATION_OPEN',
            championPlayerId: null,
            createdAt: 1700000000000
          },
          tournaments: [],
          players: [myPlayer, oppPlayer],
          approvedPlayers: [myPlayer, oppPlayer],
          pendingPlayers: [],
          groupsWithStandings: [],
          leagueStandings: [],
          leagueMatches: [],
          knockoutMatches: [pesMatch],
          allMatches: [pesMatch],
          races: [],
          racingStandings: [],
          playerStats: [],
          overviewStats: { totalGoals: 0, totalMatches: 1, completedMatches: 0, topScorer: null, bestDefense: null, highestWinRate: null },
          championPlayer: null,
          matchReminders: [],
          isRegistrationOpenNow: true,
          currentAdmin: null,
          hasHeadAdmin: true,
          adminAccounts: [],
          adminDirectory: [],
          playerProfiles: [],
          registeredPlayersDirectory: [],
          friendlyMatches: [],
          victimsAchievements: [],
          playerUnifiedStatsMap: {},
          playerVictimsMap: {},
          currentDiscordProfile: profileNoIds,
          discordStatus: { oauthConfigured: true, botConfigured: false, guildIdConfigured: false, guildConfigured: false, inviteUrl: null, inviteConfigured: false },
          seasonLeaderboard: [],
          hallOfFame: [],
          auditLogs: [],
          gameCatalog: []
        },
        discordProfile: profileNoIds,
        onOpenRegister: () => {},
        onOpenPlayerProfile: () => {}
      })
    );
    assert.ok(playersPesHtml.includes('AhmedPES'));
    assert.ok(!/ElysiumNet/i.test(playersPesHtml));
    assert.ok(!/XeMoNet/i.test(playersPesHtml));
    assert.ok(!playersPesHtml.includes('SHOULD_STAY_HIDDEN'));

    // Verify AccountSettingsModal was not altered and still contains its global network fields
    const dialogsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Dialogs.tsx'), 'utf8');
    assert.ok(dialogsSrc.includes('data-testid="settings_elysium_input"'));
    assert.ok(dialogsSrc.includes('data-testid="settings_xemonet_input"'));
  } finally {
    cleanup();
  }
});
