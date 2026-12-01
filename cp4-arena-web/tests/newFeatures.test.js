import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

async function loadCompiledFrontendModules() {
  const tmpCompileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp4-new-features-'));
  const filesToCompile = [
    { src: 'src/types.ts', out: 'types.mjs' },
    { src: 'src/components/PlayerAvatar.tsx', out: 'PlayerAvatar.mjs' },
    { src: 'src/components/TopHeader.tsx', out: 'TopHeader.mjs' },
    { src: 'src/components/MatchResultsTable.tsx', out: 'MatchResultsTable.mjs' },
    { src: 'src/components/RacingSection.tsx', out: 'RacingSection.mjs' },
    { src: 'src/components/BracketEsportsVisuals.tsx', out: 'BracketEsportsVisuals.mjs' },
    { src: 'src/screens/HomeScreen.tsx', out: 'HomeScreen.mjs' },
    { src: 'src/screens/BracketScreen.tsx', out: 'BracketScreen.mjs' }
  ];

  for (const item of filesToCompile) {
    const fullSrc = path.resolve(process.cwd(), item.src);
    let source = fs.readFileSync(fullSrc, 'utf8');
    source = source
      .replaceAll("from '../types'", "from './types.mjs'")
      .replaceAll("from '../components/PlayerAvatar'", "from './PlayerAvatar.mjs'")
      .replaceAll("from './PlayerAvatar'", "from './PlayerAvatar.mjs'")
      .replaceAll("from '../components/TopHeader'", "from './TopHeader.mjs'")
      .replaceAll("from '../components/MatchResultsTable'", "from './MatchResultsTable.mjs'")
      .replaceAll("from '../components/RacingSection'", "from './RacingSection.mjs'")
      .replaceAll("from '../components/BracketEsportsVisuals'", "from './BracketEsportsVisuals.mjs'");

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

  const homeMod = await import(pathToFileURL(path.join(tmpCompileDir, 'HomeScreen.mjs')).href);
  const bracketMod = await import(pathToFileURL(path.join(tmpCompileDir, 'BracketScreen.mjs')).href);
  const visualsMod = await import(pathToFileURL(path.join(tmpCompileDir, 'BracketEsportsVisuals.mjs')).href);

  return {
    ...homeMod,
    ...bracketMod,
    ...visualsMod,
    cleanup: () => fs.rmSync(tmpCompileDir, { recursive: true, force: true })
  };
}

function makeSamplePlayer(id, overrides = {}) {
  return {
    id,
    tournamentId: 1,
    profileId: id * 10,
    cp4Id: `CP4-${String(id).padStart(6, '0')}`,
    discordUserId: `90000000000000000${id}`,
    name: `لاعب ${id}`,
    elysiumNetId: `ELY-P${id}`,
    xeMoNetId: `XEMO-P${id}`,
    avatarUrl: null,
    level: 'PRO',
    ovrRating: 86,
    clubName: `Club ${id}`,
    status: 'APPROVED',
    groupId: null,
    seedOrder: id,
    registeredAt: 1700000000000 + id,
    ...overrides
  };
}

function makeSampleMatch(id, overrides = {}) {
  return {
    id,
    tournamentId: 1,
    stage: 'SEMI_FINAL',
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
    scheduledLabel: 'اليوم 21:00',
    scheduledAtMillis: null,
    isWalkover: false,
    walkoverReason: '',
    p1CheckedIn: false,
    p2CheckedIn: false,
    predictionVotesP1: 0,
    predictionVotesP2: 0,
    disputeStatus: 'NONE',
    disputeNotes: '',
    ...overrides
  };
}

test('NextMatchSpotlightCard ("مباراتك القادمة"): resolves active opponent with ElysiumNet & XeMoNet IDs and waiting states', async () => {
  const { resolvePlayerNextMatch, NextMatchSpotlightCard, cleanup } = await loadCompiledFrontendModules();
  try {
    const p1 = makeSamplePlayer(1, { name: 'djilali', elysiumNetId: 'ELY_DJILALI', xeMoNetId: 'XEMO_DJILALI' });
    const p2 = makeSamplePlayer(2, { name: 'KarimPro', elysiumNetId: 'ELY_KARIM_PRO', xeMoNetId: 'XEMO_KARIM_PRO' });
    const discordProfile = {
      id: 10,
      cp4Id: 'CP4-000001',
      name: 'djilali',
      avatarUrl: null,
      elysiumNetId: 'ELY_DJILALI',
      xeMoNetId: 'XEMO_DJILALI',
      discordUserId: '900000000000000001',
      createdAt: 1700000000000
    };

    const matchReady = makeSampleMatch(101, { stage: 'QUARTER_FINAL', player1Id: 1, player2Id: 2 });
    const matchWaiting = makeSampleMatch(102, { stage: 'SEMI_FINAL', player1Id: 1, player2Id: null });

    const state = {
      tournament: {
        id: 1,
        name: 'كأس النخبة',
        gameTitle: 'FIFA 22',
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
        bestOf: 3,
        racingPointsConfig: [25, 18, 15],
        status: 'KNOCKOUT_STAGE',
        championPlayerId: null,
        createdAt: 1700000000000
      },
      tournaments: [],
      players: [p1, p2],
      approvedPlayers: [p1, p2],
      pendingPlayers: [],
      groupsWithStandings: [],
      leagueStandings: [],
      leagueMatches: [],
      knockoutMatches: [matchReady, matchWaiting],
      allMatches: [matchWaiting, matchReady],
      races: [],
      racingStandings: [],
      playerStats: [],
      overviewStats: { totalGoals: 0, totalMatches: 2, completedMatches: 0, topScorer: null, bestDefense: null, highestWinRate: null },
      championPlayer: null,
      matchReminders: [],
      isRegistrationOpenNow: false,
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
      currentDiscordProfile: discordProfile,
      discordStatus: { oauthConfigured: true, botConfigured: false, guildIdConfigured: false, guildConfigured: false, inviteUrl: 'https://discord.gg/cp4', inviteConfigured: true },
      seasonLeaderboard: [],
      hallOfFame: [],
      auditLogs: [],
      gameCatalog: []
    };

    const info = resolvePlayerNextMatch({ state, discordProfile });
    assert.ok(info);
    assert.equal(info.match?.id, 101);
    assert.equal(info.opponent?.name, 'KarimPro');
    assert.equal(info.opponent?.elysiumNetId, 'ELY_KARIM_PRO');
    assert.equal(info.opponent?.xeMoNetId, 'XEMO_KARIM_PRO');

    const cardHtml = renderToStaticMarkup(
      React.createElement(NextMatchSpotlightCard, {
        info,
        bestOf: 3,
        allMatchesCount: 2,
        reminder: null,
        onOpenReminder: () => {},
        onToggleCheckIn: () => {}
      })
    );
    assert.ok(cardHtml.includes('data-testid="home_next_match_card"'));
    assert.ok(cardHtml.includes('مباراتك القادمة'));
    assert.ok(cardHtml.includes('KarimPro'));
    assert.ok(cardHtml.includes('ELY_KARIM_PRO'));
    assert.ok(cardHtml.includes('XEMO_KARIM_PRO'));
    assert.ok(cardHtml.includes('data-testid="next_match_copy_elysium"'));
    assert.ok(cardHtml.includes('data-testid="next_match_copy_xemonet"'));

    // Waiting for opponent TBD state
    const tbdInfo = { myPlayer: p1, match: matchWaiting, opponent: null, groupName: null };
    const tbdHtml = renderToStaticMarkup(
      React.createElement(NextMatchSpotlightCard, {
        info: tbdInfo,
        bestOf: 1,
        allMatchesCount: 2,
        reminder: null
      })
    );
    assert.ok(tbdHtml.includes('data-testid="next_match_waiting_opponent"'));
    assert.ok(tbdHtml.includes('بانتظار تحديد الخصم'));
  } finally {
    cleanup();
  }
});

test('Responsive Tournament Bracket: defaults to VERTICAL below 900px, renders round tabs & enlarged comfortable cards', async () => {
  const { resolveDefaultBracketViewMode, VerticalEsportsBracketView, cleanup } = await loadCompiledFrontendModules();
  try {
    assert.equal(resolveDefaultBracketViewMode(360), 'VERTICAL');
    assert.equal(resolveDefaultBracketViewMode(390), 'VERTICAL');
    assert.equal(resolveDefaultBracketViewMode(899), 'VERTICAL');
    assert.equal(resolveDefaultBracketViewMode(900), 'HORIZONTAL');
    assert.equal(resolveDefaultBracketViewMode(1280), 'HORIZONTAL');

    const playersById = new Map([
      [1, makeSamplePlayer(1, { name: 'Alpha' })],
      [2, makeSamplePlayer(2, { name: 'Bravo' })],
      [3, makeSamplePlayer(3, { name: 'Charlie' })],
      [4, makeSamplePlayer(4, { name: 'Delta' })]
    ]);
    const sf1 = makeSampleMatch(1, { stage: 'SEMI_FINAL', bracketIndex: 0, player1Id: 1, player2Id: 2, isCompleted: true, winnerId: 1, leg1Score1: 3, leg1Score2: 1 });
    const sf2 = makeSampleMatch(2, { stage: 'SEMI_FINAL', bracketIndex: 1, player1Id: 3, player2Id: 4 });
    const finalM = makeSampleMatch(3, { stage: 'FINAL', bracketIndex: 0, player1Id: 1, player2Id: null });

    const model = {
      preFinalStages: ['SEMI_FINAL'],
      leftWingByStage: new Map([['SEMI_FINAL', new Map([[0, sf1]])]]),
      rightWingByStage: new Map([['SEMI_FINAL', new Map([[0, sf2]])]]),
      finalMatch: finalM,
      thirdPlaceMatches: [],
      matchNumbersById: new Map([[1, 1], [2, 2], [3, 3]]),
      sideBaseSlots: 1
    };

    const verticalHtml = renderToStaticMarkup(
      React.createElement(VerticalEsportsBracketView, {
        model,
        wingFilter: 'ALL',
        playersById,
        championPlayer: null,
        bestOf: 1,
        canEdit: false,
        zoomScale: 1,
        onTapMatch: () => {}
      })
    );

    assert.ok(verticalHtml.includes('data-testid="vertical_round_tabs"'));
    assert.ok(verticalHtml.includes('data-testid="vertical_round_tab_ALL"'));
    assert.ok(verticalHtml.includes('data-testid="vertical_round_tab_SEMI_FINAL"'));
    assert.ok(verticalHtml.includes('data-testid="vertical_round_tab_FINAL"'));
    assert.ok(verticalHtml.includes('كل الأدوار'));
    assert.ok(verticalHtml.includes('esports-match-card wing-left comfortable'));
    assert.ok(verticalHtml.includes('esports-match-card wing-final comfortable'));

    // Built CSS contains mobile round tabs & comfortable rules
    const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
    const cssFiles = fs.readdirSync(distAssetsDir).filter((f) => f.endsWith('.css'));
    assert.ok(cssFiles.length >= 1);
    const css = fs.readFileSync(path.join(distAssetsDir, cssFiles[0]), 'utf8');
    assert.ok(css.includes('.esports-round-tabs'));
    assert.ok(css.includes('.esports-round-tab'));
  } finally {
    cleanup();
  }
});
