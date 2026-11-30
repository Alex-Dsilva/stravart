import { Capacitor } from '@capacitor/core';

/**
 * Hand a text file to the person: the Android share sheet in the app (Drive, Files,
 * WhatsApp…), a normal download in a browser. Cancelling the share sheet is not an error.
 */
export async function shareTextFile(fileName: string, content: string, mime: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/share'),
    ]);
    const { uri } = await Filesystem.writeFile({ path: fileName, data: content, directory: Directory.Cache, encoding: Encoding.UTF8 });
    try {
      await Share.share({ title: fileName, files: [uri] });
    } catch (err) {
      if (!/cancel/i.test(String(err))) throw err;
    }
    return;
  }
  download(new Blob([content], { type: mime }), fileName);
}

/**
 * Hand a picture to the person: the Android share sheet in the app (WhatsApp, Instagram,
 * Photos…); in a browser the share sheet where there is one, otherwise a download.
 */
export async function shareImage(fileName: string, image: Blob, title: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
    const { uri } = await Filesystem.writeFile({ path: fileName, data: await toBase64(image), directory: Directory.Cache });
    try {
      await Share.share({ title, files: [uri] });
    } catch (err) {
      if (!/cancel/i.test(String(err))) throw err;
    }
    return;
  }
  const file = new File([image], fileName, { type: image.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
    }
  }
  download(image, fileName);
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
