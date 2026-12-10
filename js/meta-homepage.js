(function () {
  'use strict';
  if (!/^(www\.)?pegasuscapitalnetwork\.com$/.test(location.hostname) ||
      !/^\/(?:index\.html)?$/.test(location.pathname) || location.search || location.hash ||
      navigator.globalPrivacyControl === true || window.fbq) return;

  var STORAGE_KEY = 'pegasus.meta_consent';

  function loadMetaPixel() {
    if (window.fbq || navigator.globalPrivacyControl === true) return;
    var n = window.fbq = function () {
      n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
    };
    if (!window._fbq) window._fbq = n;
    n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
    var js = document.createElement('script');
    js.async = true;
    js.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(js);
    n('set', 'autoConfig', false, '1861208595226623');
    n('init', '1861208595226623');
    n('track', 'PageView');
  }

  var saved = null;
  try { saved = localStorage.getItem(STORAGE_KEY); } catch (_) {}
  if (saved === 'accepted') { loadMetaPixel(); return; }
  if (saved === 'declined') { return; }

  var box = document.createElement('div');
  box.id = 'peg-meta-consent';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Privacy and measurement preferences');
  box.style.cssText = [
    'position:fixed',
    'bottom:20px',
    'left:20px',
    'right:20px',
    'max-width:440px',
    'padding:18px 20px',
    'background:#ffffff',
    'color:#0f2036',
    'border:1px solid rgba(15,32,54,0.14)',
    'border-top:3px solid #1b4f8a',
    'border-radius:16px',
    'z-index:9999',
    'font-family:"IBM Plex Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
    'box-shadow:0 18px 48px rgba(8,17,28,0.22)'
  ].join(';');

  var eyebrow = document.createElement('div');
  eyebrow.textContent = 'PRIVACY & SITE PREFERENCES';
  eyebrow.style.cssText = 'font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:0.11em;color:#1b4f8a;font-weight:600;margin-bottom:6px';
  box.appendChild(eyebrow);

  var p = document.createElement('p');
  p.textContent = 'Allow optional Meta homepage measurement to help us understand how visitors discover Pegasus Capital Network? No member, deal, or financing data is ever shared.';
  p.style.cssText = 'margin:0 0 14px;font-size:13px;line-height:1.55;color:#34465c';
  box.appendChild(p);

  var row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:10px;align-items:center;flex-wrap:wrap';

  function makeBtn(label, primary, fn) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = primary
      ? 'flex:1;min-width:130px;padding:10px 18px;border:0;border-radius:10px;background:#0f2540;color:#ffffff;font:600 13.5px/1.2 inherit;cursor:pointer;box-shadow:0 4px 12px rgba(15,37,64,0.22);transition:background .15s'
      : 'padding:10px 16px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc;color:#475569;font:500 13px/1.2 inherit;cursor:pointer;transition:border-color .15s';
    b.addEventListener('mouseenter', function () {
      if (primary) b.style.background = '#1b4f8a';
      else b.style.borderColor = '#94a3b8';
    });
    b.addEventListener('mouseleave', function () {
      if (primary) b.style.background = '#0f2540';
      else b.style.borderColor = '#cbd5e1';
    });
    b.addEventListener('click', fn);
    row.appendChild(b);
    return b;
  }

  makeBtn('Accept', true, function () {
    try { localStorage.setItem(STORAGE_KEY, 'accepted'); } catch (_) {}
    box.remove();
    loadMetaPixel();
  });

  makeBtn('Decline', false, function () {
    try { localStorage.setItem(STORAGE_KEY, 'declined'); } catch (_) {}
    box.remove();
  });

  box.appendChild(row);
  document.body.appendChild(box);
})();
