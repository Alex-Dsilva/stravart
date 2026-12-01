import { useEffect, useMemo, useState } from 'react';
import { markSeen, syncBadges, type BadgeView } from '../badges/store';
import { pathLengthM, sliceLines } from '../core/geo';
import { gpxFileName, toGpx } from '../core/gpx';
import type { Stroke } from '../core/shapes';
import { deleteArt, listArt, newId, shapeLines, type ArtItem } from '../data/gallery';
import { deletePart, listParts, savePart, type Part } from '../data/parts';
import { fitTo, line, MapBox, multiLine, setLines, useMap } from '../map/MapView';
import { NewBadges } from '../ui/badges';
import { ConfirmDialog, Dialog } from '../ui/Dialog';
import { BackIcon, InfoIcon, ScissorsIcon, ShareIcon, TrashIcon } from '../ui/icons';
import { MapThumb } from '../ui/thumbs';
import { formatDate, formatDistance, formatDuration, formatPercent } from '../util/format';
import { shareTextFile } from '../util/share';
import { contentForArt } from '../share/content';
import { ComposeScreen } from './ComposeScreen';
import { ShareCard } from './ShareCard';

const GPX_TYPE = { walk: 'walking', bike: 'cycling', car: 'driving' } as const;
const MODE_LABEL = { walk: 'Walk', bike: 'Cycle', car: 'Drive' } as const;
const MOVED = { walk: 'Walked', bike: 'Ridden', car: 'Driven' } as const;

function subtitle(it: ArtItem): string {
  if (it.kind === 'collage') return 'Collage';
  if (it.kind === 'goal') return `Goal · ${formatDistance(it.distanceM)}`;
  if (it.kind === 'route') return `${MODE_LABEL[it.mode]} route · ${formatDistance(it.distanceM)}`;
  if (it.score !== undefined) return `Challenge · ${it.score} points`;
  return `${MOVED[it.mode]} · ${formatDistance(it.distanceM)}`;
}

