import { useEffect, useState } from 'react';
import { onReminderTap, syncReminders } from './badges/reminder';
import type { Guide } from './record/guide';
import { DrawScreen, NEW_DRAWING, type Drawing } from './screens/DrawScreen';
import { GalleryScreen } from './screens/GalleryScreen';
import { GoalsScreen } from './screens/GoalsScreen';
import { RecordScreen } from './screens/RecordScreen';
import { ScoresScreen } from './screens/ScoresScreen';
import { GalleryIcon, LiveIcon, PencilIcon, TargetIcon, TrophyIcon } from './ui/icons';

type Tab = 'draw' | 'live' | 'goals' | 'scores' | 'gallery';

const TABS: { id: Tab; label: string; Icon: (p: { size?: number }) => React.ReactNode }[] = [
  { id: 'draw', label: 'Draw', Icon: PencilIcon },
  { id: 'live', label: 'Live', Icon: LiveIcon },
  { id: 'goals', label: 'Goals', Icon: TargetIcon },
  { id: 'scores', label: 'Scores', Icon: TrophyIcon },
  { id: 'gallery', label: 'Gallery', Icon: GalleryIcon },
];

export function App() {
  const [tab, setTab] = useState<Tab>('draw');
  const [drawing, setDrawing] = useState<Drawing>(NEW_DRAWING);
  const [guide, setGuide] = useState<Guide | null>(null);
  const [autoStart, setAutoStart] = useState(false); // a Start button was pressed: record straight away
  const [version, setVersion] = useState(0); // bumped whenever saved data changes
  const changed = () => setVersion((v) => v + 1);
  const follow = (g: Guide) => {
    setGuide(g);
    setAutoStart(true);
    setTab('live');
  };

  // The evening streak reminder: planned on start and whenever the app comes back (the day may
  // have changed); tapping it opens the Live tab, ready to go.
  useEffect(() => {
    void syncReminders();
    const onVisible = () => document.visibilityState === 'visible' && void syncReminders();
    document.addEventListener('visibilitychange', onVisible);
    const stopTaps = onReminderTap(() => setTab('live'));
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      stopTaps();
    };
  }, []);

  return (
    <div className="app">
      <main className="content">
        {tab === 'draw' && (
          <DrawScreen
            drawing={drawing}
            onChange={setDrawing}
            onSaved={changed}
            onFollow={follow}
            onGoalSaved={() => {
              changed();
              setTab('goals');
            }}
          />
        )}
        {tab === 'live' && (
          <RecordScreen guide={guide} autoStart={autoStart} onAutoStarted={() => setAutoStart(false)} onGuideDone={() => setGuide(null)} onSaved={changed} />
        )}
        {tab === 'goals' && (
          <GoalsScreen
            version={version}
            onFollow={follow}
            onChanged={changed}
            onPlan={() => {
              setDrawing((d) => ({ ...d, plan: 'days', mode: d.mode === 'car' ? 'walk' : d.mode }));
              setTab('draw');
            }}
          />
        )}
        {tab === 'scores' && <ScoresScreen version={version} onFollow={follow} />}
        {tab === 'gallery' && <GalleryScreen version={version} guide={drawing.strokes} onChanged={changed} />}
      </main>
      <nav className="tabs" aria-label="Main">
        {TABS.map(({ id, label, Icon }) => (
          <button key={id} className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
            <Icon size={22} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
