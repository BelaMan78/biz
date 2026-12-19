#!/usr/bin/env python3
"""
SignBiz SEO pages — one page per word that Google can index, in the SAME look as
the SignBiz website (same CSS, logos, header, footer and word-page layout, all
taken from index.html and its images/ folder at build time).

Builds:  sign/<word>/ (+ sign/<word>/2/, /3/ … for other meanings), topic/<category>/,
         signs/ (A–Z), seo-assets/ (CSS from index.html + logos from images/), sitemap.xml, robots.txt
         and (automatic run) about/<page>/, resources/webinars/, resources/news/, lessons/ and
         lessons/<book>/<chapter>/ from the site's About us, Resources and lesson content

Manual:     python3 signbiz_seo.py signs.json OUT_DIR [index.html]
Automatic:  python3 .github/signbiz_seo.py SITE_DIR      (used by .github/workflows/update-seo.yml:
            reads the dictionary from Firebase, updates only changed pages in SITE_DIR)
index.html itself is never changed.
"""
import base64, collections, datetime, gzip, hashlib, html, json, os, re, shutil, sys, tempfile, unicodedata, urllib.request
from html.parser import HTMLParser

SITE = "https://signbusiness.org"
TODAY = datetime.date.today().isoformat()
COPYRIGHT_YEAR = "2026"            # keep in step with the "© 2026" line in index.html
ASSETS = "seo-assets"              # folder for the CSS / logo files used by these pages
SMALL = {"of", "and", "for", "on", "in", "to", "the", "a", "an", "or", "by", "with"}
ACRONYMS = {"IRA", "US", "FICO", "W", "I", "IRS", "ATM", "CD", "LLC", "ETF", "HSA", "FSA", "PMI", "APR",
            "APY", "ROI", "CEO", "CFO", "HR", "IT", "GDP", "ID", "PIN", "SSN", "FDIC", "SEC", "OSHA", "OTC"}
PALETTE = [["#EEEDFE", "#534AB7"], ["#E1F5EE", "#0F6E56"], ["#FAEEDA", "#854F0B"], ["#FAECE7", "#993C1D"],
           ["#E6F1FB", "#185FA5"], ["#EAF3DE", "#3B6D11"], ["#F1EFE8", "#5F5E5A"]]
VID_META = {"how": ("ti-hand-finger", "How to Sign"), "concept": ("ti-bulb", "Explanation"),
            "example": ("ti-message", "Example")}


# ───────────────────────── helpers ─────────────────────────
def esc(s):
    return html.escape(str(s or ""), quote=True)


