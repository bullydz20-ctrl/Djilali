import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  AdminRole,
  DEFAULT_RACING_POINTS,
  DrawMode,
  KnockoutTieRule,
  PlayMode,
  TournamentFormat,
  TournamentStatus
} from './constants.js';
import {
  computePermissionsHash,
  generateSalt,
  hashPin,
  isValidPinFormat,
  resolveEnvJwtSecret
} from './security.js';

export function openDatabase(customPath) {
  const resolvedPath =
    customPath ||
    (process.env.CP4_DB_PATH && process.env.CP4_DB_PATH.trim()) ||
    path.resolve(process.cwd(), 'data', 'cp4_arena.db');

  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);

  if (resolvedPath !== ':memory:' && fs.existsSync(resolvedPath)) {
    try {
      const hasTournaments = Boolean(
        db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tournaments'").get()
      );
      const hasFriendlyMatches = Boolean(
        db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'friendly_matches'").get()
      );
      if (hasTournaments && !hasFriendlyMatches) {
        try {
          db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        } catch {
          // ignore checkpoint error if db is not in WAL yet
        }
        const stat = fs.statSync(resolvedPath);
        if (stat.size > 0) {
          const backupDir = path.join(path.dirname(resolvedPath), 'backups');
          fs.mkdirSync(backupDir, { recursive: true });
          const baseName = path.basename(resolvedPath, path.extname(resolvedPath));
          const backupPath = path.join(backupDir, `${baseName}-pre-friendly-${Date.now()}.db`);
          fs.copyFileSync(resolvedPath, backupPath);
        }
      }
    } catch (err) {
      console.warn('[CP4 ARENA] Automatic pre-migration backup skipped:', err?.message || err);
    }
  }

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS tournaments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      game_title TEXT NOT NULL DEFAULT 'FIFA 22',
      game_category TEXT NOT NULL DEFAULT 'كرة قدم',
      score_unit_label TEXT NOT NULL DEFAULT 'هدف',
      description TEXT NOT NULL,
      banner_url TEXT,
      start_date_time TEXT NOT NULL,
      max_participants INTEGER NOT NULL DEFAULT 16,
      format TEXT NOT NULL DEFAULT '${TournamentFormat.GROUPS_KNOCKOUT}',
      group_count INTEGER NOT NULL DEFAULT 4,
      qualifiers_per_group INTEGER NOT NULL DEFAULT 2,
      draw_mode TEXT NOT NULL DEFAULT '${DrawMode.RANDOM}',
      knockout_tie_rule TEXT NOT NULL DEFAULT '${KnockoutTieRule.SINGLE_MATCH_PENALTIES}',
      match_duration_minutes INTEGER NOT NULL DEFAULT 12,
      target_goals_rule TEXT NOT NULL DEFAULT 'المباراة الكاملة (6 دقائق لكل شوط)',
      is_registration_closed_manual INTEGER NOT NULL DEFAULT 0,
      is_third_place_enabled INTEGER NOT NULL DEFAULT 1,
      play_mode TEXT NOT NULL DEFAULT '${PlayMode.SOLO_1V1}',
      team_size INTEGER NOT NULL DEFAULT 1,
      best_of INTEGER NOT NULL DEFAULT 1,
      racing_points_config TEXT NOT NULL DEFAULT '${JSON.stringify(DEFAULT_RACING_POINTS)}',
      status TEXT NOT NULL DEFAULT '${TournamentStatus.REGISTRATION_OPEN}',
      champion_player_id INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tournament_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      display_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS player_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cp4_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      avatar_url TEXT,
      elysium_net_id TEXT NOT NULL DEFAULT '',
      xemonet_id TEXT NOT NULL DEFAULT '',
      discord_user_id TEXT UNIQUE,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      profile_id INTEGER,
      name TEXT NOT NULL,
      elysium_net_id TEXT NOT NULL,
      xemonet_id TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      level TEXT NOT NULL DEFAULT 'INTERMEDIATE',
      ovr_rating INTEGER NOT NULL DEFAULT 81,
      club_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING',
      group_id INTEGER,
      seed_order INTEGER NOT NULL DEFAULT 0,
      registered_at INTEGER NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_players_elysium_unique
      ON players(tournament_id, LOWER(elysium_net_id))
      WHERE TRIM(elysium_net_id) != '';

    CREATE TABLE IF NOT EXISTS matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      stage TEXT NOT NULL,
      group_id INTEGER,
      round_number INTEGER NOT NULL,
      bracket_index INTEGER NOT NULL,
      player1_id INTEGER,
      player2_id INTEGER,
      leg1_score1 INTEGER,
      leg1_score2 INTEGER,
      leg2_score1 INTEGER,
      leg2_score2 INTEGER,
      penalty_score1 INTEGER,
      penalty_score2 INTEGER,
      is_two_legged INTEGER NOT NULL DEFAULT 0,
      is_completed INTEGER NOT NULL DEFAULT 0,
      winner_id INTEGER,
      next_match_id INTEGER,
      next_match_slot INTEGER NOT NULL DEFAULT 1,
      scheduled_label TEXT NOT NULL DEFAULT '',
      scheduled_at_millis INTEGER,
      p1_checked_in INTEGER NOT NULL DEFAULT 0,
      p2_checked_in INTEGER NOT NULL DEFAULT 0,
      votes_p1 INTEGER NOT NULL DEFAULT 0,
      votes_p2 INTEGER NOT NULL DEFAULT 0,
      is_walkover INTEGER NOT NULL DEFAULT 0,
      walkover_reason TEXT,
      dispute_status TEXT NOT NULL DEFAULT 'NONE',
      dispute_note TEXT,
      dispute_submitted_by TEXT,
      dispute_screenshot_url TEXT,
      dispute_resolution_note TEXT
    );

    CREATE TABLE IF NOT EXISTS match_reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id INTEGER NOT NULL UNIQUE REFERENCES matches(id) ON DELETE CASCADE,
      tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      match_title TEXT NOT NULL,
      match_stage_label TEXT NOT NULL,
      scheduled_at_millis INTEGER NOT NULL,
      remind_at_millis INTEGER NOT NULL,
      lead_minutes INTEGER NOT NULL DEFAULT 15,
      is_enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS admin_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL,
      pin_hash TEXT NOT NULL,
      pin_salt TEXT NOT NULL,
      can_manage_tournament INTEGER NOT NULL DEFAULT 0,
      can_manage_players INTEGER NOT NULL DEFAULT 0,
      can_run_draw INTEGER NOT NULL DEFAULT 0,
      can_edit_scores INTEGER NOT NULL DEFAULT 0,
      can_crown_champion INTEGER NOT NULL DEFAULT 0,
      permissions_hash TEXT NOT NULL,
      pin_updated_at INTEGER NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY,
      admin_id INTEGER NOT NULL REFERENCES admin_accounts(id) ON DELETE CASCADE,
      keep_signed_in INTEGER NOT NULL DEFAULT 1,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS revoked_tokens (
      token_hash TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS revoked_admins (
      username TEXT PRIMARY KEY COLLATE NOCASE,
      revoked_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_lockout (
      client_key TEXT PRIMARY KEY,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until_millis INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id INTEGER,
      actor_username TEXT NOT NULL,
      actor_display_name TEXT NOT NULL,
      action_type TEXT NOT NULL,
      summary_ar TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS races (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      race_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      stage TEXT NOT NULL DEFAULT 'REGULAR',
      track_name TEXT NOT NULL DEFAULT '',
      is_completed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS race_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      race_id INTEGER NOT NULL REFERENCES races(id) ON DELETE CASCADE,
      tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      points_awarded INTEGER NOT NULL DEFAULT 0,
      best_lap_or_time TEXT NOT NULL DEFAULT '',
      dnf INTEGER NOT NULL DEFAULT 0,
      UNIQUE(race_id, player_id)
    );

    CREATE TABLE IF NOT EXISTS friendly_matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      game_title TEXT NOT NULL,
      player1_profile_id INTEGER NOT NULL REFERENCES player_profiles(id) ON DELETE CASCADE,
      player2_profile_id INTEGER NOT NULL REFERENCES player_profiles(id) ON DELETE CASCADE,
      score1 INTEGER NOT NULL,
      score2 INTEGER NOT NULL,
      winner_profile_id INTEGER,
      match_date TEXT NOT NULL,
      proof_image_url TEXT,
      submitted_by_profile_id INTEGER NOT NULL REFERENCES player_profiles(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'PENDING',
      review_note TEXT,
      reviewed_by TEXT,
      reviewed_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_friendly_p1 ON friendly_matches(player1_profile_id);
    CREATE INDEX IF NOT EXISTS idx_friendly_p2 ON friendly_matches(player2_profile_id);
    CREATE INDEX IF NOT EXISTS idx_friendly_status ON friendly_matches(status);
  `);

  ensureSchemaMigrations(db);
  ensureSeedData(db);
  return db;
}

function ensureColumn(db, tableName, columnName, alterSql) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
  if (!cols.some((c) => c.name === columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${alterSql}`);
  }
}

function ensureSchemaMigrations(db) {
  ensureColumn(db, 'tournaments', 'is_third_place_enabled', 'is_third_place_enabled INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'tournaments', 'play_mode', `play_mode TEXT NOT NULL DEFAULT '${PlayMode.SOLO_1V1}'`);
  ensureColumn(db, 'tournaments', 'team_size', 'team_size INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'tournaments', 'best_of', 'best_of INTEGER NOT NULL DEFAULT 1');
  ensureColumn(
    db,
    'tournaments',
    'racing_points_config',
    `racing_points_config TEXT NOT NULL DEFAULT '${JSON.stringify(DEFAULT_RACING_POINTS)}'`
  );
  ensureColumn(db, 'matches', 'p1_checked_in', 'p1_checked_in INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'matches', 'p2_checked_in', 'p2_checked_in INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'matches', 'votes_p1', 'votes_p1 INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'matches', 'votes_p2', 'votes_p2 INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'matches', 'is_walkover', 'is_walkover INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'matches', 'walkover_reason', 'walkover_reason TEXT');
  ensureColumn(db, 'matches', 'dispute_status', "dispute_status TEXT NOT NULL DEFAULT 'NONE'");
  ensureColumn(db, 'matches', 'dispute_note', 'dispute_note TEXT');
  ensureColumn(db, 'matches', 'dispute_submitted_by', 'dispute_submitted_by TEXT');
  ensureColumn(db, 'matches', 'dispute_screenshot_url', 'dispute_screenshot_url TEXT');
  ensureColumn(db, 'matches', 'dispute_resolution_note', 'dispute_resolution_note TEXT');
  ensureColumn(db, 'players', 'profile_id', 'profile_id INTEGER');
  ensureColumn(db, 'players', 'xemonet_id', "xemonet_id TEXT NOT NULL DEFAULT ''");
  db.exec('CREATE INDEX IF NOT EXISTS idx_players_profile_id ON players(profile_id)');

  const elysiumIdx = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_players_elysium_unique'")
    .get();
  if (!elysiumIdx || !String(elysiumIdx.sql || '').toUpperCase().includes('WHERE')) {
    db.exec(`
      DROP INDEX IF EXISTS idx_players_elysium_unique;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_players_elysium_unique
        ON players(tournament_id, LOWER(elysium_net_id))
        WHERE TRIM(elysium_net_id) != '';
    `);
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    syncCp4ProfileSequence(db);
    backfillPlayerProfiles(db);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

export function formatCp4Id(seq) {
  return `CP4-${String(Math.max(1, Number(seq) || 1)).padStart(6, '0')}`;
}

export function syncCp4ProfileSequence(db) {
  const metaRow = db.prepare("SELECT value FROM app_meta WHERE key = 'cp4_profile_seq'").get();
  const metaSeq = Number.parseInt(String(metaRow?.value || '0'), 10) || 0;
  const maxRow = db
    .prepare("SELECT COALESCE(MAX(CAST(SUBSTR(cp4_id, 5) AS INTEGER)), 0) AS max_seq FROM player_profiles WHERE cp4_id LIKE 'CP4-%'")
    .get();
  const maxDbSeq = Number(maxRow?.max_seq || 0) || 0;
  const effective = Math.max(metaSeq, maxDbSeq);
  db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('cp4_profile_seq', ?)").run(String(effective));
  return effective;
}

export function allocateNextCp4Id(db) {
  const current = syncCp4ProfileSequence(db);
  const nextSeq = current + 1;
  db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('cp4_profile_seq', ?)").run(String(nextSeq));
  return formatCp4Id(nextSeq);
}

export function backfillPlayerProfiles(db) {
  const unlinked = db
    .prepare('SELECT * FROM players WHERE profile_id IS NULL ORDER BY registered_at ASC, id ASC')
    .all();
  if (unlinked.length === 0) return 0;

  const findByElysium = db.prepare(
    "SELECT * FROM player_profiles WHERE elysium_net_id != '' AND LOWER(elysium_net_id) = LOWER(?) ORDER BY id ASC LIMIT 1"
  );
  const insertProfile = db.prepare(`
    INSERT INTO player_profiles (
      cp4_id, name, avatar_url, elysium_net_id, xemonet_id, discord_user_id, created_at
    ) VALUES (?, ?, ?, ?, ?, NULL, ?)
  `);
  const linkPlayer = db.prepare('UPDATE players SET profile_id = ? WHERE id = ?');

  let linkedCount = 0;
  for (const row of unlinked) {
    const cleanElysium = String(row.elysium_net_id || '').trim();
    const matched = cleanElysium ? findByElysium.get(cleanElysium) : null;
    if (matched) {
      linkPlayer.run(matched.id, row.id);
      linkedCount += 1;
      continue;
    }

    const cp4Id = allocateNextCp4Id(db);
    const info = insertProfile.run(
      cp4Id,
      String(row.name || 'لاعب').trim() || 'لاعب',
      row.avatar_url ?? null,
      cleanElysium,
      String(row.xemonet_id || '').trim(),
      Number(row.registered_at) || Date.now()
    );
    linkPlayer.run(Number(info.lastInsertRowid), row.id);
    linkedCount += 1;
  }
  return linkedCount;
}

function ensureSeedData(db) {
  const existingTournamentCount = db.prepare('SELECT COUNT(*) AS c FROM tournaments').get().c;
  const seededRow = db.prepare("SELECT value FROM app_meta WHERE key = 'initial_tournament_seeded'").get();
  if (existingTournamentCount === 0 && !seededRow) {
    const now = Date.now();
    db.prepare(`
      INSERT INTO tournaments (
        name, game_title, game_category, score_unit_label, description,
        banner_url, start_date_time, max_participants, format, group_count,
        qualifiers_per_group, draw_mode, knockout_tie_rule, match_duration_minutes,
        target_goals_rule, is_registration_closed_manual, status, champion_player_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'بطولة CP4 ARENA الرسمية — COMMUNITY PS4 ONLINE',
      'FIFA 22',
      'كرة قدم',
      'هدف',
      'المنصة الرسمية لبطولات مجتمع Discord عبر شبكة ElysiumNet. تدعم جميع الألعاب ونظام المجموعات والإقصائيات المباشرة.',
      null,
      'يُحدد من لوحة الإدارة',
      16,
      TournamentFormat.GROUPS_KNOCKOUT,
      4,
      2,
      DrawMode.RANDOM,
      KnockoutTieRule.SINGLE_MATCH_PENALTIES,
      12,
      'المباراة الكاملة (6 دقائق لكل شوط)',
      0,
      TournamentStatus.REGISTRATION_OPEN,
      null,
      now
    );
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initial_tournament_seeded', '1')").run();
  } else if (existingTournamentCount > 0 && !seededRow) {
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initial_tournament_seeded', '1')").run();
  }

  // Resolve stateless JWT secret from JWT_SECRET / CP4_SESSION_SECRET / ADMIN_PASSWORD,
  // or persist a deterministic secret in SQLite app_meta if none is set in env
  const envSecret = resolveEnvJwtSecret();
  if (envSecret) {
    db.sessionSecret = envSecret;
  } else {
    const metaSecretRow = db.prepare("SELECT value FROM app_meta WHERE key = 'server_session_secret'").get();
    if (metaSecretRow?.value && metaSecretRow.value.length >= 16) {
      db.sessionSecret = metaSecretRow.value;
    } else {
      const generatedSecret = crypto.randomBytes(32).toString('hex');
      db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('server_session_secret', ?)").run(generatedSecret);
      db.sessionSecret = generatedSecret;
    }
  }

  // Optional env-configured Head Admin seeding ONLY when no Head Admin exists yet (never overwrite existing PIN changes)
  const rawHeadPin = process.env.CP4_HEAD_ADMIN_PIN?.trim();
  const rawAdminPassPin = process.env.ADMIN_PASSWORD?.trim();
  const envPin = isValidPinFormat(rawHeadPin)
    ? rawHeadPin
    : isValidPinFormat(rawAdminPassPin)
      ? rawAdminPassPin
      : '';
  const envUsername = (process.env.CP4_HEAD_ADMIN_USERNAME || 'Djilali').trim();
  if (envPin) {
    const existingHead = db
      .prepare('SELECT id, username FROM admin_accounts WHERE role = ? LIMIT 1')
      .get(AdminRole.HEAD_ADMIN);
    if (!existingHead) {
      const now = Date.now();
      const salt = generateSalt();
      const pHash = hashPin(envPin, salt);
      const permHash = computePermissionsHash({
        username: envUsername,
        role: AdminRole.HEAD_ADMIN,
        canManageTournament: true,
        canManagePlayers: true,
        canRunDraw: true,
        canEditScores: true,
        canCrownChampion: true,
        pinSalt: salt,
        pinHash: pHash
      });
      db.prepare(`
        INSERT INTO admin_accounts (
          username, display_name, role, pin_hash, pin_salt,
          can_manage_tournament, can_manage_players, can_run_draw,
          can_edit_scores, can_crown_champion, permissions_hash,
          pin_updated_at, is_active, last_login_at, created_at
        ) VALUES (?, ?, ?, ?, ?, 1, 1, 1, 1, 1, ?, 0, 1, NULL, ?)
      `).run(envUsername, envUsername, AdminRole.HEAD_ADMIN, pHash, salt, permHash, now);
    }
  }

  // Optional env-configured Sub-Admins seeding (JSON array) for zero-DB / ephemeral resilience
  const rawSubAdminsJson = process.env.CP4_SUB_ADMINS_JSON?.trim();
  if (rawSubAdminsJson) {
    try {
      const parsed = JSON.parse(rawSubAdminsJson);
      if (Array.isArray(parsed)) {
        for (const item of parsed.slice(0, 5)) {
          const cleanUser = String(item?.username || '').trim();
          const cleanDisplay = String(item?.displayName || cleanUser).trim();
          const pin = String(item?.pin || '').trim();
          if (cleanUser.length < 3 || !cleanDisplay || !isValidPinFormat(pin)) continue;

          const exists = db
            .prepare('SELECT id FROM admin_accounts WHERE username = ? COLLATE NOCASE')
            .get(cleanUser);
          const revoked = db
            .prepare('SELECT revoked_at FROM revoked_admins WHERE username = ? COLLATE NOCASE')
            .get(cleanUser);
          const subCount = db.prepare('SELECT COUNT(*) AS c FROM admin_accounts WHERE role = ?').get(AdminRole.SUB_ADMIN).c;
          if (exists || revoked || subCount >= 5) continue;

          const p1 = Boolean(item.canManageTournament);
          const p2 = Boolean(item.canManagePlayers);
          const p3 = Boolean(item.canRunDraw);
          const p4 = Boolean(item.canEditScores);
          const p5 = Boolean(item.canCrownChampion);
          const isActive = item.isActive === undefined ? true : Boolean(item.isActive);
          const now = Date.now();
          const salt = generateSalt();
          const pHash = hashPin(pin, salt);
          const permHash = computePermissionsHash({
            username: cleanUser,
            role: AdminRole.SUB_ADMIN,
            canManageTournament: p1,
            canManagePlayers: p2,
            canRunDraw: p3,
            canEditScores: p4,
            canCrownChampion: p5,
            pinSalt: salt,
            pinHash: pHash
          });

          db.prepare(`
            INSERT INTO admin_accounts (
              username, display_name, role, pin_hash, pin_salt,
              can_manage_tournament, can_manage_players, can_run_draw,
              can_edit_scores, can_crown_champion, permissions_hash,
              pin_updated_at, is_active, last_login_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?)
          `).run(
            cleanUser,
            cleanDisplay,
            AdminRole.SUB_ADMIN,
            pHash,
            salt,
            p1 ? 1 : 0,
            p2 ? 1 : 0,
            p3 ? 1 : 0,
            p4 ? 1 : 0,
            p5 ? 1 : 0,
            permHash,
            isActive ? 1 : 0,
            now
          );
        }
      }
    } catch (err) {
      console.warn('[CP4 ARENA] Invalid CP4_SUB_ADMINS_JSON env format:', err?.message || err);
    }
  }
}
