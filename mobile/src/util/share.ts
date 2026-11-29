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
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
