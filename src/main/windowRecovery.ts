import { BrowserWindow, dialog } from 'electron';
import fs from 'fs';
import path from 'path';
import { logger } from './utils/logger';

/**
 * How long a window is allowed to stay unresponsive before it is reloaded.
 *
 * Chromium fires `unresponsive` for a renderer that has stopped answering; a window that comes
 * back on its own within this time is left alone, so a slow screen is not thrown away.
 */
const GRACE_MS = 2000;

/** Automatic reloads are capped: a window that keeps dying needs a person, not a loop. */
const MAX_RELOADS = 3;
const RELOAD_WINDOW_MS = 10 * 60 * 1000;

const NOTICE_TEXT =
  'تم إعادة تحميل الشاشة لأن البرنامج توقف عن الاستجابة. أي حاجة كانت اتحفظت قبل كده موجودة زي ما هي.';

const GIVE_UP_TEXT =
  'الشاشة وقفت عن الاستجابة أكتر من مرة. اقفل البرنامج وافتحه تاني، والبيانات المحفوظة مش هتتأثر.';

/**
 * A banner inside the page itself.
 *
 * It is written straight into the document rather than through React, because the reload it
 * follows may have been caused by the renderer being killed, and the page has to say what
 * happened before the app has finished starting up.
 */
function showNotice(win: BrowserWindow, text: string, background: string): void {
  const script = `(function () {
    if (document.getElementById('reload-notice')) return;
    var d = document.createElement('div');
    d.id = 'reload-notice';
    d.setAttribute('dir', 'rtl');
    d.textContent = ${JSON.stringify(text)};
    d.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;background:${background};color:#fff;font-family:Tahoma,Arial,sans-serif;font-size:13px;padding:10px 16px;text-align:center;box-shadow:0 2px 6px rgba(0,0,0,.25)';
    var b = document.createElement('button');
    b.textContent = 'تمام';
    b.style.cssText = 'margin-inline-start:12px;background:#fff;color:#7c2d12;border:0;border-radius:6px;padding:3px 10px;font-family:inherit;font-size:12px;cursor:pointer';
    b.onclick = function () { d.remove(); };
    d.appendChild(b);
    document.body.appendChild(d);
  })();`;
  win.webContents.executeJavaScript(script).catch(() => undefined);
}

/**
 * Keeps a window alive by itself.
 *
 * An unresponsive renderer gets a short grace period and is then reloaded; a renderer that is
 * gone is reloaded straight away. Everything the app has already saved lives in the main
 * process, so a reload costs the screen, not the data. Returns a function that stops watching.
 */
