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
import { createDefaultDiscordAdapter, createSignedOAuthState } from '../server/discord.js';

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

async function loadGuildRequiredModal() {
  const tmpCompileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp4-guild-modal-compile-'));
  const filesToCompile = [
    { src: 'src/types.ts', out: 'types.mjs' },
    { src: 'src/api.ts', out: 'api.mjs' },
    { src: 'src/components/PlayerAvatar.tsx', out: 'PlayerAvatar.mjs' },
    { src: 'src/components/TopHeader.tsx', out: 'TopHeader.mjs' },
    { src: 'src/components/FriendlyMatchModal.tsx', out: 'FriendlyMatchModal.mjs' },
    { src: 'src/components/Dialogs.tsx', out: 'Dialogs.mjs' }
  ];

  for (const item of filesToCompile) {
    const fullSrc = path.resolve(process.cwd(), item.src);
    let source = fs.readFileSync(fullSrc, 'utf8');
    source = source
      .replaceAll("from '../types'", "from './types.mjs'")
      .replaceAll("from './types'", "from './types.mjs'")
      .replaceAll("from '../api'", "from './api.mjs'")
      .replaceAll("from './PlayerAvatar'", "from './PlayerAvatar.mjs'")
      .replaceAll("from './TopHeader'", "from './TopHeader.mjs'")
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
  const dialogsMod = await import(pathToFileURL(path.join(tmpCompileDir, 'Dialogs.mjs')).href);
  return {
    DiscordGuildRequiredModal: dialogsMod.DiscordGuildRequiredModal,
    cleanup: () => fs.rmSync(tmpCompileDir, { recursive: true, force: true })
  };
}

test('Default Discord adapter checkGuildMember verifies GET /guilds/{guildId}/members/{userId} across 200, 404, and 500', async () => {
  const prevBot = process.env.DISCORD_BOT_TOKEN;
  const prevGuild = process.env.DISCORD_GUILD_ID;
  const prevFetch = globalThis.fetch;

  try {
    delete process.env.DISCORD_BOT_TOKEN;
    delete process.env.DISCORD_GUILD_ID;
    const unconfiguredAdapter = createDefaultDiscordAdapter();
    const unconfRes = await unconfiguredAdapter.checkGuildMember('123456789012345678');
    assert.equal(unconfRes.ok, false);
    assert.equal(unconfRes.configured, false);
    assert.equal(unconfRes.isMember, false);

    process.env.DISCORD_BOT_TOKEN = 'bot-token-guild-check';
    process.env.DISCORD_GUILD_ID = '987654321098765432';
    const adapter = createDefaultDiscordAdapter();

    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return { ok: true, status: 200, json: async () => ({ user: { id: '123456789012345678' } }) };
    };
    const memberRes = await adapter.checkGuildMember('123456789012345678');
    assert.equal(memberRes.ok, true);
    assert.equal(memberRes.configured, true);
    assert.equal(memberRes.isMember, true);
    assert.equal(
      calls[0].url,
      'https://discord.com/api/v10/guilds/987654321098765432/members/123456789012345678'
    );
    assert.equal(calls[0].init.headers.Authorization, 'Bot bot-token-guild-check');

    globalThis.fetch = async () => ({ ok: false, status: 404 });
    const nonMemberRes = await adapter.checkGuildMember('123456789012345678');
    assert.equal(nonMemberRes.ok, true);
    assert.equal(nonMemberRes.configured, true);
    assert.equal(nonMemberRes.isMember, false);
    assert.equal(nonMemberRes.status, 404);

    globalThis.fetch = async () => ({ ok: false, status: 500 });
    const errRes = await adapter.checkGuildMember('123456789012345678');
    assert.equal(errRes.ok, false);
    assert.equal(errRes.isMember, false);
    assert.equal(errRes.error, 'DISCORD_GUILD_CHECK_FAILED');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevBot === undefined) delete process.env.DISCORD_BOT_TOKEN;
    else process.env.DISCORD_BOT_TOKEN = prevBot;
    if (prevGuild === undefined) delete process.env.DISCORD_GUILD_ID;
    else process.env.DISCORD_GUILD_ID = prevGuild;
  }
});