export function GalleryScreen({ version, guide, onChanged }: { version: number; guide: Stroke[]; onChanged: () => void }) {
  const [items, setItems] = useState<ArtItem[] | null>(null);
  const [parts, setParts] = useState<Part[]>([]);
  const [open, setOpen] = useState<ArtItem | null>(null);
  const [composing, setComposing] = useState(false);
  const [about, setAbout] = useState(false);
  const [partMenu, setPartMenu] = useState<Part | null>(null);
  const [won, setWon] = useState<BadgeView[]>([]); // badges a new collage earned
  const [failed, setFailed] = useState(false);

  const reload = () => {
    listArt()
      .then(setItems)
      .catch(() => setFailed(true));
    listParts()
      .then(setParts)
      .catch(() => undefined);
  };
  useEffect(reload, [version]);

  if (composing) {
    return (
      <ComposeScreen
        parts={parts}
        guide={guide}
        onClose={() => setComposing(false)}
        onSaved={(item) => {
          setComposing(false);
          reload();
          onChanged();
          syncBadges()
            .then((r) => {
              const now = r.added.filter((b) => (b.earnedAt ?? 0) >= item.createdAt);
              if (!now.length) return;
              setWon(now);
              navigator.vibrate?.([80, 60, 80, 60, 200]);
              return markSeen(now.map((b) => b.def.id));
            })
            .catch(() => undefined);
        }}
      />
    );
  }

  if (open) {
    return (
      <ArtDetail
        item={open}
        onClose={() => setOpen(null)}
        onCollected={reload}
        onDeleted={() => {
          setOpen(null);
          reload();
          onChanged();
        }}
      />
    );
  }

  return (
    <div className="screen scroll">
      <header className="screen-head row between">
        <h1>My gallery</h1>
        <button className="btn round" onClick={() => setAbout(true)} aria-label="About and credits">
          <InfoIcon />
        </button>
      </header>
      {failed && <p className="error">Could not open the gallery storage on this phone.</p>}
      {won.length > 0 && (
        <div className="result good">
          <NewBadges badges={won} />
          <div className="row between">
            <span className="muted small">All your badges are on the Scores tab.</span>
            <button className="btn inline" onClick={() => setWon([])}>
              OK
            </button>
          </div>
        </div>
      )}

      <section className="panel">
        <div className="row between">
          <h2 className="h-small">Your parts ({parts.length})</h2>
          <button className="btn nowrap" onClick={() => setComposing(true)} disabled={!parts.length}>
            <ScissorsIcon size={18} /> Make a collage
          </button>
        </div>
        {parts.length === 0 ? (
          <p className="muted small">Open any walk or route below and tap “Collect a part” to keep a stretch of it. Then put parts together into a new shape.</p>
        ) : (
          <ul className="part-strip">
            {parts.map((p) => (
              <li key={p.id}>
                <button className="part" onClick={() => setPartMenu(p)}>
                  <MapThumb lines={p.lines} className="thumb tiny" />
                  <span className="small">{p.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {items && items.length === 0 && (
        <div className="empty">
          <p>No art yet.</p>
          <p className="muted">Save a route from the Draw tab, or finish a recording on the Live tab, and it appears here.</p>
        </div>
      )}
      <ul className="grid">
        {items?.map((it) => (
          <li key={it.id}>
            <button className="card" onClick={() => setOpen(it)}>
              <MapThumb lines={it.segments} dashed={it.links} />
              <span className="card-name">{it.name}</span>
              <span className="muted small">{subtitle(it)}</span>
            </button>
          </li>
        ))}
      </ul>
      {about && <AboutDialog onClose={() => setAbout(false)} />}
      {partMenu && (
        <ConfirmDialog
          title={partMenu.name}
          body={`A ${formatDistance(partMenu.lengthM)} stretch. Remove it from your parts? The art it came from stays.`}
          confirm="Remove"
          danger
          onCancel={() => setPartMenu(null)}
          onConfirm={() => {
            const id = partMenu.id;
            setPartMenu(null);
            deletePart(id).then(reload, reload);
          }}
        />
      )}
    </div>
  );
}

function ArtDetail({ item, onClose, onDeleted, onCollected }: { item: ArtItem; onClose: () => void; onDeleted: () => void; onCollected: () => void }) {
  const collage = item.kind === 'collage';
  const [confirm, setConfirm] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const card = useMemo(() => contentForArt(item), [item]);
  const [notice, setNotice] = useState<string | null>(null);

  const exportGpx = () =>
    shareTextFile(gpxFileName(item.name), toGpx(item.name, item.segments, { type: GPX_TYPE[item.mode], times: item.times, created: item.createdAt }), 'application/gpx+xml').catch(() =>
      setNotice('Could not export the GPX file.'),
    );

  const sheet = (
    <section className={collage ? 'panel' : 'sheet'}>
      {notice && <p className="notice">{notice}</p>}
      <div className="stats">
        {!collage && (
          <div>
            <span className="muted small">{item.kind === 'route' ? 'Length' : 'Drawn'}</span>
            <strong>{formatDistance(item.distanceM)}</strong>
          </div>
        )}
        {item.score !== undefined ? (
          <div>
            <span className="muted small">Score</span>
            <strong>{item.score}</strong>
          </div>
        ) : item.coverage !== undefined ? (
          <div>
            <span className="muted small">Route drawn</span>
            <strong>{formatPercent(item.coverage)}</strong>
          </div>
        ) : (
          item.likeness !== undefined && (
            <div>
              <span className="muted small">Likeness</span>
              <strong>{formatPercent(item.likeness)}</strong>
            </div>
          )
        )}
        {item.durationS !== undefined && (
          <div>
            <span className="muted small">Time</span>
            <strong>{formatDuration(item.durationS)}</strong>
          </div>
        )}
      </div>
      <p className="muted small">
        {subtitle(item)} · {formatDate(item.createdAt)}
        {item.walkedM !== undefined && item.kind !== 'collage' ? ` · ${formatDistance(item.walkedM)} moved` : ''}
      </p>
      <div className="row">
        <button className="btn primary" onClick={() => setSharing(true)}>
          <ShareIcon size={18} /> Share picture
        </button>
        {!collage && (
          <>
            <button className="btn" onClick={exportGpx}>
              GPX file
            </button>
            <button className="btn" onClick={() => setCollecting(true)}>
              <ScissorsIcon size={18} /> Collect a part
            </button>
          </>
        )}
        <button className="btn danger-ghost" onClick={() => setConfirm(true)}>
          <TrashIcon size={18} /> Delete
        </button>
      </div>
    </section>
  );

  return (
    <>
      {collage ? (
        <div className="screen scroll">
          <header className="screen-head row between">
            <button className="btn round" onClick={onClose} aria-label="Back to gallery">
              <BackIcon />
            </button>
            <h1>{item.name}</h1>
            <span />
          </header>
          <MapThumb lines={item.segments} className="thumb big" />
          {sheet}
        </div>
      ) : (
        <MapDetail item={item} onClose={onClose}>
          {sheet}
        </MapDetail>
      )}
      {confirm && (
        <ConfirmDialog
          title="Delete this art?"
          body={`"${item.name}" will be removed from this phone.`}
          confirm="Delete"
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            deleteArt(item.id)
              .then(onDeleted)
              .catch(() => setNotice('Could not delete it.'));
          }}
        />
      )}
      {sharing && <ShareCard content={card} onClose={() => setSharing(false)} />}
      {collecting && (
        <CollectDialog
          item={item}
          onClose={() => setCollecting(false)}
          onSaved={() => {
            setCollecting(false);
            setNotice('Added to your parts. Make a collage from the gallery.');
            onCollected();
          }}
        />
      )}
    </>
  );
}

function MapDetail({ item, onClose, children }: { item: ArtItem; onClose: () => void; children: React.ReactNode }) {
  const { ref, map, error } = useMap();
  useEffect(() => {
    if (!map) return;
    setLines(map, 'shape', shapeLines(item).map((l) => line(l)), { 'line-color': '#1f2937', 'line-width': 2, 'line-opacity': 0.4 });
    setLines(map, 'links', (item.links ?? []).map((l) => line(l)), { 'line-color': '#7b8494', 'line-width': 3, 'line-dasharray': [1.2, 1.8] });
    setLines(map, 'art', [multiLine(item.segments)], { 'line-color': item.kind === 'route' ? '#d6336c' : '#0f8f7e', 'line-width': 5 });
    fitTo(map, [...item.segments.flat(), ...(item.links ?? []).flat()]);
  }, [map, item]);
  return (
    <div className="screen map-screen">
      <MapBox mapRef={ref} error={error} />
      <div className="top-bar">
        <button className="btn round" onClick={onClose} aria-label="Back to gallery">
          <BackIcon />
        </button>
        <span className="chip">{item.name}</span>
        <span />
      </div>
      {children}
    </div>
  );
}

/** Keep a stretch of a piece of art as a part for collages. */
function CollectDialog({ item, onClose, onSaved }: { item: ArtItem; onClose: () => void; onSaved: () => void }) {
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(100);
  const [name, setName] = useState(`Part of ${item.name}`.slice(0, 60));
  const [failed, setFailed] = useState(false);
  const piece = sliceLines(item.segments, from / 100, to / 100);
  const lengthM = piece.reduce((s, l) => s + pathLengthM(l), 0);
  return (
    <Dialog title="Collect a part" onClose={onClose}>
      <div className="dialog-body">
        <MapThumb lines={piece} faint={item.segments} className="thumb medium" />
        <label className="field">
          <span>
            From <strong>{from}%</strong>
          </span>
          <input type="range" min={0} max={99} value={from} onChange={(e) => setFrom(Math.min(Number(e.target.value), to - 1))} />
        </label>
        <label className="field">
          <span>
            To <strong>{to}%</strong> · {formatDistance(lengthM)}
          </span>
          <input type="range" min={1} max={100} value={to} onChange={(e) => setTo(Math.max(Number(e.target.value), from + 1))} />
        </label>
        <label className="field">
          <span>Name</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        {failed && <p className="error">Could not save the part.</p>}
      </div>
      <div className="row end">
        <button className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn primary"
          disabled={piece.length === 0}
          onClick={() =>
            savePart({ id: newId(), name: name.trim() || 'Part', createdAt: Date.now(), lines: piece, lengthM, fromArt: item.id }).then(onSaved, () => setFailed(true))
          }
        >
          Collect
        </button>
      </div>
    </Dialog>
  );
}

function AboutDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="About" onClose={onClose}>
      <div className="dialog-body">
        <p>Your drawings, routes, walks, goals and scores are stored only on this phone.</p>
        <p>
          Map data © OpenStreetMap contributors. Map tiles by OpenFreeMap, © OpenMapTiles. Street data for routes comes from OpenStreetMap through the Overpass API.
        </p>
        <p>Routes are suggestions. Check that each street is safe and open before you go, and follow local traffic rules.</p>
      </div>
      <div className="row end">
        <button className="btn primary" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}
