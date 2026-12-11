import { EventEmitter } from 'events';
import { watchWindow } from './windowRecovery';

jest.mock(
  'electron',
  () => ({
    BrowserWindow: class {},
    dialog: { showMessageBox: () => Promise.resolve({ response: 0 }) },
  }),
  { virtual: true },
);
jest.mock('./utils/logger', () => ({
  logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
}));

/** A window stand-in: the events Electron fires, and a reload that reports back when it is done. */
function fakeWindow() {
  const win: any = new EventEmitter();
  const webContents: any = new EventEmitter();
  webContents.scripts = [] as string[];
  webContents.reloadCount = 0;
  webContents.executeJavaScript = (script: string) => {
    webContents.scripts.push(script);
    return Promise.resolve();
  };
  webContents.reload = () => {
    webContents.reloadCount += 1;
    setTimeout(() => webContents.emit('did-finish-load'), 0);
  };
  // A stuck renderer cannot reload itself, so recovery replaces it and Chromium reports it gone.
  webContents.crashCount = 0;
  webContents.forcefullyCrashRenderer = () => {
    webContents.crashCount += 1;
    setTimeout(() => webContents.emit('render-process-gone', {}, { reason: 'crashed' }), 0);
  };
  win.webContents = webContents;
  win.isDestroyed = () => false;
  return win;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Window recovery', () => {
  it('replaces a renderer that stays unresponsive, reloads it, and says so on the page', async () => {
    const win = fakeWindow();
    watchWindow(win, 'test');

    win.emit('unresponsive');
    await wait(2600);

    expect(win.webContents.crashCount).toBe(1);
    expect(win.webContents.reloadCount).toBe(1);
    await wait(20);
    expect(win.webContents.scripts.join(' ')).toContain('تم إعادة تحميل الشاشة');
  });

  it('leaves a window alone when it answers inside the grace period', async () => {
    const win = fakeWindow();
    watchWindow(win, 'test');

    win.emit('unresponsive');
    await wait(800);
    win.emit('responsive');
    await wait(2000);

    expect(win.webContents.reloadCount).toBe(0);
  });

  it('reloads a window whose render process is gone', async () => {
    const win = fakeWindow();
    watchWindow(win, 'test');

    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    await wait(50);

    expect(win.webContents.reloadCount).toBe(1);
    await wait(20);
    expect(win.webContents.scripts.join(' ')).toContain('تم إعادة تحميل الشاشة');
  });

  it('stops reloading after three tries and asks for a restart instead', async () => {
    const win = fakeWindow();
    watchWindow(win, 'test');

    for (let i = 0; i < 4; i += 1) {
      win.emit('unresponsive');
      await wait(2300);
    }

    expect(win.webContents.reloadCount).toBe(3);
    expect(win.webContents.scripts.join(' ')).toContain('اقفل البرنامج وافتحه تاني');
  });
});
