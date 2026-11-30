import { useEffect, useRef, useState } from 'react';
import type { XY } from '../core/geo';
import type { CardContent } from '../share/content';
import { CARD_SIZE, drawCard, layout, type Background, type Format } from '../share/draw';
import { mapBackdrop } from '../share/mapImage';
import { BackIcon, ShareIcon } from '../ui/icons';
import { shareImage } from '../util/share';

type MapShot = { format: Format; image: HTMLCanvasElement; lines: XY[][]; faint: XY[][]; dashed: XY[][] };

const FORMATS: [Format, string][] = [
  ['square', 'Square'],
  ['story', 'Story'],
];
const BACKGROUNDS: [Background, string][] = [
  ['art', 'Art'],
  ['photo', 'Photo'],
  ['map', 'Map'],
];

/** Make a picture of a piece of art and hand it to WhatsApp, Instagram and the like. */
export function ShareCard({ content, onClose }: { content: CardContent; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [format, setFormat] = useState<Format>('square');
  const [bg, setBg] = useState<Background>('art');
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [map, setMap] = useState<MapShot | null>(null);
  const [caption, setCaption] = useState(content.caption);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => photo?.close(), [photo]);

  // The map background, made fresh for each size.
  useEffect(() => {
    if (bg !== 'map' || map?.format === format) return;
    let alive = true;
    const { w, h } = CARD_SIZE[format];
    setStatus('Loading the map…');
    setError(null);
    mapBackdrop([content.lines, content.faint ?? [], content.dashed ?? []], w, h, layout(format, 'map').mapPadding!)
      .then(({ image, projected: [lines, faint, dashed] }) => alive && setMap({ format, image, lines, faint, dashed }))
      .catch((e: Error) => {
        if (!alive) return;
        setError(e.message || 'Could not load the map.');
        setBg('art');
      })
      .finally(() => alive && setStatus(null));
    return () => {
      alive = false;
    };
  }, [bg, format, map, content]);

  // Draw the card whenever something changes. Until a photo or the map is ready, the art background stands in.
  const shown: Background = bg === 'photo' && !photo ? 'art' : bg === 'map' && map?.format !== format ? 'art' : bg;
  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const { w, h } = CARD_SIZE[format];
    c.width = w;
    c.height = h;
    drawCard(ctx, { ...content, caption }, format, shown, { photo: photo ?? undefined, map: shown === 'map' && map ? map : undefined });
  }, [format, shown, photo, map, caption, content]);

  const choose = (b: Background) => {
    setError(null);
    setBg(b);
    if (b === 'photo' && !photo) picker.current?.click();
  };

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      // Phone photos are big: keep at most 2160 px on the long side, turned the right way up.
      const probe = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const landscape = probe.width >= probe.height;
      const opts: ImageBitmapOptions = landscape ? { resizeWidth: Math.min(probe.width, 2160) } : { resizeHeight: Math.min(probe.height, 2160) };
      probe.close();
      setPhoto(await createImageBitmap(file, { ...opts, imageOrientation: 'from-image', resizeQuality: 'high' }));
      setBg('photo');
    } catch {
      setError('Could not open that photo.');
    }
  };

  const share = async () => {
    const c = canvas.current;
    if (!c) return;
    setError(null);
    setStatus('Getting the picture ready…');
    try {
      const blob = await new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('no picture'))), 'image/jpeg', 0.92));
      await shareImage(content.fileName, blob, content.title);
    } catch {
      setError('Could not share the picture.');
    } finally {
      setStatus(null);
    }
  };

  return (
    <div className="share-screen">
      <header className="screen-head row between">
        <button className="btn round" onClick={onClose} aria-label="Back">
          <BackIcon />
        </button>
        <h1>Share a picture</h1>
        <span />
      </header>
      <div className={`share-frame ${format}`}>
        <canvas ref={canvas} className="share-preview" role="img" aria-label={`Picture of ${content.title}`} />
      </div>
      {status && <p className="muted small">{status}</p>}
      {error && <p className="error">{error}</p>}
      <fieldset className="segmented two" aria-label="Size">
        {FORMATS.map(([id, label]) => (
          <label key={id} className={format === id ? 'on' : ''}>
            <input type="radio" name="card-size" checked={format === id} onChange={() => setFormat(id)} />
            {label}
          </label>
        ))}
      </fieldset>
      <fieldset className="segmented" aria-label="Background">
        {BACKGROUNDS.map(([id, label]) => {
          const off = id === 'map' && !content.mappable;
          return (
            <label key={id} className={`${bg === id ? 'on' : ''} ${off ? 'off' : ''}`}>
              <input type="radio" name="card-background" checked={bg === id} disabled={off} onChange={() => choose(id)} />
              {label}
            </label>
          );
        })}
      </fieldset>
      {bg === 'photo' && (
        <button className="btn" onClick={() => picker.current?.click()}>
          {photo ? 'Change photo' : 'Choose a photo'}
        </button>
      )}
      <p className="muted small">
        {bg === 'map' ? 'The map shows where you were. Art and Photo keep that private.' : 'Square fits posts and chats; Story fits status and stories.'}
      </p>
      <label className="field">
        <span>Your words</span>
        <input value={caption} maxLength={80} onChange={(e) => setCaption(e.target.value)} />
      </label>
      <button className="btn primary wide" onClick={share} disabled={status !== null}>
        <ShareIcon size={18} /> Share
      </button>
      <input
        ref={picker}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void pickPhoto(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