def slugify(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def url_slug(s):
    """Same as urlSlug() in js/app.js."""
    s = unicodedata.normalize("NFKD", str(s or ""))
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


DEFAULT_NAV = [("topics", "Topics", "/"), ("dict", "Dictionary", "/?page=dictionary"),
               ("resources", "Resources ▾", "/?page=resources"), ("aboutus", "About us ▾", "/?page=about-us")]
NAV = list(DEFAULT_NAV)   # replaced by the site's own menu when it can be read from Firebase
FOOTER_LINKS = []         # About us / Webinars / lessons pages, when they are built


def sign_param(w):
    """Same as signSlug() in js/app.js → /?sign=accident-2"""
    s = unicodedata.normalize("NFKD", str(w.get("en") or ""))
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s or str(w.get("id") or "")


def nice(name):
    """'TAX AUDIT' -> 'Tax Audit'; keeps acronyms like (GDP), 401(K), 2FA, Roth IRA."""
    out = []
    for i, tok in enumerate(name.split(" ")):
        core = re.sub(r"[^A-Za-z]", "", tok)
        if "-" in tok and tok.isupper() and "(" not in tok and ")" not in tok:
            # each part on its own: '2-FACTOR' -> '2-Factor', 'W-4' / '12B-1' stay as they are
            out.append("-".join(x if any(c.isdigit() for c in x) or re.sub(r"[^A-Za-z]", "", x) in ACRONYMS
                                else x[:1] + x[1:].lower() for x in tok.split("-")))
        elif "(" in tok or ")" in tok or "&" in tok or any(c.isdigit() for c in tok) or core in ACRONYMS:
            out.append(tok)
        elif not tok.isupper():
            out.append(tok)
        elif i and tok.lower() in SMALL:
            out.append(tok.lower())
        else:
            out.append("-".join(x[:1] + x[1:].lower() for x in tok.split("-")))
    return " ".join(out)


def base_of(en):
    return re.sub(r"\s+[2-9]$", "", en.strip())


def variant_no(en):
    m = re.search(r"\s+([2-9])$", en.strip())
    return int(m.group(1)) if m else 1


def vids(w, kind):
    out = []
    for v in w.get("vid_" + kind) or []:
        if isinstance(v, str):
            v = {"id": v}
        vid = (v or {}).get("id", "")
        if re.fullmatch(r"[A-Za-z0-9_-]{6,20}", vid or ""):
            out.append(v)
    return out


def texts(w, kind, field):
    seen, out = set(), []
    for t in [w.get(field, "")] + [v.get("text", "") for v in vids(w, kind)]:
        t = (t or "").strip()
        if t and t.lower() not in seen:
            seen.add(t.lower()); out.append(t)
    return out


def color_for(s):
    """Same pill colours as colorFor() in js/app.js."""
    def i32(x):
        x &= 0xFFFFFFFF
        return x - (1 << 32) if x >= (1 << 31) else x
    h = 0
    for ch in s:
        h = ord(ch) + (i32(i32(h) << 5) - h)
    return PALETTE[abs(h) % len(PALETTE)]


def clip(s, n=155):
    s = re.sub(r"\s+", " ", s).strip()
    return s if len(s) <= n else s[: n - 1].rsplit(" ", 1)[0] + "…"


# ───────────────────────── look of the website (from index.html) ─────────────────────────
EXTRA_CSS = """
/* ── SEO word pages (same look as the dictionary) ── */
body{background:var(--bg3);}
.header a{text-decoration:none;}
a.nav-item,a.nav-item:visited{color:rgba(255,255,255,0.75);text-decoration:none;}
a.nav-item:hover{color:#fff;}
a.hdr-btn{text-decoration:none;}
.seo-main{max-width:760px;margin:0 auto;padding:18px 16px 0;}
.seo-crumbs{font-size:12px;color:var(--text2);margin:0 0 10px;}
.seo-crumbs a{color:var(--text);text-decoration:underline;text-underline-offset:2px;display:inline-block;padding:4px 0;}
.seo-crumbs a:hover{color:var(--accent);}
.seo-main:focus{outline:none;}
.seo-az .entry-tags a.pill{display:inline-flex;align-items:center;min-height:24px;}
.seo-main .detail-card{max-width:none;}
.seo-intro{font-size:13px;color:var(--text2);margin:0 0 14px;line-height:1.6;}
.seo-meaning[hidden]{display:none;}
.seo-yt{position:absolute;inset:0;display:block;cursor:pointer;}
.seo-yt img{width:100%;height:100%;object-fit:cover;display:block;}
.seo-yt .seo-play{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:54px;color:#fff;text-shadow:0 2px 12px rgba(0,0,0,.6);}
.seo-yt:hover .seo-play{transform:scale(1.06);}
.video-box iframe{position:absolute;inset:0;}
.seo-desc{margin-top:0;}
.seo-js .seo-desc{display:none;}
.seo-js .seo-desc.on{display:block;}
.seo-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px;}
a.entry-nav-btn{text-decoration:none;}
a.seo-open{background:var(--accent);border-color:var(--accent);color:#fff;}
a.seo-open:hover{background:var(--accent2);border-color:var(--accent2);color:#fff;}
a.entry-related-chip{text-decoration:none;display:inline-block;}
.seo-letters{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 14px;}
.seo-letters a{min-width:30px;text-align:center;}
.seo-group-h{font-size:15px;font-weight:600;color:var(--text);margin:18px 0 8px;}
.seo-count{font-size:12px;color:var(--text3);}
a.meaning-btn{text-decoration:none;display:inline-block;}
.seo-search{position:relative;margin:0 0 14px;}
.seo-search>i{position:absolute;left:14px;top:23px;transform:translateY(-50%);font-size:18px;color:var(--text3);pointer-events:none;}
.seo-search input{width:100%;box-sizing:border-box;height:46px;padding:0 14px 0 42px;font-size:16px;color:var(--text);background:var(--bg);border:1px solid var(--border2);border-radius:var(--r-lg);outline:none;-webkit-appearance:none;appearance:none;}
.seo-search input:focus{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-light);}
.seo-ac{display:none;position:absolute;left:0;right:0;top:50px;z-index:50;background:var(--bg);border:1px solid var(--border2);border-radius:var(--r-lg);box-shadow:0 10px 30px rgba(0,0,0,0.14);overflow:hidden;max-height:70vh;overflow-y:auto;}
.seo-ac.show{display:block;}
.seo-ac a{display:block;padding:10px 14px;color:var(--text);text-decoration:none;font-size:15px;font-weight:500;border-top:1px solid var(--border);}
.seo-ac a:first-child{border-top:none;}
.seo-ac a span{display:block;font-size:12px;font-weight:400;color:var(--text3);margin-top:2px;}
.seo-ac a:hover,.seo-ac a.active{background:var(--bg2);}
.seo-ac a.seo-ac-more{font-size:13px;color:var(--accent);}
.seo-ac-none{padding:12px 14px;font-size:14px;color:var(--text3);}
.seo-none{font-size:14px;color:var(--text3);margin:16px 0 4px;}
.seo-az [hidden]{display:none!important;}
/* ── About us / Resources / lesson pages ── */
.seo-subnav{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px;}
a.aboutus-tab{text-decoration:none;display:inline-flex;align-items:center;min-height:24px;}
.seo-main .aboutus-content-view a{color:var(--accent);}
.seo-main .res-grid,.seo-main .news-grid{grid-template-columns:repeat(auto-fill,minmax(280px,1fr));margin-top:14px;}
.seo-main .res-desc{display:block;-webkit-line-clamp:unset;max-height:none;overflow:visible;}
.seo-main .res-desc ul{margin:4px 0 8px;padding-left:20px;}
.seo-main .res-desc p{margin:0 0 6px;}
a.res-thumb img{width:100%;height:100%;object-fit:cover;display:block;}
.seo-h2{font-size:17px;font-weight:600;color:var(--text);margin:22px 0 8px;}
.seo-lessons{margin:6px 0 4px;padding-left:22px;}
.seo-lessons li{margin:0 0 10px;line-height:1.5;}
.seo-lessons .seo-lesson-links{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;}
.seo-book{display:flex;gap:16px;align-items:flex-start;margin:18px 0 6px;}
.seo-book img{width:84px;height:auto;border-radius:var(--r-sm);box-shadow:0 2px 8px rgba(0,0,0,.15);flex-shrink:0;}
.seo-book h2{margin-top:0;}
.seo-chapters{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(220px,100%),1fr));gap:8px;}
@media(max-width:560px){.seo-book{flex-direction:column;gap:10px;}.seo-book img{width:72px;}}
.seo-chapters a{display:block;padding:10px 12px;border:0.5px solid var(--border2);border-radius:var(--r-md);background:var(--bg);color:var(--text);text-decoration:none;font-weight:500;}
.seo-chapters a:hover{border-color:var(--accent);color:var(--accent);}
.seo-chapters span{display:block;font-size:12px;font-weight:400;color:var(--text3);margin-top:2px;}
.seo-footer-links a{color:inherit;}
"""

# Search box on every SEO page. It only searches the SEO word pages (/sign/…/): the list of
# words is in /seo-assets/search.json, downloaded the first time someone uses the box.
# Word and topic pages: a list of suggestions under the box. A–Z page: the list filters itself.
SEARCH_HTML = ('<form class="seo-search" role="search" action="/signs/" method="get"><i class="ti ti-search"></i>'
               '<input type="search" id="seoSearch" name="q" placeholder="Search signs… (e.g. budget, APR, presupuesto)" '
               'autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Search signs" '
               'role="combobox" aria-autocomplete="list" aria-controls="seoAc" aria-expanded="false">'
               '<div class="seo-ac" id="seoAc" role="listbox"></div></form>')

SEARCH_JS = r"""<script>
(function(){
var inp=document.getElementById('seoSearch'),ac=document.getElementById('seoAc');if(!inp)return;
var az=document.querySelector('.seo-az'),none=document.getElementById('seoNone'),letters=az&&az.querySelectorAll('.seo-letters,.entry-tags');
var chips=az?[].slice.call(az.querySelectorAll('.entry-related-list a.entry-related-chip')):[];
// A match in the middle of a word ("surTAX") counts for the English name; for Spanish and other
// names only from 4 letters (so "apr" does not find contrAPRestación).
var data=null,loading=null,failed=false,last=[],sel=-1;
function fold(s){s=String(s||'');try{s=s.normalize('NFD').replace(/[\u0300-\u036f]/g,'');}catch(e){}
 return s.toLowerCase().replace(/&/g,' and ').replace(/['\u2019\u2018`\u00b4]/g,'').replace(/[^a-z0-9]+/g,' ').replace(/^ +| +$/g,'');}
function h(s){return String(s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function load(){if(data)return Promise.resolve(data);
 if(!loading)loading=fetch('/seo-assets/search.json').then(function(r){if(!r.ok)throw new Error(r.status);return r.json();}).then(function(d){
  data=d.map(function(e){return {n:e[0],s:e[1],es:e[2]||'',al:e[3]||[],k:[e[0],e[2]].concat(e[3]||[]).filter(Boolean).map(fold)};});failed=false;return data;
 }).catch(function(){loading=null;failed=true;});
 return loading;}
function score(e,q,toks){var b=9;for(var i=0;i<e.k.length;i++){var k=e.k[i],v=9;
  if(k===q)v=0;else if(k.indexOf(q)===0)v=1;else if((' '+k).indexOf(' '+q)!==-1)v=2;else if((i===0||q.length>3)&&k.indexOf(q)!==-1)v=3;
  else if(toks.length>1&&toks.every(function(t){return k.indexOf(t)!==-1;}))v=4;
  if(v<b)b=v;}return b;}
function find(q){if(!q||!data)return [];var toks=q.split(' '),r=[];
 data.forEach(function(e){var s=score(e,q,toks);if(s<9)r.push([s,e]);});
 r.sort(function(a,b){return a[0]-b[0]||a[1].n.length-b[1].n.length||(a[1].n<b[1].n?-1:a[1].n>b[1].n?1:0);});
 return r.map(function(x){return x[1];});}
function go(href){if(href)location.href=href;}
function close(){ac.classList.remove('show');inp.setAttribute('aria-expanded','false');inp.removeAttribute('aria-activedescendant');sel=-1;}
function items(){return [].slice.call(ac.querySelectorAll('a'));}
function mark(){items().forEach(function(a,i){a.classList.toggle('active',i===sel);a.setAttribute('aria-selected',i===sel?'true':'false');if(i===sel){a.scrollIntoView({block:'nearest'});if(!a.id)a.id='seoAcMore';inp.setAttribute('aria-activedescendant',a.id);}});}
function filterAz(q){var set={},any=0;last.forEach(function(e){set[e.s]=1;});
 chips.forEach(function(c){var m=/^\/sign\/([^\/]+)\//.exec(c.getAttribute('href')||'');
  var ok=!q||(data?!!(m&&set[m[1]]):fold(c.textContent).indexOf(q)!==-1);c.hidden=!ok;if(ok)any++;});
 [].forEach.call(az.querySelectorAll('.seo-group-h'),function(hd){var list=hd.nextElementSibling;
  var vis=!!(list&&list.querySelector('a.entry-related-chip:not([hidden])'));hd.hidden=!vis;if(list)list.hidden=!vis;});
 [].forEach.call(letters,function(x){x.hidden=!!q;});
 if(none){none.hidden=!q||any>0;none.textContent=failed?'Search is not available right now. Please try again later.':'No signs found.';}}
function render(){var q=fold(inp.value);last=find(q);
 if(az){filterAz(q);return;}
 if(!q){close();return;}
 var top=last.slice(0,8),html=top.map(function(e,i){
  var sub=[e.es].concat(e.al.length?['Also: '+e.al.join(', ')]:[]).filter(Boolean).join(' · ');
  return '<a role="option" id="seoAc'+i+'" href="/sign/'+e.s+'/">'+h(e.n)+(sub?'<span>'+h(sub)+'</span>':'')+'</a>';}).join('');
 if(!top.length)html='<div class="seo-ac-none">'+(failed?'Search is not available right now.':data?'No signs found.':'Loading…')+'</div>';
 else if(last.length>8)html+='<a role="option" class="seo-ac-more" href="/signs/?q='+encodeURIComponent(inp.value)+'">See all '+last.length+' results</a>';
 ac.innerHTML=html;ac.classList.add('show');inp.setAttribute('aria-expanded','true');sel=-1;}
function update(){render();if(!data&&!failed&&fold(inp.value))load().then(render);}
inp.addEventListener('focus',function(){load().then(function(){if(fold(inp.value))render();});if(!az&&fold(inp.value))render();});
inp.addEventListener('input',function(){failed=false;update();});
inp.addEventListener('keydown',function(e){
 if(e.key==='Escape'){if(az){inp.value='';render();}else close();return;}
 if(az){if(e.key==='Enter'){e.preventDefault();load().then(function(){render();
   var f=last[0]?'/sign/'+last[0].s+'/':(chips.filter(function(c){return !c.hidden;})[0]||{}).href;if(fold(inp.value))go(f);});}return;}
 var it=items();
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){if(!ac.classList.contains('show'))render();it=items();if(!it.length)return;e.preventDefault();
  sel=e.key==='ArrowDown'?(sel+1)%it.length:(sel<=0?it.length-1:sel-1);mark();return;}
 if(e.key==='Enter'){e.preventDefault();if(sel>=0&&it[sel]){go(it[sel].href);return;}
  load().then(function(){render();if(last[0])go('/sign/'+last[0].s+'/');});}});
document.addEventListener('click',function(e){if(!e.target.closest('.seo-search'))close();});
window.seoSearch={load:load,find:function(v){return find(fold(v));},fold:fold};
var m=/[?&]q=([^&#]*)/.exec(location.search);
if(az&&m){try{inp.value=decodeURIComponent(m[1].replace(/\+/g,' '));}catch(x){}update();load().then(render);}
})();
</script>"""

# 404.html — GitHub Pages shows it for any address that does not exist. When a word was renamed
# before this script kept a list of old addresses (e.g. /sign/annual-percentage-rate-apr/), it finds
# the word's new page by its name + other names and goes there; otherwise it shows close matches.
NOT_FOUND_JS = r"""<script>
(function(){
var S=window.seoSearch;if(!S)return;
function slug(v){v=String(v||'');try{v=v.normalize('NFKD');}catch(e){}return v.replace(/[^\x00-\x7f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');}
var m=/^\/sign\/([^\/]+)(?:\/(\d+))?\/?/.exec(location.pathname);if(!m)return;
var here=m[1];try{here=decodeURIComponent(here);}catch(e){}
if(m[2]){location.replace('/sign/'+m[1]+'/'+location.search+location.hash);return;}
var old=slug(here),list=document.getElementById('nfList');
S.load().then(function(d){if(!d)return;var hit=null;
 d.forEach(function(e){if(hit)return;var base=e.n.replace(/\s+\([^)]*\)$/,''),keys=[e.s,slug(e.n),slug(base)];
  e.al.forEach(function(a){keys.push(slug(base+' '+a),slug(a+' '+base),slug(a));});
  if(keys.indexOf(old)!==-1)hit=e;});
 if(hit&&hit.s!==m[1]){location.replace('/sign/'+hit.s+'/'+location.search+location.hash);return;}
 var w=old.split('-'),r=[];while(w.length&&!r.length){r=S.find(w.join(' '));w.pop();}
 if(list&&r.length){list.innerHTML='<p class="entry-related-title"><i class="ti ti-search"></i> Did you mean:</p><div class="entry-related-list">'+r.slice(0,12).map(function(e){
  return '<a class="entry-related-chip" href="/sign/'+e.s+'/">'+e.n.replace(/[&<>"]/g,'')+'</a>';}).join('')+'</div>';}
});
})();
</script>"""

PAGE_JS = """<script>
(function(){
function q(s,r){return (r||document).querySelector(s);} function qa(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s));}
function facade(box,id){box.innerHTML='<a class="seo-yt" href="https://www.youtube.com/watch?v='+id+'" data-yt="'+id+'" aria-label="Play video"><img loading="lazy" src="https://i.ytimg.com/vi/'+id+'/hqdefault.jpg" alt=""><span class="seo-play"><i class="ti ti-player-play-filled"></i></span></a>';}
function show(block,type,idx){var v=JSON.parse(block.getAttribute('data-vids')||'{}');var list=v[type]||[];if(!list.length)return;idx=Math.min(idx||0,list.length-1);
 qa('.vid-tab',block).forEach(function(t){var on=t.getAttribute('data-type')===type;t.classList.toggle('active',on);t.setAttribute('aria-selected',on?'true':'false');});
 var opts=q('.vid-options',block);opts.innerHTML=list.length>1?list.map(function(o,i){return '<div class="vid-opt-btn'+(i===idx?' active':'')+'" data-i="'+i+'" role="button" tabindex="0" aria-pressed="'+(i===idx)+'">'+(o.l||('Option '+(i+1))).replace(/[<>&"]/g,'')+'</div>';}).join(''):'';
 opts.style.display=list.length>1?'':'none';block.setAttribute('data-type',type);facade(q('.video-box',block),list[idx].id);
 var ps=qa('.seo-desc',block);var mine=ps.filter(function(p){return p.getAttribute('data-tab')===type&&p.getAttribute('data-i')===String(idx);});
 if(!mine.length)mine=ps.filter(function(p){return p.getAttribute('data-tab')===type&&p.getAttribute('data-i')==='*';});
 ps.forEach(function(p){p.classList.toggle('on',mine.indexOf(p)!==-1);});}
document.addEventListener('click',function(e){
 var t=e.target.closest('.vid-tab');if(t){show(t.closest('.seo-meaning'),t.getAttribute('data-type'),0);return;}
 var o=e.target.closest('.seo-meaning .vid-opt-btn');if(o){var b=o.closest('.seo-meaning'),i=+o.getAttribute('data-i'),kb=document.activeElement===o;show(b,b.getAttribute('data-type')||'how',i);
  if(kb){var n=q('.vid-opt-btn[data-i="'+i+'"]',b);if(n)n.focus();}return;}
 var m=e.target.closest('button.meaning-btn');if(m){var k=m.getAttribute('data-k');qa('.seo-meaning').forEach(function(b){b.hidden=b.getAttribute('data-k')!==k;});qa('button.meaning-btn').forEach(function(x){x.classList.toggle('active',x===m);x.setAttribute('aria-pressed',x===m?'true':'false');});return;}
 var y=e.target.closest('a.seo-yt');if(y){e.preventDefault();var f=document.createElement('iframe');var id=y.getAttribute('data-yt');
  f.src='https://www.youtube-nocookie.com/embed/'+id+'?autoplay=1&mute=1&loop=1&playlist='+id+'&rel=0&playsinline=1';f.allow='autoplay; encrypted-media; picture-in-picture; fullscreen';f.allowFullscreen=true;f.title='ASL video';y.parentNode.replaceChildren(f);}
});
// Video tabs and options are not <button>s: Enter or Space works them like a button.
document.addEventListener('keydown',function(e){if((e.key!=='Enter'&&e.key!==' ')||e.altKey||e.ctrlKey||e.metaKey)return;
 var t=e.target;if(t.matches&&t.matches('.vid-tab,.seo-meaning .vid-opt-btn')){e.preventDefault();t.click();}});
})();
</script>"""


def read_site_look(index_html):
    """CSS from index.html + logos (images/ files, or embedded in older index.html), so these pages always look like the site."""
    if not index_html or not os.path.exists(index_html):
        return None
    s = open(index_html, encoding="utf-8").read()
    css = s[s.index("<style>") + 7: s.index("</style>")]
    def img(cls):
        # Older index.html: the picture is embedded in the page (data:image/…;base64,…).
        m = re.search(r'<img class="' + re.escape(cls) + r'"[^>]*src="data:image/(\w+);base64,([A-Za-z0-9+/=]+)"', s)
        if m:
            return (m.group(1), base64.b64decode(m.group(2)))
        # Current index.html: the picture is its own file next to it (e.g. images/signbiz-logo.png).
        m = re.search(r'<img class="' + re.escape(cls) + r'"[^>]*src="([^":]+\.(png|jpe?g|webp|gif|svg))"', s)
        if m:
            p = os.path.join(os.path.dirname(os.path.abspath(index_html)), m.group(1).lstrip("/"))
            if os.path.isfile(p):
                return (m.group(2).lower(), open(p, "rb").read())
            print(f"Warning: logo file not found: {p}")
        return None
    return {"css": css + EXTRA_CSS, "logo": img("signbiz-logo-icon"),
            "gal": img("header-gallaudet-logo"), "galfoot": img("site-footer-gallaudet-logo")}


def read_default_aliases(index_html):
    """Built-in "Also called" names (DEFAULT_ALIASES in js/app.js, or inside an older
    single-file index.html). Like wordAliases() on the site, they apply only to a sign
    that has no aliases list of its own in Firebase."""
    if not index_html:
        return {}
    base = os.path.dirname(os.path.abspath(index_html))
    for p in (os.path.join(base, "js", "app.js"), index_html):
        if not os.path.isfile(p):
            continue
        m = re.search(r"const DEFAULT_ALIASES\s*=\s*\{(.*?)\n\};", open(p, encoding="utf-8").read(), re.S)
        if m:
            out = {}
            for sid, arr in re.findall(r'"([^"]+)"\s*:\s*(\[[^\]]*\])', m.group(1)):
                try:
                    out[sid] = [str(a).strip() for a in json.loads(arr) if str(a).strip()]
                except ValueError:
                    pass
            return out
    return {}


def alias_nice(a):
    """An "Also called" name for display: abbreviations stay in capitals (AGI, not Agi)."""
    return a if re.fullmatch(r"[A-Z0-9&]{2,6}", a) else nice(a)


def is_plural_of(alias, base):
    a, b = alias.upper(), base.upper()
    return a in (b + "S", b + "ES")


def short_names(aliases, base):
    """Abbreviations worth putting in the page title, e.g. APR, CD, FSA (not already in the word)."""
    return [a for a in aliases if re.fullmatch(r"[A-Z0-9&]{2,6}", a) and not re.search(r"\b" + re.escape(a) + r"\b", base.upper())]


def write_assets(look, out):
    if not look:
        return
    d = os.path.join(out, ASSETS)
    os.makedirs(d, exist_ok=True)
    open(os.path.join(d, "signbiz.css"), "w", encoding="utf-8").write(look["css"])
    for key, name in (("logo", "signbiz-logo"), ("gal", "gallaudet-logo"), ("galfoot", "gallaudet-footer")):
        if look.get(key):
            open(os.path.join(d, f"{name}.{look[key][0]}"), "wb").write(look[key][1])


def asset_img(look, key, name, default="png"):
    ext = (look or {}).get(key, (default,))[0] if look and look.get(key) else default
    return f"/{ASSETS}/{name}.{ext}"


def header_html(look, active=""):
    items = "".join(f'<a class="nav-item{" active" if k == active else ""}" href="{esc(u)}"{" aria-current=\"page\"" if k == active else ""}>{esc(t)}</a>' for k, t, u in NAV)
    return (f'<a class="skip-link" href="#main">Skip to main content</a>'
            f'<header class="header" style="display:flex;">'
            f'<a class="header-logo" href="/"><img class="signbiz-logo-icon" alt="SignBiz logo" src="{asset_img(look, "logo", "signbiz-logo")}"/>'
            f'<div><div class="header-logo-text">SignBiz</div></div></a>'
            f'<div class="header-gallaudet-lockup" title="Gallaudet University"><img class="header-gallaudet-logo" alt="Gallaudet University logo" src="{asset_img(look, "gal", "gallaudet-logo")}"/></div>'
            f'<nav class="header-nav" aria-label="Main menu">{items}</nav>'
            f'<div class="header-right"><a class="hdr-btn" href="/?page=dictionary"><i class="ti ti-search"></i> Search signs</a></div>'
            f'</header>')


def footer_html(look):
    return (f'<footer class="site-footer"><div class="site-footer-inner">'
            f'<img class="site-footer-gallaudet-logo" alt="Gallaudet University Department of Business logo" src="{asset_img(look, "galfoot", "gallaudet-footer")}"/>'
            f'<p class="site-footer-line">Developed with support from the National Endowment for Financial Education.</p>'
            f'<p class="site-footer-line"><a href="/signs/" style="color:inherit;">Browse all signs A–Z</a></p>'
            + (f'<p class="site-footer-line seo-footer-links">' + " · ".join(f'<a href="{esc(u)}">{esc(t)}</a>' for t, u in FOOTER_LINKS) + '</p>' if FOOTER_LINKS else '')
            + f'<p class="site-footer-copyright">© {COPYRIGHT_YEAR} Gallaudet University</p>'
            f'</div></footer>')


def page(look, title, desc, path, body, jsonld, og_image=None, canonical=None, active="", extra_js="", head=""):
    url = SITE + (canonical or path)
    # Escape < > & so text from the dictionary (e.g. "</script>") can never end the script tag early.
    ld = "".join('<script type="application/ld+json">' + json.dumps(j, ensure_ascii=False).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026") + '</script>' for j in jsonld)
    # Pages without a video picture use the site's share card (images/share-card.jpg).
    og_image = og_image or SITE + "/images/share-card.jpg"
    img = f'<meta property="og:image" content="{esc(og_image)}">' if og_image else ""
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(title)}</title><meta name="description" content="{esc(desc)}"><link rel="canonical" href="{esc(url)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="SignBiz"><meta property="og:url" content="{esc(url)}">
<meta property="og:title" content="{esc(title)}"><meta property="og:description" content="{esc(desc)}">{img}
<meta name="twitter:card" content="summary_large_image">{head}
<script>document.documentElement.classList.add('seo-js');</script>
<link rel="stylesheet" href="/{ASSETS}/signbiz.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@3.19.0/dist/tabler-icons.min.css">
{ld}</head>
<body>{header_html(look, active)}<main class="seo-main" id="main" tabindex="-1">{SEARCH_HTML}{body}</main>{footer_html(look)}{PAGE_JS}{SEARCH_JS}{extra_js}</body></html>"""


# ───────────────────────── About us, Resources and lesson pages ─────────────────────────
# Their text comes from the site's own content (publicSnapshot/site and /lists), which admins
# write in the site's editor. It is HTML, so it is cleaned here: only ordinary text tags are kept,
# links must be http(s)/mailto/relative, pictures http(s)//images/…, videos only YouTube.
def safe_url(u, allow_data_img=False):
    u = str(u or "").strip()
    if re.match(r"(?i)^(https?:|mailto:|tel:)", u) or (u.startswith("/") and not u.startswith("//")) or u.startswith("#"):
        return u
    if allow_data_img and re.match(r"(?i)^data:image/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]+$", u):
        return u
    return None


def _clean_style(v):
    keep = []
    for part in str(v or "").split(";"):
        if ":" not in part:
            continue
        k, val = (x.strip().lower() for x in part.split(":", 1))
        if k in ("text-align", "float", "width", "max-width", "height", "margin", "margin-left", "margin-right",
                 "margin-top", "margin-bottom", "display") and re.fullmatch(r"[a-z0-9 .%#-]+", val):
            keep.append(f"{k}:{val}")
    return ";".join(keep)


class _Clean(HTMLParser):
    ALLOWED = {"p", "br", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "strong", "b", "em", "i", "u", "s",
               "blockquote", "a", "img", "hr", "figure", "figcaption", "span", "div", "table", "thead", "tbody",
               "tr", "th", "td", "code", "pre", "sub", "sup", "iframe"}
    DROP_ALL = {"script", "style", "noscript", "template", "object", "svg", "math", "title", "textarea", "select"}
    VOID = {"br", "img", "hr"}

    def __init__(self, fix_link):
        super().__init__(convert_charrefs=True)
        self.out, self.stack, self.skip, self.fix_link = [], [], 0, fix_link

    def handle_starttag(self, tag, attrs):
        if tag in self.DROP_ALL:
            self.skip += 1; return
        if self.skip:
            return
        tag = "h2" if tag == "h1" else tag
        if tag not in self.ALLOWED:
            return
        a = dict(attrs)
        keep = []
        if tag == "a":
            href = safe_url(self.fix_link(a.get("href") or ""))
            if href:
                keep.append(("href", href))
            if (a.get("target") or "") == "_blank" or (href or "").startswith("http"):
                keep += [("target", "_blank"), ("rel", "noopener noreferrer")]
        elif tag == "img":
            src = safe_url(a.get("src"), allow_data_img=True)
            if not src:
                return
            keep += [("src", src), ("alt", a.get("alt") or ""), ("loading", "lazy")]
            for k in ("width", "height"):
                if re.fullmatch(r"\d{1,4}", str(a.get(k) or "")):
                    keep.append((k, a[k]))
        elif tag == "iframe":
            m = re.match(r"^https://www\.(?:youtube|youtube-nocookie)\.com/embed/([A-Za-z0-9_-]{6,20})", a.get("src") or "")
            if not m:
                self.skip += 1; self.stack.append("__dropped_iframe"); return
            keep += [("src", f"https://www.youtube-nocookie.com/embed/{m.group(1)}"), ("title", a.get("title") or "Video"),
                     ("loading", "lazy"), ("allowfullscreen", None), ("allow", "encrypted-media; picture-in-picture; fullscreen")]
        elif tag in ("td", "th"):
            for k in ("colspan", "rowspan"):
                if re.fullmatch(r"\d{1,2}", str(a.get(k) or "")):
                    keep.append((k, a[k]))
        st = _clean_style(a.get("style")) if tag != "iframe" else ""
        if st:
            keep.append(("style", st))
        self.out.append("<" + tag + "".join(f' {k}' if v is None else f' {k}="{esc(v)}"' for k, v in keep) + ">")
        if tag not in self.VOID:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in self.VOID and (tag in self.ALLOWED or tag == "h1") and self.stack and self.stack[-1] == ("h2" if tag == "h1" else tag):
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if tag in self.DROP_ALL:
            self.skip = max(0, self.skip - 1); return
        if tag == "iframe" and self.stack and self.stack[-1] == "__dropped_iframe":
            self.stack.pop(); self.skip = max(0, self.skip - 1); return
        if self.skip:
            return
        tag = "h2" if tag == "h1" else tag
        if tag in self.stack:
            while self.stack:
                t = self.stack.pop()
                self.out.append(f"</{t}>")
                if t == tag:
                    break

    def handle_data(self, data):
        if not self.skip:
            self.out.append(html.escape(data, quote=False))

    def result(self):
        self.close()
        while self.stack:
            t = self.stack.pop()
            if not t.startswith("__"):
                self.out.append(f"</{t}>")
        return "".join(self.out)


def clean_html(body, fix_link=lambda u: u):
    c = _Clean(fix_link)
    c.feed(str(body or ""))
    out = c.result()
    # The page title is the <h1>; when the text starts its sections at <h3>, move them up a level
    # so screen-reader users get h1 → h2 → h3 without a gap.
    while "<h2" not in out and re.search(r"<h[3-6][ >]", out):
        out = re.sub(r"<(/?)h([3-6])([ >])", lambda m: f"<{m.group(1)}h{int(m.group(2)) - 1}{m.group(3)}", out)
    return out


def html_text(body):
    t = re.sub(r"<[^>]+>", " ", re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", str(body or "")))
    return re.sub(r"\s+", " ", html.unescape(t)).strip()


def plain_html(s):
    """Plain text as typed in the site's editors: blank line = new paragraph, "- " lines = a list."""
    out = []
    for block in re.split(r"\n\s*\n", str(s or "").strip()):
        items, para = [], []
        def flush_para():
            if para:
                out.append("<p>" + "<br>".join(esc(x) for x in para) + "</p>"); para.clear()
        def flush_items():
            if items:
                out.append("<ul>" + "".join(f"<li>{esc(x)}</li>" for x in items) + "</ul>"); items.clear()
        for line in block.split("\n"):
            if not line.strip():
                continue
            m = re.match(r"^\s*[-•*]\s+(.*)", line)
            if m:
                flush_para(); items.append(m.group(1).strip())
            else:
                flush_items(); para.append(line.strip())
        flush_para(); flush_items()
    return "".join(out)


def iso_date(s):
    s = str(s or "").strip()
    for f in ("%Y-%m-%d", "%B %d, %Y", "%b %d, %Y", "%B %d %Y", "%d %B %Y"):
        try:
            return datetime.datetime.strptime(s, f).date().isoformat()
        except ValueError:
            pass
    return None


def nice_date(s):
    d = iso_date(s)
    if not d:
        return str(s or "")
    dt = datetime.date.fromisoformat(d)
    return f"{dt.strftime('%B')} {dt.day}, {dt.year}"


def about_tab_slug(key):
    """Same as aboutTabSlug() in js/app.js."""
    return "contact" if key == "contact_sub" else re.sub(r"^custom_", "", str(key or "")).replace("_", "-")


def about_pages(site):
    order = (site.get("aboutTabOrder") or {}).get("order") or ["mission", "conditions", "privacy"]
    extra = {p.get("key"): p for p in (site.get("aboutExtraPages") or {}).get("pages") or [] if isinstance(p, dict)}
    pages, seen = [], set()
    for key in order:
        if not isinstance(key, str) or key in seen or key == "contact_sub":
            continue
        seen.add(key)
        if key in ("mission", "conditions", "privacy"):
            doc = site.get("about" + key.capitalize())
        elif key.startswith("custom_") and key in extra:
            doc = site.get("aboutCustom_" + key)
        else:
            continue
        if not isinstance(doc, dict) or not html_text(doc.get("body")):
            continue
        label = str(doc.get("label") or (extra.get(key) or {}).get("label") or key).strip()
        pages.append({"key": key, "slug": about_tab_slug(key), "label": label,
                      "title": str(doc.get("title") or label).strip(), "body": doc.get("body") or ""})
    return pages


def lesson_fields(lists):
    """Categories shown in the site's top menu (e.g. Financial Literacy Lessons) with their books and chapters."""
    out = []
    opts = [o for o in lists.get("customFieldOptions") or [] if isinstance(o, dict) and o.get("value")]
    for cf in lists.get("customFields") or []:
        if not isinstance(cf, dict) or cf.get("showInNav") is not True or cf.get("_hidden") or cf.get("researcherOnly"):
            continue
        books = sorted([b for b in cf.get("books") or [] if isinstance(b, dict) and b.get("id")], key=lambda b: float(b.get("order") or 0))
        mine = sorted([o for o in opts if o.get("fieldId") == cf.get("id")], key=lambda o: float(o.get("order") or 0))
        groups = []
        for b in books:
            groups.append((b, [o for o in mine if o.get("bookId") == b["id"]]))
        ids = {b["id"] for b in books}
        rest = [o for o in mine if o.get("bookId") not in ids]
        if rest:
            groups.append(({"id": "other", "title": "Other"}, rest))
        out.append({"cf": cf, "slug": url_slug(cf.get("name")) or cf.get("id"), "groups": [(b, os_) for b, os_ in groups if os_]})
    return out


def extra_footer_links(extra):
    links = []
    if not extra:
        return links
    ab = about_pages(extra.get("site") or {})
    if ab:
        links.append(("About SignBiz", f"/about/{ab[0]['slug']}/"))
    if ((extra.get("site") or {}).get("webinars") or {}).get("items"):
        links.append(("Webinars", "/resources/webinars/"))
    for lf in lesson_fields(extra.get("lists") or {}):
        if lf["groups"]:
            links.append((lf["cf"].get("name") or "Lessons", "/lessons/")); break
    return links


# ───────────────────────── build ─────────────────────────
def main(signs_path, out, index_html=None, senses_path=None, old_slug_ids=None, extra=None, keep_footer_links=None):
    words = json.load(open(signs_path, encoding="utf-8"))
    words = [w for w in words if not w.get("_hidden") and vids(w, "how")]   # same rule as the live site
    look = read_site_look(index_html)
    write_assets(look, out)
    global FOOTER_LINKS
    FOOTER_LINKS = extra_footer_links(extra) if extra else list(keep_footer_links or [])
    default_aliases = read_default_aliases(index_html)
    for w in words:
        if not isinstance(w.get("aliases"), list):     # same rule as wordAliases() on the site
            w["aliases"] = default_aliases.get(w["id"], [])

    senses = {}
    if senses_path and os.path.exists(senses_path):
        import csv
        for row in csv.DictReader(open(senses_path, encoding="utf-8-sig")):
            if (row.get("meaning_label") or "").strip():
                senses[row["id"].strip()] = row["meaning_label"].strip()
    for w in words:
        if str(w.get("meaningLabel") or "").strip():
            senses[w["id"]] = str(w["meaningLabel"]).strip()

    groups = collections.defaultdict(list)
    for w in words:
        groups[re.sub(r"\s+", " ", base_of(w["en"])).upper()].append(w)
    groups = {base_of(g[0]["en"]): sorted(g, key=lambda w: variant_no(w["en"])) for g in groups.values()}

    slug_of, used = {}, set()
    for base in sorted(groups):
        s = slugify(base) or groups[base][0]["id"].lower()
        while s in used:
            s += "-2"
        used.add(s); slug_of[base] = s

    cat_slug = {c: slugify(c) for c in sorted({c for w in words for c in w.get("cat") or []})}
    base_by_id = {w["id"]: base for base, g in groups.items() for w in g}
    by_topic = collections.defaultdict(set)
    for w in words:
        for t in w.get("topic") or []:
            by_topic[t].add(base_by_id[w["id"]])
    urls = ["/", "/signs/"]

    def write(path, content):
        fp = os.path.join(out, path.strip("/"), "index.html") if path.endswith("/") else os.path.join(out, path.lstrip("/"))
        os.makedirs(os.path.dirname(fp), exist_ok=True)
        open(fp, "w", encoding="utf-8").write(content)

    def pills(w):
        h = []
        for name, field in (("Category", "cat"), ("Topic", "topic")):
            for v in w.get(field) or []:
                bg, fg = color_for(name + v)
                h.append(f'<span class="pill" style="background:{bg};color:{fg}">{esc(v)}</span>')
        for hs in w.get("hand") or []:
            h.append(f'<span class="pill" style="background:var(--accent-light);color:var(--accent)">Handshape {esc(hs)}</span>')
        return "".join(h)

    def meaning_block(w, k, active, name, label):
        data = {t: [{"id": v["id"], "l": v.get("label") or ""} for v in vids(w, t)] for t in VID_META}
        data = {t: l for t, l in data.items() if l}
        tabs = "".join(f'<div class="vid-tab{" active" if t == "how" else ""}" data-type="{t}" role="tab" tabindex="0" aria-selected="{"true" if t == "how" else "false"}"><i class="ti {VID_META[t][0]}" aria-hidden="true"></i><span>{VID_META[t][1]}</span></div>'
                       for t in VID_META if t in data)
        how = data["how"]
        opts = "".join(f'<div class="vid-opt-btn{" active" if i == 0 else ""}" data-i="{i}" role="button" tabindex="0" aria-pressed="{"true" if i == 0 else "false"}">{esc(o["l"] or f"Option {i + 1}")}</div>' for i, o in enumerate(how)) if len(how) > 1 else ""
        first = how[0]["id"]
        cap = f"How to sign {name} in ASL" + (f" ({label})" if label else "")
        video = (f'<div class="video-box"><a class="seo-yt" href="https://www.youtube.com/watch?v={esc(first)}" data-yt="{esc(first)}" aria-label="Play video: {esc(cap)}">'
                 f'<img loading="lazy" src="https://i.ytimg.com/vi/{esc(first)}/hqdefault.jpg" alt="{esc(cap)}"/>'
                 f'<span class="seo-play"><i class="ti ti-player-play-filled"></i></span></a></div>')
        suffix = (" — " + esc(label)) if label else ""
        # Every text stays in the page (Google reads it), but like the dictionary only the
        # text of the open tab / option is shown: a video's own text if it has one, else the tab's text.
        descs = ""
        for lbl, kind, field in (("How to sign", "how", "desc"), ("English Definition", "concept", "descConcept"), ("Example", "example", "descExample")):
            vl = vids(w, kind)
            own = {i: (v.get("text") or "").strip() for i, v in enumerate(vl) if (v.get("text") or "").strip()}
            shared = (w.get(field) or "").strip()
            def on(i_or_star):
                if kind != "how": return False
                return (i_or_star == 0) if own.get(0) else (i_or_star == "*")
            for i, t in own.items():
                descs += f'<p class="entry-desc seo-desc{" on" if on(i) else ""}" data-tab="{kind}" data-i="{i}"><strong>{lbl}{suffix}:</strong> {esc(t)}</p>'
            if shared and shared.lower() not in {t.lower() for t in own.values()} or (shared and len(own) < len(vl)):
                descs += f'<p class="entry-desc seo-desc{" on" if on("*") else ""}" data-tab="{kind}" data-i="*"><strong>{lbl}{suffix}:</strong> {esc(shared)}</p>'
        open_btn = (f'<div class="seo-actions"><a class="entry-nav-btn seo-open" href="/?sign={esc(sign_param(w))}">'
                    f'<i class="ti ti-book-2"></i> Open in the SignBiz dictionary</a></div>')
        return (f'<div class="seo-meaning" data-k="{k}" data-type="how" data-vids="{esc(json.dumps(data))}"{"" if k == active else " hidden"}>'
                f'<div class="entry-tags">{pills(w)}</div><div class="vid-tabs" role="tablist" aria-label="Video type">{tabs}</div>'
                f'<div class="vid-options"{"" if opts else " style=\"display:none\""}>{opts}</div>{video}{descs}{open_btn}</div>')

    def crumbs(cats, extra=""):
        parts = ['<a href="/">SignBiz</a>', '<a href="/signs/">All signs</a>']
        if cats:
            parts.append(f'<a href="/topic/{cat_slug[cats[0]]}/">{esc(cats[0])}</a>')
        if extra:
            parts.append(extra)
        return '<nav class="seo-crumbs" aria-label="Breadcrumb">' + " › ".join(parts) + "</nav>"

    def breadcrumb_ld(items):
        return {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": k, "name": n, "item": SITE + u} for k, (n, u) in enumerate(items, 1)]}

    # ── word pages ──
    variant_pages = 0
    search_idx = []     # → /seo-assets/search.json, for the search box
    for base, g in groups.items():
        name = nice(base)
        path = f"/sign/{slug_of[base]}/"
        cats = sorted({c for w in g for c in w.get("cat") or []})
        es = next((w.get("es", "").strip() for w in g if w.get("es", "").strip()), "")
        aliases = sorted({a for w in g for a in (w.get("aliases") or []) if a and a.upper() != base.upper()})
        # Other names people search for (APR, CD…): in the title, description, intro and
        # structured data, so a search for the other name also finds this page.
        also_names = [alias_nice(a) for a in aliases if not is_plural_of(a, base)]
        also = f" (also called {', '.join(also_names[:3])})" if also_names else ""
        abbr = short_names(aliases, base)
        abbr_t = f" ({', '.join(abbr[:2])})" if abbr else ""
        defs = [d for w in g for d in texts(w, "concept", "descConcept")]
        multi = len(g) > 1
        labels = [senses[w["id"]] for w in g if w["id"] in senses]

        related = set()
        for w in g:
            for t in w.get("topic") or []:
                related |= by_topic[t]
        related.discard(base)
        related = sorted(related)[:12]
        related_html = (f'<div class="entry-related"><p class="entry-related-title"><i class="ti ti-arrows-exchange"></i> Related signs</p>'
                        f'<div class="entry-related-list">' + "".join(
                            f'<a class="entry-related-chip" href="/sign/{slug_of[r]}/">{esc(nice(r))}</a>' for r in related) + "</div></div>"
                        if related else "")

        def card(active):
            if multi:
                intro = (f"{name}{also} has {len(g)} different signs in American Sign Language, depending on the meaning"
                         + (f" ({'; '.join(labels)})" if labels else "") + ".")
                mbar = ('<div class="meaning-bar"><p class="meaning-bar-title"><i class="ti ti-list-numbers"></i> '
                        f'This word has {len(g)} signs, depending on the meaning:</p><div class="meaning-bar-list">'
                        + "".join(f'<button type="button" class="meaning-btn{" active" if k == active else ""}" data-k="{k}" aria-pressed="{"true" if k == active else "false"}"><span class="meaning-num">{k}.</span>'
                                  f'{esc(senses.get(w["id"]) or f"Sign {k}")}</button>' for k, w in enumerate(g, 1))
                        + "</div></div>")
            else:
                intro, mbar = f"How to sign {name}{also} in American Sign Language (ASL).", ""
            blocks = "".join(meaning_block(w, k, active, name, senses.get(w["id"])) for k, w in enumerate(g, 1))
            # The abbreviation goes in the heading ("Annual Percentage Rate (APR)"), so the
            # "Also called" line only lists the other names (and is left out if there are none).
            other_names = [a for a in aliases if a not in abbr[:2]]
            # Top-right button to the A–Z list of all signs (/signs/) — same style as the
            # Previous / Next buttons on the dictionary's word card.
            home_btn = ('<div class="entry-nav-buttons"><a class="entry-nav-btn" href="/signs/">'
                        '<i class="ti ti-list"></i> All Signs A–Z</a></div>')
            return (crumbs(cats) + '<div class="detail-card">'
                    + '<div class="entry-header-row"><div class="entry-title-block">'
                    + f'<h1 class="entry-en">{esc(name)}{esc(abbr_t)}</h1>' + (f'<p class="entry-es" lang="es">{esc(es)}</p>' if es else "")
                    + (f'<p class="entry-aliases"><span>Also called:</span> {esc(", ".join(alias_nice(a) for a in other_names))}</p>' if other_names else "")
                    + "</div>" + home_btn + "</div>"
                    + f'<p class="seo-intro">{esc(intro)} From SignBiz, the business and finance ASL dictionary of Gallaudet University.</p>'
                    + mbar + blocks + related_html + "</div>")

        title = f"{name}{abbr_t} in ASL (American Sign Language) | SignBiz"
        if multi:
            title = f"{name}{abbr_t} in ASL — {len(g)} Signs by Meaning | SignBiz"
            desc = clip(f"How to sign {name}{also} in ASL: {len(g)} different signs depending on the meaning"
                        + (f" ({'; '.join(labels)})" if labels else "") + f". Video sign language dictionary for {', '.join(cats) or 'business'}.")
        else:
            desc = clip(f"How to sign {name}{also} in ASL. " + (defs[0] + " " if defs else "")
                        + f"Video sign language dictionary for {', '.join(cats) or 'business'}.")
        jsonld = [
            {"@context": "https://schema.org", "@type": "DefinedTerm", "name": f"{name} (ASL sign)",
             "description": (defs[0] if defs and not multi else f"American Sign Language sign for {name}"
                             + (f" ({len(g)} signs, by meaning)." if multi else ".")),
             "url": SITE + path, "inLanguage": "ase",
             "inDefinedTermSet": {"@type": "DefinedTermSet", "name": "SignBiz — Business Sign Language Dictionary", "url": SITE + "/"}},
            breadcrumb_ld([("SignBiz", "/"), ("All signs", "/signs/"), (name, path)]),
        ]
        if aliases:
            jsonld[0]["alternateName"] = [alias_nice(a) for a in aliases]
        search_idx.append([name + abbr_t, slug_of[base], es, [alias_nice(a) for a in aliases]])
        og = f"https://i.ytimg.com/vi/{vids(g[0], 'how')[0]['id']}/hqdefault.jpg"
        write(path, page(look, title, desc, path, card(1), jsonld, og, active="dict"))
        urls.append(path)
        # /sign/<word>/2/ … : same page, opened on that meaning (Google is pointed to the main page)
        if multi:
            for k, w in enumerate(g[1:], 2):
                label = senses.get(w["id"])
                vt = f"{name} ({label})" if label else f"{name} — Sign {k}"
                write(f"{path}{k}/", page(look, f"{vt} in ASL | SignBiz",
                                          clip(f"How to sign {name} in ASL" + (f" when it means {label}" if label else f" (sign {k} of {len(g)})") + ". SignBiz business sign language dictionary."),
                                          f"{path}{k}/", card(k), [], f"https://i.ytimg.com/vi/{vids(w, 'how')[0]['id']}/hqdefault.jpg",
                                          canonical=path, active="dict"))
                variant_pages += 1

    # ── topic (category) pages ──
    for c, cs in cat_slug.items():
        members = sorted({base_by_id[w["id"]] for w in words if c in (w.get("cat") or [])})
        path = f"/topic/{cs}/"
        bg, fg = color_for("Category" + c)
        body = (f'<nav class="seo-crumbs" aria-label="Breadcrumb"><a href="/">SignBiz</a> › <a href="/signs/">All signs</a></nav>'
                f'<div class="detail-card"><div class="entry-header-row"><div class="entry-title-block"><h1 class="entry-en">{esc(c)}</h1>'
                f'<p class="seo-count">{len(members)} signs in American Sign Language</p></div></div>'
                f'<p class="seo-intro">Business and finance signs about {esc(c.lower())} in ASL, with video. From SignBiz, Gallaudet University.</p>'
                f'<div class="entry-tags"><span class="pill" style="background:{bg};color:{fg}">{esc(c)}</span></div>'
                f'<div class="entry-related-list">' + "".join(f'<a class="entry-related-chip" href="/sign/{slug_of[m]}/">{esc(nice(m))}</a>' for m in members)
                + "</div></div>")
        write(path, page(look, f"{c} Signs in ASL — Business Sign Language | SignBiz",
                         clip(f"{len(members)} {c.lower()} signs in American Sign Language (ASL) with video: " + ", ".join(nice(m) for m in members[:8]) + "…"),
                         path, body, [], active="topics"))
        urls.append(path)

    # ── A–Z index ──
    letters = collections.defaultdict(list)
    # Every word, plus each of its other names as its own entry ("2FA", "APR"), linking to the
    # word's page — so someone looking for the short name finds it in the list too.
    # (Hovering an other name shows the word it is for.)
    entries = [(b.upper(), nice(b), slug_of[b], "") for b in groups]
    taken = {b.upper() for b in groups}
    for b, g in groups.items():
        for a in sorted({a for w in g for a in (w.get("aliases") or []) if a}):
            if a.upper() in taken or is_plural_of(a, b):
                continue
            taken.add(a.upper())
            label = alias_nice(a)
            entries.append((a.upper(), label[:1].upper() + label[1:], slug_of[b], nice(b)))   # "Spending plan"
    for key, label, sl, tip in sorted(entries, key=lambda e: e[0]):
        k = slugify(key)[:1].upper()
        letters[k if k.isalpha() else "#"].append((label, sl, tip))
    body = ('<nav class="seo-crumbs" aria-label="Breadcrumb"><a href="/">SignBiz</a> › All signs</nav><div class="detail-card seo-az">'
            '<div class="entry-header-row"><div class="entry-title-block"><h1 class="entry-en">Business &amp; Finance Signs in ASL (A–Z)</h1>'
            f'<p class="seo-count">{len(groups)} signs</p></div></div>'
            '<div class="entry-tags">' + "".join(
                f'<a class="pill" style="background:{color_for("Category" + c)[0]};color:{color_for("Category" + c)[1]};text-decoration:none" href="/topic/{s}/">{esc(c)}</a>'
                for c, s in cat_slug.items()) + "</div>"
            + '<p class="seo-none" id="seoNone" role="status" hidden>No signs found.</p>'
            + '<div class="seo-letters">' + "".join(f'<a class="vid-opt-btn" style="text-decoration:none" href="#l-{k}">{k}</a>' for k in letters) + "</div>"
            + "".join(f'<h2 class="seo-group-h" id="l-{k}">{k}</h2><div class="entry-related-list">' + "".join(
                f'<a class="entry-related-chip" href="/sign/{sl}/"{f" title=\"{esc(tip)}\"" if tip else ""}>{esc(label)}</a>' for label, sl, tip in bs) + "</div>" for k, bs in letters.items())
            + "</div>")
    write("/signs/", page(look, "Business & Finance ASL Signs A–Z | SignBiz",
                          f"{len(groups)} business and finance signs in American Sign Language (ASL) with video — taxes, banking, investing, insurance, credit and more.",
                          "/signs/", body, [], active="dict"))

    write(f"/{ASSETS}/search.json", json.dumps(search_idx, ensure_ascii=False, separators=(",", ":")))

    # ── old addresses of renamed words ──
    # slug-ids.json remembers which word(s) every /sign/<address>/ was for. When a word gets a new
    # address (its English name changed), its old address becomes a small page that sends visitors
    # and Google straight to the new one. A word that was deleted gets no such page (→ 404.html).
    slug_ids = dict(old_slug_ids or {})
    slug_ids.update({slug_of[b]: sorted(w["id"] for w in g) for b, g in groups.items()})
    slug_ids = dict(sorted(slug_ids.items()))
    now_slug = {w["id"]: slug_of[b] for b, g in groups.items() for w in g}
    current = set(slug_of.values())
    moved = 0
    for old, ids in slug_ids.items():
        to = next((now_slug[i] for i in ids if i in now_slug), None)
        if old in current or not to or to == old or not re.fullmatch(r"[a-z0-9-]+", old):
            continue
        new = f"/sign/{to}/"
        write(f"/sign/{old}/", f'''<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><title>This sign has moved | SignBiz</title>
<link rel="canonical" href="{esc(SITE + new)}"><meta http-equiv="refresh" content="0; url={esc(new)}">
<script>location.replace({json.dumps(new)}+location.search+location.hash);</script></head>
<body><p>This sign has moved to <a href="{esc(new)}">{esc(SITE + new)}</a>.</p></body></html>
''')
        moved += 1
    write(f"/{ASSETS}/slug-ids.json", json.dumps(slug_ids, ensure_ascii=False, separators=(",", ":")))

    # ── About us, Resources (Webinars, News) and lesson pages ──
    # Built only when the site's content could be read (automatic run). Each page has the same
    # text as the site and a button that opens the same tab in SignBiz.
    extra_pages = 0
    if extra:
        site_c, lists_c = extra.get("site") or {}, extra.get("lists") or {}
        abouts = about_pages(site_c)
        about_slugs = {a["slug"] for a in abouts}
        lfs = lesson_fields(lists_c)
        lf_slugs = {lf["slug"] for lf in lfs if lf["groups"]}
        prefixes = {"about", "resources", "lessons"}

        def fix_link(u):
            """Links in the site's text that point to a SignBiz tab → the page made here for it."""
            m = re.match(r"^(?:https?://(?:www\.)?signbusiness\.org)?/\?(.*)$", html.unescape(str(u or "")).strip())
            if not m:
                return u
            q = dict(x.split("=", 1) if "=" in x else (x, "") for x in m.group(1).split("&") if x)
            pg, tab = q.get("page", ""), q.get("tab", "")
            if pg == "about-us" and tab in about_slugs and len(q) == 2:
                return f"/about/{tab}/"
            if pg in lf_slugs and len(q) == 1:
                return "/lessons/"
            if pg == "resources" and tab in ("webinars", "news") and len(q) == 2:
                return f"/resources/{tab}/"
            return u

        def open_btn(url, label="Open in SignBiz"):
            return (f'<div class="seo-actions"><a class="entry-nav-btn seo-open" href="{esc(url)}">'
                    f'<i class="ti ti-external-link" aria-hidden="true"></i> {esc(label)}</a></div>')

        def crumbs_html(items):
            return ('<nav class="seo-crumbs" aria-label="Breadcrumb">' + " › ".join(
                f'<a href="{esc(u)}">{esc(n)}</a>' if u else esc(n) for n, u in items) + "</nav>")

        # About us pages
        for a in abouts:
            path = f"/about/{a['slug']}/"
            tabs = "".join(
                f'<a class="aboutus-tab{" active" if t is a else ""}" href="/about/{t["slug"]}/"'
                + (' aria-current="page"' if t is a else "") + f'>{esc(t["label"])}</a>'
                for t in abouts)
            if isinstance(site_c.get("contact"), dict) or "contact_sub" in ((site_c.get("aboutTabOrder") or {}).get("order") or []):
                tabs += '<a class="aboutus-tab" href="/?page=about-us&amp;tab=contact">Contact</a>'
            body = (crumbs_html([("SignBiz", "/"), ("About us", ""), (a["label"], "")])
                    + f'<nav class="seo-subnav" aria-label="About us">{tabs}</nav>'
                    + f'<div class="detail-card"><div class="entry-header-row"><div class="entry-title-block"><h1 class="entry-en">{esc(a["title"])}</h1></div></div>'
                    + f'<div class="aboutus-content-view">{clean_html(a["body"], fix_link)}</div>'
                    + open_btn(f"/?page=about-us&tab={a['slug']}") + "</div>")
            write(path, page(look, f"{a['title']} | SignBiz",
                             clip(html_text(a["body"]) or f"{a['title']} — SignBiz, business sign language from Gallaudet University."),
                             path, body, [breadcrumb_ld([("SignBiz", "/"), (a["label"], path)])], active="aboutus"))
            urls.append(path); extra_pages += 1

        # Resources tabs (Webinars | News)
        web = site_c.get("webinars") if isinstance(site_c.get("webinars"), dict) else {}
        news = site_c.get("news") if isinstance(site_c.get("news"), dict) else {}
        web_items = [it for it in web.get("items") or [] if isinstance(it, dict)]
        news_items = [it for it in news.get("items") or [] if isinstance(it, dict) and safe_url(it.get("url")) and str(it.get("url")).startswith("http")]
        res_tabs = [("webinars", "Webinars", bool(web_items)), ("news", str(news.get("title") or "News"), bool(news_items))]

        def res_subnav(cur):
            return ('<nav class="seo-subnav" aria-label="Resources">' + "".join(
                f'<a class="aboutus-tab{" active" if k == cur else ""}" href="/resources/{k}/"' + (' aria-current="page"' if k == cur else "") + f'>{esc(lbl)}</a>'
                for k, lbl, ok in res_tabs if ok) + "</nav>")

        if web_items:
            path = "/resources/webinars/"
            cards, ld = [], []
            for i, it in enumerate(web_items, 1):
                title = str(it.get("title") or f"Webinar {i}").strip()
                vid = str(it.get("video") or "").strip()
                has_vid = bool(re.fullmatch(r"[A-Za-z0-9_-]{11}", vid))
                reg = safe_url(it.get("register"))
                reg = reg if reg and reg.startswith("http") else None
                date = str(it.get("date") or "").strip()
                desc = str(it.get("desc") or "").strip()
                if has_vid:
                    media = (f'<div class="res-media"><a class="res-thumb" href="https://www.youtube.com/watch?v={vid}" target="_blank" rel="noopener noreferrer" aria-label="Watch recording on YouTube: {esc(title)} (opens in a new tab)">'
                             f'<img src="https://i.ytimg.com/vi/{vid}/hqdefault.jpg" alt="" loading="lazy"/><span class="res-play" aria-hidden="true"><i class="ti ti-player-play-filled"></i></span></a>'
                             f'<span class="res-num">Webinar {i}</span></div>')
                    pill = '<span class="res-pill rec"><i class="ti ti-circle-check" aria-hidden="true"></i> Recording available</span>'
                else:
                    media = (f'<div class="res-media"><div class="res-upcoming"><span class="res-num">Webinar {i}</span><i class="ti ti-calendar-event" aria-hidden="true"></i>'
                             f'<div class="res-upcoming-big">Coming soon</div><div class="res-upcoming-small">{esc(date or "Date to be announced")}</div></div></div>')
                    pill = '<span class="res-pill soon"><i class="ti ti-clock" aria-hidden="true"></i> Upcoming</span>'
                acts = []
                if has_vid:
                    acts.append(f'<a class="res-link" href="https://www.youtube.com/watch?v={vid}" target="_blank" rel="noopener noreferrer"><i class="ti ti-brand-youtube" aria-hidden="true"></i> Watch on YouTube</a>')
                elif reg:
                    acts.append(f'<a class="res-link primary" href="{esc(reg)}" target="_blank" rel="noopener noreferrer"><i class="ti ti-video" aria-hidden="true"></i> Register on Zoom</a>')
                cards.append(f'<article class="res-card">{media}<div class="res-body">{pill}<h3 class="res-title">{esc(title)}</h3>'
                             + (f'<div class="res-meta"><i class="ti ti-calendar" aria-hidden="true"></i> {esc(date)}</div>' if date and has_vid else "")
                             + (f'<div class="res-desc">{plain_html(desc)}</div>' if desc else "")
                             + (f'<div class="res-actions">{"".join(acts)}</div>' if acts else "") + "</div></article>")
                if has_vid:
                    v = {"@context": "https://schema.org", "@type": "VideoObject", "name": title,
                         "description": clip(re.sub(r"\s+", " ", desc), 300) or title,
                         "thumbnailUrl": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                         "embedUrl": f"https://www.youtube.com/embed/{vid}", "url": f"https://www.youtube.com/watch?v={vid}"}
                    if iso_date(date):
                        v["uploadDate"] = iso_date(date)
                    ld.append(v)
            done = sum(1 for it in web_items if re.fullmatch(r"[A-Za-z0-9_-]{11}", str(it.get("video") or "")))
            h1 = str(web.get("title") or "").strip()
            h1 = h1 if h1 and h1.lower() != "resources" else "Webinars"      # "Resources" alone says little in search results
            series = str(web.get("seriesTitle") or "Webinar series").strip()
            intro = str(web.get("body") or "").strip()
            body = (crumbs_html([("SignBiz", "/"), ("Resources", ""), ("Webinars", "")]) + res_subnav("webinars")
                    + f'<div class="detail-card"><div class="entry-header-row"><div class="entry-title-block"><h1 class="entry-en">{esc(h1)}</h1></div></div>'
                    + (f'<div class="seo-intro">{plain_html(intro)}</div>' if intro else "")
                    + f'<h2 class="seo-h2">{esc(series)}</h2>'
                    + f'<p class="seo-count">{len(web_items)} webinar{"" if len(web_items) == 1 else "s"} · {done} recording{"" if done == 1 else "s"} available</p>'
                    + f'<div class="res-grid">{"".join(cards)}</div>' + open_btn("/?page=resources&tab=webinars") + "</div>")
            write(path, page(look, "Webinars — Business & Finance in ASL | SignBiz",
                             clip((intro + " " if intro else "") + "Webinars: " + "; ".join(str(it.get("title") or "") for it in web_items)),
                             path, body, [breadcrumb_ld([("SignBiz", "/"), ("Webinars", path)])] + ld,
                             og_image=(ld[0]["thumbnailUrl"] if ld else None), active="resources"))
            urls.append(path); extra_pages += 1

        if news_items:
            path = "/resources/news/"
            cards = []
            for it in news_items:
                title = str(it.get("title") or it.get("url")).strip()
                img = str(it.get("image") or "").strip()
                src = None
                m = re.match(r"(?i)^data:image/(png|jpe?g|gif|webp);base64,([A-Za-z0-9+/=\s]+)$", img)
                if m:
                    try:
                        raw = base64.b64decode(m.group(2))
                        ext = {"jpeg": "jpg"}.get(m.group(1).lower(), m.group(1).lower())
                        fn = f"{hashlib.sha256(raw).hexdigest()[:12]}.{ext}"
                        fp = os.path.join(out, "resources", "news", fn)
                        os.makedirs(os.path.dirname(fp), exist_ok=True)
                        open(fp, "wb").write(raw)
                        src = f"/resources/news/{fn}"
                    except Exception:
                        src = None
                elif img.startswith("https://"):
                    src = img
                source = str(it.get("source") or "").strip()
                dl = nice_date(it.get("date"))
                fb = f'<div class="news-img-fallback"{" style=\"display:none;\"" if src else ""}><i class="ti ti-news" aria-hidden="true"></i>{esc(source)}</div>'
                imgh = (f'<img src="{esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer"{" class=\"contain\"" if it.get("fit") == "contain" else ""}'
                        ' onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\';"/>' if src else "") + fb
                meta = "".join(x for x in (f'<span class="news-source">{esc(source)}</span>' if source else "",
                                           "<span>·</span>" if source and dl else "", f"<span>{esc(dl)}</span>" if dl else ""))
                cards.append(f'<a class="news-card" href="{esc(it["url"])}" target="_blank" rel="noopener noreferrer">'
                             f'<div class="news-img">{imgh}</div><div class="news-body"><div class="news-meta">{meta}</div>'
                             f'<h2 class="news-title">{esc(title)}</h2>'
                             + (f'<p class="news-desc">{esc(it.get("desc"))}</p>' if str(it.get("desc") or "").strip() else "")
                             + '<span class="news-read">Read more <i class="ti ti-arrow-up-right" aria-hidden="true"></i><span class="sr-only"> (opens in a new tab)</span></span></div></a>')
            h1 = str(news.get("title") or "News").strip()
            intro = str(news.get("body") or "").strip()
            body = (crumbs_html([("SignBiz", "/"), ("Resources", ""), (h1, "")]) + res_subnav("news")
                    + f'<div class="detail-card"><div class="entry-header-row"><div class="entry-title-block"><h1 class="entry-en">{esc(h1)}</h1></div></div>'
                    + (f'<div class="seo-intro">{plain_html(intro)}</div>' if intro else "")
                    + f'<div class="news-grid">{"".join(cards)}</div>' + open_btn("/?page=resources&tab=news") + "</div>")
            write(path, page(look, f"{h1} — Deaf business & finance news | SignBiz",
                             clip((intro + " " if intro else "") + "; ".join(str(it.get("title") or "") for it in news_items)),
                             path, body, [breadcrumb_ld([("SignBiz", "/"), (h1, path)])], active="resources"))
            urls.append(path); extra_pages += 1

        # Lesson pages: /lessons/ and /lessons/<book>/<chapter>/
        for lf in lfs[:1]:          # the first category shown in the menu (Financial Literacy Lessons)
            if not lf["groups"]:
                continue
            cf = lf["cf"]
            fkey = "cf_" + str(cf.get("id"))
            name = str(cf.get("name") or "Lessons").strip()
            index_sections, used_paths = [], set()
            for book, opts in lf["groups"]:
                bslug = "other" if book["id"] == "other" else (url_slug(book.get("title")) or book["id"])
                links = []
                for o in opts:
                    val = str(o["value"]).strip()
                    members = sorted({base_by_id[w["id"]] for w in words if val in (w.get(fkey) or [])}, key=lambda b: nice(b).upper())
                    lessons = []
                    for l in o.get("lessons") or []:
                        if not isinstance(l, dict) or not str(l.get("title") or "").strip():
                            continue
                        pu, su = safe_url(l.get("packetUrl")), safe_url(l.get("slidesUrl"))
                        pu = pu if pu and pu.startswith("http") else None
                        su = su if su and su.startswith("http") else None
                        if pu or su:
                            lessons.append((str(l["title"]).strip(), pu, su))
                    ppt = safe_url(o.get("pptUrl")) if not lessons else None
                    ppt = ppt if ppt and ppt.startswith("http") else None
                    if not members and not lessons and not ppt:
                        continue
                    cslug = url_slug(val) or o.get("id")
                    path = f"/lessons/{bslug}/{cslug}/"
                    while path in used_paths:
                        cslug += "-2"; path = f"/lessons/{bslug}/{cslug}/"
                    used_paths.add(path)
                    btitle = str(book.get("title") or "").strip()
                    mats = ""
                    if lessons or ppt:
                        mats = '<h2 class="seo-h2">Lesson materials</h2><ul class="seo-lessons">' + "".join(
                            f'<li><strong>{esc(t)}</strong><div class="seo-lesson-links">'
                            + (f'<a class="res-link" href="{esc(pu)}" target="_blank" rel="noopener noreferrer"><i class="ti ti-file-text" aria-hidden="true"></i> Student Activity Packet<span class="sr-only"> (opens in a new tab)</span></a>' if pu else "")
                            + (f'<a class="res-link" href="{esc(su)}" target="_blank" rel="noopener noreferrer"><i class="ti ti-presentation" aria-hidden="true"></i> Google Slides<span class="sr-only"> (opens in a new tab)</span></a>' if su else "")
                            + "</div></li>" for t, pu, su in lessons) + (
                            f'<li><a class="res-link" href="{esc(ppt)}" target="_blank" rel="noopener noreferrer"><i class="ti ti-presentation" aria-hidden="true"></i> Lesson slides<span class="sr-only"> (opens in a new tab)</span></a></li>' if ppt else "") + "</ul>"
                    signs_h = ""
                    if members:
                        signs_h = (f'<h2 class="seo-h2">Signs in this chapter</h2><p class="seo-count">{len(members)} sign{"" if len(members) == 1 else "s"} in American Sign Language</p>'
                                   '<div class="entry-related-list">' + "".join(f'<a class="entry-related-chip" href="/sign/{slug_of[m]}/">{esc(nice(m))}</a>' for m in members) + "</div>")
                    h1 = val + (f" — {btitle}" if btitle and book["id"] != "other" else "")
                    open_url = "/?page=" + lf["slug"] + "&book=" + bslug + "&chapter=" + url_slug(val)
                    body = (crumbs_html([("SignBiz", "/"), (name, "/lessons/"), (val, "")])
                            + f'<div class="detail-card"><div class="entry-header-row"><div class="entry-title-block"><h1 class="entry-en">{esc(val)}</h1>'
                            + (f'<p class="seo-count">{esc(btitle)}</p>' if btitle and book["id"] != "other" else "") + "</div></div>"
                            + f'<p class="seo-intro">{esc(name)}: ASL signs for {esc(val)}' + (f" of {esc(btitle)}" if btitle and book["id"] != "other" else "")
                            + ", with video. From SignBiz, Gallaudet University.</p>"
                            + mats + signs_h + open_btn(open_url) + "</div>")
                    desc = clip(f"{name} — {h1}: " + (f"{len(members)} ASL signs with video: " + ", ".join(nice(m) for m in members[:8]) + "…" if members else "lesson materials in ASL."))
                    author = btitle.split(",")[0].strip() if btitle and book["id"] != "other" else ""
                    write(path, page(look, f"{val} – {name}" + (f" ({author})" if author and len(author) < 30 else "") + " | SignBiz", desc, path, body,
                                     [breadcrumb_ld([("SignBiz", "/"), (name, "/lessons/"), (val, path)])], active="topics:" + str(cf.get("id"))))
                    urls.append(path); extra_pages += 1
                    links.append(f'<li><a href="{path}">{esc(val)}<span>'
                                 + ", ".join(x for x in ((f"{len(members)} sign{'' if len(members) == 1 else 's'}" if members else ""),
                                                         (f"{len(lessons)} lesson{'' if len(lessons) == 1 else 's'}" if lessons else ("slides" if ppt else ""))) if x)
                                 + "</span></a></li>")
                if links:
                    cover = safe_url(book.get("cover"))
                    cover = cover if cover and (cover.startswith("https://") or (cover.startswith("/images/") and os.path.exists(os.path.join(os.path.dirname(index_html or ""), cover.lstrip("/"))))) else None
                    index_sections.append('<section class="seo-book">' + (f'<img src="{esc(cover)}" alt="" loading="lazy"/>' if cover else "")
                                          + f'<div style="flex:1;min-width:0"><h2 class="seo-h2">{esc(book.get("title") or "Other")}</h2>'
                                          + f'<ul class="seo-chapters">{"".join(links)}</ul></div></section>')
            if index_sections:
                hero = str(cf.get("heroTitle") or name).strip()
                hero_body = str(cf.get("heroBody") or "").strip()
                body = (crumbs_html([("SignBiz", "/"), (name, "")])
                        + f'<div class="detail-card"><div class="entry-header-row"><div class="entry-title-block"><h1 class="entry-en">{esc(hero)}</h1></div></div>'
                        + (f'<div class="seo-intro">{plain_html(hero_body)}</div>' if hero_body else "")
                        + "".join(index_sections) + open_btn("/?page=" + lf["slug"]) + "</div>")
                write("/lessons/", page(look, f"{name} — ASL Signs by Chapter | SignBiz",
                                        clip((hero_body + " " if hero_body else "") + f"{name}: business and finance ASL signs grouped by textbook chapter, with lesson materials."),
                                        "/lessons/", body, [breadcrumb_ld([("SignBiz", "/"), (name, "/lessons/")])], active="topics:" + str(cf.get("id"))))
                urls.append("/lessons/"); extra_pages += 1


    # ── 404 page ──
    nf = ('<div class="detail-card"><div class="entry-header-row"><div class="entry-title-block">'
          '<h1 class="entry-en">Page not found</h1></div></div>'
          '<p class="seo-intro">This page does not exist or has moved. Search for the sign above, '
          'or see <a href="/signs/">all signs A–Z</a>.</p><div class="entry-related" id="nfList"></div></div>')
    write("/404.html", "<!-- signbiz-seo-404 -->\n" + page(look, "Page not found | SignBiz", "This page does not exist or has moved.",
                                                        "/404.html", nf, [], active="dict", extra_js=NOT_FOUND_JS,
                                                        head='<meta name="robots" content="noindex">'))

    sm = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    sm += [f"  <url><loc>{esc(SITE + u)}</loc><lastmod>{TODAY}</lastmod></url>" for u in urls]
    sm.append("</urlset>")
    write("/sitemap.xml", "\n".join(sm) + "\n")
    write("/robots.txt", f"User-agent: *\nAllow: /\n\nSitemap: {SITE}/sitemap.xml\n")
    print(f"{len(words)} public signs -> {len(groups)} word pages + {variant_pages} meaning pages, "
          f"{len(cat_slug)} topic pages, {extra_pages} about/resources/lesson pages, {moved} moved-word pages, {len(urls)} URLs in sitemap" + ("" if look else " (no index.html: look files not written)"))


# ───────────────────────── automatic update (GitHub Actions) ─────────────────────────
PROJECT = "bizproject-cfdbc"
API_KEY = "AIzaSyDnHkZxAo-Q8LKOV6dSzCojfz9ZwlTKIaA"   # the same public web key as in js/app.js
FIRESTORE = os.environ.get("SIGNBIZ_FIRESTORE_BASE",
                           f"https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents")
SEO_PARTS = ("sign", "topic", "signs", ASSETS)
REMOVABLE = ("sign", "topic", "signs")     # only these folders ever have files removed


def _get_doc(name):
    url = f"{FIRESTORE}/publicSnapshot/{name}" + ("" if FIRESTORE.startswith("file:") else f"?key={API_KEY}")
    with urllib.request.urlopen(url, timeout=60) as r:
        return json.load(r).get("fields", {})


def _val(f):
    v = f or {}
    if "integerValue" in v: return int(v["integerValue"])
    if "stringValue" in v: return v["stringValue"]
    if "doubleValue" in v: return v["doubleValue"]
    return None


def fetch_signs():
    for _ in range(3):
        meta = _get_doc("dictionary_meta")
        n, ver = _val(meta.get("chunkCount")), _val(meta.get("v"))
        if not n:
            raise SystemExit("publicSnapshot/dictionary_meta has no chunkCount — stopping, nothing changed.")
        words, same = [], True
        for i in range(n):
            ch = _get_doc(f"dictionary_{i}")
            if ver is not None and _val(ch.get("v")) != ver:
                same = False; break      # an admin saved while we were reading — read again
            words += json.loads(_val(ch.get("json")) or "[]")
        if same:
            return words
    raise SystemExit("Dictionary kept changing while reading — try again later.")


def fetch_nav():
    """The site's own top menu: fixed items in the saved order + categories marked 'show in nav'."""
    fixed = {"topics": DEFAULT_NAV[0], "dict": DEFAULT_NAV[1], "resources": DEFAULT_NAV[2], "aboutus": DEFAULT_NAV[3]}
    try:
        lists = json.loads(_val(_get_doc("lists").get("json")) or "{}")
    except Exception as e:
        print("Menu: could not read categories, using the default menu:", e); return list(DEFAULT_NAV)
    cfs = [cf for cf in lists.get("customFields") or [] if cf.get("showInNav") is True and not cf.get("_hidden")]
    order = [{"type": "fixed", "key": k} for k in ("topics", "dict", "resources", "aboutus")]
    try:
        site = _get_doc("site")
        if not _val(site.get("tooBig")):
            saved = (json.loads(_val(site.get("json")) or "{}").get("navOrder") or {}).get("items")
            if isinstance(saved, list) and saved:
                # Same as loadNavOrder() in js/app.js: old 'about' key → 'aboutus', and any
                # fixed item missing from the saved order is added ('resources' right before 'aboutus').
                order = [dict(e, key="aboutus") if (e or {}).get("type") == "fixed" and e.get("key") == "about" else e for e in saved]
                have = {e.get("key") for e in order if (e or {}).get("type") == "fixed"}
                for k in ("topics", "dict", "resources", "aboutus"):
                    if k in have:
                        continue
                    i = next((n for n, e in enumerate(order) if (e or {}).get("type") == "fixed" and e.get("key") == "aboutus"), -1) if k == "resources" else -1
                    order.insert(i, {"type": "fixed", "key": k}) if i != -1 else order.append({"type": "fixed", "key": k})
                    have.add(k)
    except Exception as e:
        print("Menu: could not read the saved menu order, using the default order:", e)
    nav, seen = [], set()
    for e in order:
        if (e or {}).get("type") == "fixed":
            k = {"about": "aboutus"}.get(e.get("key"), e.get("key"))
            if k in fixed and k not in seen:
                nav.append(fixed[k]); seen.add(k)
        else:
            cf = next((c for c in cfs if c.get("id") == (e or {}).get("fieldId")), None)
            if cf and cf["id"] not in seen:
                nav.append(("topics:" + cf["id"], cf.get("name") or "", "/?page=" + (url_slug(cf.get("name")) or cf["id"]))); seen.add(cf["id"])
    for cf in cfs:
        if cf["id"] not in seen:
            nav.append(("topics:" + cf["id"], cf.get("name") or "", "/?page=" + (url_slug(cf.get("name")) or cf["id"]))); seen.add(cf["id"])
    return nav or list(DEFAULT_NAV)


EXTRA_PARTS = ("about", "resources", "lessons")


def _json_field(doc):
    v = _val(doc.get("json"))
    if not v:
        return {}
    try:
        return json.loads(v)
    except ValueError:
        return json.loads(gzip.decompress(base64.b64decode(v)).decode("utf-8"))


def fetch_extra():
    """About us / Resources / lesson content (publicSnapshot/site and /lists). None if it can't be read:
    then the pages already on the site are left as they are."""
    try:
        site, lists = _get_doc("site"), _get_doc("lists")
        if _val(site.get("tooBig")) or _val(lists.get("tooBig")):
            print("About/Resources/lessons: content too big to read here — existing pages kept."); return None
        s, l = _json_field(site), _json_field(lists)
        if not isinstance(s, dict) or not isinstance(l, dict) or not s:
            print("About/Resources/lessons: no content — existing pages kept."); return None
        return {"site": s, "lists": l}
    except Exception as e:
        print("About/Resources/lessons: could not read the content, existing pages kept:", e); return None


def _sha(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()


def update_site(site):
    words = fetch_signs()
    print(f"Read {len(words)} signs from Firebase")
    global NAV
    NAV = fetch_nav()
    print("Menu:", " | ".join(t for _, t, _ in NAV))
    tmp = tempfile.mkdtemp()
    sj = os.path.join(tmp, "signs.json")
    json.dump(words, open(sj, "w", encoding="utf-8"))
    out = os.path.join(tmp, "out")
    hist = os.path.join(site, ASSETS, "slug-ids.json")
    try:
        old_slug_ids = json.load(open(hist, encoding="utf-8")) if os.path.exists(hist) else {}
    except Exception as e:
        print("Could not read the list of old word addresses, starting a new one:", e); old_slug_ids = {}
    extra = fetch_extra()
    keep_links, keep_urls = [], []
    if not extra:
        # Content could not be read this time: keep the footer links and sitemap entries of the
        # About/Resources/lesson pages already on the site, so nothing else changes.
        try:
            m = re.search(r'<p class="site-footer-line seo-footer-links">(.*?)</p>', open(os.path.join(site, "signs", "index.html"), encoding="utf-8").read())
            for u, t in re.findall(r'<a href="([^"]+)">([^<]*)</a>', m.group(1) if m else ""):
                if os.path.exists(os.path.join(site, u.strip("/"), "index.html")):
                    keep_links.append((html.unescape(t), html.unescape(u)))
        except OSError:
            pass
        sp0 = os.path.join(site, "sitemap.xml")
        if os.path.exists(sp0):
            keep_urls = [m.group(0) for m in re.finditer(r"  <url><loc>" + re.escape(SITE) + r"/(?:about|resources|lessons)/[^<]*</loc><lastmod>[^<]+</lastmod></url>", open(sp0, encoding="utf-8").read())]
    main(sj, out, os.path.join(site, "index.html"), old_slug_ids=old_slug_ids, extra=extra, keep_footer_links=keep_links)
    if keep_urls:
        smp = os.path.join(out, "sitemap.xml")
        sm_new = open(smp, encoding="utf-8").read().replace("</urlset>", "\n".join(keep_urls) + "\n</urlset>")
        open(smp, "w", encoding="utf-8").write(sm_new)
    parts = SEO_PARTS + (EXTRA_PARTS if extra else ())
    removable = REMOVABLE + (EXTRA_PARTS if extra else ())

    def files_under(base, parts):
        r = set()
        for part in parts:
            for root, _, fs in os.walk(os.path.join(base, part)):
                for f in fs:
                    r.add(os.path.relpath(os.path.join(root, f), base).replace(os.sep, "/"))
        return r

    new_files, old_files = files_under(out, parts), files_under(site, removable)
    old_words = sum(1 for f in old_files if f.startswith("sign/") and f.count("/") == 2)
    new_words = sum(1 for f in new_files if f.startswith("sign/") and f.count("/") == 2)
    if old_words and new_words < old_words * 0.5:
        raise SystemExit(f"Safety stop: only {new_words} word pages now vs {old_words} before. Nothing changed.")

    changed = []
    for rel in sorted(new_files):
        dst, src = os.path.join(site, rel), os.path.join(out, rel)
        if not os.path.exists(dst) or _sha(dst) != _sha(src):
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy(src, dst); changed.append(rel)
    removed = sorted(old_files - new_files)
    for rel in removed:
        os.remove(os.path.join(site, rel))
    for part in removable:
        for root, dirs, fs in os.walk(os.path.join(site, part), topdown=False):
            if not os.listdir(root): os.rmdir(root)

    old_dates = {}
    sp = os.path.join(site, "sitemap.xml")
    if os.path.exists(sp):
        old_dates = dict(re.findall(r"<loc>([^<]+)</loc><lastmod>([^<]+)</lastmod>", open(sp, encoding="utf-8").read()))
    changed_urls = {SITE + "/" + c[:-len("index.html")] for c in changed if c.endswith("index.html")}
    def fix(m):
        u = m.group(1)
        return f"<loc>{u}</loc><lastmod>{TODAY if u in changed_urls or u not in old_dates else old_dates[u]}</lastmod>"
    sm = re.sub(r"<loc>([^<]+)</loc><lastmod>[^<]+</lastmod>", fix, open(os.path.join(out, "sitemap.xml"), encoding="utf-8").read())
    if not os.path.exists(sp) or open(sp, encoding="utf-8").read() != sm:
        open(sp, "w", encoding="utf-8").write(sm); changed.append("sitemap.xml")
    # 404.html: only written if the site has none, or it is the one made by this script.
    np_ = os.path.join(site, "404.html")
    mine = not os.path.exists(np_) or "signbiz-seo-404" in open(np_, encoding="utf-8", errors="ignore").read(200)
    if not mine:
        print("404.html: the site has its own 404.html — left as it is.")
    elif not os.path.exists(np_) or _sha(np_) != _sha(os.path.join(out, "404.html")):
        shutil.copy(os.path.join(out, "404.html"), np_); changed.append("404.html")
    rp = os.path.join(site, "robots.txt")
    if not os.path.exists(rp):
        shutil.copy(os.path.join(out, "robots.txt"), rp); changed.append("robots.txt")

    print(f"{len(changed)} file(s) new/changed, {len(removed)} removed")
    for c in (changed + [f"(removed) {r}" for r in removed])[:50]:
        print("  ", c)
    flag = "true" if (changed or removed) else "false"
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as fh:
            fh.write(f"changed={flag}\n")
    return flag


if __name__ == "__main__":
    if len(sys.argv) == 2:
        update_site(sys.argv[1])
    else:
        main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "out", sys.argv[3] if len(sys.argv) > 3 else None,
             sys.argv[4] if len(sys.argv) > 4 else None)