test('Mandatory Discord Guild Membership on Registration: blocks non-members (403 + inviteUrl), then auto-completes once joined', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp4-guild-required-reg-'));
  const dbPath = path.join(tmpDir, 'arena.db');
  const uploadsDir = path.join(tmpDir, 'uploads');
  const prevInvite = process.env.DISCORD_INVITE_URL;

  const ADMIN_CH = '111222333444555666';
  const PUBLIC_CH = '999888777666555444';
  const sentMessages = [];
  const guildMemberSet = new Set();
  let simulateBotOutage = false;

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
      if (code === 'outsider_code') {
        return {
          discordUserId: '444555666777888999',
          username: 'tarek_ps4',
          displayName: 'طارق المنافس',
          avatarUrl: 'https://cdn.discordapp.com/avatars/444555666777888999/tarek.png'
        };
      }
      throw new Error('INVALID_CODE');
    },
    fetchGuildMembers: async () => [],
    checkGuildMember: async (discordUserId) => {
      if (simulateBotOutage) {
        return { ok: false, configured: true, isMember: false, status: 503, error: 'DISCORD_GUILD_CHECK_FAILED' };
      }
      return {
        ok: true,
        configured: true,
        isMember: guildMemberSet.has(String(discordUserId)),
        status: guildMemberSet.has(String(discordUserId)) ? 200 : 404
      };
    },
    sendChannelMessage: async (msg) => {
      sentMessages.push(msg);
      return { ok: true, status: 200 };
    }
  };

  process.env.DISCORD_INVITE_URL = 'https://discord.gg/cp4-official-server';
  const srv = await startServer({ dbPath, uploadsDir, discordAdapter: mockDiscordAdapter });
  try {
    const setupRes = await api(srv.baseUrl, '/api/admin/setup-head', {
      method: 'POST',
      body: { username: 'HeadAdmin', displayName: 'Djilali', pin: '482913', keepSignedIn: true }
    });
    assert.equal(setupRes.status, 201);

    // 1. Player logs in with Discord OAuth (not yet in the Discord guild)
    const state1 = createSignedOAuthState(srv.db.sessionSecret, { origin: 'http://127.0.0.1:5173', returnTo: '/' });
    const cbRes = await api(
      srv.baseUrl,
      `/api/discord/oauth/callback?code=outsider_code&state=${encodeURIComponent(state1)}`
    );
    assert.equal(cbRes.status, 200);
    const cookieMatch = (cbRes.headers.get('set-cookie') || '').match(/cp4_discord_session=([^;]+)/);
    assert.ok(cookieMatch);
    const discordCookie = `cp4_discord_session=${cookieMatch[1]}`;

    // 1 admin notification for new OAuth account link
    assert.equal(sentMessages.length, 1);

    const st = await api(srv.baseUrl, '/api/state', { headers: { Cookie: discordCookie } });
    const tId = st.json.tournament.id;

    // 2. Membership check endpoint reports not a member + returns DISCORD_INVITE_URL
    const checkBefore = await api(srv.baseUrl, '/api/discord/guild-membership', {
      headers: { Cookie: discordCookie }
    });
    assert.equal(checkBefore.status, 200);
    assert.equal(checkBefore.json.required, true);
    assert.equal(checkBefore.json.isMember, false);
    assert.equal(checkBefore.json.inviteUrl, 'https://discord.gg/cp4-official-server');

    // 3. Attempting tournament registration while NOT in Discord server is blocked (403)
    const blockedReg = await api(srv.baseUrl, '/api/players/register', {
      method: 'POST',
      headers: { Cookie: discordCookie },
      body: {
        tournamentId: tId,
        name: 'طارق المنافس',
        elysiumNetId: 'ELY-TAREK-01',
        xeMoNetId: 'XEMO-TAREK-01',
        useDiscordIdentity: true
      }
    });
    assert.equal(blockedReg.status, 403);
    assert.equal(blockedReg.json.code, 'DISCORD_GUILD_MEMBERSHIP_REQUIRED');
    assert.equal(blockedReg.json.inviteUrl, 'https://discord.gg/cp4-official-server');

    // Player was NOT inserted and NO admin registration notification was sent
    const midState = await api(srv.baseUrl, '/api/state', { headers: { Cookie: discordCookie } });
    assert.equal(midState.json.players.length, 0);
    assert.equal(sentMessages.length, 1);

    // 4. Bot outage returns 502 and does not bypass membership check
    simulateBotOutage = true;
    const outageReg = await api(srv.baseUrl, '/api/players/register', {
      method: 'POST',
      headers: { Cookie: discordCookie },
      body: {
        tournamentId: tId,
        elysiumNetId: 'ELY-TAREK-01'
      }
    });
    assert.equal(outageReg.status, 502);
    assert.equal(outageReg.json.code, 'DISCORD_GUILD_CHECK_FAILED');
    simulateBotOutage = false;

    // 5. Player joins the Discord server -> membership check & re-submitted registration succeed automatically
    guildMemberSet.add('444555666777888999');

    const checkAfter = await api(srv.baseUrl, '/api/discord/guild-membership', {
      headers: { Cookie: discordCookie }
    });
    assert.equal(checkAfter.status, 200);
    assert.equal(checkAfter.json.isMember, true);

    const completeReg = await api(srv.baseUrl, '/api/players/register', {
      method: 'POST',
      headers: { Cookie: discordCookie },
      body: {
        tournamentId: tId,
        name: 'طارق المنافس',
        elysiumNetId: 'ELY-TAREK-01',
        xeMoNetId: 'XEMO-TAREK-01',
        useDiscordIdentity: true
      }
    });
    assert.equal(completeReg.status, 201);
    assert.equal(completeReg.json.player.name, 'طارق المنافس');
    assert.equal(completeReg.json.player.elysiumNetId, 'ELY-TAREK-01');
    assert.equal(sentMessages.length, 2);
  } finally {
    await srv.close();
    if (prevInvite === undefined) delete process.env.DISCORD_INVITE_URL;
    else process.env.DISCORD_INVITE_URL = prevInvite;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DiscordGuildRequiredModal renders clear match-coordination notice, DISCORD_INVITE_URL join CTA, and "تحقق من الانضمام" button', async () => {
  const { DiscordGuildRequiredModal, cleanup } = await loadGuildRequiredModal();
  try {
    const html = renderToStaticMarkup(
      React.createElement(DiscordGuildRequiredModal, {
        gameTitle: 'FIFA 22',
        tournamentName: 'دوري CP4',
        discordProfile: {
          id: 9,
          cp4Id: 'CP4-000009',
          name: 'طارق المنافس',
          avatarUrl: null,
          elysiumNetId: 'ELY-TAREK-01',
          xeMoNetId: '',
          discordUserId: '444555666777888999',
          createdAt: 1700000000000
        },
        inviteUrl: 'https://discord.gg/cp4-official-server',
        onVerifyAndComplete: async () => ({ completed: true }),
        onClose: () => {}
      })
    );

    assert.ok(html.includes('data-testid="discord_guild_required_modal"'));
    assert.ok(html.includes('مطلوب الانضمام إلى سيرفر Discord'));
    assert.ok(html.includes('تنظيم المباريات'));
    assert.ok(html.includes('data-testid="guild_required_join_btn"'));
    assert.ok(html.includes('href="https://discord.gg/cp4-official-server"'));
    assert.ok(html.includes('data-testid="guild_required_verify_btn"'));
    assert.ok(html.includes('تحقق من الانضمام'));
    assert.ok(html.includes('CP4-000009'));

    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    assert.ok(appSrc.includes('DISCORD_GUILD_MEMBERSHIP_REQUIRED'));
    assert.ok(appSrc.includes('DiscordGuildRequiredModal'));
    assert.ok(appSrc.includes('attemptTournamentRegistration'));
  } finally {
    cleanup();
  }
});
