import { useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Gamepad2,
  Lock,
  Medal,
  Share2,
  Shield,
  ShieldCheck,
  Skull,
  Sparkles,
  Star,
  Swords,
  Trash2,
  TrendingUp,
  Trophy,
  UserPlus,
  Users
} from 'lucide-react';
import { EmptyStatePanel, PlayerAvatar, StatusPill } from '../components/PlayerAvatar';
import { MatchResultsTable } from '../components/MatchResultsTable';
import { RacingOverviewPanel, isRacingFormat } from '../components/RacingSection';
import { DiscordLogoIcon } from '../components/TopHeader';
import {
  FORMAT_LABELS,
  PLAY_MODE_LABELS,
  STAGE_LABELS,
  STATUS_LABELS,
  TIE_RULE_LABELS,
  adminHasPermission,
  isPes13Game
} from '../types';
import type { ArenaState, Match, MatchReminder, Player, PlayerProfile, RaceEntry, RaceStage } from '../types';

export interface PlayerNextMatchInfo {
  myPlayer: Player;
  match: Match | null;
  opponent: Player | null;
  groupName: string | null;
}

export function resolveCurrentDiscordPlayer(
  players: Player[],
  discordProfile: PlayerProfile | null
): Player | null {
  if (!discordProfile) return null;
  const byProfile = players.find((p) => p.profileId != null && p.profileId === discordProfile.id);
  if (byProfile) return byProfile;
  if (discordProfile.discordUserId) {
    const byDiscord = players.find((p) => p.discordUserId === discordProfile.discordUserId);
    if (byDiscord) return byDiscord;
  }
  const cleanElysium = (discordProfile.elysiumNetId || '').trim().toLowerCase();
  if (cleanElysium) {
    const byElysium = players.find((p) => (p.elysiumNetId || '').trim().toLowerCase() === cleanElysium);
    if (byElysium) return byElysium;
  }
  return null;
}

export function resolvePlayerNextMatch({
  state,
  discordProfile
}: {
  state: ArenaState;
  discordProfile: PlayerProfile | null;
}): PlayerNextMatchInfo | null {
  if (!discordProfile || !state.tournament) return null;
  const myPlayer = resolveCurrentDiscordPlayer(state.players, discordProfile);
  if (!myPlayer) return null;

  const playersById = new Map<number, Player>(state.players.map((p) => [p.id, p]));
  const candidates = state.allMatches.filter(
    (m) => !m.isCompleted && (m.player1Id === myPlayer.id || m.player2Id === myPlayer.id)
  );

  if (candidates.length === 0) {
    return { myPlayer, match: null, opponent: null, groupName: null };
  }

  candidates.sort((a, b) => {
    const aReady = a.player1Id != null && a.player2Id != null ? 0 : 1;
    const bReady = b.player1Id != null && b.player2Id != null ? 0 : 1;
    if (aReady !== bReady) return aReady - bReady;

    if (a.scheduledAtMillis != null && b.scheduledAtMillis != null && a.scheduledAtMillis !== b.scheduledAtMillis) {
      return a.scheduledAtMillis - b.scheduledAtMillis;
    }
    if ((a.scheduledAtMillis != null) !== (b.scheduledAtMillis != null)) {
      return a.scheduledAtMillis != null ? -1 : 1;
    }

    const stageDiff = STAGE_LABELS[a.stage].order - STAGE_LABELS[b.stage].order;
    if (stageDiff !== 0) return stageDiff;
    if (a.roundNumber !== b.roundNumber) return a.roundNumber - b.roundNumber;
    return a.bracketIndex - b.bracketIndex;
  });

  const nextMatch = candidates[0];
  const opponentId = nextMatch.player1Id === myPlayer.id ? nextMatch.player2Id : nextMatch.player1Id;
  const opponent = opponentId != null ? playersById.get(opponentId) ?? null : null;
  const groupName =
    nextMatch.groupId != null
      ? state.groupsWithStandings.find((g) => g.group.id === nextMatch.groupId)?.group.name ?? null
      : null;

  return { myPlayer, match: nextMatch, opponent, groupName };
}

