import { useMemo } from 'react';
import { GROUPS, nextStreakBadge, type BadgeIcon } from '../badges/badges';
import type { BadgeView } from '../badges/store';
import { STREAK_MIN_M, type StreakSummary } from '../badges/streak';
import { shapeLibrary } from '../core/challenge';
import { dayName } from '../util/days';
import { Dialog } from './Dialog';
import {
  CalendarIcon,
  CheckCircleIcon,
  CheckIcon,
  FlagIcon,
  FlameIcon,
  HeartIcon,
  PencilIcon,
  RouteIcon,
  ScissorsIcon,
  ShapesIcon,
  StarIcon,
  SunriseIcon,
  WalkIcon,
} from './icons';
import { ShapeThumb } from './thumbs';

const ICONS: Record<BadgeIcon, (p: { size?: number }) => React.ReactNode> = {
  star: StarIcon,
  heart: HeartIcon,
  shapes: ShapesIcon,
  pencil: PencilIcon,
  route: RouteIcon,
  check: CheckCircleIcon,
  walk: WalkIcon,
  calendar: CalendarIcon,
  flag: FlagIcon,
  sunrise: SunriseIcon,
  scissors: ScissorsIcon,
};
const ICON_SIZE = { sm: 20, md: 26, lg: 40 };
const fullDate = (ms: number) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(ms);

/** A badge's round medal: coloured once earned; grey with a ring showing how far along while not. */
export function Medallion({ badge, size = 'md' }: { badge: BadgeView; size?: 'sm' | 'md' | 'lg' }) {
  const { def, earnedAt, progress } = badge;
  const earned = earnedAt !== undefined;
  const Icon = def.icon ? ICONS[def.icon] : null;
  const frac = !earned && progress ? Math.min(1, progress.now / progress.of) : 0;
  return (
    <span className={`medal ${def.group} ${earned ? 'earned' : 'locked'} ${size}`} aria-hidden>
      {frac > 0 && (
        <svg className="medal-ring" viewBox="0 0 40 40">
          <circle cx="20" cy="20" r="18.5" pathLength={100} strokeDasharray={`${(frac * 100).toFixed(1)} 100`} />
        </svg>
      )}
      {def.mark ? <span className="medal-mark">{def.mark}</span> : Icon && <Icon size={ICON_SIZE[size]} />}
    </span>
  );
}

