(function () {
  'use strict';
  if (!/^(www\.)?pegasuscapitalnetwork\.com$/.test(location.hostname) ||
      !/^\/(?:index\.html)?$/.test(location.pathname) || location.search || location.hash ||
      navigator.globalPrivacyControl === true || window.fbq) return;
  const box = document.createElement('div');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Advertising privacy preferences');
  box.style.cssText = 'position:fixed;bottom:12px;left:12px;right:12px;max-width:440px;padding:14px;background:#fff;color:#182b40;border:1px solid #aaa;border-radius:8px;z-index:9999;font:14px/1.5 Arial,sans-serif;box-shadow:0 2px 12px #0002';
  const p = document.createElement('p');
  p.textContent = 'Optional advertising measurement: allow Meta to receive a visit to this public homepage? No member, deal or financing information is sent.';
  box.appendChild(p);
  function button(label, fn) { const b=document.createElement('button'); b.type='button'; b.textContent=label; b.addEventListener('click',fn); box.appendChild(b); return b; }
  button('Allow',function () {
    box.remove(); if (window.fbq || navigator.globalPrivacyControl === true) return;
    const n=window.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments);};
    if(!window._fbq)window._fbq=n; n.push=n;n.loaded=true;n.version='2.0';n.queue=[];
    const js=document.createElement('script');js.async=true;js.src='https://connect.facebook.net/en_US/fbevents.js';document.head.appendChild(js);
    n('set','autoConfig',false,'1861208595226623');n('init','1861208595226623');n('track','PageView');
  });
  button('Decline',function(){box.remove();}); document.body.appendChild(box);
})();