export function HomeScreen({
  state,
  discordProfile = null,
  onStartDiscordLogin,
  onDirectRegisterSaved,
  onOpenRegister,
  onEditMatch,
  onQuickUpdateGoals,
  onOpenExportShare,
  onOpenReminder,
  onCancelReminder,
  onToggleCheckIn,
  onVotePrediction,
  onOpenDispute,
  onOpenPlayerProfile,
  onCelebrateChampion,
  onOpenAdmin,
  onOpenSubmitFriendly,
  onCreateRace,
  onEditRace,
  onGenerateFinalRace,
  onDeleteRace
}: {
  state: ArenaState;
  discordProfile?: PlayerProfile | null;
  onStartDiscordLogin?: () => void;
  onDirectRegisterSaved?: () => Promise<void> | void;
  onOpenRegister: () => void;
  onEditMatch: (m: Match) => void;
  onQuickUpdateGoals: (m: Match, g1: number, g2: number) => void;
  onOpenExportShare: () => void;
  onOpenReminder: (m: Match) => void;
  onCancelReminder: (matchId: number) => void;
  onToggleCheckIn: (m: Match, slot: 1 | 2) => void;
  onVotePrediction: (m: Match, slot: 1 | 2) => void;
  onOpenDispute: (m: Match) => void;
  onOpenPlayerProfile: (player: Player) => void;
  onCelebrateChampion: () => void;
  onOpenAdmin?: () => void;
  onOpenSubmitFriendly?: () => void;
  onCreateRace?: (payload: { title?: string; stage?: RaceStage; trackName?: string }) => Promise<void>;
  onEditRace?: (race: RaceEntry) => void;
  onGenerateFinalRace?: (payload?: { title?: string; trackName?: string; qualifiersCount?: number }) => Promise<void>;
  onDeleteRace?: (raceId: number) => Promise<void>;
}) {
  const [directSubmitting, setDirectSubmitting] = useState(false);
  const t = state.tournament;
  const playersById = new Map<number, Player>(state.players.map((p) => [p.id, p]));
  const remindersByMatchId = new Map(state.matchReminders.map((r) => [r.matchId, r]));
  const canEditScores = adminHasPermission(state.currentAdmin, 'EDIT_SCORES');
  const canRunDraw = adminHasPermission(state.currentAdmin, 'RUN_DRAW');
  const currentPlayerEntry = resolveCurrentDiscordPlayer(state.players, discordProfile);
  const nextMatchInfo = resolvePlayerNextMatch({ state, discordProfile });

  if (!t) {
    return (
      <div className="stack-col">
        <EmptyStatePanel
          icon={<Trophy size={28} />}
          title="لا توجد بطولة نشطة حالياً"
          subtitle="يمكن للمشرف إنشاء بطولة جديدة لأي لعبة من لوحة الإدارة."
          actionLabel={onOpenAdmin ? 'إنشاء بطولة من الإدارة' : undefined}
          onAction={onOpenAdmin}
        />
        {discordProfile ? (
          <div
            className="arena-card"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              borderColor: 'rgba(88, 101, 242, 0.55)',
              background: 'rgba(88, 101, 242, 0.12)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <PlayerAvatar avatarUrl={discordProfile.avatarUrl} name={discordProfile.name} size={38} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>متصل بـ Discord: {discordProfile.name}</div>
                <div className="score-num" style={{ fontSize: '0.74rem', color: 'var(--cyber-sky)' }}>
                  {discordProfile.cp4Id}
                </div>
              </div>
            </div>
          </div>
        ) : (
          onStartDiscordLogin && (
            <div
              className="arena-card"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                borderColor: 'rgba(88, 101, 242, 0.5)'
              }}
            >
              <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                اربط حسابك على Discord مسبقاً لجلب اسمك وصورتك تلقائياً عند فتح التسجيل.
              </div>
              <button
                type="button"
                className="btn"
                onClick={onStartDiscordLogin}
                data-testid="home_empty_discord_login_btn"
                style={{
                  background: '#5865F2',
                  borderColor: '#7289DA',
                  color: '#FFFFFF'
                }}
              >
                <DiscordLogoIcon size={17} />
                <span>تسجيل الدخول عبر Discord</span>
              </button>
            </div>
          )
        )}
        <VictimsShowcaseSection
          state={state}
          discordProfile={discordProfile}
          onStartDiscordLogin={onStartDiscordLogin}
          onOpenSubmitFriendly={onOpenSubmitFriendly}
        />
      </div>
    );
  }

  const unit = t.scoreUnitLabel || 'نقطة';
  const hideNetworkIds = isPes13Game(t.gameTitle);
  const statusColor =
    t.status === 'REGISTRATION_OPEN'
      ? 'var(--emerald-win)'
      : t.status === 'GROUP_STAGE' || t.status === 'KNOCKOUT_STAGE'
      ? 'var(--cyber-sky)'
      : 'var(--championship-gold)';

  const progressPct =
    t.maxParticipants > 0
      ? Math.min(100, Math.round((state.approvedPlayers.length / t.maxParticipants) * 100))
      : 0;

  const topPlayers = state.playerStats.filter((s) => s.matchesPlayed > 0).slice(0, 5);
  const orderedMatches = [...state.allMatches].sort((a, b) => {
    if (a.isCompleted !== b.isCompleted) return a.isCompleted ? 1 : -1;
    return b.roundNumber - a.roundNumber;
  });

  return (
    <div className="stack-col">
      {/* Hero Banner Card */}
      <div className="arena-card" style={{ padding: 0, overflow: 'hidden', borderRadius: 22 }}>
        <div style={{ position: 'relative', height: 205 }}>
          <img
            src={t.bannerUrl || '/images/default-banner.jpg'}
            alt={t.name}
            decoding="async"
            fetchPriority="high"
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background:
                'linear-gradient(180deg, rgba(7,9,19,0.22) 0%, rgba(7,9,19,0.74) 60%, var(--midnight-surface) 100%)'
            }}
          />

          <div
            style={{
              position: 'absolute',
              top: 14,
              right: 14,
              left: 14,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap'
            }}
          >
            <StatusPill text={STATUS_LABELS[t.status]} color={statusColor} />
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '4px 11px',
                borderRadius: 999,
                fontSize: '0.75rem',
                fontWeight: 700,
                background: 'rgba(15, 21, 40, 0.88)',
                border: '1px solid var(--electric-cobalt)',
                color: 'var(--cyber-sky)'
              }}
            >
              <Gamepad2 size={14} />
              <span>{t.gameTitle}</span>
            </span>
          </div>

          <div style={{ position: 'absolute', bottom: 12, right: 16, left: 16 }}>
            <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: 'var(--text-primary)' }}>
              {t.name}
            </h2>
            <p
              style={{
                margin: '4px 0 0',
                fontSize: '0.82rem',
                color: 'var(--text-secondary)',
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden'
              }}
            >
              {t.description}
            </p>
          </div>
        </div>

        <div style={{ padding: 16 }} className="stack-col">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.86rem', fontWeight: 700 }}>
              <Users size={17} color="var(--cyber-sky)" />
              <span>
                المشاركون المعتمدون: {state.approvedPlayers.length} / {t.maxParticipants}
              </span>
            </div>
            {state.pendingPlayers.length > 0 && (
              <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--championship-gold)' }}>
                {state.pendingPlayers.length} قيد المراجعة
              </span>
            )}
          </div>

          <div
            style={{
              height: 8,
              borderRadius: 999,
              background: 'var(--elevated-navy)',
              overflow: 'hidden'
            }}
          >
            <div
              style={{
                width: `${progressPct}%`,
                height: '100%',
                background: progressPct >= 100 ? 'var(--championship-gold)' : 'var(--electric-cobalt)',
                transition: 'width 0.3s ease'
              }}
            />
          </div>

          <div className="grid-2">
            <div className="arena-subcard" style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.8rem' }}>
              <Clock size={15} color="var(--cyber-sky)" />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {t.startDateTime || 'يُحدد لاحقاً'}
              </span>
            </div>
            <div className="arena-subcard" style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.8rem' }}>
              <Gamepad2 size={15} color="var(--cyber-sky)" />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {FORMAT_LABELS[t.format]}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {state.isRegistrationOpenNow ? (
              currentPlayerEntry ? (
                <div
                  className="arena-subcard"
                  data-testid="home_registered_badge"
                  style={{
                    flex: '1 1 220px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    borderColor:
                      currentPlayerEntry.status === 'APPROVED'
                        ? 'rgba(16, 185, 129, 0.65)'
                        : 'rgba(245, 184, 46, 0.6)',
                    background:
                      currentPlayerEntry.status === 'APPROVED'
                        ? 'rgba(16, 185, 129, 0.14)'
                        : 'rgba(245, 184, 46, 0.12)'
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 7,
                      fontWeight: 800,
                      fontSize: '0.84rem',
                      color:
                        currentPlayerEntry.status === 'APPROVED'
                          ? 'var(--emerald-win)'
                          : 'var(--championship-gold)'
                    }}
                  >
                    <CheckCircle2 size={17} />
                    <span>
                      {currentPlayerEntry.status === 'APPROVED'
                        ? 'أنت مسجل ومعتمد في هذه البطولة'
                        : currentPlayerEntry.status === 'PENDING'
                        ? 'طلب تسجيلك قيد المراجعة'
                        : 'حالة التسجيل: مرفوض'}
                    </span>
                  </span>
                </div>
              ) : discordProfile && (hideNetworkIds || discordProfile.elysiumNetId?.trim()) && onDirectRegisterSaved ? (
                <>
                  <button
                    type="button"
                    className="btn btn-gold"
                    style={{ flex: '1 1 210px', fontWeight: 900 }}
                    disabled={directSubmitting}
                    data-testid="home_direct_register_btn"
                    onClick={async () => {
                      setDirectSubmitting(true);
                      try {
                        await onDirectRegisterSaved();
                      } finally {
                        setDirectSubmitting(false);
                      }
                    }}
                  >
                    <UserPlus size={18} />
                    <span>{directSubmitting ? 'جاري التسجيل...' : 'تسجيل مباشر ببياناتك المحفوظة'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ flex: '0 1 auto' }}
                    onClick={onOpenRegister}
                  >
                    تعديل بيانات التسجيل
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-primary" style={{ flex: '1 1 190px' }} onClick={onOpenRegister}>
                  <UserPlus size={18} />
                  <span>سجّل في البطولة الآن</span>
                </button>
              )
            ) : (
              <button type="button" className="btn btn-outline" style={{ flex: '1 1 190px' }} disabled>
                <Lock size={16} color="var(--championship-gold)" />
                <span style={{ color: 'var(--championship-gold)' }}>
                  {state.approvedPlayers.length >= t.maxParticipants
                    ? 'التسجيل مغلق لاكتمال العدد'
                    : 'التسجيل مغلق حالياً'}
                </span>
              </button>
            )}

            {onStartDiscordLogin && !discordProfile && (
              <button
                type="button"
                className="btn"
                onClick={onStartDiscordLogin}
                data-testid="home_discord_login_btn"
                style={{
                  flex: '1 1 190px',
                  background: '#5865F2',
                  borderColor: '#7289DA',
                  color: '#FFFFFF'
                }}
              >
                <DiscordLogoIcon size={17} />
                <span>تسجيل الدخول عبر Discord</span>
              </button>
            )}
          </div>

          {discordProfile && (
            <div
              className="arena-subcard"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '8px 12px',
                borderColor: 'rgba(88, 101, 242, 0.55)',
                background: 'rgba(88, 101, 242, 0.12)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <PlayerAvatar avatarUrl={discordProfile.avatarUrl} name={discordProfile.name} size={32} />
                <div style={{ minWidth: 0, fontSize: '0.8rem' }}>
                  <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>متصل بـ Discord: {discordProfile.name}</span>
                  <span className="score-num" style={{ color: 'var(--cyber-sky)', marginRight: 6 }}>
                    ({discordProfile.cp4Id})
                  </span>
                </div>
              </div>
              {state.isRegistrationOpenNow && !currentPlayerEntry && (
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ padding: '4px 10px', fontSize: '0.74rem', minHeight: 34 }}
                  onClick={onOpenRegister}
                >
                  متابعة التسجيل
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Your Next Match Card ("مباراتك القادمة") */}
      {nextMatchInfo && (nextMatchInfo.match !== null || state.allMatches.length === 0) && (
        <NextMatchSpotlightCard
          info={nextMatchInfo}
          bestOf={t.bestOf}
          allMatchesCount={state.allMatches.length}
          hideNetworkIds={hideNetworkIds}
          reminder={nextMatchInfo.match ? remindersByMatchId.get(nextMatchInfo.match.id) ?? null : null}
          onOpenReminder={onOpenReminder}
          onToggleCheckIn={onToggleCheckIn}
          onOpenPlayerProfile={onOpenPlayerProfile}
        />
      )}

      {/* Champion Showcase */}
      {state.championPlayer && (
        <div
          className="arena-card arena-card-gold"
          style={{
            background:
              'linear-gradient(110deg, rgba(245,184,46,0.22), rgba(124,58,237,0.18), rgba(37,99,235,0.18))'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div
              style={{
                width: 54,
                height: 54,
                borderRadius: '50%',
                background: 'rgba(245,184,46,0.2)',
                border: '1.5px solid var(--championship-gold)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <Trophy size={28} color="var(--championship-gold)" />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--championship-gold)' }}>
                بطل البطولة المتوّج
              </div>
              <div style={{ fontSize: '1.2rem', fontWeight: 800 }}>{state.championPlayer.name}</div>
              {!hideNetworkIds && state.championPlayer.elysiumNetId && (
                <div style={{ fontSize: '0.8rem', color: 'var(--cyber-sky)' }}>
                  ElysiumNet/ XeMoNat: {state.championPlayer.elysiumNetId}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="icon-btn"
                onClick={onCelebrateChampion}
                title="إطلاق مؤثرات التتويج"
                style={{ color: 'var(--championship-gold)', borderColor: 'var(--championship-gold)' }}
              >
                <Sparkles size={17} />
              </button>
              <div
                style={{ cursor: 'pointer' }}
                onClick={() => onOpenPlayerProfile(state.championPlayer!)}
              >
                <PlayerAvatar
                  avatarUrl={state.championPlayer.avatarUrl}
                  name={state.championPlayer.name}
                  size={56}
                  borderColor="var(--championship-gold)"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Rules Card */}
      {(() => {
        const gamePreset = (state.gameCatalog || []).find(
          (g) => g.label.toLowerCase() === t.gameTitle.trim().toLowerCase()
        );
        const isRacing = isRacingFormat(t.format);
        const modeText =
          t.playMode === 'TEAMS'
            ? `${PLAY_MODE_LABELS.TEAMS} (${t.teamSize} ضد ${t.teamSize})`
            : PLAY_MODE_LABELS[t.playMode || 'SOLO_1V1'];

        return (
          <div className="arena-card stack-col" style={{ gap: 10 }}>
            <div style={{ fontWeight: 800, color: 'var(--championship-gold)', fontSize: '1rem' }}>
              قوانين ونظام البطولة ({t.gameTitle})
            </div>
            <div className="grid-2">
              <RuleItem icon={<Users size={15} />} title="نمط اللعب" value={modeText} />
              <RuleItem icon={<Award size={15} />} title="نظام الحسم واللعب" value={t.targetGoalsRule} />
              {isRacing ? (
                <RuleItem
                  icon={<Clock size={15} />}
                  title="نظام السباقات"
                  value={t.format === 'RACE_QUALIFIERS_FINAL' ? `تصفيات ثم نهائي (${t.qualifiersPerGroup})` : 'نقاط وترتيب'}
                />
              ) : (
                <RuleItem
                  icon={<Trophy size={15} />}
                  title={t.bestOf > 1 ? 'نظام المواجهة' : 'الأدوار الإقصائية'}
                  value={t.bestOf > 1 ? `Best of ${t.bestOf}` : TIE_RULE_LABELS[t.knockoutTieRule].short}
                />
              )}
              <RuleItem icon={<Clock size={15} />} title="مدة الجلسة" value={`${t.matchDurationMinutes} دقيقة`} />
            </div>

            {gamePreset && (
              <div
                className="arena-subcard stack-col"
                style={{
                  gap: 4,
                  borderColor:
                    gamePreset.onlineStatus === 'LOCAL_OR_LAN_ONLY'
                      ? 'rgba(245, 184, 46, 0.55)'
                      : 'rgba(56, 189, 248, 0.45)'
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: '0.78rem',
                    fontWeight: 800,
                    color:
                      gamePreset.onlineStatus === 'LOCAL_OR_LAN_ONLY'
                        ? 'var(--championship-gold)'
                        : 'var(--cyber-sky)'
                  }}
                >
                  {gamePreset.onlineStatus === 'LOCAL_OR_LAN_ONLY' ? (
                    <AlertTriangle size={14} />
                  ) : (
                    <ShieldCheck size={14} />
                  )}
                  <span>{gamePreset.onlineStatusLabelAr}</span>
                </div>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  {gamePreset.compatibilityNoteAr}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Overview Statistics */}
      <div style={{ fontWeight: 800, fontSize: '1.08rem' }}>إحصائيات البطولة وأفضل اللاعبين</div>
      <div className="grid-2">
        <StatCard
          icon={<Trophy size={17} color="var(--cyber-sky)" />}
          label={`إجمالي (${unit})`}
          value={String(state.overviewStats.totalGoals)}
          subtext={`في ${state.overviewStats.completedMatches} / ${state.overviewStats.totalMatches} مباراة`}
          accent="var(--cyber-sky)"
        />
        <StatCard
          icon={<Star size={17} color="var(--championship-gold)" />}
          label="الأكثر تسجيلاً"
          value={state.overviewStats.topScorer?.player.name || '—'}
          subtext={
            state.overviewStats.topScorer
              ? `${state.overviewStats.topScorer.goalsScored} ${unit}`
              : 'بانتظار المباريات'
          }
          accent="var(--championship-gold)"
        />
        <StatCard
          icon={<Shield size={17} color="var(--emerald-win)" />}
          label="أقوى دفاع"
          value={state.overviewStats.bestDefense?.player.name || '—'}
          subtext={
            state.overviewStats.bestDefense
              ? `استقبل ${state.overviewStats.bestDefense.goalsConceded} • نظيفة ${state.overviewStats.bestDefense.cleanSheets}`
              : 'بانتظار المباريات'
          }
          accent="var(--emerald-win)"
        />
        <StatCard
          icon={<TrendingUp size={17} color="var(--royal-violet)" />}
          label="أعلى نسبة فوز"
          value={state.overviewStats.highestWinRate?.player.name || '—'}
          subtext={
            state.overviewStats.highestWinRate
              ? `${state.overviewStats.highestWinRate.winRatePercent}% (${state.overviewStats.highestWinRate.wins} فوز)`
              : 'بانتظار المباريات'
          }
          accent="var(--royal-violet)"
        />
      </div>

      {topPlayers.length > 0 && (
        <div className="stack-col" style={{ gap: 8 }}>
          {topPlayers.map((s) => (
            <div
              key={s.player.id}
              className="arena-card"
              role="button"
              tabIndex={0}
              onClick={() => onOpenPlayerProfile(s.player)}
              style={{
                padding: 12,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                cursor: 'pointer'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <PlayerAvatar avatarUrl={s.player.avatarUrl} name={s.player.name} size={40} />
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{s.player.name}</div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                    {s.wins} فوز • {s.draws} تعادل • {s.losses} خسارة
                  </div>
                </div>
              </div>
              <div style={{ textAlign: 'left' }}>
                <div className="score-num" style={{ fontSize: '1.35rem', color: 'var(--championship-gold)' }}>
                  {s.goalsScored}
                </div>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>{unit}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Live Match Results or Racing Standings */}
      {isRacingFormat(t.format) ? (
        <RacingOverviewPanel
          state={state}
          canEdit={canEditScores}
          canRunDraw={canRunDraw}
          onCreateRace={onCreateRace}
          onEditRace={onEditRace}
          onGenerateFinalRace={onGenerateFinalRace}
          onDeleteRace={onDeleteRace}
        />
      ) : (
        <>
          <div style={{ fontWeight: 800, fontSize: '1.08rem' }}>جدول المباريات والنتائج المباشرة</div>
          {state.allMatches.length === 0 ? (
            <EmptyStatePanel
              icon={<Gamepad2 size={28} />}
              title="لم تبدأ القرعة بعد"
              subtitle="عند اعتماد اللاعبين وإجراء القرعة من لوحة المشرف، ستظهر جميع المباريات والنتائج المباشرة هنا لجميع الأجهزة."
            />
          ) : (
            <MatchResultsTable
              matches={orderedMatches}
              playersById={playersById}
              canEdit={canEditScores}
              scoreUnitLabel={unit}
              hideNetworkIds={hideNetworkIds}
              remindersByMatchId={remindersByMatchId}
              onQuickUpdateGoals={onQuickUpdateGoals}
              onOpenDetailedEditor={onEditMatch}
              onOpenReminder={onOpenReminder}
              onToggleCheckIn={onToggleCheckIn}
              onVotePrediction={onVotePrediction}
              onOpenDispute={onOpenDispute}
              maxVisibleRows={12}
            />
          )}
        </>
      )}

      {/* Season Leaderboard */}
      {state.seasonLeaderboard?.length > 0 && (
        <div className="arena-card stack-col" style={{ gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--championship-gold)', fontWeight: 800 }}>
              <Crown size={18} />
              <span>الترتيب العام للموسم (جميع البطولات)</span>
            </div>
            <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
              {state.seasonLeaderboard.length} لاعب
            </span>
          </div>
          <div className="stack-col" style={{ gap: 7 }}>
            {state.seasonLeaderboard.slice(0, 8).map((entry) => (
              <div
                key={entry.elysiumKey || entry.elysiumNetId || entry.displayName}
                className="arena-subcard"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  borderColor: entry.rank === 1 ? 'rgba(245,184,46,0.55)' : 'var(--card-border)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <span
                    className="score-num"
                    style={{
                      width: 26,
                      textAlign: 'center',
                      fontSize: '1rem',
                      color: entry.rank <= 3 ? 'var(--championship-gold)' : 'var(--text-secondary)'
                    }}
                  >
                    #{entry.rank}
                  </span>
                  <PlayerAvatar avatarUrl={entry.avatarUrl} name={entry.displayName} size={34} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {entry.displayName}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                      {entry.titles > 0 ? `🏆 ${entry.titles} • ` : ''}
                      {entry.wins} فوز • {entry.tournamentsCount} بطولات
                    </div>
                  </div>
                </div>
                <div style={{ textAlign: 'left', flexShrink: 0 }}>
                  <div className="score-num" style={{ fontSize: '1.1rem', color: 'var(--championship-gold)' }}>
                    {entry.seasonPoints}
                  </div>
                  <div style={{ fontSize: '0.68rem', color: 'var(--cyber-sky)' }}>نقطة</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Hall of Fame */}
      {state.hallOfFame?.length > 0 && (
        <div className="arena-card arena-card-gold stack-col" style={{ gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--championship-gold)', fontWeight: 800 }}>
            <Medal size={18} />
            <span>سجل البطولات الذهبي (Hall of Fame)</span>
          </div>
          <div className="stack-col" style={{ gap: 8 }}>
            {state.hallOfFame.map((item) => (
              <div key={item.tournamentId} className="arena-subcard stack-col" style={{ gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ fontWeight: 800, fontSize: '0.9rem' }}>{item.tournamentName}</div>
                  <span style={{ fontSize: '0.72rem', color: 'var(--cyber-sky)', fontWeight: 700 }}>{item.gameTitle}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: '0.8rem' }}>
                  <span style={{ color: 'var(--championship-gold)', fontWeight: 800 }}>
                    🥇 البطل: {item.championName}
                  </span>
                  {item.runnerUpName && (
                    <span style={{ color: 'var(--text-primary)' }}>🥈 الوصيف: {item.runnerUpName}</span>
                  )}
                  {item.thirdPlaceName && (
                    <span style={{ color: 'var(--cyber-sky)' }}>🥉 الثالث: {item.thirdPlaceName}</span>
                  )}
                </div>
                <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                  {item.completedMatches} مباراة مكتملة • {item.totalGoals} هدف/نقطة
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Victims Achievements Section («ضحاياك») */}
      <VictimsShowcaseSection
        state={state}
        discordProfile={discordProfile}
        onStartDiscordLogin={onStartDiscordLogin}
        onOpenSubmitFriendly={onOpenSubmitFriendly}
      />

      {/* Scheduled Reminders */}
      {state.matchReminders.length > 0 && (
        <div className="arena-card stack-col" style={{ gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--championship-gold)', fontWeight: 800 }}>
            <Bell size={18} />
            <span>التنبيهات ومواعيد المباريات المجدولة ({state.matchReminders.length})</span>
          </div>
          {state.matchReminders.map((rem) => (
            <div
              key={rem.id}
              className="arena-subcard"
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{rem.matchTitle}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--cyber-sky)' }}>
                  {rem.matchStageLabel} • {new Date(rem.scheduledAtMillis).toLocaleString('ar-EG')} (تنبيه قبل {rem.leadMinutes} د)
                </div>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => onCancelReminder(rem.matchId)}
                aria-label="إلغاء التذكير"
                style={{ color: 'var(--crimson-loss)' }}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Export & Share Card */}
      <div className="arena-card arena-card-gold" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontWeight: 800, color: 'var(--championship-gold)' }}>تصدير ومشاركة نتائج البطولة</div>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            نزّل ملف النتائج النصي (.txt) أو شارك ملخص البطولة مباشرة
          </div>
        </div>
        <button type="button" className="btn btn-gold" onClick={onOpenExportShare}>
          <Share2 size={17} />
          <span>تصدير / مشاركة</span>
        </button>
      </div>
    </div>
  );
}

function RuleItem({ icon, title, value }: { icon: React.ReactNode; title: string; value: string }) {
  return (
    <div className="arena-subcard">
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--cyber-sky)', fontSize: '0.76rem' }}>
        {icon}
        <span style={{ color: 'var(--text-secondary)' }}>{title}</span>
      </div>
      <div style={{ fontWeight: 700, fontSize: '0.84rem', marginTop: 4 }}>{value}</div>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  subtext,
  accent
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  subtext: string;
  accent: string;
}) {
  return (
    <div className="arena-card" style={{ padding: 12, borderColor: accent }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
        {icon}
        <span>{label}</span>
      </div>
      <div
        style={{
          fontWeight: 800,
          fontSize: '1.05rem',
          marginTop: 6,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis'
        }}
      >
        {value}
      </div>
      <div style={{ fontSize: '0.75rem', color: accent, marginTop: 2 }}>{subtext}</div>
    </div>
  );
}

function VictimsShowcaseSection({
  state,
  discordProfile,
  onStartDiscordLogin,
  onOpenSubmitFriendly
}: {
  state: ArenaState;
  discordProfile: PlayerProfile | null;
  onStartDiscordLogin?: () => void;
  onOpenSubmitFriendly?: () => void;
}) {
  const achievements = state.victimsAchievements || [];
  const myFriendlySubmissions = discordProfile
    ? (state.friendlyMatches || [])
        .filter(
          (fm) =>
            fm.player1ProfileId === discordProfile.id ||
            fm.player2ProfileId === discordProfile.id ||
            fm.submittedByProfileId === discordProfile.id
        )
        .slice(0, 4)
    : [];

  return (
    <div className="arena-card stack-col" style={{ gap: 10, borderColor: 'rgba(245, 184, 46, 0.45)' }} data-testid="home_victims_section">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--championship-gold)', fontWeight: 800, fontSize: '1rem' }}>
            <Skull size={18} />
            <span>إنجازات «ضحاياك»</span>
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 2 }}>
            يتأهل الإنجاز عند تحقيق 5+ انتصارات معتمدة ضد نفس الخصم في اللعبة نفسها (بطولات + وديات)
          </div>
        </div>

        {(onOpenSubmitFriendly || onStartDiscordLogin) && (
          <button
            type="button"
            className="btn btn-gold"
            style={{ padding: '7px 12px', fontSize: '0.8rem', minHeight: 38 }}
            onClick={() => {
              if (discordProfile && onOpenSubmitFriendly) {
                onOpenSubmitFriendly();
              } else if (onStartDiscordLogin) {
                onStartDiscordLogin();
              }
            }}
            data-testid="home_log_friendly_btn"
          >
            <Swords size={15} />
            <span>{discordProfile ? 'تسجيل مواجهة ودية' : 'اربط Discord لتسجيل مواجهة ودية'}</span>
          </button>
        )}
      </div>

      {achievements.length === 0 ? (
        <div className="arena-subcard" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          لا توجد إنجازات «ضحاياك» معلنة بعد. حقق 5 انتصارات معتمدة على خصم في لعبة واحدة ليُخلّد إنجازك هنا!
        </div>
      ) : (
        <div className="stack-col" style={{ gap: 8 }}>
          {achievements.slice(0, 12).map((item) => (
            <div
              key={item.key}
              className="arena-subcard"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
                borderColor: 'rgba(245, 184, 46, 0.35)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 220px' }}>
                <PlayerAvatar
                  avatarUrl={item.achieverAvatarUrl}
                  name={item.achieverName}
                  size={38}
                  borderColor="var(--championship-gold)"
                />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: '0.88rem', color: 'var(--text-primary)' }}>
                    {item.achieverName}{' '}
                    <span style={{ color: 'var(--text-secondary)', fontWeight: 600, fontSize: '0.78rem' }}>
                      ضد
                    </span>{' '}
                    <span style={{ color: 'var(--crimson-loss)' }}>{item.victimName}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 3 }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        padding: '1px 7px',
                        borderRadius: 999,
                        background: 'rgba(56, 189, 248, 0.14)',
                        border: '1px solid rgba(56, 189, 248, 0.4)',
                        color: 'var(--cyber-sky)'
                      }}
                    >
                      <Gamepad2 size={11} />
                      <span>{item.gameTitle}</span>
                    </span>
                    <span style={{ fontSize: '0.71rem', color: 'var(--text-secondary)' }}>
                      بطولات {item.tournamentWins} • وديات {item.friendlyWins}
                    </span>
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                <PlayerAvatar
                  avatarUrl={item.victimAvatarUrl}
                  name={item.victimName}
                  size={30}
                  borderColor="var(--crimson-loss)"
                />
                <div style={{ textAlign: 'left' }}>
                  <div className="score-num" style={{ fontSize: '1.15rem', color: 'var(--championship-gold)' }}>
                    {item.winsCount}
                  </div>
                  <div style={{ fontSize: '0.68rem', color: 'var(--emerald-win)', fontWeight: 700 }}>انتصارات</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {myFriendlySubmissions.length > 0 && (
        <div className="stack-col" style={{ gap: 6, marginTop: 4 }}>
          <div style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--cyber-sky)' }}>
            مواجهاتك الودية الأخيرة
          </div>
          {myFriendlySubmissions.map((fm) => {
            const statusColor =
              fm.status === 'APPROVED'
                ? 'var(--emerald-win)'
                : fm.status === 'REJECTED'
                ? 'var(--crimson-loss)'
                : 'var(--championship-gold)';
            const statusLabel =
              fm.status === 'APPROVED' ? 'معتمدة' : fm.status === 'REJECTED' ? 'مرفوضة' : 'بانتظار المراجعة';
            return (
              <div
                key={fm.id}
                className="arena-subcard"
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '7px 10px' }}
              >
                <div style={{ minWidth: 0, fontSize: '0.76rem' }}>
                  <strong>{fm.player1Name}</strong> {fm.score1} - {fm.score2} <strong>{fm.player2Name}</strong>{' '}
                  <span style={{ color: 'var(--cyber-sky)' }}>({fm.gameTitle})</span>
                  {fm.reviewNote && (
                    <div style={{ fontSize: '0.7rem', color: statusColor }}>ملاحظة الإدارة: {fm.reviewNote}</div>
                  )}
                </div>
                <span style={{ fontSize: '0.72rem', fontWeight: 800, color: statusColor, flexShrink: 0 }}>
                  {statusLabel}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function NextMatchSpotlightCard({
  info,
  bestOf,
  allMatchesCount,
  hideNetworkIds = false,
  reminder,
  onOpenReminder,
  onToggleCheckIn,
  onOpenPlayerProfile
}: {
  info: PlayerNextMatchInfo;
  bestOf: number;
  allMatchesCount: number;
  hideNetworkIds?: boolean;
  reminder: MatchReminder | null;
  onOpenReminder?: (m: Match) => void;
  onToggleCheckIn?: (m: Match, slot: 1 | 2) => void;
  onOpenPlayerProfile?: (player: Player) => void;
}) {
  const [copiedField, setCopiedField] = useState<'ELY' | 'XEMO' | null>(null);
  const { myPlayer, match, opponent, groupName } = info;

  const copyId = async (val: string, field: 'ELY' | 'XEMO') => {
    try {
      await navigator.clipboard?.writeText(val);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  if (!match) {
    if (allMatchesCount > 0) return null;
    return (
      <div
        className="arena-card stack-col"
        data-testid="home_next_match_card"
        style={{
          gap: 8,
          borderColor: 'rgba(56, 189, 248, 0.55)',
          background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.96), rgba(22, 31, 59, 0.9))'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--championship-gold)', fontWeight: 900, fontSize: '1rem' }}>
          <Swords size={18} />
          <span>مباراتك القادمة</span>
        </div>
        <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {hideNetworkIds
            ? `أنت مسجل في البطولة (${myPlayer.status === 'APPROVED' ? 'مشارك معتمد' : 'بانتظار اعتماد المشرف'}). ستظهر تفاصيل خصمك هنا فور إجراء القرعة.`
            : `أنت مسجل في البطولة (${myPlayer.status === 'APPROVED' ? 'مشارك معتمد' : 'بانتظار اعتماد المشرف'}). ستظهر تفاصيل خصمك ومعرّفه في ElysiumNet / XeMoNet هنا فور إجراء القرعة.`}
        </div>
      </div>
    );
  }

  const mySlot: 1 | 2 = match.player1Id === myPlayer.id ? 1 : 2;
  const myCheckedIn = mySlot === 1 ? match.p1CheckedIn : match.p2CheckedIn;
  const stageText = groupName
    ? `${STAGE_LABELS[match.stage].label} • ${groupName}`
    : STAGE_LABELS[match.stage].label;

  return (
    <div
      className="arena-card stack-col"
      data-testid="home_next_match_card"
      style={{
        gap: 12,
        borderColor: 'rgba(56, 189, 248, 0.72)',
        background:
          'radial-gradient(circle at 10% 10%, rgba(37, 99, 235, 0.2), transparent 55%), linear-gradient(135deg, rgba(11, 17, 36, 0.98), rgba(22, 31, 59, 0.95))',
        boxShadow: '0 10px 28px rgba(37, 99, 235, 0.16)'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--championship-gold)', fontWeight: 900, fontSize: '1.04rem' }}>
          <Swords size={19} />
          <span>مباراتك القادمة</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span
            style={{
              padding: '3px 10px',
              borderRadius: 999,
              fontSize: '0.75rem',
              fontWeight: 800,
              background: 'rgba(37, 99, 235, 0.25)',
              border: '1px solid rgba(56, 189, 248, 0.55)',
              color: 'var(--cyber-sky)'
            }}
          >
            {stageText}
          </span>
          {bestOf > 1 && match.stage !== 'GROUP' && match.stage !== 'LEAGUE' && (
            <span
              style={{
                padding: '3px 8px',
                borderRadius: 999,
                fontSize: '0.72rem',
                fontWeight: 800,
                background: 'rgba(245, 184, 46, 0.18)',
                border: '1px solid rgba(245, 184, 46, 0.5)',
                color: 'var(--championship-gold)'
              }}
            >
              Best of {bestOf}
            </span>
          )}
        </div>
      </div>

      {(match.scheduledLabel || match.scheduledAtMillis) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: 'var(--championship-gold)', fontWeight: 700 }}>
          <Clock size={14} />
          <span>
            {match.scheduledLabel || ''}
            {match.scheduledAtMillis ? ` • ${new Date(match.scheduledAtMillis).toLocaleString('ar-EG')}` : ''}
          </span>
        </div>
      )}

      {opponent ? (
        <div className="stack-col" style={{ gap: 10 }}>
          <div
            className="arena-subcard"
            role={onOpenPlayerProfile ? 'button' : undefined}
            tabIndex={onOpenPlayerProfile ? 0 : undefined}
            onClick={() => onOpenPlayerProfile?.(opponent)}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              cursor: onOpenPlayerProfile ? 'pointer' : undefined,
              borderColor: 'rgba(56, 189, 248, 0.45)',
              background: 'rgba(7, 11, 26, 0.72)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
              <PlayerAvatar avatarUrl={opponent.avatarUrl} name={opponent.name} size={52} borderColor="var(--cyber-sky)" />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--cyber-sky)' }}>الخصم</div>
                <div style={{ fontSize: '1.05rem', fontWeight: 900, color: 'var(--text-primary)' }} data-testid="next_match_opponent_name">
                  {opponent.name}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                  {opponent.cp4Id && (
                    <span className="score-num" style={{ fontSize: '0.72rem', color: 'var(--championship-gold)' }}>
                      {opponent.cp4Id}
                    </span>
                  )}
                  {opponent.clubName && (
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>• {opponent.clubName}</span>
                  )}
                </div>
              </div>
            </div>
            <span
              style={{
                padding: '4px 10px',
                borderRadius: 10,
                fontSize: '0.78rem',
                fontWeight: 900,
                background: 'rgba(245, 184, 46, 0.16)',
                border: '1px solid rgba(245, 184, 46, 0.45)',
                color: 'var(--championship-gold)',
                flexShrink: 0
              }}
            >
              VS
            </span>
          </div>

          {/* Opponent ElysiumNet & XeMoNet IDs */}
          {!hideNetworkIds && (
            <div className="grid-2">
              <div
                className="arena-subcard"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  borderColor: 'rgba(56, 189, 248, 0.4)'
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: 700 }}>
                    معرف ElysiumNet
                  </div>
                  <div
                    className="score-num"
                    data-testid="next_match_opponent_elysium"
                    style={{
                      fontSize: '0.94rem',
                      color: 'var(--cyber-sky)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {opponent.elysiumNetId || 'غير محدد'}
                  </div>
                </div>
                {opponent.elysiumNetId && (
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ minWidth: 34, minHeight: 34, padding: 6 }}
                    onClick={() => copyId(opponent.elysiumNetId, 'ELY')}
                    aria-label="نسخ معرف ElysiumNet"
                    title="نسخ معرف ElysiumNet"
                    data-testid="next_match_copy_elysium"
                  >
                    {copiedField === 'ELY' ? <Check size={14} color="var(--emerald-win)" /> : <Copy size={14} />}
                  </button>
                )}
              </div>

              <div
                className="arena-subcard"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  borderColor: 'rgba(168, 85, 247, 0.38)'
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: 700 }}>
                    معرف XeMoNet
                  </div>
                  <div
                    className="score-num"
                    data-testid="next_match_opponent_xemonet"
                    style={{
                      fontSize: '0.94rem',
                      color: opponent.xeMoNetId ? '#E9D5FF' : 'var(--text-muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {opponent.xeMoNetId || 'غير محدد'}
                  </div>
                </div>
                {opponent.xeMoNetId && (
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ minWidth: 34, minHeight: 34, padding: 6 }}
                    onClick={() => copyId(opponent.xeMoNetId!, 'XEMO')}
                    aria-label="نسخ معرف XeMoNet"
                    title="نسخ معرف XeMoNet"
                    data-testid="next_match_copy_xemonet"
                  >
                    {copiedField === 'XEMO' ? <Check size={14} color="var(--emerald-win)" /> : <Copy size={14} />}
                  </button>
                )}
              </div>
            </div>
          )}

          {(onToggleCheckIn || onOpenReminder) && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {onToggleCheckIn && (
                <button
                  type="button"
                  className={`btn ${myCheckedIn ? 'btn-gold' : 'btn-outline'}`}
                  style={{ flex: '1 1 160px', minHeight: 38, padding: '6px 12px', fontSize: '0.8rem' }}
                  onClick={() => onToggleCheckIn(match, mySlot)}
                >
                  <CheckCircle2 size={15} />
                  <span>{myCheckedIn ? 'تم تأكيد حضورك ✓' : 'تأكيد الحضور للمباراة'}</span>
                </button>
              )}
              {onOpenReminder && (
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ flex: '0 1 auto', minHeight: 38, padding: '6px 12px', fontSize: '0.8rem' }}
                  onClick={() => onOpenReminder(match)}
                >
                  <Bell size={15} color={reminder ? 'var(--championship-gold)' : 'var(--cyber-sky)'} />
                  <span>{reminder ? 'تعديل التذكير' : 'ضبط تذكير'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div
          className="arena-subcard"
          data-testid="next_match_waiting_opponent"
          style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}
        >
          أنت متأهل لهذه المواجهة — <strong style={{ color: 'var(--championship-gold)' }}>بانتظار تحديد الخصم</strong> بعد انتهاء المباراة السابقة.
        </div>
      )}
    </div>
  );
}