/** Every badge, in its group. */
export function BadgeGrid({ badges, fresh, onOpen }: { badges: BadgeView[]; fresh: Set<string>; onOpen: (b: BadgeView) => void }) {
  return (
    <div className="badge-groups">
      {GROUPS.map((g) => (
        <div key={g.id}>
          <h3 className="badge-group">{g.title}</h3>
          <ul className="badge-grid">
            {badges
              .filter((b) => b.def.group === g.id)
              .map((b) => {
                const earned = b.earnedAt !== undefined;
                return (
                  <li key={b.def.id}>
                    <button className={`badge-cell ${earned ? '' : 'locked'}`} onClick={() => onOpen(b)} aria-label={`${b.def.name}: ${earned ? 'earned' : 'not earned yet'}`}>
                      <span className="medal-wrap">
                        <Medallion badge={b} />
                        {fresh.has(b.def.id) && <span className="medal-new">New</span>}
                      </span>
                      <span className="badge-name">{b.def.short}</span>
                    </button>
                  </li>
                );
              })}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** One badge: how to earn it, and when it was earned or how far along it is. */
export function BadgeDialog({ badge, onClose }: { badge: BadgeView; onClose: () => void }) {
  const { def, earnedAt, progress } = badge;
  const pct = progress ? Math.round(Math.min(1, progress.now / progress.of) * 100) : 0;
  return (
    <Dialog title={def.name} onClose={onClose}>
      <div className="dialog-body badge-detail">
        <Medallion badge={badge} size="lg" />
        <p>{def.how}</p>
        {earnedAt !== undefined ? (
          <p className="earned-on">
            <CheckIcon size={18} /> Earned on {fullDate(earnedAt)}
          </p>
        ) : progress ? (
          <div className="badge-progress">
            <span className="small">{progress.text}</span>
            <span className="bar" role="progressbar" aria-label={def.name} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <span style={{ width: `${pct}%`, background: `var(--badge-${def.group})` }} />
            </span>
          </div>
        ) : (
          <p className="muted small">Not earned yet.</p>
        )}
        {def.id === 'all-shapes' && <ShapesWalked done={badge.shapes ?? []} />}
      </div>
      <div className="row end">
        <button type="button" className="btn primary" onClick={onClose}>
          OK
        </button>
      </div>
    </Dialog>
  );
}

/** The daily challenge shapes, the ones walked within the rules in colour. */
function ShapesWalked({ done }: { done: string[] }) {
  const shapes = useMemo(shapeLibrary, []);
  return (
    <ul className="shapes-walked">
      {shapes.map((s) => {
        const ok = done.includes(s.name);
        return (
          <li key={s.name} className={ok ? 'done' : ''}>
            <ShapeThumb strokes={s.strokes} className="thumb" />
            <span className="small">
              {s.name}
              <span className="visually-hidden">{ok ? ', walked' : ', not yet'}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** What to say under the streak: the rule, today's state, and the next badge. */
export function streakMessage(s: StreakSummary, earned: (id: string) => boolean): string {
  if (s.best === 0) return `Walk or cycle ${STREAK_MIN_M} m or more on a day to start a streak.`;
  if (s.current === 0) return 'Walk or cycle today to start a new streak.';
  const next = nextStreakBadge(s.current, earned);
  const left = next ? ` ${next - s.current} more day${next - s.current === 1 ? '' : 's'} to the ${next}-day badge.` : '';
  return s.today ? `Today counts. Come back tomorrow for day ${s.current + 1}.${left}` : `Walk or cycle today to make it ${s.current + 1}.${left}`;
}

/** The streak: days in a row, the best run, the last seven days and what to do next. */
export function StreakPanel({ streak: s, badges, today, children }: { streak: StreakSummary; badges: BadgeView[]; today: string; children?: React.ReactNode }) {
  const earned = (id: string) => badges.some((b) => b.def.id === id && b.earnedAt !== undefined);
  return (
    <section className="panel streak-panel" aria-label="Streak">
      <div className="row nowrap streak-head">
        <span className={`streak-flame ${s.current > 0 ? 'on' : ''}`}>
          <FlameIcon size={30} />
        </span>
        <div className="grow">
          <p className="streak-count">
            <strong className="big-num">{s.current}</strong> {s.current === 1 ? 'day' : 'days'} in a row
          </p>
          <p className="muted small">{s.best > s.current ? `Best: ${s.best} days` : s.current >= 2 ? 'Your best so far!' : 'Walking or cycling'}</p>
        </div>
      </div>
      <ol className="streak-week" aria-label="The last 7 days">
        {s.week.map((d) => (
          <li key={d.day} className={`${d.active ? 'on' : ''} ${d.day === today ? 'today' : ''}`} aria-label={`${dayName(d.day, 'long')}: ${d.active ? 'walked or cycled' : 'not yet'}`}>
            <span className="streak-dot">{d.active && <CheckIcon size={14} />}</span>
            <span aria-hidden>{d.day === today ? 'Today' : dayName(d.day, 'short')}</span>
          </li>
        ))}
      </ol>
      <p className="small">{streakMessage(s, earned)}</p>
      {children}
    </section>
  );
}

/** Badges just earned, for a result card or a notice. */
export function NewBadges({ badges }: { badges: BadgeView[] }) {
  return (
    <ul className="new-badges">
      {badges.map((b) => (
        <li key={b.def.id}>
          <Medallion badge={b} size="sm" />
          <span className="grow">
            <span className="muted small">New badge</span>
            <strong>{b.def.name}</strong>
          </span>
        </li>
      ))}
    </ul>
  );
}
