/* Pegasus watermark - the faint Pegasus mark in the bottom-right corner.
 *
 * Pages built on pegasus-core.js already get it (core injects it, pegasus.css
 * styles it). This file gives the same mark to every other page: standalone
 * pages and server-rendered pages. js/site-nav.js loads it automatically, and a
 * page without the shared header can include it directly:
 *   <script src="/js/pegasus-watermark.js" defer></script>
 * It carries its own styles and never adds a second mark.
 */
(function(){
  function add(){
    try{
      if(!document.body || document.querySelector('.peg-wm-global')) return;
      if(!document.getElementById('pegWmCss')){
        var st=document.createElement('style'); st.id='pegWmCss';
        st.textContent=
          '.peg-wm-global{position:fixed;right:-80px;bottom:-80px;width:460px;height:460px;pointer-events:none;user-select:none;z-index:0;opacity:0.055;transform:rotate(-6deg);filter:grayscale(1) contrast(0.6)}'+
          '.peg-wm-global img{display:block;width:100%;height:100%;object-fit:contain}'+
          '@media(max-width:860px){.peg-wm-global{width:240px;height:240px;right:-50px;bottom:-50px;opacity:0.04}}'+
          '@media print{.peg-wm-global{display:none}}';
        document.head.appendChild(st);
      }
      var wm=document.createElement('div');
      wm.className='peg-wm-global'; wm.setAttribute('aria-hidden','true');
      var img=document.createElement('img');
      img.src='/assets/brand/pegasus-mark.png'; img.alt='';
      img.setAttribute('draggable','false'); img.setAttribute('loading','lazy');
      wm.appendChild(img);
      document.body.appendChild(wm);
    }catch(e){}
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',add); else add();
})();
