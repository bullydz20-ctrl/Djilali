import { useMemo, useState } from 'react';
import { Lock, Search, Shield, UserPlus, Users } from 'lucide-react';
import { EmptyStatePanel, PlayerAvatar } from '../components/PlayerAvatar';
import { DiscordLogoIcon } from '../components/TopHeader';
import { LEVEL_LABELS, isPes13Game } from '../types';
import type { ArenaState, Player, PlayerProfile } from '../types';

export function PlayersScreen({
  state,
  discordProfile = null,
  onStartDiscordLogin,
  onOpenRegister,
  onOpenPlayerProfile
}: {
  state: ArenaState;
  discordProfile?: PlayerProfile | null;
  onStartDiscordLogin?: () => void;
  onOpenRegister: () => void;
  onOpenPlayerProfile: (player: Player) => void;
}) {
  const [search, setSearch] = useState('');
  const statsById = useMemo(
    () => new Map(state.playerStats.map((s) => [s.player.id, s])),
    [state.playerStats]
  );
  const seasonByProfileId = useMemo(
    () =>
      new Map(
        (state.seasonLeaderboard || [])
          .filter((s) => s.profileId != null)
          .map((s) => [s.profileId as number, s])
      ),
    [state.seasonLeaderboard]
  );
  const seasonByElysium = useMemo(
    () =>
      new Map(
        (state.seasonLeaderboard || [])
          .filter((s) => Boolean(s.elysiumNetId?.trim()))
          .map((s) => [s.elysiumNetId.trim().toLowerCase(), s])
      ),
    [state.seasonLeaderboard]
  );
  const unit = state.tournament?.scoreUnitLabel || 'نقطة';
  const hideNetworkIds = isPes13Game(state.tournament?.gameTitle);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return state.approvedPlayers;
    return state.approvedPlayers.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (!hideNetworkIds && p.elysiumNetId.toLowerCase().includes(q)) ||
        p.clubName.toLowerCase().includes(q)
    );
  }, [search, state.approvedPlayers, hideNetworkIds]);

  return (
    <div className="stack-col">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.22rem', fontWeight: 800 }}>قائمة المشاركين</h2>
          <div style={{ fontSize: '0.82rem', color: 'var(--cyber-sky)' }}>
            {state.approvedPlayers.length} / {state.tournament?.maxParticipants ?? 16} لاعب معتمد
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {!discordProfile && onStartDiscordLogin && (
            <button
              type="button"
              className="btn"
              onClick={onStartDiscordLogin}
              data-testid="players_discord_login_btn"
              style={{
                background: '#5865F2',
                borderColor: '#7289DA',
                color: '#FFFFFF',
                padding: '7px 11px',
                fontSize: '0.8rem'
              }}
            >
              <DiscordLogoIcon size={16} />
              <span>ربط Discord</span>
            </button>
          )}
          {state.isRegistrationOpenNow ? (
            <button type="button" className="btn btn-primary" onClick={onOpenRegister}>
              <UserPlus size={17} />
              <span>تسجيل</span>
            </button>
          ) : (
            <span
              className="arena-subcard"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--championship-gold)', fontSize: '0.8rem', fontWeight: 700 }}
            >
              <Lock size={15} />
              <span>التسجيل مغلق</span>
            </span>
          )}
        </div>
      </div>

      <div style={{ position: 'relative' }}>
        <Search
          size={18}
          color="var(--cyber-sky)"
          style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
        />
        <input
          className="input"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={hideNetworkIds ? 'ابحث بالاسم أو الفريق...' : 'ابحث بالاسم أو معرف ElysiumNet/ XeMoNat...'}
          style={{ paddingRight: 38 }}
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyStatePanel
          icon={<Users size={28} />}
          title={
            state.approvedPlayers.length === 0
              ? 'لا يوجد مشاركون معتمدون حتى الآن'
              : 'لا توجد نتائج مطابقة للبحث'
          }
          subtitle={
            state.approvedPlayers.length === 0
              ? hideNetworkIds
                ? 'يمكن للاعبين إرسال طلبات التسجيل، وستظهر بطاقاتهم الاحترافية هنا فور اعتمادها.'
                : 'يمكن للاعبين إرسال طلبات التسجيل بالاسم ومعرف ElysiumNet/ XeMoNat، وستظهر بطاقاتهم الاحترافية هنا فور اعتمادها.'
              : hideNetworkIds
                ? 'جرّب البحث باسم لاعب آخر.'
                : 'جرّب البحث باسم آخر أو بمعرف ElysiumNet/ XeMoNat.'
          }
          actionLabel={state.isRegistrationOpenNow && state.approvedPlayers.length === 0 ? 'تسجيل أول لاعب' : undefined}
          onAction={state.isRegistrationOpenNow && state.approvedPlayers.length === 0 ? onOpenRegister : undefined}
        />
      ) : (
        <div className="grid-players">
          {filtered.map((player) => {
            const isChampion = state.championPlayer?.id === player.id;
            const stats = statsById.get(player.id);
            const accent =
              isChampion || player.level === 'LEGEND'
                ? 'var(--championship-gold)'
                : player.level === 'PRO'
                ? 'var(--royal-violet)'
                : player.level === 'INTERMEDIATE'
                ? 'var(--electric-cobalt)'
                : 'var(--cyber-sky)';

            const cleanEl = player.elysiumNetId.trim().toLowerCase();
            const seasonInfo =
              (player.profileId != null ? seasonByProfileId.get(player.profileId) : undefined) ??
              (cleanEl ? seasonByElysium.get(cleanEl) : undefined);

            return (
              <div
                key={player.id}
                className="arena-card"
                role="button"
                tabIndex={0}
                onClick={() => onOpenPlayerProfile(player)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenPlayerProfile(player);
                  }
                }}
                style={{
                  padding: 14,
                  cursor: 'pointer',
                  borderColor: accent,
                  background: `linear-gradient(155deg, rgba(22,31,59,0.95) 0%, var(--midnight-surface) 60%)`
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ textAlign: 'center' }}>
                    <div className="score-num" style={{ fontSize: '1.55rem', lineHeight: 1, color: accent }}>
                      {player.ovrRating}
                    </div>
                    <div style={{ fontSize: '0.68rem', color: 'var(--text-secondary)' }}>OVR</div>
                  </div>
                  <PlayerAvatar avatarUrl={player.avatarUrl} name={player.name} size={54} borderColor={accent} />
                  <span
                    style={{
                      padding: '3px 8px',
                      borderRadius: 8,
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      color: accent,
                      background: 'rgba(7,9,19,0.75)',
                      border: `1px solid ${accent}`
                    }}
                  >
                    {isChampion ? 'البطل' : LEVEL_LABELS[player.level].label}
                  </span>
                </div>

                <div
                  style={{
                    marginTop: 10,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6
                  }}
                >
                  <div
                    style={{
                      fontWeight: 800,
                      fontSize: '0.96rem',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis'
                    }}
                  >
                    {player.name}
                  </div>
                  {player.cp4Id && (
                    <span
                      className="score-num"
                      style={{
                        fontSize: '0.66rem',
                        color: 'var(--championship-gold)',
                        border: '1px solid rgba(245, 184, 46, 0.4)',
                        borderRadius: 6,
                        padding: '1px 5px',
                        flexShrink: 0
                      }}
                    >
                      {player.cp4Id}
                    </span>
                  )}
                </div>
                {!hideNetworkIds && (player.elysiumNetId || player.xeMoNetId) && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.76rem', color: 'var(--cyber-sky)', marginTop: 2 }}>
                    <Shield size={13} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {player.elysiumNetId}
                      {player.xeMoNetId ? ` • ${player.xeMoNetId}` : ''}
                    </span>
                  </div>
                )}
                {player.clubName && (
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                    الفريق: {player.clubName}
                  </div>
                )}

                <div
                  style={{
                    marginTop: 10,
                    borderRadius: 10,
                    background: 'rgba(7,9,19,0.6)',
                    padding: '6px 8px',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    textAlign: 'center'
                  }}
                >
                  <MiniStat label="لعب" value={stats?.matchesPlayed ?? 0} />
                  <MiniStat label="فوز" value={stats?.wins ?? 0} />
                  <MiniStat label={unit} value={stats?.goalsScored ?? 0} />
                </div>
                {seasonInfo && (
                  <div
                    style={{
                      marginTop: 8,
                      fontSize: '0.7rem',
                      color: 'var(--championship-gold)',
                      fontWeight: 700,
                      textAlign: 'center'
                    }}
                  >
                    تصنيف الموسم #{seasonInfo.rank} • {seasonInfo.seasonPoints} نقطة
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="score-num" style={{ fontSize: '0.95rem' }}>{value}</div>
      <div style={{ fontSize: '0.68rem', color: 'var(--text-secondary)' }}>{label}</div>
    </div>
  );
}
