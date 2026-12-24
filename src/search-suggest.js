// The suggestion list under the search field: from the third letter, the accounts, contacts and
// invoice numbers that match, so a record is picked instead of typed. The list is drawn under the
// field and never in the page flow, so the bar does not move; Enter opens the highlighted row and
// falls back to the search page when nothing is highlighted. Kept in its own module because the
// app has two shells (src/ui.js and src/shell.js) and the field has to behave the same in both.
export const SEARCH_CSS = `
/* The list under the search field. Drawn under the bar, never in the page flow: the field and the
   page below it must not move while a word is being typed. The tokens are written with the
   rebuilt shell's names first and the older sheet's second, because the two shells ship separate
   stylesheets and the field has to look the same in both. */
.q-search,.tb-search{position:relative}
.q-sug{position:absolute;inset-inline:0;top:calc(100% + 8px);z-index:60;margin:0;padding:8px;
  list-style:none;background:var(--c-surface,var(--card,#fff));border:1px solid var(--c-border,var(--line,#e7eaf0));
  border-radius:8px;max-height:min(60vh,420px);overflow:auto}
.q-sug[hidden]{display:none}
.q-sug li{display:block;margin:0}
.q-sug li+li{margin-top:2px}
.q-sug a{display:block;width:100%;box-sizing:border-box;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding:8px;
  border-radius:8px;color:var(--c-ink,var(--ink,#111));font-size:var(--fs-sm,14px);text-decoration:none}
.q-sug .q-sug-k{color:var(--c-muted,var(--muted,#667085));font-size:12px}
`;
export const SEARCH_JS = `(function(){
  var forms=document.querySelectorAll('form[role=search]');
  if(!forms.length)return;
  function text(t){var d=document.createElement('div');d.textContent=t==null?'':String(t);return d.innerHTML;}
  function wire(form){
    var input=form.querySelector('input[name=q]');
    if(!input)return;
    var box=document.createElement('ul'),timer=null,items=[],at=-1,want=null,seq=0;
    box.className='q-sug';box.setAttribute('role','listbox');box.hidden=true;
    box.id='q-sug-'+(Math.random().toString(36).slice(2,8));
    input.setAttribute('role','combobox');
    input.setAttribute('aria-autocomplete','list');
    input.setAttribute('aria-controls',box.id);
    input.setAttribute('aria-expanded','false');
    form.appendChild(box);
    function hide(){box.hidden=true;box.innerHTML='';items=[];at=-1;input.setAttribute('aria-expanded','false');}
    function draw(){
      if(!items.length){hide();return;}
      var html='';
      for(var i=0;i<items.length;i++){
        html+='<li role="option" aria-selected="'+(i===at)+'"><a href="'+text(items[i].href)+'"><span class="q-sug-t">'+text(items[i].label)+'</span><span class="q-sug-k"> · '+text(items[i].sub)+'</span></a></li>';
      }
      box.innerHTML=html;box.hidden=false;input.setAttribute('aria-expanded','true');
    }
    function ask(){
      var v=input.value.trim();
      if(v.length<3){hide();return;}
      if(want&&want.abort)want.abort();
      want=typeof AbortController==='function'?new AbortController():null;
      var mine=++seq;
      var opts={};
      if(want)opts.signal=want.signal;
      fetch('/api/search/suggest?q='+encodeURIComponent(v),opts)
        .then(function(r){return r.ok?r.json():{items:[]};})
        .then(function(data){if(mine!==seq)return;items=(data&&data.items)||[];at=-1;draw();})
        .catch(function(){if(mine===seq)hide();});
    }
    input.addEventListener('input',function(){clearTimeout(timer);timer=setTimeout(ask,160);});
    input.addEventListener('keydown',function(e){
      if(box.hidden)return;
      if(e.key==='ArrowDown'){e.preventDefault();at=at<items.length-1?at+1:at;draw();}
      else if(e.key==='ArrowUp'){e.preventDefault();at=at>0?at-1:0;draw();}
      else if(e.key==='Escape'){hide();}
      else if(e.key==='Enter'&&at>=0&&items[at]){e.preventDefault();location.href=items[at].href;}
    });
    box.addEventListener('mousedown',function(e){
      var node=e.target;
      while(node&&node!==box&&node.tagName!=='A')node=node.parentNode;
      if(node&&node.tagName==='A'){e.preventDefault();location.href=node.getAttribute('href');}
    });
    input.addEventListener('blur',function(){setTimeout(hide,120);});
    document.addEventListener('click',function(e){if(!form.contains(e.target))hide();});
  }
  for(var i=0;i<forms.length;i++)wire(forms[i]);
})();`;
