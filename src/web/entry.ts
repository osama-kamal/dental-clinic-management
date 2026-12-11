import { bootstrap } from './bootstrap';

bootstrap()
  .then(() => import('../renderer/main'))
  .then(() => {
    // The app mounted: drop the loading screen and cancel the blank-page fallback.
    document.getElementById('boot')?.remove();
    clearTimeout((window as any).__bootWatch);
  })
  .catch((e) => {
    document.getElementById('boot')?.remove();
    clearTimeout((window as any).__bootWatch);
    const root = document.getElementById('root')!;
    root.setAttribute('dir', 'rtl');
    root.innerHTML =
      '<div style="font-family:Segoe UI,Tahoma,Arial,sans-serif;padding:40px 24px;text-align:center">' +
      '<p style="font-size:16px;font-weight:700;margin-bottom:8px">تعذر تشغيل النسخة التجريبية</p>' +
      '<p style="font-size:13px;color:#5f7166">' +
      String(e).replace(/[<>&]/g, '') +
      '</p></div>';
    console.error(e);
  });
