(() => {
  const root=document.documentElement;
  function read(key){try{return localStorage.getItem('kha.'+key)}catch{return null}}
  function save(key,value){try{localStorage.setItem('kha.'+key,value)}catch{}}
  function lang(ar){
    root.lang=ar?'ar':'en';root.dir=ar?'rtl':'ltr';
    document.title=ar?'خا للتسويق | تسويق ذكي عبر شبكات التواصل':'Kha Marketing | Social media marketing with AI';
    document.querySelector('#theme')?.setAttribute('aria-label',ar?'تبديل المظهر':'Toggle theme');
    document.querySelector('#menu')?.setAttribute('aria-label',ar?'القائمة':'Menu');
  }
  lang((read('lang')||navigator.language).startsWith('ar'));
  root.classList.toggle('dark',read('theme')==='dark');
  document.addEventListener('DOMContentLoaded',()=>{
    const $=sel=>document.querySelector(sel), all=sel=>document.querySelectorAll(sel);
    lang(root.lang==='ar');
    const menu=show=>{$('#menu').setAttribute('aria-expanded',String(show));$('nav').classList.toggle('open',show)};
    $('#menu').onclick=()=>menu(!$('nav').classList.contains('open'));
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('nav').classList.contains('open')){menu(false);$('#menu').focus()}});
    document.addEventListener('click',e=>{if(!e.target.closest('#menu'))menu(false)});
    $('#language').onclick=()=>{lang(root.lang!=='ar');save('lang',root.lang)};
    $('#theme').onclick=()=>save('theme',root.classList.toggle('dark')?'dark':'light');
    all('.toggle button').forEach(el=>el.onclick=()=>{
      el.parentElement.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===el)));
      if(el.dataset.case)all('.cases p').forEach(p=>p.hidden=p.id!==el.dataset.case);
      if(el.dataset.cycle){
        $('#pricing').classList.toggle('annual',el.dataset.cycle==='year');
        all('.cost b').forEach(b=>b.textContent='$'+b.dataset[el.dataset.cycle]);
      }
    });
    if(location.protocol==='file:'||['localhost','127.0.0.1'].includes(location.hostname))
      all('a[href^="/"]').forEach(a=>a.href='https://kha-marketing.maya-os.com'+a.getAttribute('href'));
  });
})();