export function watchWindow(win: BrowserWindow, label: string): () => void {
  let graceTimer: NodeJS.Timeout | null = null;
  let retryTimer: NodeJS.Timeout | null = null;
  let recovering = false;
  let reloadTimes: number[] = [];

  const clearGrace = () => {
    if (graceTimer) {
      clearTimeout(graceTimer);
      graceTimer = null;
    }
  };

  const recover = (reason: string) => {
    if (recovering || win.isDestroyed()) return;
    const now = Date.now();
    reloadTimes = reloadTimes.filter((at) => now - at < RELOAD_WINDOW_MS);
    if (reloadTimes.length >= MAX_RELOADS) {
      // Three reloads did not fix it. Reloading again would only hide the problem from the person
      // sitting in front of it, so say what to do instead.
      logger.error('Window keeps stopping; asking for a restart', { label, reason, reloads: reloadTimes.length });
      clearGrace();
      showNotice(win, GIVE_UP_TEXT, '#7f1d1d');
      // The page may be the thing that keeps dying, so the last word is a native box that the
      // window can still show when there is no page left to draw in.
      try {
        void dialog.showMessageBox(win, {
          type: 'warning',
          title: 'البرنامج محتاج إعادة تشغيل',
          message: 'الشاشة وقفت عن الاستجابة أكتر من مرة.',
          detail: 'اقفل البرنامج وافتحه تاني. البيانات اللي اتحفظت مش هتتأثر.',
          buttons: ['تمام'],
          noLink: true,
        });
      } catch (error) {
        logger.error('Could not show the restart prompt', { label, error });
      }
      return;
    }
    if (reason === 'unresponsive') {
      // A renderer that has stopped answering cannot process a reload; it just stays frozen.
      // Kill it instead, and let the render-process-gone path below bring a fresh one up.
      logger.warn('Replacing the stuck renderer', { label });
      try {
        win.webContents.forcefullyCrashRenderer();
      } catch (error) {
        logger.warn('Could not replace the stuck renderer', { label, error: String(error) });
      }
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (!win.isDestroyed() && !recovering) recover('unresponsive-retry');
      }, 2500);
      return;
    }
    reloadTimes.push(now);
    recovering = true;
    clearGrace();
    logger.warn('Reloading a window that stopped responding', { label, reason, reload: reloadTimes.length });
    win.webContents.once('did-finish-load', () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      showNotice(win, NOTICE_TEXT, '#b45309');
      recovering = false;
    });
    try {
      win.webContents.reload();
    } catch (error) {
      logger.error('Could not reload the window', { label, error });
      recovering = false;
    }
  };

  const onUnresponsive = () => {
    logger.warn('Window stopped responding', { label });
    clearGrace();
    graceTimer = setTimeout(() => recover('unresponsive'), GRACE_MS);
  };

  const onResponsive = () => {
    logger.info('Window answered again', { label });
    clearGrace();
  };

  const onGone = (_event: unknown, details: { reason?: string }) => {
    logger.error('Render process gone', { label, reason: details?.reason });
    recover(`render-process-gone:${details?.reason || 'unknown'}`);
  };

  win.on('unresponsive', onUnresponsive);
  win.on('responsive', onResponsive);
  win.webContents.on('render-process-gone', onGone as any);

  return () => {
    clearGrace();
    if (retryTimer) clearTimeout(retryTimer);
    win.off('unresponsive', onUnresponsive);
    win.off('responsive', onResponsive);
    win.webContents.off('render-process-gone', onGone as any);
  };
}

/** Development-only: drive a real renderer hang so the recovery above can be seen on a real desktop. */
export function applySimulation(win: BrowserWindow, args: string[]): void {
  const hang = args.find((arg) => arg.startsWith('--simulate-hang='));
  if (!hang) return;
  const seconds = Number(hang.split('=')[1]) || 0;
  const outDir = process.env.TEMP || process.env.TMP || '/tmp';
  let hung = false;
  let shot = 0;

  const capture = (tag: string) => {
    shot += 1;
    const file = path.join(outDir, `hangprobe-${shot}-${tag}.png`);
    win.webContents
      .capturePage()
      .then((image) => {
        fs.writeFileSync(file, image.toPNG());
        logger.info('Hang probe screenshot written', { file, shot, tag });
      })
      .catch((error) => logger.warn('Hang probe screenshot failed', { shot, tag, error: String(error) }));
  };

  win.webContents.on('did-finish-load', () => {
    if (hung) return;
    hung = true;
    setTimeout(() => {
      logger.warn('Hang probe: blocking the renderer', { seconds });
      win.webContents.executeJavaScript('setTimeout(function () { while (true) {} }, 30)').catch(() => undefined);
      const bounds = win.getContentBounds();
      const x = Math.round(bounds.width / 2);
      const y = Math.round(bounds.height / 2);
      for (let i = 1; i <= 14; i += 1) {
        setTimeout(() => {
          try {
            win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
            win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
            logger.warn('Hang probe: clicked the frozen window', { attempt: i });
          } catch (error) {
            logger.warn('Hang probe: click failed', { attempt: i, error: String(error) });
          }
        }, i * 2000);
      }
      for (let i = 1; i <= 14; i += 1) {
        setTimeout(() => capture(`t${i * 3}`), i * 3000);
      }
    }, seconds * 1000);
  });
}
