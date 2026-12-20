import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, deleteDoc, addDoc, query, where, orderBy, onSnapshot, writeBatch, deleteField }
  from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
// Namespace import for the optional aggregation helpers (getAggregateFromServer /
// count / average). A named import of an export that didn't exist would stop the
// whole site from loading; looking them up on the namespace just yields undefined,
// and loadFeedbackForSign() then falls back to reading the rating docs.
import * as FirestoreNS from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup, GoogleAuthProvider, signOut }
  from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { initializeAppCheck, ReCaptchaV3Provider, getToken }
  from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app-check.js';

/* ══════════════════════════════════════
   🔧 PASTE YOUR FIREBASE CONFIG HERE
══════════════════════════════════════ */

const firebaseConfig = {
  apiKey: "AIzaSyDnHkZxAo-Q8LKOV6dSzCojfz9ZwlTKIaA",
  authDomain: "bizproject-cfdbc.firebaseapp.com",
  projectId: "bizproject-cfdbc",
  storageBucket: "bizproject-cfdbc.firebasestorage.app",
  messagingSenderId: "4290375813",
  appId: "1:4290375813:web:dde4fa566355e94f7279ec",
  measurementId: "G-QLP7W7R1YH"
};

/* ══════════════════════════════════════ */

const app  = initializeApp(firebaseConfig);

/* ══════════════════════════════════════
   🔧 APP CHECK — protects Firestore from scripted/bot traffic that
   bypasses this website entirely and calls the Firestore API directly.
   Steps to activate:
   1. Firebase Console → Build → App Check → Apps → register this web app
      → choose "reCAPTCHA v3" as the provider → it gives you a site key.
   2. Paste that site key below, replacing 'PASTE_RECAPTCHA_V3_SITE_KEY_HERE'.
   3. Back in the App Check console, start in "Unenforced" / monitoring
      mode first for a few days to confirm real traffic isn't blocked,
      THEN switch Firestore to "Enforced" once you're confident.
   Until a real site key is pasted in, this safely does nothing harmful —
   it just won't provide any protection yet. ══════════════════════════ */
const RECAPTCHA_V3_SITE_KEY = '6LeYpmUtAAAAAKWjfC4USvC2-KsXEGwbmWVM47Bb';
let appCheckInstance=null;
if(RECAPTCHA_V3_SITE_KEY && RECAPTCHA_V3_SITE_KEY!=='PASTE_RECAPTCHA_V3_SITE_KEY_HERE'){
  try{
    appCheckInstance=initializeAppCheck(app, { provider: new ReCaptchaV3Provider(RECAPTCHA_V3_SITE_KEY), isTokenAutoRefreshEnabled: true });
  }catch(e){ console.error('App Check init failed:', e); }
}
// Firestore attaches the App Check token to every request automatically
// once initializeAppCheck() has run — but the very first token still
// takes a moment to fetch from reCAPTCHA. Anything that reaches Firestore
// before that finishes goes out unverified, which is what was showing up
// as "unverified requests" in the App Check console. This lets init()
// wait for that first token (capped at 3s so a reCAPTCHA hiccup can't
// hang the whole site) before kicking off the initial Firestore reads.
async function waitForAppCheckReady(){
  if(!appCheckInstance) return;
  try{
    await Promise.race([
      getToken(appCheckInstance),
      new Promise(resolve=>setTimeout(resolve,3000))
    ]);
  }catch(e){ console.error('App Check token fetch failed, proceeding anyway:',e); }
}

const db   = getFirestore(app);
const auth = getAuth(app);
const gp   = new GoogleAuthProvider();


/* ══════════════════════════════════════
   ADMIN TOOLS — loaded only for admins
   Everything only Main Admin / Staff use (the Manage page, sign editor,
   review queue, glossaries for auto-fill, page editors…) lives in
   js/admin.js. Visitors never download it; it is loaded right after an
   admin signs in (see onAuthStateChanged below), before any admin screen
   is drawn. ADMIN holds the few admin functions this file calls; every
   such call is written ADMIN?.name(...) so it is a harmless no-op for
   visitors. js/admin.js reads/changes this file's shared state through
   the object passed to install() below.
══════════════════════════════════════ */
let ADMIN=null, adminLoading=null;
function loadAdminTools(){
  if(ADMIN) return Promise.resolve(ADMIN);
  if(!adminLoading){
    adminLoading=import('./admin.js')
      .then(m=>{ ADMIN=m.install(adminContext()); return ADMIN; })
      .catch(err=>{ adminLoading=null; throw err; });
  }
  return adminLoading;
}
// The shared state and helpers js/admin.js uses. Variables that change
// (WORDS, isAdmin, …) are getters/setters so admin.js always sees — and
// updates — the live value.
function adminContext(){ return {
  get ABOUT_EXTRA_DEFS(){ return ABOUT_EXTRA_DEFS; }, set ABOUT_EXTRA_DEFS(v){ ABOUT_EXTRA_DEFS=v; },
  get ABOUT_SUB_CONTENT(){ return ABOUT_SUB_CONTENT; }, set ABOUT_SUB_CONTENT(v){ ABOUT_SUB_CONTENT=v; },
  get ABOUT_TAB_ORDER(){ return ABOUT_TAB_ORDER; }, set ABOUT_TAB_ORDER(v){ ABOUT_TAB_ORDER=v; },
  BUS250_FIELD_NAME,
  get CATEGORIES(){ return CATEGORIES; }, set CATEGORIES(v){ CATEGORIES=v; },
  CAT_C,
  get CONTACTS(){ return CONTACTS; }, set CONTACTS(v){ CONTACTS=v; },
  get CUSTOM_FIELDS(){ return CUSTOM_FIELDS; }, set CUSTOM_FIELDS(v){ CUSTOM_FIELDS=v; },
  get CUSTOM_OPTIONS(){ return CUSTOM_OPTIONS; }, set CUSTOM_OPTIONS(v){ CUSTOM_OPTIONS=v; },
  get DIFFICULTIES(){ return DIFFICULTIES; }, set DIFFICULTIES(v){ DIFFICULTIES=v; },
  get FEEDBACKS(){ return FEEDBACKS; }, set FEEDBACKS(v){ FEEDBACKS=v; },
  get HANDSHAPES(){ return HANDSHAPES; }, set HANDSHAPES(v){ HANDSHAPES=v; },
  HS_IMG_MAX_SIDE,
  get NEWS_CONTENT(){ return NEWS_CONTENT; }, set NEWS_CONTENT(v){ NEWS_CONTENT=v; },
  NEWS_DEFAULT,
  NEWS_IMG_MAX_CHARS,
  get RES_CONTENT(){ return RES_CONTENT; }, set RES_CONTENT(v){ RES_CONTENT=v; },
  RES_DEFAULT,
  get SIGN_DATA(){ return SIGN_DATA; }, set SIGN_DATA(v){ SIGN_DATA=v; },
  get SITE_CACHE(){ return SITE_CACHE; }, set SITE_CACHE(v){ SITE_CACHE=v; },
  get SPECIAL_TAGS(){ return SPECIAL_TAGS; }, set SPECIAL_TAGS(v){ SPECIAL_TAGS=v; },
  get TOPICS(){ return TOPICS; }, set TOPICS(v){ TOPICS=v; },
  VID_META,
  get WORDS(){ return WORDS; }, set WORDS(v){ WORDS=v; },
  YT_ID_RE,
  get aboutCurrentSub(){ return aboutCurrentSub; }, set aboutCurrentSub(v){ aboutCurrentSub=v; },
  get activeAZ(){ return activeAZ; }, set activeAZ(v){ activeAZ=v; },
  get activeWord(){ return activeWord; }, set activeWord(v){ activeWord=v; },
  addDoc,
  get adminName(){ return adminName; }, set adminName(v){ adminName=v; },
  get adminReadState(){ return adminReadState; }, set adminReadState(v){ adminReadState=v; },
  get adminTablePage(){ return adminTablePage; }, set adminTablePage(v){ adminTablePage=v; },
  allAboutDefs,
  allCategoryDefs,
  booksOf,
  isSiteImage,
  siteFileFor,
  siteImageExists,
  buildChips,
  buildFilterPanel,
  buildFilterTags,
  buildHsGrid,
  builtinFieldByCol,
  builtinFieldByKey,
  bus250BookField,
  cleanNewsImage,
  cleanNewsItem,
  cleanResItem,
  collection,
  colorFor,
  get currentUser(){ return currentUser; }, set currentUser(v){ currentUser=v; },
  get dataLoadedPromise(){ return dataLoadedPromise; }, set dataLoadedPromise(v){ dataLoadedPromise=v; },
  dataUrlBytes,
  db,
  deleteDoc,
  deleteField,
  get deletingId(){ return deletingId; }, set deletingId(v){ deletingId=v; },
  doc,
  get editFormSpecial(){ return editFormSpecial; }, set editFormSpecial(v){ editFormSpecial=v; },
  get editFormValues(){ return editFormValues; }, set editFormValues(v){ editFormValues=v; },
  get editingId(){ return editingId; }, set editingId(v){ editingId=v; },
  esc,
  extractYtId,
  get feedbackBySign(){ return feedbackBySign; }, set feedbackBySign(v){ feedbackBySign=v; },
  fileToB64,
  findWordById,
  getDoc,
  getDocs,
  get isAdmin(){ return isAdmin; }, set isAdmin(v){ isAdmin=v; },
  isDraftEntry,
  get isMainAdmin(){ return isMainAdmin; }, set isMainAdmin(v){ isMainAdmin=v; },
  get isResearcher(){ return isResearcher; }, set isResearcher(v){ isResearcher=v; },
  jsStr,
  loadAboutSubContent,
  loadAll,
  loadCollection,
  loadFeedback,
  meaningBase,
  meaningGroup,
  meaningKey,
  meaningNum,
  onSnapshot,
  orderBy,
  parseAliasInput,
  query,
  regeneratePublicSnapshot,
  regenerateSiteSnapshot,
  relIds,
  relatedPairStatus,
  relatedPairsByStatus,
  renderAboutTabBar,
  renderDetail,
  rerenderActiveLandingSurface,
  safeDocId,
  safeHttpUrl,
  safeYtId,
  richView,
  rteHasBlankLines,
  sanitizeRichHtml,
  saveAboutExtraPagesRegistry,
  saveAboutTabOrder,
  saveBooks,
  setDoc,
  showSaving,
  shrinkImageSrc,
  siteContentChanged,
  get snapshotWarnPaused(){ return snapshotWarnPaused; }, set snapshotWarnPaused(v){ snapshotWarnPaused=v; },
  sortHandshapes,
  squash,
  tabText,
  termKey,
  uploadHandshapeImage,
  vidArr,
  where,
  wordAliases,
  writeBatch,
}; }

/* ══════════════════════════════════════
   DATA MODEL (all per-document, no shared arrays in Firestore)
   Each value below is loaded as an array of {id, value} docs from its
   own collection. Adding/renaming/deleting one item only ever touches
   ONE Firestore document — never overwrites siblings.
══════════════════════════════════════ */
let WORDS         = [];   // signs/{id}
let CATEGORIES    = [];   // categories/{id} → {value}
let TOPICS        = [];   // topics/{id} → {value}      (built-in "Topics/Subjects" category)
let DIFFICULTIES  = [];   // difficulties/{id} → {value}
let SPECIAL_TAGS  = [];   // tags/{id} → {value}
let HANDSHAPES    = [];   // handshapes/{id} → {value, image?}
let CUSTOM_FIELDS = [];   // customFields/{id} → {name, type}
let CUSTOM_OPTIONS= [];   // customFieldOptions/{id} → {fieldId, value}
let FEEDBACKS     = [];   // feedback/{id}
let SIGN_DATA     = {};   // signData/{WORD} → {tokens:[...]}  (ELAN annotation lookup, keyed by uppercase word)
let dataLoadedPromise = null; // resolves once loadAll() has populated the arrays above

let activeAZ=null, activeSpecial=[], activeWord=null, activeVideoType='how';
// Which option (0-based) is showing within the active video tab, per type —
// e.g. {how:1} means the 2nd "How to Sign" video is currently playing.
let activeVideoIndices={how:0, concept:0, example:0};
let editingId=null, deletingId=null, editFormSpecial=[], editFormValues={};
let currentLang='en', currentUser=null;
let fbRating=0, fbType='';
let feedbackBySign={}; // signId → array of COMMENT docs (cached after first load per sign)
let ratingStatsBySign={}; // signId → {count, avg} — from one aggregation query, not one read per rating
let isAdmin=false; // determined by checking admins/{email} collection after login
let isMainAdmin=false; // true only if admins/{email}.role === 'main'
let isResearcher=false; // true if admins/{email}.role === 'researcher' (read-only, no admin panel)
let adminName=''; // display name from admins/{email}.name, falls back to email
// Per-admin "read state" for the Feedback/Contacts unread badges — lives on
// the admin's own admins/{email} doc (see firestore.rules: onlySelfReadStateFields).
// "Read" = either arrived before lastSeen*Ts (tab was opened after it came in)
// OR its id is in the personal ignore list — either one silences it for THIS
// admin only; it never affects what other admins see.
let adminReadState={lastSeenFeedbackTs:0, lastSeenContactsTs:0, ignoredFeedbackIds:[], ignoredContactIds:[]};

// A sign is a "draft" (work-in-progress, not ready for the public dictionary)
// until it has a How-to-Sign video. That's the only bar for the entry to
// exist in the public dictionary at all — Concept/Example don't gate the
// whole entry, they each independently gate their own tab inside the entry
// (see renderDetail's `tabs` build, which only lists a Concept/Example tab
// once that specific video is filled in). There's no separate "published"
// flag — as soon as staff paste in the How-to-Sign link and save, this
// naturally evaluates to false and the entry shows up on its own.
function isDraftEntry(w){
  return !(w && vidArr(w,'how').length);
}
// What the PUBLIC should see. Admins/staff/researchers see every sign
// (including drafts, so they can find and finish them) — everyone else only
// sees finished entries. Use this instead of WORDS anywhere the public
// dictionary (search, filters, listings, counts) reads from it; admin-only
// screens (the admin table, edit forms) should keep using WORDS directly.
function visibleWords(){
  return isAdmin ? WORDS : WORDS.filter(w=>!isDraftEntry(w));
}

/* ══════════════════════════════════════
   ALIASES ("also called") & RELATED SIGNS
   ══════════════════════════════════════
   ALIASES — other English names for the SAME sign (same video). They are
   searchable and shown under the title as "Also called: …", but never
   create a second entry.
     • w.aliases (array) on the sign doc is the source of truth once it exists
       (an empty array means "no aliases" on purpose).
     • Until a sign has been saved with an aliases field, DEFAULT_ALIASES
       below supplies the starting list automatically — no Firestore write
       needed. Editing the sign in the admin form saves whatever is in the
       "Also called" box, which then overrides the default.

   RELATED SIGNS — two DIFFERENT signs whose meanings are connected. Stored on
   the sign docs themselves so they travel through the public snapshot with
   no new collection or rule:
     • related          — approved links (shown to everyone)
     • relatedPending   — links an admin proposed, waiting for approval
     • relatedRejected  — links an admin turned down (stay hidden)
   RELATED_SUGGESTIONS are built-in candidate pairs; they show up in the
   admin "Related Signs" tab as pending until someone approves or rejects
   them. Nothing appears on the public site until it's approved. */
const DEFAULT_ALIASES={
  "sign_1785809614922":["high-yield bond"], // JUNK BOND
  "sign_1785542671630":["net worth statement","statement of financial position"], // BALANCE SHEET
  "sign_1792601025122":["spending plan"], // BUDGET
  "sign_1792432538513":["portfolio income"], // INVESTMENT INCOME
  "sign_1792601068294":["personal income and expense statement"], // CASH FLOW STATEMENT
  "sign_1792601707858":["disposable income"], // TAKE-HOME PAY
  "sign_1785022548231":["CD"], // CERTIFICATE OF DEPOSIT
  "sign_1785102154766":["AI"], // ARTIFICIAL INTELLIGENCE
  "sign_1785105028471":["FSA"], // FLEXIBLE SPENDING ACCOUNT
  "sign_1785369308926":["IP"], // INTELLECTUAL PROPERTY
  "sign_1785017456605":["POA"], // POWER OF ATTORNEY
  "sign_1794847739179":["P2P lending"], // PEER-TO-PEER LENDING
  "sign_1785808223907":["USD"], // US DOLLAR
  "sign_1785369840553":["workers' comp"], // WORKERS COMPENSATION
};
const RELATED_SUGGESTIONS=[
  ["sign_1792601707858","sign_1792519895454"], // TAKE-HOME PAY ↔ NET PAY
  ["sign_1785540819864","sign_1793730375217"], // COPAY ↔ COPAYMENT
  ["sign_1785454939422","sign_1785455209977"], // SHAREHOLDER ↔ STOCKHOLDER
  ["sign_1793644571708","sign_1793644281340"], // INSURER ↔ INSURANCE COMPANY
  ["sign_1793808916139","sign_1785808418935"], // TERM INSURANCE ↔ TERM POLICY
  ["sign_1784931527723","sign_1785541262725"], // MIDDLEMAN ↔ INTERMEDIARY
  ["sign_1785455980450","sign_1792689867242"], // EXPENSE ↔ EXPENSES
  ["sign_1784931226089","sign_1792771229008"], // INCOME TAX ↔ INCOME TAXES
  ["sign_1785455446148","sign_1794414120837"], // REFINANCING ↔ LOAN REFINANCING
  ["sign_1785542176921","sign_1792527034856"], // DEDUCTION ↔ TAX DEDUCTION
  ["sign_1785887112958","sign_1793201318104"], // PHISHING ↔ PHISHING SCAM
  ["sign_1793646212388","sign_1793644497198"], // POLICYHOLDER ↔ INSURED
  ["sign_1792519552555","sign_1785628745578"], // UNEARNED INCOME ↔ PASSIVE INCOME
  ["sign_1785809614922","sign_1785714773585"], // JUNK BOND ↔ JUNK DEBT
];
function wordAliases(w){
  if(!w) return [];
  const src=Array.isArray(w.aliases) ? w.aliases : (DEFAULT_ALIASES[w.id]||[]);
  return src.map(a=>String(a??'').trim()).filter(Boolean);
}
// First alias containing the (already folded) query, or '' if none.
// Search ignores apostrophes, so "cashier's", "cashier’s" and "cashiers" all find CASHIER’S CHECK.
function noApos(s){ return String(s??'').replace(/['’‘`´ʼ]/g,''); }
function searchHas(text,ql){ return noApos(foldText(text)).includes(noApos(ql)); }
function aliasMatch(w,ql){ return ql ? (wordAliases(w).find(a=>searchHas(a,ql))||'') : ''; }
function wordMatchesQuery(w,ql){
  return searchHas(w.en,ql) || searchHas(w.es,ql) || !!aliasMatch(w,ql);
}

/* ══ MEANING GROUPS ══
   Words that have more than one sign for different meanings are stored as
   separate signs named "ACCIDENT", "ACCIDENT 2", "ACCIDENT 3" … (each keeps its
   own videos, categories, chapters, feedback). In the Dictionary and Topics they
   are SHOWN as one word with a row of meaning buttons (labels come from each
   sign's meaningLabel field). Nothing is merged in Firestore.
   Financial Literacy Lessons (chapter cards) is deliberately left as before:
   there each numbered sign is still listed on its own, exactly as assigned. */
// Variant numbers are 2–9 ("ACCIDENT 2"); a name like "RULE OF 72" is never split.
function meaningBase(en){ return String(en??'').trim().replace(/\s+[2-9]$/,''); }
function meaningNum(en){ const m=/\s+([2-9])$/.exec(String(en??'').trim()); return m?Number(m[1]):1; }
// meaningKey runs for every word on each list redraw; folding the text is slow, so remember
// it per word (recomputed whenever the word's name changes).
const MEANING_KEY_CACHE=new WeakMap();
function meaningKey(w){
  if(!w || typeof w!=='object') return termKey(meaningBase(w&&w.en));
  const en=w.en, c=MEANING_KEY_CACHE.get(w);
  if(c && c.en===en) return c.key;
  const key=termKey(meaningBase(en)); MEANING_KEY_CACHE.set(w,{en,key}); return key;
}
function meaningGroup(w){
  if(!w) return [];
  const k=meaningKey(w);
  return visibleWords().filter(x=>meaningKey(x)===k).sort((a,b)=>meaningNum(a.en)-meaningNum(b.en));
}
function isLessonsContext(){
  const ref=(typeof DICT_CONTEXT!=='undefined')&&DICT_CONTEXT&&DICT_CONTEXT.optionRef;
  if(!ref) return false;
  const cf=bus250BookField();
  return !!cf && ref.fieldId===cf.id;
}
function groupingMeanings(){ return !isLessonsContext(); }
// Collapse a list so each multi-meaning word appears once (first one in list order wins).
function collapseMeanings(list){
  const seen=new Set();
  return list.filter(w=>{ const k=meaningKey(w); if(seen.has(k)) return false; seen.add(k); return true; });
}
function meaningLabel(w,i){
  const l=String((w&&w.meaningLabel)||'').trim();
  return l || ((currentLang==='es'?'Seña ':'Sign ')+i);
}
// Name to show for a word in grouped views: "ACCIDENT" instead of "ACCIDENT 2",
// but only when it really has siblings (so "RULE OF 72" stays as it is).
function groupedName(w){ return meaningGroup(w).length>1 ? meaningBase(w.en) : w.en; }
function groupedEs(w){
  if(w.es) return w.es;
  const g=meaningGroup(w); return g.length>1 ? ((g.find(x=>x.es)||{}).es||'') : '';
}
function parseAliasInput(s){
  const seen=new Set();
  return String(s||'').split(/[,;\n]/).map(x=>x.trim()).filter(x=>{
    const k=x.toLowerCase(); if(!x||seen.has(k)) return false; seen.add(k); return true;
  });
}
// Text for a tab as visitors would first see it: the first video's own text,
// else the tab-level text (older entries / tabs with no video yet).
function tabText(w,type){
  const own=(vidArr(w,type).find(o=>o.text&&o.text.trim())||{}).text;
  return own || ({how:w.desc, concept:w.descConcept, example:w.descExample}[type]) || '';
}
function relIds(w,field){ return Array.isArray(w&&w[field]) ? w[field].map(String) : []; }
function findWordById(id){ return WORDS.find(x=>String(x.id)===String(id)); }
// Approved related signs for the public detail page (drafts hidden from guests).
function approvedRelatedWords(w){
  const vis=visibleWords();
  const ids=[...new Set(relIds(w,'related'))];
  return ids.map(id=>vis.find(x=>String(x.id)===id)).filter(Boolean)
    .sort((a,b)=>String(a.en).localeCompare(String(b.en),undefined,{sensitivity:'base'}));
}
function relatedPairStatus(a,b){
  const wa=findWordById(a), wb=findWordById(b);
  if(!wa||!wb) return 'missing';
  a=String(a); b=String(b);
  if(relIds(wa,'related').includes(b)||relIds(wb,'related').includes(a)) return 'approved';
  if(relIds(wa,'relatedRejected').includes(b)||relIds(wb,'relatedRejected').includes(a)) return 'rejected';
  return 'pending';
}
function relatedPairsByStatus(status){
  const seen=new Set(), out=[];
  const add=(a,b,src)=>{
    a=String(a); b=String(b); if(a===b) return;
    const k=[a,b].sort().join('|'); if(seen.has(k)) return; seen.add(k);
    if(relatedPairStatus(a,b)===status) out.push({a,b,src});
  };
  RELATED_SUGGESTIONS.forEach(([a,b])=>add(a,b,'suggested'));
  WORDS.forEach(w=>{
    relIds(w,'relatedPending').forEach(b=>add(w.id,b,'proposed'));
    relIds(w,'related').forEach(b=>add(w.id,b,'approved'));
    relIds(w,'relatedRejected').forEach(b=>add(w.id,b,'rejected'));
  });
  return out;
}

// Escapes any string before it goes into an innerHTML template literal. Every value that
// ultimately comes from Firestore (sign names, category/tag values, feedback text, nicknames,
// custom field names, etc.) is technically user-supplied — without this, anyone able to write
// one of those fields (including any guest submitting feedback) could inject HTML/JS that runs
// in another visitor's or admin's browser (stored XSS).
function esc(str){
  return String(str ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
// YouTube IDs are free-text admin input that ends up inside both an iframe `src` and an
// inline onclick attribute — a context where HTML-escaping quotes isn't enough (the browser
// decodes entities before running inline JS, so a smuggled quote could still break out).
// Stripping to the actual valid YouTube ID charset closes that off entirely.
function safeYtId(id){ return String(id||'').replace(/[^A-Za-z0-9_-]/g,''); }
// Admins naturally paste a full YouTube link (youtu.be/…, watch?v=…, /embed/…, /shorts/…)
// into the "Video ID" box. safeYtId() alone would just strip the punctuation and silently
// turn "https://youtu.be/dQw4w9WgXcQ" into the garbage ID "httpsyoutubedQw4w9WgXcQ".
// This pulls the real 11-character ID out of any of those forms first.
const YT_ID_RE=/^[A-Za-z0-9_-]{11}$/;
function extractYtId(input){
  const s=String(input||'').trim();
  if(!s) return '';
  if(YT_ID_RE.test(s)) return s;
  try{
    const u=new URL(/^https?:\/\//i.test(s) ? s : 'https://'+s);
    const host=u.hostname.replace(/^(www|m)\./,'');
    let id='';
    if(host==='youtu.be') id=u.pathname.split('/')[1]||'';
    else if(host==='youtube.com' || host==='youtube-nocookie.com'){
      id=u.searchParams.get('v')||'';
      if(!id){ const m=u.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/); if(m) id=m[1]; }
    }
    id=safeYtId(id);
    if(YT_ID_RE.test(id)) return id;
  }catch(e){ /* not a URL — fall through */ }
  return safeYtId(s);
}
// Same rationale as safeYtId: Firestore doc IDs we generate ourselves only ever
// contain [A-Za-z0-9_-]. Some doc IDs we render (feedback/feedbackComments'
// own id, and their attacker-settable `signId` field — those collections
// allow unauthenticated create()) get interpolated into inline onclick="..."
// handlers elsewhere in this file. esc() alone is NOT enough there: the
// browser HTML-decodes the attribute before compiling it as JS, so an
// HTML-escaped quote (&#39;) still becomes a raw quote by the time the JS
// string literal is parsed, and a crafted signId can break out and run
// arbitrary JS in an admin's session. Stripping to the legit charset closes
// this off entirely instead of just re-encoding it.
function safeDocId(id){ return String(id||'').replace(/[^A-Za-z0-9_-]/g,''); }
// Safe way to pass a data value into an inline on*="..." JS call. The value is
// percent-encoded (quotes included) and decoded at runtime, so it can never
// break out of the JS string — unlike esc(), which the browser undoes before
// the attribute is parsed as JS. Usage: onclick="fn(${jsStr(value)})"
// ── Pictures kept as files on the website (images/…) instead of inside the database ──
// A picture stored in the database is downloaded by EVERY visitor when the site opens, even
// if they never look at that page. A file in images/ is only downloaded when it is shown,
// and the browser keeps it. Only plain /images/ addresses are accepted.
function isSiteImage(src){ return /^\/images\/[A-Za-z0-9._-]+\.(jpe?g|png|webp|gif|svg)$/i.test(String(src||'')); }
// Pictures that used to be stored in the database and were saved as files in images/
// (fingerprint of the stored picture → file). The admin tools offer the file automatically.
const SITE_IMAGE_FILES={
  'a0c7f0a0df6bf46de7bdfd80b50ca41621d42e21f50a97178eed75046c52ce5e':'/images/our-team.jpg',
  '987ca2fcfe04a24b2442cefa6409c0e4e7ed7e17999ade871d58f9816eccfe94':'/images/nefe-logo.png',
  '76fbc8dbc59795b1ecbe9f04ff81a0ceccdba24769b0b2ea2c1b3df89aacae90':'/images/book-cover-billingsley.jpg',
  'd6615d57b4ba3493232842d40b6f1c7af0356d8534594dd68f5078a64bd732cb':'/images/book-cover-kapoor.jpg'
};
async function siteFileFor(src){
  if(typeof src!=='string' || !src.startsWith('data:') || !(window.crypto&&crypto.subtle)) return '';
  try{
    const h=new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(src)));
    return SITE_IMAGE_FILES[Array.from(h,b=>b.toString(16).padStart(2,'0')).join('')]||'';
  }catch(e){ return ''; }
}
// True if the picture file really is on the website (checked before it is saved anywhere).
function siteImageExists(src){
  return new Promise(res=>{ if(!isSiteImage(src)) return res(false); const i=new Image(); i.onload=()=>res(i.naturalWidth>0); i.onerror=()=>res(false); i.src=src; });
}
function jsStr(v){ return "decodeURIComponent('"+encodeURIComponent(String(v??'')).replace(/'/g,'%27')+"')"; }

// The About Us pages (Mission/Conditions/Privacy/custom pages) use a
// contenteditable rich-text editor and are saved/rendered as raw HTML
// (siteContent/{fsKey}.body), unlike every other Firestore-sourced string
// in this file which goes through esc() as plain text. That's necessary
// for a WYSIWYG editor, but it means anyone who can write to `siteContent`
// (any isAdmin — main or staff) can otherwise inject arbitrary HTML/JS
// that then runs in the browser of every visitor, including other admins,
// the moment they open that page. Editors are trusted, but this is exactly
// the kind of field a phished/compromised staff account (or a stray
// browser-preserved paste from an untrusted source) turns into a stored
// XSS against the whole site — so we sanitize to an allow-list regardless
// of who's writing it. Run on BOTH save (so bad HTML never reaches
// Firestore) and render (defense in depth, in case older unsanitized
// content is already stored).
const RTE_VIDEO_SRC_RE=/^https:\/\/www\.youtube(-nocookie)?\.com\/embed\/[A-Za-z0-9_-]{11}(\?[A-Za-z0-9_=&;-]*)?$/;
function sanitizeRichHtml(html){
  if(typeof DOMPurify === 'undefined'){
    // Fail closed: if the sanitizer library didn't load for some reason,
    // don't fall back to trusting raw HTML — strip all tags instead.
    console.error('DOMPurify unavailable — stripping all HTML as a fallback.');
    return esc(String(html||''));
  }
  if(!sanitizeRichHtml.hooked){
    // Videos: an <iframe> is only kept when it is a YouTube embed (from the editor's
    // "Insert video" button). Any other iframe is removed.
    DOMPurify.addHook('uponSanitizeElement',(node,data)=>{
      if(data.tagName!=='iframe') return;
      const src=node.getAttribute && node.getAttribute('src')||'';
      if(!RTE_VIDEO_SRC_RE.test(src)) node.parentNode && node.parentNode.removeChild(node);
    });
    sanitizeRichHtml.hooked=true;
  }
  return DOMPurify.sanitize(String(html||''), {
    ALLOWED_TAGS: ['b','strong','i','em','u','s','sub','sup','a','p','br','hr','div','span',
      'h1','h2','h3','h4','ul','ol','li','blockquote','img','iframe','table','thead','tbody','tr','th','td'],
    ALLOWED_ATTR: ['href','src','alt','title','style','target','rel','allow','allowfullscreen','loading','referrerpolicy'],
    ALLOW_DATA_ATTR: false
  });
}

// About pages as visitors see them. A page without typed empty lines (made with the
// editor's "Clean up", or written in it from now on) gets even spacing between
// paragraphs ("rte-flow"); older pages that use empty lines for spacing look as before.
function rteHasBlankLines(root){
  return [...root.querySelectorAll('p,div')].some(n=>!n.textContent.replace(/\u00a0/g,' ').trim() && !n.querySelector('img,iframe,hr,table'));
}
function richView(html){
  const box=document.createElement('div'); box.innerHTML=sanitizeRichHtml(html);
  return rteHasBlankLines(box) ? box.innerHTML : '<div class="rte-flow">'+box.innerHTML+'</div>';
}

// Built-in field metadata, keyed both by Firestore collection name and by the short key used
// in the sign editor / filters. Written as functions (not cached objects) so they always read
// the CURRENT value of CATEGORIES/TOPICS/etc. — those arrays are reassigned wholesale on every
// load, so a frozen-at-parse-time object here would silently hold onto stale, empty arrays.
function builtinFieldByCol(colName){
  return {
    categories:  {arr:CATEGORIES,   field:'cat',    key:'cat'},
    topics:      {arr:TOPICS,       field:'topic',  key:'topic'},
    difficulties:{arr:DIFFICULTIES, field:'diff',   key:'diff'},
    tags:        {arr:SPECIAL_TAGS, field:'special',key:'tag'},
  }[colName];
}
function builtinFieldByKey(key){
  return {
    cat:  {col:'categories',   arr:CATEGORIES},
    topic:{col:'topics',       arr:TOPICS},
    diff: {col:'difficulties', arr:DIFFICULTIES},
    tag:  {col:'tags',         arr:SPECIAL_TAGS},
    hand: {col:'handshapes',   arr:HANDSHAPES},
  }[key];
}

const CAT_C={"_default":["#F1EFE8","#444441"]};
const PALETTE=[["#EEEDFE","#534AB7"],["#E1F5EE","#0F6E56"],["#FAEEDA","#854F0B"],["#FAECE7","#993C1D"],["#E6F1FB","#185FA5"],["#EAF3DE","#3B6D11"],["#F1EFE8","#5F5E5A"]];
function colorFor(str){ let h=0; for(let i=0;i<str.length;i++) h=str.charCodeAt(i)+((h<<5)-h); return PALETTE[Math.abs(h)%PALETTE.length]; }
const DIFF_C={"Beginner":["#E1F5EE","#0F6E56"],"Intermediate":["#FAEEDA","#854F0B"],"Advanced":["#FAECE7","#993C1D"]};
const VID_META={
  how:{icon:'ti-hand-finger',label:'How to Sign',color:'var(--vhow)',light:'var(--vhow-light)'},
  concept:{icon:'ti-bulb',label:'Explanation',color:'var(--vconcept)',light:'var(--vconcept-light)'},
  example:{icon:'ti-message',label:'Example',color:'var(--vexample)',light:'var(--vexample-light)'},
};
// vid_how/vid_concept/vid_example now hold an ARRAY of {id,label} objects
// (a word can have more than one accepted way to sign it, and each option
// can be given a free-text name like "Two-handed" or "Regional variant").
// Older docs may still have a plain string, or an array of plain strings,
// saved before this change — normalize every shape to {id,label} here so
// every other piece of code only ever deals with that one shape.
function vidArr(w,type){
  const v=w && w['vid_'+type];
  const arr=Array.isArray(v) ? v : (v ? [v] : []);
  return arr
    .map(x => typeof x==='string' ? {id:x, label:'', text:''} : {id:(x&&x.id)||'', label:(x&&x.label)||'', text:(x&&typeof x.text==='string')?x.text:''})
    .filter(x => x.id && String(x.id).trim());
}

/* ══════════════════════════════════════
   FIRESTORE — load helpers (each collection independent)
══════════════════════════════════════ */
function showSaving(on){ document.getElementById('savingIndicator').style.display=on?'flex':'none'; }

// A sign doc with no `en` string (e.g. a half-written/rolled-back doc) used to crash every
// `w.en.toLowerCase()` / `a.en.localeCompare()` in search, sorting and the admin table.
function normalizeSigns(arr){
  return (arr||[]).map(w=>(w && typeof w.en==='string') ? w : {...(w||{}), en:String((w&&w.en)??'')});
}
async function loadCollection(name){
  const snap = await getDocs(collection(db,name));
  // Items a staff admin has "deleted" are soft-hidden (_hidden:true) pending
  // Main Admin review. Everyone (guests AND staff) works off the filtered
  // list day-to-day; only the Pending Review tab reads the raw documents.
  const rows=snap.docs.map(d=>({id:d.id,...d.data()})).filter(d=>!d._hidden);
  return name==='signs' ? normalizeSigns(rows) : rows;
}

/* ══════════════════════════════════════
   PUBLIC READ SNAPSHOT — cuts visitor Firestore reads
   ══════════════════════════════════════
   Reading the 8 content collections directly (signs/categories/topics/
   difficulties/tags/handshapes/customFields/customFieldOptions) costs 1
   Firestore read PER DOCUMENT returned. With ~1000 documents across those
   collections, that's ~1000 reads every single time ANYONE opens the site
   — 50 visitors a day is already 50,000 reads, i.e. the entire Spark-plan
   daily quota, from page loads alone.
   Fix: collapse those ~1000 document reads into a handful of documents
   (`publicSnapshot/lists` + `publicSnapshot/dictionary_0`, `_1`, ...) that
   already contain everything pre-serialized as JSON. A visitor's initial
   load then costs as many reads as there are snapshot documents (usually
   2-4) instead of ~1000 — same data, in a shape that costs almost nothing
   to read.
   The snapshot is regenerated from the in-memory globals (WORDS/
   CATEGORIES/etc, not a fresh Firestore fetch — see call sites) every time
   an admin actually changes something, so it's always at most one edit
   behind live. If it's ever missing/stale/corrupt, loadAllPublic() falls
   back to the direct 8-collection fetch automatically, so the site never
   breaks — it just costs more reads on that one occasion.
*/
// Stay comfortably under Firestore's ~1 MiB per-document limit (leaves
// headroom for field-name overhead and future growth of each sign's data).
const SNAPSHOT_DICT_CHUNK_BYTES = 700000;

function chunkDictionaryForSnapshot(words){
  const enc=new TextEncoder();
  const chunks=[]; let cur=[]; let curBytes=2; // account for [ ]
  for(const w of words){
    const wBytes=enc.encode(JSON.stringify(w)).length+1;
    if(cur.length && curBytes+wBytes>SNAPSHOT_DICT_CHUNK_BYTES){ chunks.push(cur); cur=[]; curBytes=2; }
    cur.push(w); curBytes+=wBytes;
  }
  chunks.push(cur); // always at least one chunk, even if empty
  return chunks;
}

// Fire-and-forget by design: called right after an admin write already
// succeeded (or after loadAll() refreshes the working globals), using
// whatever is CURRENTLY in WORDS/CATEGORIES/etc — no extra Firestore read.
// Failures are logged, not surfaced to the admin, and never block their
// save — worst case, visitors keep serving the previous (still-correct-
// enough) snapshot until the next successful write retries this.
//
// Calls are COALESCED: if a rebuild is already running (e.g. deleting a category with
// 20 options used to trigger 21 parallel rebuilds, each rewriting every chunk doc), the
// extra calls just flag "run once more when you finish" — and that final run serializes
// the latest in-memory state, which is also what callers that mutate WORDS right after
// calling this actually want.
// Returns a promise of true/false so callers that care (the "Rebuild snapshot"
// button) can report the real outcome; everyone else just fires and forgets.
let snapshotRegenRunning=null, snapshotRegenQueued=false;
function regeneratePublicSnapshot(){
  if(snapshotRegenRunning){ snapshotRegenQueued=true; return snapshotRegenRunning; }
  snapshotRegenRunning=(async()=>{
    let ok=false;
    try{ do{ snapshotRegenQueued=false; ok=await regeneratePublicSnapshotNow(); } while(snapshotRegenQueued); }
    finally{ snapshotRegenRunning=null; }
    return ok;
  })();
  return snapshotRegenRunning;
}
// A failed rebuild used to be visible only in the browser console, so a broken
// visitor copy could go unnoticed. Admins now get a (throttled) warning.
let lastSnapshotWarn={msg:'',at:0}, snapshotWarnPaused=false;
function snapshotProblem(msg){
  console.warn('[snapshot] '+msg);
  if(!isAdmin || snapshotWarnPaused) return;
  const now=Date.now();
  if(lastSnapshotWarn.msg===msg && now-lastSnapshotWarn.at<30000) return;
  lastSnapshotWarn={msg,at:now};
  showToast('⚠ '+msg, 9000);
}
// Firestore's hard limit is 1 MiB per document; leave room for field names.
const SNAPSHOT_DOC_MAX_BYTES=1000000;
function dataUrlBytes(s){ return (typeof s==='string' && s.startsWith('data:')) ? s.length : 0; }
async function regeneratePublicSnapshotNow(){
  try{
    const v=Date.now(); // one version stamp shared by every doc of this snapshot
    const listsPayload=JSON.stringify({
      categories:CATEGORIES, topics:TOPICS, difficulties:DIFFICULTIES,
      tags:SPECIAL_TAGS, handshapes:HANDSHAPES,
      customFields:CUSTOM_FIELDS, customFieldOptions:CUSTOM_OPTIONS
    });
    // The lists doc carries every handshape picture and book cover, so it is the
    // one that can outgrow Firestore's 1 MiB limit. Check BEFORE writing: a
    // failed batch leaves visitors on an old copy, and a missing copy makes
    // every visitor read the whole database instead.
    const listsBytes=new TextEncoder().encode(listsPayload).length;
    if(listsBytes>SNAPSHOT_DOC_MAX_BYTES){
      const hsKB=Math.round(HANDSHAPES.reduce((t,h)=>t+dataUrlBytes(h.image),0)/1024);
      const coverKB=Math.round(CUSTOM_FIELDS.reduce((t,cf)=>t+(Array.isArray(cf.books)?cf.books.reduce((u,b)=>u+dataUrlBytes(b&&b.cover),0):0),0)/1024);
      snapshotProblem(`Visitors' copy NOT updated: categories/handshapes data is ${Math.round(listsBytes/1024)} KB (limit ~976 KB). Handshape pictures: ${hsKB} KB, book covers: ${coverKB} KB. Use “Shrink images” in Manage → Handshapes.`);
      return false;
    }
    const chunks=chunkDictionaryForSnapshot(WORDS);
    const listsDoc={json:listsPayload, updatedAt:v, v};
    const chunkDocs=chunks.map(c=>({json:JSON.stringify(c), updatedAt:v, v}));
    const metaDoc={chunkCount:chunks.length, updatedAt:v, v};
    if(chunks.length<=8){
      // One atomic commit: a visitor can never read the new meta next to old chunks.
      const batch=writeBatch(db);
      batch.set(doc(db,'publicSnapshot','lists'), listsDoc);
      chunkDocs.forEach((d,i)=>batch.set(doc(db,'publicSnapshot','dictionary_'+i), d));
      batch.set(doc(db,'publicSnapshot','dictionary_meta'), metaDoc);
      await batch.commit();
    } else {
      // Very large dictionary: stay under the per-commit payload cap by writing the
      // data first and the meta doc (the "pointer" visitors read first) LAST.
      await setDoc(doc(db,'publicSnapshot','lists'), listsDoc);
      for(let i=0;i<chunkDocs.length;i++) await setDoc(doc(db,'publicSnapshot','dictionary_'+i), chunkDocs[i]);
      await setDoc(doc(db,'publicSnapshot','dictionary_meta'), metaDoc);
    }
    return true;
  }catch(err){
    console.error('regeneratePublicSnapshot failed — visitors will keep using the last good snapshot until a future save succeeds:', err);
    // Ordinary visitors also call this (silently denied) when the snapshot is
    // missing — only warn someone who can actually do something about it.
    snapshotProblem('Could not update the visitors’ copy of the dictionary ('+((err&&err.code)||'error')+'). Your change is saved; press “Rebuild snapshot” to retry.');
    return false;
  }
}

// What every ordinary visitor actually calls at startup. Reads the cheap
// publicSnapshot/* docs (2-4 reads total, regardless of dictionary size).
// Falls back to the expensive direct fetch ONLY if the snapshot doesn't
// exist yet (brand-new deployment) or fails to parse — then immediately
// tries to (re)build it so the next visitor gets the cheap path.
/* ── Quick start ──
   index.html already started reading these publicSnapshot docs over plain HTTPS (window.__sbPrefetch),
   in parallel with this file downloading and without waiting for reCAPTCHA. Each answer is used
   once, at startup; any later read (or a failed quick read) goes through Firebase as before. */
const SB_PREFETCH=window.__sbPrefetch||null, prefetchTaken=new Set();
function restValue(v){
  if(!v||typeof v!=='object') return null;
  if('stringValue' in v) return v.stringValue;
  if('integerValue' in v) return Number(v.integerValue);
  if('doubleValue' in v) return Number(v.doubleValue);
  if('booleanValue' in v) return v.booleanValue;
  if('timestampValue' in v) return v.timestampValue;
  if('mapValue' in v) return restFields(v.mapValue.fields);
  if('arrayValue' in v) return (v.arrayValue.values||[]).map(restValue);
  return null;
}
function restFields(f){ const o={}; for(const k in (f||{})) o[k]=restValue(f[k]); return o; }
function takePrefetched(id){
  if(!SB_PREFETCH || prefetchTaken.has(id)) return null;
  const m=/^dictionary_(\d+)$/.exec(id);
  const p= id==='dictionary_meta'?SB_PREFETCH.meta : id==='site'?SB_PREFETCH.site : id==='lists'?SB_PREFETCH.lists
         : m&&SB_PREFETCH.chunks ? SB_PREFETCH.chunks.then(a=>a[+m[1]]) : null;
  if(!p) return null;
  prefetchTaken.add(id);
  return p.then(j=>{
    if(!j || typeof j!=='object') throw new Error('not read');
    const has=!j.missing, data=has?restFields(j.fields):undefined;
    return {exists:()=>has, data:()=>data};
  });
}
async function readPublicSnapshot(id){
  const quick=takePrefetched(id);
  if(quick){ try{ return await quick; }catch(e){ console.warn('Quick read of '+id+' failed, reading through Firebase:', e); } }
  await waitForAppCheckReady();
  return getDoc(doc(db,'publicSnapshot',id));
}
async function loadSnapshotOnce(){
  const metaSnap=await readPublicSnapshot('dictionary_meta');
  if(!metaSnap.exists()) throw new Error('no snapshot yet');
  const meta=metaSnap.data();
  const chunkCount=meta.chunkCount||0;
  const [listsSnap, ...dictSnaps]=await Promise.all([
    readPublicSnapshot('lists'),
    ...Array.from({length:chunkCount},(_,i)=>readPublicSnapshot('dictionary_'+i))
  ]);
  if(!listsSnap.exists()) throw new Error('snapshot lists doc missing');
  // Every doc must come from the same rebuild. A mismatch means we read in the middle of
  // an admin save — retry shortly instead of showing a half-old/half-new dictionary.
  if(meta.v!=null){
    const all=[listsSnap, ...dictSnaps];
    if(all.some(s=>!s.exists() || s.data().v!==meta.v)) throw new Error('snapshot-mismatch');
  }
  const lists=JSON.parse(listsSnap.data().json);
  CATEGORIES=lists.categories||[]; TOPICS=lists.topics||[]; DIFFICULTIES=lists.difficulties||[];
  SPECIAL_TAGS=lists.tags||[]; HANDSHAPES=lists.handshapes||[];
  CUSTOM_FIELDS=lists.customFields||[]; CUSTOM_OPTIONS=lists.customFieldOptions||[];
  WORDS=normalizeSigns(dictSnaps.flatMap(s=>s.exists()?JSON.parse(s.data().json):[]));
  sortHandshapes();
}
async function loadAllPublic(){
  try{
    try{ await loadSnapshotOnce(); }
    catch(e){
      if(e && e.message==='snapshot-mismatch'){ await new Promise(r=>setTimeout(r,900)); await loadSnapshotOnce(); }
      else throw e;
    }
  }catch(err){
    console.warn('Public snapshot unavailable, falling back to direct read (this costs ~1 read per document, once):', err);
    await waitForAppCheckReady();
    await loadAll();
    regeneratePublicSnapshot(); // best-effort: build it now so next time is cheap (silently fails for non-admins)
  }
}

/* ── SITE CONTENT SNAPSHOT ──
   The About pages, Contact text, About tab order, custom About pages, Topics
   header and nav order are each their own siteContent doc — 9+ separate reads
   for every visitor, more than the whole dictionary snapshot. publicSnapshot/site
   bundles all of them into ONE doc, so a visitor pays 1 read for the lot.
   • Rebuilt (admin only) after every siteContent write — see siteContentChanged().
   • If it's missing, too big, or unreadable, every loader silently falls back to
     reading the individual docs, exactly like before. */
let SITE_CACHE=null; // {docId: data} from publicSnapshot/site, or null → read docs directly
let siteSnapshotLoaded=null; // promise → true if the bundle was found at startup
const SITE_SNAPSHOT_MAX_BYTES=900000; // stay under Firestore's 1 MiB per-doc limit
async function loadSiteSnapshot(){
  SITE_CACHE=null;
  try{
    const snap=await readPublicSnapshot('site');
    const d=snap.exists()?snap.data():null;
    if(d && typeof d.json==='string' && !d.tooBig){
      const parsed=JSON.parse(d.json);
      if(parsed && typeof parsed==='object') SITE_CACHE=parsed;
    }
  }catch(err){ console.warn('Site content snapshot unavailable — reading pages directly:', err); }
  return !!SITE_CACHE;
}
// Drop-in for getDoc(doc(db,'siteContent',id)): same .exists()/.data() shape,
// served from the bundle when we have one.
async function getSiteDoc(id){
  if(SITE_CACHE){
    const has=Object.prototype.hasOwnProperty.call(SITE_CACHE,id);
    const data=has?SITE_CACHE[id]:undefined;
    return {exists:()=>has, data:()=>data};
  }
  return getDoc(doc(db,'siteContent',id));
}
let siteRegenRunning=null, siteRegenQueued=false;
async function regenerateSiteSnapshotNow(){
  if(!isAdmin) return false;
  try{
    const snap=await getDocs(collection(db,'siteContent'));
    const all={}; snap.docs.forEach(d=>{ all[d.id]=d.data(); });
    const json=JSON.stringify(all);
    const bytes=new TextEncoder().encode(json).length;
    const v=Date.now();
    if(bytes>SITE_SNAPSHOT_MAX_BYTES){
      // Too big to bundle (usually large pictures pasted into an About page).
      // Mark it so visitors go back to reading the pages one by one.
      await setDoc(doc(db,'publicSnapshot','site'),{tooBig:true, bytes, updatedAt:v, v});
      snapshotProblem(`About/Contact pages are too large to bundle (${Math.round(bytes/1024)} KB). The site still works but costs more reads — use smaller pictures in the About pages.`);
      return false;
    }
    await setDoc(doc(db,'publicSnapshot','site'),{json, bytes, updatedAt:v, v});
    SITE_CACHE=all;
    return true;
  }catch(err){
    console.error('regenerateSiteSnapshot failed:',err);
    snapshotProblem('Could not update the visitors’ copy of the About/Contact pages. Try “Rebuild snapshot”.');
    return false;
  }
}
function regenerateSiteSnapshot(){
  if(siteRegenRunning){ siteRegenQueued=true; return siteRegenRunning; }
  siteRegenRunning=(async()=>{
    let ok=false;
    try{ do{ siteRegenQueued=false; ok=await regenerateSiteSnapshotNow(); } while(siteRegenQueued); }
    finally{ siteRegenRunning=null; }
    return ok;
  })();
  return siteRegenRunning;
}
// Call after ANY write to the siteContent collection.
function siteContentChanged(){ regenerateSiteSnapshot(); }

// ELAN sign-data lookup table (signData/{WORD} → {tokens:[...]}). Loaded once
// at startup into a plain object keyed by uppercase word, exactly like the
// old hardcoded SIGN_DATA constant — just sourced from Firestore now so new
// Group uploads (Group 5, 6, ...) show up without editing this file again.
async function loadSignData(){
  try{
    const snap = await getDocs(collection(db,'signData'));
    const out = {};
    snap.docs.forEach(d=>{
      const data = d.data();
      out[d.id] = data.tokens || [];
    });
    return out;
  }catch(err){
    console.warn('Could not load signData (ELAN annotations) — feature will be unavailable:', err);
    return {};
  }
}


 // cached; kept live via a realtime listener while Main Admin is signed in
 // unsubscribe fn for that listener (see subscribePendingReviews)
 // true once the listener's first snapshot has actually arrived


async function loadAll(){
  [WORDS, CATEGORIES, TOPICS, DIFFICULTIES, SPECIAL_TAGS, HANDSHAPES, CUSTOM_FIELDS, CUSTOM_OPTIONS] =
    await Promise.all(['signs','categories','topics','difficulties','tags','handshapes','customFields','customFieldOptions'].map(loadCollection));

  // SIGN_DATA (ELAN annotations) is NOT loaded here. It's consent-restricted
  // research data — Firestore rules only allow admins/researchers to read it
  // — so it's fetched from onAuthStateChanged() instead, once we actually
  // know the signed-in user qualifies. Loading it here would just be a
  // permission-denied no-op for every ordinary visitor.

  // Seed built-in defaults ONLY if completely empty (first run).
  // Guests aren't allowed to write per Firestore rules, so swallow any
  // permission error here instead of letting it fail the whole load.
  if(!CATEGORIES.length){
    try{ await ADMIN?.seedDefaults(); }
    catch(err){ console.warn('Skipped seeding defaults (likely not signed in):', err); }
  }

  sortHandshapes();

  // loadAll() does the expensive direct 8-collection read (~1 Firestore
  // read per document) — after my read-cost fix, ordinary visitors never
  // call this anymore (see loadAllPublic()); only admin-triggered refreshes
  // do (login, approve/reject review, manual "Refresh"). Since we already
  // paid for a fully fresh read here, piggyback a snapshot rebuild on it so
  // the cheap public snapshot never drifts far behind reality.
  regeneratePublicSnapshot();
}

function sortHandshapes(){
  HANDSHAPES.sort((a,b)=>{
    const oa = (typeof a.order==='number') ? a.order : 9999;
    const ob = (typeof b.order==='number') ? b.order : 9999;
    return oa-ob;
  });
}


/* ══ USER NICKNAME / ANONYMITY PREFERENCE (users/{uid}) ══
   Lets a signed-in commenter pick their own display name, or hide it
   behind a stable "Anonymous_####" label derived from their uid.
   Stored server-side (not cookies) so it follows them across devices. */
let userPrefs=null; // {nickname, anonymous} for currentUser, cached after first load

function anonLabelFor(uid){
  let h=0;
  for(let i=0;i<uid.length;i++) h=(h*31 + uid.charCodeAt(i))>>>0;
  return 'Anonymous_'+String(h%10000).padStart(4,'0');
}

async function loadUserPrefs(){
  if(!currentUser){ userPrefs=null; return null; }
  try{
    const snap=await getDoc(doc(db,'users',currentUser.uid));
    userPrefs = snap.exists() ? snap.data() : {nickname:currentUser.displayName||'', anonymous:false};
  }catch(err){
    console.error('loadUserPrefs failed:',err);
    userPrefs = {nickname:currentUser.displayName||'', anonymous:false};
  }
  return userPrefs;
}

async function saveUserPrefs(nickname, anonymous){
  if(!currentUser) return;
  nickname=String(nickname||'').slice(0,50); // firestore.rules rejects nicknames over 50 chars
  userPrefs = {nickname, anonymous};
  try{ await setDoc(doc(db,'users',currentUser.uid),{nickname,anonymous},{merge:true}); }
  catch(err){ console.error('saveUserPrefs failed:',err); }
}

// Resolves the name that should actually be stored/shown for this feedback entry.
function resolveDisplayName(){
  if(!currentUser) return 'Anonymous';
  if(userPrefs?.anonymous) return anonLabelFor(currentUser.uid);
  const nick=(userPrefs?.nickname||'').trim();
  return nick || currentUser.displayName || 'Anonymous';
}

/* ══ ABOUT US — three sub-pages with rich-text editor (siteContent/aboutMission|aboutConditions|aboutPrivacy) ══
   The page text itself lives only in Firestore (edit it with the "Edit" button
   on the page). Nothing is hardcoded here, so there is one source of truth. */
const ABOUT_SUB_DEFS=[
  {key:'mission',    fsKey:'aboutMission',    label:'Mission',           defaultTitle:'Our Mission',       defaultBody:''},
  {key:'conditions', fsKey:'aboutConditions', label:'Conditions of use', defaultTitle:'Conditions of Use', defaultBody:''},
  {key:'privacy',    fsKey:'aboutPrivacy',    label:'Privacy Policy',    defaultTitle:'Privacy Policy',    defaultBody:''}
];

let ABOUT_SUB_CONTENT={}; // key → {title, body (HTML string)}
ABOUT_SUB_DEFS.forEach(d=>{ ABOUT_SUB_CONTENT[d.key]={title:d.defaultTitle, body:d.defaultBody}; });

async function loadAboutSubContent(){
  await Promise.all(ABOUT_SUB_DEFS.map(async d=>{
    try{
      const snap=await getSiteDoc(d.fsKey);
      if(snap.exists()){
        const data=snap.data();
        if(data.title) ABOUT_SUB_CONTENT[d.key].title=data.title;
        if(data.body)  ABOUT_SUB_CONTENT[d.key].body=data.body;
        if(data.label) d.label=data.label; // admin-renamed tab label
      }
    }catch(err){ console.error('loadAboutSubContent failed for '+d.key,err); }
  }));
  try{
    const cs=await getSiteDoc('aboutContact');
    if(cs.exists() && cs.data().label) CONTACT_TAB_LABEL=cs.data().label;
  }catch(err){ console.error('load contact tab label failed:',err); }
  await Promise.all([loadAboutExtraPages(), loadAboutTabOrder()]);
}

// Custom "+ New page" sub-pages previously lived ONLY in the in-memory
// ABOUT_EXTRA_DEFS array — there was no registry doc, so on every page
// reload the tab (and its order) vanished, even though its content was
// saved at siteContent/aboutCustom_* once saveAboutSub was fixed to find
// it. This registry doc is the source of truth for which custom pages
// exist, and (via _pendingDeleteReviewId) whether one is currently
// awaiting Main Admin approval to be removed.
async function loadAboutExtraPages(){
  ABOUT_EXTRA_DEFS=[];
  try{
    const snap=await getSiteDoc('aboutExtraPages');
    if(snap.exists() && Array.isArray(snap.data().pages)){
      for(const p of snap.data().pages){
        if(!p.key||!p.fsKey) continue;
        const def={key:p.key, fsKey:p.fsKey, label:p.label||p.key, defaultTitle:p.label||p.key, defaultBody:'<p>Write content here.</p>', _pendingDeleteReviewId:p._pendingDeleteReviewId||null};
        ABOUT_EXTRA_DEFS.push(def);
        ABOUT_SUB_CONTENT[def.key]={title:def.defaultTitle, body:def.defaultBody};
        try{
          const pageSnap=await getSiteDoc(def.fsKey);
          if(pageSnap.exists()){
            const data=pageSnap.data();
            if(data.title) ABOUT_SUB_CONTENT[def.key].title=data.title;
            if(data.body)  ABOUT_SUB_CONTENT[def.key].body=data.body;
          }
        }catch(err){ console.error('load custom about page failed for '+def.key,err); }
      }
    }
  }catch(err){ console.error('loadAboutExtraPages failed:',err); }
}

async function saveAboutExtraPagesRegistry(){
  const pages=ABOUT_EXTRA_DEFS.map(d=>({key:d.key, fsKey:d.fsKey, label:d.label, _pendingDeleteReviewId:d._pendingDeleteReviewId||null}));
  await setDoc(doc(db,'siteContent','aboutExtraPages'),{pages});
  siteContentChanged();
}

let aboutCurrentSub='mission';
let aboutEditMode=false;
let ABOUT_EXTRA_DEFS=[];
// Master order covering EVERY tab — built-in (mission/conditions/privacy/
// contact_sub) and custom — as a flat array of keys. Previously only
// custom tabs were reorderable because there was no shared order list;
// the 4 built-in tabs always rendered first, hardcoded, via
// ABOUT_SUB_DEFS/allAboutDefs() concatenation order. Now every tab's
// position comes from this single array, so any tab can be dragged
// anywhere relative to any other.
let ABOUT_TAB_ORDER=['mission','conditions','privacy','contact_sub'];

let CONTACT_TAB_LABEL='Contact';
function allAboutDefsUnordered(){
  return [
    ...ABOUT_SUB_DEFS,
    {key:'contact_sub', fsKey:'aboutContact', label:CONTACT_TAB_LABEL, defaultTitle:'Contact', defaultBody:'', _isContactSub:true},
    ...ABOUT_EXTRA_DEFS
  ];
}

function allAboutDefs(){
  const defs=allAboutDefsUnordered();
  const byKey=new Map(defs.map(d=>[d.key,d]));
  // Make sure every def is represented in the order (newly added custom
  // pages not yet in ABOUT_TAB_ORDER get appended at the end).
  const orderedKeys=[...ABOUT_TAB_ORDER.filter(k=>byKey.has(k))];
  byKey.forEach((d,k)=>{ if(!orderedKeys.includes(k)) orderedKeys.push(k); });
  return orderedKeys.map(k=>byKey.get(k));
}

async function loadAboutTabOrder(){
  try{
    const snap=await getSiteDoc('aboutTabOrder');
    if(snap.exists() && Array.isArray(snap.data().order) && snap.data().order.length){
      ABOUT_TAB_ORDER=snap.data().order;
    }
  }catch(err){ console.error('loadAboutTabOrder failed:',err); }
}
async function saveAboutTabOrder(){
  await setDoc(doc(db,'siteContent','aboutTabOrder'),{order:ABOUT_TAB_ORDER});
  siteContentChanged();
}

let aboutTabDragSrc=null;

function renderAboutTabBar(){
  const bar=document.getElementById('aboutTabBar'); if(!bar) return;
  bar.innerHTML='';
  allAboutDefs().forEach(d=>{
    const btn=document.createElement('button');
    const pendingDelete=!!d._pendingDeleteReviewId;
    btn.className='aboutus-tab'+(aboutCurrentSub===d.key?' active':'')+(pendingDelete?' pending-delete':'');
    btn.dataset.sub=d.key;
    btn.title=pendingDelete?'Pending removal — awaiting Main Admin review':'Drag to reorder';
    btn.innerHTML=esc(d.label)+(pendingDelete?' <i class="ti ti-clock" style="font-size:11px;"></i>':'');
    btn.onclick=()=>showAboutSub(d.key);
    // Every tab — built-in or custom — can now be dragged to reorder.
    if(isAdmin){
      btn.draggable=true;
      btn.style.cursor='grab';
      btn.addEventListener('dragstart', e=>{ aboutTabDragSrc=d.key; btn.classList.add('dragging'); e.dataTransfer.effectAllowed='move'; });
      btn.addEventListener('dragend', ()=>{ btn.classList.remove('dragging'); bar.querySelectorAll('.aboutus-tab').forEach(b=>b.classList.remove('drag-over')); });
      btn.addEventListener('dragover', e=>{ e.preventDefault(); if(d.key!==aboutTabDragSrc) btn.classList.add('drag-over'); });
      btn.addEventListener('dragleave', ()=>{ btn.classList.remove('drag-over'); });
      btn.addEventListener('drop', async e=>{
        e.preventDefault(); btn.classList.remove('drag-over');
        if(!aboutTabDragSrc || aboutTabDragSrc===d.key) return;
        await reorderAboutTabs(aboutTabDragSrc, d.key);
      });
    }
    bar.appendChild(btn);
  });
  const addBtn=document.getElementById('aboutAddTabBtn');
  if(addBtn) addBtn.style.display=isAdmin?'flex':'none';
}

async function reorderAboutTabs(srcKey, tgtKey){
  // Build a full, de-duplicated key order (in case new tabs were added
  // since ABOUT_TAB_ORDER was last loaded) before splicing.
  const allKeys=allAboutDefs().map(d=>d.key);
  ABOUT_TAB_ORDER=allKeys;
  const srcIdx=ABOUT_TAB_ORDER.indexOf(srcKey);
  const tgtIdx=ABOUT_TAB_ORDER.indexOf(tgtKey);
  if(srcIdx===-1||tgtIdx===-1) return;
  const [moved]=ABOUT_TAB_ORDER.splice(srcIdx,1);
  const newTgtIdx=ABOUT_TAB_ORDER.indexOf(tgtKey);
  ABOUT_TAB_ORDER.splice(newTgtIdx,0,moved);
  renderAboutTabBar();
  // Keep the top-nav "About us ▾" dropdown in sync with the new order too.
  renderHeaderNav();
  showSaving(true);
  try{ await saveAboutTabOrder(); }
  catch(err){ console.error(err); showToast('⚠ Could not save page order.'); }
  showSaving(false);
}

window.showAboutSub=function(sub){
  aboutCurrentSub=sub;
  syncUrl();
  document.body.dataset.aboutSubpage=sub;
  renderAboutTabBar();
  document.querySelectorAll('#aboutPanelsWrap .aboutus-panel').forEach(p=>p.style.display='none');
  if(sub==='contact_sub'){
    let panel=document.getElementById('aboutSubPanel_contact_sub');
    if(!panel){
      panel=document.createElement('div');
      panel.id='aboutSubPanel_contact_sub';
      panel.className='aboutus-panel';
      panel.innerHTML=renderContactSubPanelHtml();
      document.getElementById('aboutPanelsWrap').appendChild(panel);
      setTimeout(()=>{ renderContactView(); },0);
    }
    panel.style.display='block';
    return;
  }
  const panel=document.getElementById('aboutSubPanel_'+sub);
  if(panel){ panel.style.display='block'; }
  else { renderAboutSubPanel(sub); }
};

function renderContactSubPanelHtml(){
  const cLabel=(v,id,txt)=>`<label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;padding:8px 12px;border-radius:var(--r-md);border:1px solid var(--border2);background:var(--bg2);" id="ctype_${id}"><input type="radio" name="contactType" value="${v}" onchange="onContactTypeChange()" style="width:auto;height:auto;flex-shrink:0;"/> <span>${txt}</span></label>`;
  return [
    `<div style="background:var(--bg);border-radius:var(--r-lg);border:0.5px solid var(--border);padding:28px 32px;margin-bottom:20px;">`,
      `<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">`,
        `<h2 id="contactTitleView" style="font-size:20px;font-weight:500;margin-bottom:8px;">Get in Touch</h2>`,
        `<button class="row-btn" id="contactEditBtn" style="display:none;flex-shrink:0;" onclick="enterContactEdit()"><i class="ti ti-edit"></i> Edit</button>`,
      `</div>`,
      `<div id="contactBodyView" style="color:var(--text2);line-height:1.7;white-space:pre-wrap;">Have a question about SignBiz? Fill in the form below and we will get back to you.</div>`,
      `<div id="contactEditForm" style="display:none;margin-top:12px;">`,
        `<div class="form-field"><label>Page label (shown on tab)</label><input type="text" id="contactLabelInput" maxlength="40"/></div>`,
        `<div class="form-field"><label>Title</label><input type="text" id="contactTitleInput"/></div>`,
        `<div class="form-field"><label>Body</label><textarea id="contactBodyInput" style="min-height:100px;"></textarea></div>`,
        `<div class="form-footer" style="margin-top:6px;"><button class="btn" onclick="cancelContactEdit()">Cancel</button><button class="btn btn-primary" onclick="saveContactContent()">Save</button></div>`,
      `</div>`,
    `</div>`,
    `<div style="background:var(--bg);border-radius:var(--r-lg);border:0.5px solid var(--border);padding:28px 32px;">`,
      `<p style="font-size:13px;font-weight:600;color:var(--text);margin-bottom:16px;">Send us a message</p>`,
      `<div class="form-field"><label id="contactTypeLbl">Type of enquiry *</label>`,
        `<div style="display:flex;flex-direction:column;gap:8px;margin-top:4px;" id="contactTypeGroup" role="radiogroup" aria-labelledby="contactTypeLbl" aria-required="true">`,
          cLabel('general','general','General question'),
          cLabel('student','student','HS student question'),
          cLabel('teacher','teacher','Teacher / educator'),
          cLabel('researcher','researcher','Researcher access request'),
        `</div>`,
      `</div>`,
      `<div id="contactResearcherNotice" style="display:none;background:#faf5ff;border:0.5px solid #c4b5fd;border-radius:var(--r-md);padding:14px;margin:-4px 0 12px;">`,
        `<p style="font-size:12px;font-weight:600;color:#7c3aed;display:flex;align-items:center;gap:5px;margin-bottom:6px;"><i class="ti ti-microscope"></i> Researcher access request</p>`,
        `<p style="font-size:12px;color:#6d28d9;line-height:1.6;">Please include your institution, research topic, and intended use of the data in your message.</p>`,
      `</div>`,
      `<div class="form-field"><label for="contactName">Your name *</label><input type="text" id="contactName" aria-required="true" autocomplete="name" placeholder="First and last name"/></div>`,
      `<div class="form-field" id="contactOrgField" style="display:none;"><label for="contactOrg">Organisation / Institution *</label><input type="text" id="contactOrg" aria-required="true" placeholder="School, university, or organisation name"/></div>`,
      `<div class="form-field"><label for="contactEmail">Email address *</label><input type="email" id="contactEmail" aria-required="true" autocomplete="email" placeholder="your@email.com"/></div>`,
      `<div class="form-field"><label for="contactMessage">Message *</label><textarea id="contactMessage" aria-required="true" style="min-height:140px;" placeholder="Tell us what is on your mind..."></textarea></div>`,
      `<div style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;" aria-hidden="true"><label for="contactHoneypot">Leave this field blank</label><input type="text" id="contactHoneypot" name="contactHoneypot" tabindex="-1" autocomplete="off"/></div>`,
      `<div id="contactError" role="alert" style="display:none;font-size:12px;color:var(--danger);margin-bottom:10px;padding:8px 12px;background:var(--danger-light);border-radius:var(--r-sm);"></div>`,
      `<div id="contactSuccess" role="status" style="display:none;font-size:13px;color:var(--success);padding:14px;background:var(--success-light);border-radius:var(--r-md);margin-bottom:10px;line-height:1.6;"></div>`,
      `<div style="display:flex;gap:8px;align-items:center;"><button class="btn btn-primary" id="contactSubmitBtn" onclick="submitContactForm()"><i class="ti ti-send"></i> Send message</button></div>`,
    `</div>`
  ].join('');
}

window.openAddAboutTabModal=function(){
  document.getElementById('newAboutTabLabel').value='';
  document.getElementById('newAboutTabTitle').value='';
  document.getElementById('addAboutTabModal').classList.add('show');
};
window.closeAddAboutTabModal=function(){
  document.getElementById('addAboutTabModal').classList.remove('show');
};
window.confirmAddAboutTab=async function(){
  const label=document.getElementById('newAboutTabLabel').value.trim();
  if(!label){ showToast('Please enter a tab label.'); return; }
  const title=document.getElementById('newAboutTabTitle').value.trim()||label;
  // Non-English labels (e.g. Chinese) strip down to an empty slug, which made every such page collide on the same key — fall back to a unique id.
  const slug=label.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'')||('p'+Date.now().toString(36));
  const key='custom_'+slug;
  const fsKey='aboutCustom_'+key;
  if(ABOUT_EXTRA_DEFS.some(d=>d.key===key)){ showToast('A tab with that name already exists.'); return; }
  const newDef={key, fsKey, label, defaultTitle:title, defaultBody:'<p>Write content here.</p>'};
  ABOUT_EXTRA_DEFS.push(newDef);
  ABOUT_SUB_CONTENT[key]={title, body:'<p>Write content here.</p>'};
  if(!ABOUT_TAB_ORDER.includes(key)) ABOUT_TAB_ORDER.push(key);
  showSaving(true);
  try{
    await setDoc(doc(db,'siteContent',fsKey),{title,body:'<p>Write content here.</p>',label},{merge:true});
    siteContentChanged();
    // Previously the new tab only existed in memory — nothing recorded
    // *that* this page exists or where it sits in the order, so it
    // vanished on the next page load. These two writes are what make
    // "+ New page" durable across reloads.
    await saveAboutExtraPagesRegistry();
    await saveAboutTabOrder();
  }
  catch(err){ console.error(err); showToast('⚠ Page created but may not survive a refresh — could not save.'); }
  showSaving(false);
  closeAddAboutTabModal();
  showAboutSub(key);
  showToast('"'+label+'" page created');
};

function renderAboutSubPanel(sub){
  const def=allAboutDefs().find(d=>d.key===sub); if(!def) return;
  const content=ABOUT_SUB_CONTENT[sub];
  const containerId='aboutSubPanel_'+sub;
  let panel=document.getElementById(containerId);
  if(!panel){
    panel=document.createElement('div');
    panel.id=containerId;
    panel.className='aboutus-panel';
    document.getElementById('aboutPanelsWrap').appendChild(panel);
  }
  panel.style.display='block';
  const isCustomPage=!def._isContactSub && ABOUT_EXTRA_DEFS.some(d=>d.key===sub);
  const pendingDelete=!!def._pendingDeleteReviewId;
  panel.innerHTML=`
    <div style="background:var(--bg);border-radius:var(--r-lg);border:0.5px solid var(--border);padding:28px 32px;">
      ${pendingDelete?`<div style="background:var(--danger-light);color:var(--danger);border-radius:var(--r-md);padding:10px 14px;font-size:12px;margin-bottom:16px;display:flex;align-items:center;gap:6px;"><i class="ti ti-clock"></i> Removal requested — awaiting Main Admin review. This page is hidden from the About us menu until then.</div>`:''}
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:16px;">
        <h2 id="asTitleView_${sub}" style="font-size:20px;font-weight:500;color:var(--text);">${esc(content.title)}</h2>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button class="row-btn" id="asEditBtn_${sub}" style="display:${isAdmin&&!pendingDelete?'flex':'none'};" onclick="enterAboutSubEdit(${jsStr(sub)})"><i class="ti ti-edit"></i> Edit</button>
          ${isCustomPage?`<button class="row-btn del" id="asDeleteBtn_${sub}" style="display:${isAdmin&&!pendingDelete?'flex':'none'};" onclick="openDeleteAboutPageModal(${jsStr(sub)})"><i class="ti ti-trash"></i> Delete</button>`:''}
        </div>
      </div>
      <div id="asBodyView_${sub}" class="aboutus-content-view">${content.body?richView(content.body):'<p style="color:var(--text3);">This page could not be loaded. Please check your connection and refresh.</p>'}</div>
      <div id="asEditForm_${sub}" style="display:none;margin-top:16px;">
        <div class="form-field"><label>Page label (shown on tab)</label><input type="text" id="asLabelInput_${sub}" maxlength="40" value="${esc(def.label)}"/></div>
        <div class="form-field"><label>Page title</label><input type="text" id="asTitleInput_${sub}" value="${esc(content.title)}"/></div>
        <div style="margin-bottom:14px;">
          <label style="font-size:12px;color:var(--text2);display:block;margin-bottom:5px;font-weight:500;">Body</label>
          ${buildRteToolbar(sub)}
          <div id="asRteBody_${sub}" class="rte-editor" contenteditable="true" spellcheck="true">${sanitizeRichHtml(content.body)}</div>
        </div>
        <div class="form-footer" style="margin-top:6px;">
          <button class="btn" onclick="cancelAboutSubEdit(${jsStr(sub)})">Cancel</button>
          <button class="btn btn-primary" onclick="saveAboutSub(${jsStr(sub)})">Save</button>
        </div>
      </div>
    </div>
  `;
  // Bind RTE toolbar events after inserting into DOM
  bindRteToolbar(sub);
}

function buildRteToolbar(sub){
  // Two rows, Gmail-style. The buttons call editor functions from js/admin.js
  // (only admins ever see this editor). Shortcuts: Ctrl+B / I / U, Ctrl+K = link.
  const S=jsStr(sub), b=(title,on,icon,extra='')=>`<button type="button" class="rte-btn" title="${title}" onclick="${on}"${extra}>${icon}</button>`;
  return `<div class="rte-toolbar" id="rteToolbar_${sub}">
    <div class="rte-toolbar-row rte-row1">
      ${b('Bold (Ctrl+B)',`rteExec(${S},'bold')`,'<strong>B</strong>',' data-cmd="bold"')}
      ${b('Italic (Ctrl+I)',`rteExec(${S},'italic')`,'<em>I</em>',' data-cmd="italic"')}
      ${b('Underline (Ctrl+U)',`rteExec(${S},'underline')`,'<u>U</u>',' data-cmd="underline"')}
      ${b('Strikethrough',`rteExec(${S},'strikeThrough')`,'<s>S</s>',' data-cmd="strikeThrough"')}
      <button type="button" class="rte-btn rte-color-btn" title="Text colour"><i class="ti ti-letter-a"></i><input type="color" id="rteColor_${sub}" value="#1a1a18" onchange="rteExec(${S},'foreColor',this.value)"/></button>
      <button type="button" class="rte-btn rte-color-btn" title="Highlight colour"><i class="ti ti-highlight"></i><input type="color" id="rteHighlight_${sub}" value="#fff3a0" onchange="rteExec(${S},'hiliteColor',this.value)"/></button>
      ${b('Clear formatting',`rteExec(${S},'removeFormat')`,'<i class="ti ti-clear-formatting"></i>')}
      <div class="rte-sep"></div>
      ${b('Numbered list',`rteExec(${S},'insertOrderedList')`,'<i class="ti ti-list-numbers"></i>',' data-cmd="insertOrderedList"')}
      ${b('Bullet list',`rteExec(${S},'insertUnorderedList')`,'<i class="ti ti-list"></i>',' data-cmd="insertUnorderedList"')}
      <div class="rte-sep"></div>
      ${b('Align left',`rteExec(${S},'justifyLeft')`,'<i class="ti ti-align-left"></i>',' data-cmd="justifyLeft"')}
      ${b('Align centre',`rteExec(${S},'justifyCenter')`,'<i class="ti ti-align-center"></i>',' data-cmd="justifyCenter"')}
      ${b('Align right',`rteExec(${S},'justifyRight')`,'<i class="ti ti-align-right"></i>',' data-cmd="justifyRight"')}
    </div>
    <div class="rte-toolbar-row rte-row2">
      <select class="rte-select" id="rteHeading_${sub}" title="Text style" onchange="rteBlock(${S},this.value)">
        <option value="p">Paragraph</option>
        <option value="h2">Heading</option>
        <option value="h3">Subheading</option>
        <option value="h4">Small heading</option>
        <option value="h1">Large title</option>
      </select>
      <div class="rte-sep"></div>
      ${b('Insert or edit link (Ctrl+K)',`rteInsertLink(${S})`,'<i class="ti ti-link"></i>',' data-cmd="link"')}
      ${b('Remove link',`rteUnlink(${S})`,'<i class="ti ti-unlink"></i>')}
      ${b('Insert image',`openRteImageModal(${S})`,'<i class="ti ti-photo"></i>')}
      ${b('Insert YouTube video (e.g. an ASL version of this page)',`rteInsertVideo(${S})`,'<i class="ti ti-brand-youtube"></i>')}
      <div class="rte-sep"></div>
      ${b('Quote',`rteBlock(${S},'blockquote')`,'<i class="ti ti-quote"></i>',' data-cmd="blockquote"')}
      ${b('Horizontal line',`rteExec(${S},'insertHorizontalRule')`,'<i class="ti ti-minus"></i>')}
      ${b('Clean up pasted formatting and extra empty lines',`rteTidy(${S})`,'<i class="ti ti-wand"></i> <span class="rte-btn-label">Clean up</span>')}
      <div class="rte-spacer"></div>
      ${b('Undo (Ctrl+Z)',`rteExec(${S},'undo')`,'<i class="ti ti-arrow-back-up"></i>')}
      ${b('Redo (Ctrl+Y)',`rteExec(${S},'redo')`,'<i class="ti ti-arrow-forward-up"></i>')}
    </div>
  </div>`;
}

function bindRteToolbar(sub){
  // Focus editor when any toolbar button is clicked (to keep selection)
  const toolbar=document.getElementById('rteToolbar_'+sub);
  const editor=document.getElementById('asRteBody_'+sub);
  if(!toolbar||!editor) return;
  toolbar.addEventListener('mousedown',e=>{
    // Allow the colour-picker input AND the heading <select> to receive
    // their own native click/focus behaviour. Previously only the colour
    // input was excluded, which made preventDefault() fire on the select
    // too — in most browsers that blocks the dropdown from ever opening,
    // which was the "Paragraph dropdown doesn't work" bug.
    if(e.target.closest('input[type=color]')) return;
    if(e.target.tagName==='SELECT' || e.target.closest('select')) return;
    e.preventDefault(); // prevent editor losing selection
  });
}

// rteExec / rteBlock / rteInsertLink / rteUnlink / rteInsertVideo / rteTidy live in js/admin.js.

 // 1MB


/* ── Keep legacy about content functions so nothing breaks ── */
let ABOUT_CONTENT={title:'About SignBiz',body:''};
async function loadAboutContent(){
  // Migrated — load the new sub-page system instead
  await loadAboutSubContent();
}
function renderAboutView(){}
window.enterAboutEdit=function(){};
window.cancelAboutEdit=function(){};
window.saveAboutContent=async function(){};

// Admin "Feedback" tab — only ever needs the written comments (the things that
// actually require moderation: hide/show, reply, delete). Plain star ratings
// with no text live in the separate `feedback` collection and don't show up
// here individually — there's nothing to moderate on a bare number.
async function loadFeedback(){
  try{
    const snap = await getDocs(query(collection(db,'feedbackComments'), orderBy('ts','desc')));
    FEEDBACKS = snap.docs.map(d=>({id:d.id,...d.data()}));
  }catch(err){ console.error('loadFeedback failed (check Firestore rules):', err); FEEDBACKS=[]; }
}

// Load feedback for one sign: ratings (public, average-only) and comments
// (private unless isPublic, except admins see everything) now live in two
// separate collections — see firestore.rules. Each query is scoped to this
// signId (instead of pulling the whole collection down and filtering in JS),
// and the non-admin comments query adds `where('isPublic','==',true)`
// because Firestore can only allow a *list* query when it can prove every
// possible result satisfies the security rule — an unfiltered query can't
// prove that, so it would be rejected outright for non-admins.
//
// Every item is tagged with _kind so renderFeedbackSection can tell a
// dedicated rating doc apart from a comment's own (display-only) rating
// field — without that, a logged-in user's rating+comment submitted
// together would count twice toward the average.
// Reads are cached for the rest of the visit: opening the same sign again
// (Previous/Next, back from search, switching tabs) costs nothing. Pass
// force=true after this visitor posts something, so they see it.
//
// Star ratings are summarised with ONE aggregation query (count + average),
// billed as 1 read per 1,000 ratings, instead of downloading every rating doc
// (1 read EACH). If the aggregation isn't available or fails (e.g. Firestore
// asks for an index — the console error then contains a one-click link to
// create it), it falls back to the old way so the stars still show.
const feedbackLoadedAt={}; // signId → true once loaded this visit
async function loadRatingStats(signId){
  const ratingsQ=query(collection(db,'feedback'), where('signId','==',signId));
  const {getAggregateFromServer, count, average}=FirestoreNS;
  if(typeof getAggregateFromServer==='function' && typeof count==='function' && typeof average==='function'){
    try{
      const snap=await getAggregateFromServer(ratingsQ,{n:count(), avg:average('rating')});
      const d=snap.data();
      return {count:Number(d.n)||0, avg:(typeof d.avg==='number' && isFinite(d.avg))?d.avg:0};
    }catch(err){
      console.warn('Rating aggregation failed — falling back to reading each rating. If the message below has a link, open it to create the index Firestore needs:', err);
    }
  }
  const docs=(await getDocs(ratingsQ)).docs.map(d=>d.data()).filter(f=>typeof f.rating==='number' && f.rating>0);
  return {count:docs.length, avg:docs.length?docs.reduce((s,f)=>s+f.rating,0)/docs.length:0};
}
async function loadFeedbackForSign(signId, force=false){
  if(!force && feedbackLoadedAt[signId]) return feedbackBySign[signId]||[];
  try{
    const commentsQ = isAdmin
      ? query(collection(db,'feedbackComments'), where('signId','==',signId))
      : query(collection(db,'feedbackComments'), where('signId','==',signId), where('isPublic','==',true));
    const [stats, commentsSnap] = await Promise.all([loadRatingStats(signId), getDocs(commentsQ)]);
    const comments = commentsSnap.docs.map(d=>({id:d.id,...d.data(), _kind:'comment'}))
      .sort((a,b)=>(b.ts||0)-(a.ts||0));
    ratingStatsBySign[signId]=stats;
    feedbackBySign[signId]=comments;
    feedbackLoadedAt[signId]=true;
    return comments;
  }catch(err){
    console.error('loadFeedbackForSign failed:',err);
    feedbackBySign[signId]=feedbackBySign[signId]||[];
    return feedbackBySign[signId];
  }
}
// Who can see private comments changed (sign in / out) — forget what was cached.
function resetFeedbackCache(){
  feedbackBySign={}; ratingStatsBySign={};
  Object.keys(feedbackLoadedAt).forEach(k=>delete feedbackLoadedAt[k]);
}

/* ══ AUTH ══ */
const AUTH_ERROR_TEXT={
  'auth/invalid-credential':'Incorrect email or password.',
  'auth/wrong-password':'Incorrect email or password.',
  'auth/user-not-found':'Incorrect email or password.',
  'auth/invalid-email':'Please enter a valid email address.',
  'auth/missing-password':'Please enter your password.',
  'auth/too-many-requests':'Too many attempts. Please wait a few minutes and try again.',
  'auth/network-request-failed':'Network error. Check your connection and try again.'
};
window.loginEmail_pw=async function(){
  const e=document.getElementById('loginEmail').value.trim(), p=document.getElementById('loginPassword').value;
  const err=document.getElementById('loginError'); err.style.display='none';
  try{ await signInWithEmailAndPassword(auth,e,p); } catch(ex){ err.textContent=AUTH_ERROR_TEXT[ex&&ex.code]||'Could not sign in. Please try again.'; err.style.display='block'; }
};
window.loginGoogle=async function(){ try{ await signInWithPopup(auth,gp); }catch(ex){ showToast('Google error: '+ex.message); } };
window.cancelLogin=function(){ showPage('dict'); };
// "Staff login" in the footer: open the sign-in page and put the cursor in the Email box
// (otherwise keyboard focus would stay down in the footer, off screen).
window.openStaffLogin=function(){ showPage('login'); setTimeout(()=>document.getElementById('loginEmail')?.focus(),60); };
window.doLogout=async function(){ await signOut(auth); isAdmin=false; showToast('Signed out'); };

// Manual escape hatch for Main Admin — normally the snapshot rebuilds
// itself automatically after every save (see regeneratePublicSnapshot()
// call sites), so this button should rarely be needed. Useful for: the
// very first deploy (publicSnapshot doesn't exist yet), or self-healing
// after a failed background rebuild (e.g. a save succeeded but the
// snapshot write silently failed due to a transient network error).
window.manualRebuildSnapshot=async function(){
  showSaving(true);
  try{
    await loadAll(); // fresh direct read of all 8 collections (also starts a snapshot rebuild)
    // Wait for the actual rebuilds — this used to say "rebuilt" even when they failed.
    const [okDict, okSite]=await Promise.all([regeneratePublicSnapshot(), regenerateSiteSnapshot()]);
    if(okDict && okSite) showToast('Public snapshot rebuilt from the latest data.');
    else showToast('⚠ Rebuild did not fully succeed — see the message above or the browser console.', 9000);
    buildFilterPanel(); buildFilterTags(); buildHsGrid(); doFilter();
    if(document.getElementById('pageAdmin')?.classList.contains('active')) ADMIN?.renderAdminTable();
  }catch(err){
    console.error(err);
    showToast('⚠ Could not rebuild snapshot. Check the console for details.');
  }
  showSaving(false);
};

// Lightweight Google sign-in used from inside the comment box (not the admin login page)
window.loginGoogleForComment=async function(signId){
  try{ await signInWithPopup(auth,gp); }
  catch(ex){ showToast('Google sign-in failed: '+ex.message); return; }
  // After login, re-render the detail panel so the comment box updates
  const w=WORDS.find(x=>x.id===signId); if(w) renderDetail(w);
};

// Returns the admins/{email} doc data if the user is an admin, else null.
async function checkAdminDoc(user){
  if(!user||!user.email) return null;
  try{
    const snap=await getDoc(doc(db,'admins',user.email));
    return snap.exists() ? snap.data() : null;
  }catch(err){ console.error('Admin check failed:',err); return null; }
}

// onAuthStateChanged can fire again (token refresh, quick sign-out/in) while an earlier run is
// still awaiting Firestore; without a sequence check the OLDER run could finish last and
// overwrite the newer user's role flags.
let authSeq=0;
onAuthStateChanged(auth, async user=>{
  const mySeq=++authSeq;
  await waitForAppCheckReady();
  if(mySeq!==authSeq) return;
  currentUser=user;
  const adminData = user ? await checkAdminDoc(user) : null;
  if(mySeq!==authSeq) return;
  isAdmin = !!adminData && (adminData.role==='main' || adminData.role==='staff');
  isMainAdmin = !!adminData && adminData.role==='main';
  isResearcher = !!adminData && adminData.role==='researcher';
  adminName = adminData?.name || user?.displayName || user?.email || '';
  // Admins need the admin tools (js/admin.js) before anything below draws admin UI.
  if(isAdmin){
    try{ await loadAdminTools(); }
    catch(err){ console.error('Could not load the admin tools:',err); showToast('⚠ Could not load the admin tools. Please refresh the page.'); }
    if(mySeq!==authSeq) return;
  }
  // ELAN sign-data (signData collection) is consent-restricted research
  // data — only fetch it for roles Firestore rules actually allow to read
  // it. Everyone else (including logged-out visitors) keeps an empty
  // SIGN_DATA, which is exactly what all the SIGN_DATA-consuming UI
  // (edit-form auto-fill, the "View Data" modal, the ELAN import tab) is
  // already gated behind anyway.
  if(isAdmin || isResearcher){
    const sd = await loadSignData();
    if(mySeq!==authSeq) return;
    SIGN_DATA = sd;
  } else {
    SIGN_DATA = {};
  }
  // Only Main Admin ever reads pendingReviews (see firestore.rules), so only
  // Main Admin gets the realtime listener — everyone else stays unsubscribed,
  // and logging out (or losing Main Admin status) tears it down immediately.
  if(isMainAdmin) ADMIN?.subscribePendingReviews(); else ADMIN?.unsubscribePendingReviews();
  adminReadState = {
    lastSeenFeedbackTs: adminData?.lastSeenFeedbackTs || 0,
    lastSeenContactsTs: adminData?.lastSeenContactsTs || 0,
    ignoredFeedbackIds: adminData?.ignoredFeedbackIds || [],
    ignoredContactIds: adminData?.ignoredContactIds || []
  };
  await loadUserPrefs();
  if(mySeq!==authSeq) return;
  if(!isAdmin){
    // Signed out (or a non-admin signed in): drop anything an admin session loaded —
    // private feedback comments and contact-form messages (names/emails) — from memory AND the DOM.
    FEEDBACKS=[]; CONTACTS=[];
    ['fbAdminList','contactAdminList'].forEach(id=>{ const el=document.getElementById(id); if(el) el.innerHTML=''; });
  }
  if(user && !adminData && !user.emailVerified && user.providerData.some(p=>p.providerId==='password')){
    // firestore.rules require a VERIFIED email for admin/researcher access, so an unverified
    // password account silently looked like a normal visitor before.
    showToast('Your email address is not verified yet — verify it to use admin or researcher features.');
  }
  const uEl=document.getElementById('headerUser'), aBtn=document.getElementById('adminNavBtn'),
        lBtn=document.getElementById('footerLoginLine'), oBtn=document.getElementById('logoutBtn'),   // Staff login: in the footer
        rBtn=document.getElementById('rebuildSnapshotBtn');
  if(user){
    const roleBadge = isMainAdmin ? `<span style="font-size:10px;padding:2px 7px;border-radius:20px;background:rgba(255,255,255,0.25);color:white;font-weight:600;">Main Admin</span>`
      : isAdmin ? `<span style="font-size:10px;padding:2px 7px;border-radius:20px;background:rgba(255,255,255,0.2);color:white;font-weight:600;">Staff</span>`
      : isResearcher ? `<span style="font-size:10px;padding:2px 7px;border-radius:20px;background:rgba(255,255,255,0.15);color:white;font-weight:600;">Researcher</span>`
      : '';
    uEl.style.display='flex';
    uEl.innerHTML=(user.photoURL?`<img src="${esc(user.photoURL)}"/>`:`<i class="ti ti-user-circle"></i>`)+`<span>${esc(user.displayName||user.email)}</span>${roleBadge}`;
    aBtn.style.display=isAdmin?'flex':'none';
    if(rBtn) rBtn.style.display=isMainAdmin?'flex':'none';
    if(lBtn) lBtn.style.display='none'; oBtn.style.display='flex';
    if(document.getElementById('pageLogin').classList.contains('active')) showPage('dict');
  } else {
    uEl.style.display='none'; aBtn.style.display='none'; if(lBtn) lBtn.style.display=''; oBtn.style.display='none';
    if(rBtn) rBtn.style.display='none';
    if(document.getElementById('pageAdmin').classList.contains('active')) showPage('dict');
  }
  // Signing in or out changes which comments may be seen (admins see private
  // ones) — drop the per-visit feedback cache and reload the open sign's.
  resetFeedbackCache();
  // Refresh detail panel (feedback box depends on login state) and admin tables
  if(activeWord){
    const w=WORDS.find(x=>x.id===activeWord);
    if(w){ renderDetail(w); const id=w.id; loadFeedbackForSign(id).then(()=>{ if(activeWord===id) renderDetail(w); }); }
  }
  if(document.getElementById('pageAdmin').classList.contains('active')) (dataLoadedPromise||Promise.resolve()).then(ADMIN?.renderAdminTable);
  rerenderActiveLandingSurface();
  renderHeaderNav();
  // Refresh About Us edit buttons visibility
  renderAboutTabBar();
  ABOUT_SUB_DEFS.forEach(d=>{
    const btn=document.getElementById('asEditBtn_'+d.key);
    if(btn) btn.style.display=isAdmin?'flex':'none';
  });
  renderContactView();
  if(document.getElementById('pageResources')?.classList.contains('active')) showResSub(document.body.dataset.resSubpage||'webinars');
  if(isMainAdmin) ADMIN?.refreshReviewBadge();
  if(isAdmin){ ADMIN?.refreshFeedbackBadge(); ADMIN?.refreshContactsBadge(); (dataLoadedPromise||Promise.resolve()).then(ADMIN?.refreshRelatedBadge); }
  // First admin visit after this update (or after the bundle went missing): build it.
  if(isAdmin) (siteSnapshotLoaded||Promise.resolve(false)).then(ok=>{ if(!ok && !SITE_CACHE) regenerateSiteSnapshot(); });
});

/* ══ PAGE ROUTING ══ */
/* ══ MOBILE HEADER: hamburger nav drawer + search toggle ══ */
window.toggleMobileMenu=function(){
  const nav=document.getElementById('headerNav');
  const overlay=document.getElementById('mobileNavOverlay');
  if(!nav) return;
  const opening=!nav.classList.contains('mobile-open');
  nav.classList.toggle('mobile-open',opening);
  if(overlay) overlay.classList.toggle('show',opening);
  document.querySelector('.mobile-menu-btn')?.setAttribute('aria-expanded',String(opening));
  if(opening) setTimeout(()=>nav?.querySelector('[tabindex="0"]')?.focus(),0); // keyboard users land in the menu
};
window.closeMobileMenu=function(){
  const nav=document.getElementById('headerNav');
  const overlay=document.getElementById('mobileNavOverlay');
  if(nav) nav.classList.remove('mobile-open');
  if(overlay) overlay.classList.remove('show');
  document.querySelector('.mobile-menu-btn')?.setAttribute('aria-expanded','false');
};
window.toggleMobileSearch=function(){
  const btn=document.getElementById('mobileSearchBtn');
  // Tablet / zoomed-in desktop: the 🔍 opens a small search box under the header.
  if(window.innerWidth>768 && document.documentElement.classList.contains('hdr-search-pop')){
    const pop=document.querySelector('.header-search'); if(!pop) return;
    if(pop.classList.contains('pop-open')){ window.closeSearchPop(true); return; }
    const h=document.getElementById('mainHeader').getBoundingClientRect(), r=btn.getBoundingClientRect();
    pop.style.right=Math.max(8,Math.round(h.right-r.right))+'px';
    pop.classList.add('pop-open'); btn?.setAttribute('aria-expanded','true');
    document.getElementById('globalSearch').focus();
    return;
  }
  const bar=document.getElementById('mobileSearchBar');
  if(!bar) return;
  const opening=!bar.classList.contains('show');
  bar.classList.toggle('show',opening);
  btn?.setAttribute('aria-expanded',String(opening));
  if(opening) document.getElementById('mobileGlobalSearch').focus();
};
// Closes the tablet pop-up search box (the typed text, and the list filter it sets, are kept).
window.closeSearchPop=function(returnFocus){
  const pop=document.querySelector('.header-search'); if(!pop || !pop.classList.contains('pop-open')) return;
  pop.classList.remove('pop-open'); pop.style.right='';
  if(typeof closeAcDropdown==='function') closeAcDropdown();
  const btn=document.getElementById('mobileSearchBtn'); btn?.setAttribute('aria-expanded','false');
  if(returnFocus) btn?.focus();
};
// The mobile search bar is a separate input from the desktop header
// search (different element so it can be hidden/shown independently),
// so keep both in sync and reuse the same doFilter() pipeline.
window.syncMobileSearch=function(val){
  const desktop=document.getElementById('globalSearch');
  if(desktop) desktop.value=val;
  doFilter();
  renderMobileAcDropdown(val.trim());
};

/* ══ ADDRESSES (URLs) FOR EVERY PAGE ══
     /                                        Topics (home)
     /?page=dictionary                        Dictionary, all signs
     /?page=dictionary&topic=preparing-your-taxes
     /?sign=tax-audit   /?sign=accident-2     one word
     /?page=financial-literacy-lessons        a category page (any custom category)
     /?page=financial-literacy-lessons&book=bus-250
     /?page=financial-literacy-lessons&book=bus-250&chapter=chapter-8[&sign=…]
     /?page=resources&tab=news   /?page=about-us&tab=mission   /?page=contact
   The address is worked out from the current screen after each click (syncUrl), and
   read back when a link is opened or Back/Forward is pressed (restoreFromUrl). */
let _urlReady=false, _urlRestoring=false, _urlQueued=false;
function urlSlug(s){
  return String(s??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
}
function signSlug(w){ return urlSlug(w&&w.en) || String((w&&w.id)||''); }
function findWordBySignParam(v){
  v=String(v||'');
  return WORDS.find(x=>String(x.id)===v) || WORDS.find(x=>signSlug(x)===v.toLowerCase()) || null;
}
function aboutTabSlug(key){ return key==='contact_sub' ? 'contact' : String(key||'').replace(/^custom_/,'').replace(/_/g,'-'); }
function bookSlug(b){ return urlSlug(b&&b.title) || String((b&&b.id)||''); }
function categorySlug(cf){ return urlSlug(cf&&cf.name) || String((cf&&cf.id)||''); }
function currentUrlState(){
  const p=new URLSearchParams();
  const act=document.querySelector('.page.active')?.id||'';
  if(act==='pageDict'){
    const ref=DICT_CONTEXT&&DICT_CONTEXT.optionRef;
    if(ref){
      const cf=CUSTOM_FIELDS.find(f=>f.id===ref.fieldId);
      const opt=CUSTOM_OPTIONS.find(o=>o.fieldId===ref.fieldId && o.value===ref.value);
      p.set('page', cf?categorySlug(cf):'dictionary');
      const bk=cf&&opt&&booksOf(cf).find(b=>b.id===opt.bookId);
      if(bk) p.set('book', bookSlug(bk));
      p.set('chapter', urlSlug(ref.value));
    } else if(DICT_CONTEXT&&DICT_CONTEXT.title){
      p.set('page','dictionary'); p.set('topic', urlSlug(DICT_CONTEXT.title));
    } else p.set('page','dictionary');
    const w=activeWord && WORDS.find(x=>x.id===activeWord);
    if(w){ p.set('sign', signSlug(w)); if(p.get('page')==='dictionary' && !p.get('topic')) p.delete('page'); }
  } else if(act==='pageCategoryOptions'){
    const cf=CUSTOM_FIELDS.find(f=>f.id===activeCatOptFieldId);
    if(cf){
      p.set('page', categorySlug(cf));
      if(catOptActiveBook){
        const bk=booksOf(cf).find(b=>b.id===catOptActiveBook);
        p.set('book', catOptActiveBook===BOOK_NONE ? 'other' : (bk?bookSlug(bk):catOptActiveBook));
      }
    }
  } else if(act==='pageAboutUs'){ p.set('page','about-us'); p.set('tab', aboutTabSlug(aboutCurrentSub||'mission')); }
  else if(act==='pageResources'){ p.set('page','resources'); p.set('tab', document.body.dataset.resSubpage||'webinars'); }
  else if(act==='pageContact'){ p.set('page','contact'); }
  // Topics (home), Login and Manage keep the plain address.
  const qs=p.toString();
  return location.pathname+(qs?'?'+qs:'');
}
// Called after every navigation; several calls in one click make one history entry.
function syncUrl(){
  if(!_urlReady || _urlRestoring || _urlQueued) return;
  _urlQueued=true;
  Promise.resolve().then(()=>{
    _urlQueued=false;
    if(_urlRestoring) return;
    try{
      const next=currentUrlState();
      if(next!==location.pathname+location.search) history.pushState({signbiz:1},'',next);
    }catch(e){}
  });
}
function setSignUrl(){ syncUrl(); }
// Open whatever the address points to (a shared link, or Back/Forward).
async function restoreFromUrl(){
  _urlRestoring=true;
  try{
    const q=new URLSearchParams(location.search);
    const page=(q.get('page')||'').toLowerCase(), tab=(q.get('tab')||'').toLowerCase();
    const sign=q.get('sign'), topic=q.get('topic'), book=q.get('book'), chapter=q.get('chapter');
    const w=(sign && /^[A-Za-z0-9_-]{1,200}$/.test(sign)) ? findWordBySignParam(sign) : null;
    const cf=page ? CUSTOM_FIELDS.find(f=>categorySlug(f)===page || f.id===page) : null;
    if(cf && chapter){
      const opt=CUSTOM_OPTIONS.find(o=>o.fieldId===cf.id && urlSlug(o.value)===chapter);
      if(opt) goToCategoryOption(cf.id, opt.value); else showPage('catopt', cf.id);
    } else if(cf){
      const bk=!book ? null : (book==='other' ? {id:BOOK_NONE} : booksOf(cf).find(b=>bookSlug(b)===book || b.id===book || b.key===book));
      if(bk){ catOptActiveBook=bk.id; catOptKeepBook=true; }
      showPage('catopt', cf.id);
    } else if(topic){
      const t=TOPICS.find(t=>urlSlug(t.value)===topic);
      if(t) goToTopic(t.value); else showPage('dict');
    } else if(page==='dictionary' || page==='dict' || w){ showPage('dict'); }
    else if(page==='about-us' || page==='aboutus' || page==='about'){
      const d=allAboutDefs().find(d=>aboutTabSlug(d.key)===tab || d.key===tab);
      showPage('aboutus', d ? d.key : 'mission');
    }
    else if(page==='resources'){ showPage('resources', tab==='news' ? 'news' : 'webinars'); }
    else if(page==='contact'){ showPage('contact'); }
    else { showPage('topics'); }
    if(w) await selectWord(w.id);
  }catch(e){ console.warn('could not open this address', e); }
  finally{ _urlRestoring=false; }
  try{ history.replaceState({signbiz:1},'',currentUrlState()); }catch(e){}
}
window.addEventListener('popstate',()=>{ if(_urlReady) restoreFromUrl(); });
window.showPage=function(p,extra){
  syncUrl();
  if(p==='admin'&&!isAdmin){ showPage('login'); return; }
  // The old stand-alone Contact page is now the About us › Contact tab (one form, so the
  // form's labels and the message that is sent always belong to the form on screen).
  if(p==='contact'){ showPage('aboutus','contact_sub'); return; }
  closeMobileMenu();
  // Reset scroll position — otherwise navigating from something scrolled
  // partway down (e.g. a Topic card near the bottom of a long Topics
  // grid) leaves the new page's window scroll wherever it happened to be,
  // instead of starting at the top like a normal page navigation should.
  window.scrollTo(0,0);
  document.getElementById('wordList')?.scrollTo(0,0);
  document.getElementById('rightPanel')?.scrollTo(0,0);
  document.querySelectorAll('.page').forEach(el=>el.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(el=>el.classList.remove('active'));
  if(p!=='catopt') activeCatOptFieldId=null;
  // Search bar only appears on the Dictionary page
  const searchWrap=document.querySelector('.header-search');
  const mobileSearchBtn=document.getElementById('mobileSearchBtn');
  const mobileSearchBar=document.getElementById('mobileSearchBar');
  const showSearch=(p==='dict');
  if(searchWrap) searchWrap.classList.toggle('hs-visible',showSearch);
  if(mobileSearchBtn) mobileSearchBtn.style.display=showSearch?'flex':'none';
  if(!showSearch) window.closeSearchPop?.(false);
  if(!showSearch && mobileSearchBar) mobileSearchBar.classList.remove('show');
  // Leaving the Dictionary clears a half-typed search, so coming back shows the full list
  // (the list is filtered again by doFilter() when the Dictionary opens).
  if(!showSearch){
    ['globalSearch','mobileGlobalSearch'].forEach(id=>{ const el=document.getElementById(id); if(el) el.value=''; });
    if(typeof closeAcDropdown==='function') closeAcDropdown();
  }
  if(p==='login'){ document.getElementById('pageLogin').classList.add('active'); }
  else if(p==='topics'){ document.getElementById('pageTopics').classList.add('active'); document.querySelectorAll('.nav-item[data-page="topics"]').forEach(el=>el.classList.add('active')); (dataLoadedPromise||Promise.resolve()).then(renderTopicsLanding); }
  else if(p==='catopt'){
    if(!catOptKeepBook) catOptActiveBook=null; // arriving from the nav/landing → show the books first
    catOptKeepBook=false;
    activeCatOptFieldId=extra||null;
    document.getElementById('pageCategoryOptions').classList.add('active');
    document.querySelectorAll('.nav-item[data-page="topics"]').forEach(el=>el.classList.add('active'));
    if(extra) document.querySelectorAll(`.nav-item[data-page="catopt"][data-field-id="${extra}"]`).forEach(el=>el.classList.add('active'));
    if(extra) (dataLoadedPromise||Promise.resolve()).then(()=>renderCategoryOptionsPage(extra));
  }
  else if(p==='dict'){
    document.getElementById('pageDict').classList.add('active');
    document.querySelectorAll('.nav-item[data-page="dict"]').forEach(el=>el.classList.add('active'));
    // Entering the Dictionary with no context token (i.e. not via
    // goToTopic/goToCategoryOption, which pass extra:'keep-context')
    // means someone landed here directly — e.g. the nav bar's own
    // "Dictionary" item — so it's the unfiltered "All signs" view: no
    // context bar, AND no leftover filter from whatever was clicked
    // last time. Clearing DICT_CONTEXT alone isn't enough — the actual
    // filter dropdowns (like f_topic) stay set until resetFilters()
    // runs, otherwise the list still looks pre-filtered even with the
    // bar hidden.
    if(extra!=='keep-context'){ DICT_CONTEXT=null; resetFilters(); closeAdvPanel(); clearDetailPanel(); }
    renderDictContextBar();
    // On mobile, always land on the list view (not a leftover detail
    // view from a previous visit) when arriving at the Dictionary page.
    showMobileWordList();
  }
  else if(p==='admin'){
    document.getElementById('pageAdmin').classList.add('active'); window.switchAdminTab?.('signs');
    const searchInput=document.getElementById('adminSearchInput');
    if(searchInput) searchInput.value='';
    adminTablePage=1;
    const tbody=document.getElementById('adminTbody');
    if(tbody && !tbody.children.length) tbody.innerHTML='<tr><td colspan="7" style="font-size:12px;color:var(--text3);padding:12px;">Loading…</td></tr>';
    (dataLoadedPromise||Promise.resolve()).then(ADMIN?.renderAdminTable);
    const reviewTab=document.getElementById('atReview');
    if(reviewTab){ reviewTab.style.display=isMainAdmin?'flex':'none'; }
    if(isMainAdmin) ADMIN?.refreshReviewBadge();
    if(isAdmin){ ADMIN?.refreshFeedbackBadge(); ADMIN?.refreshContactsBadge(); }
  }
  else if(p==='aboutus'){ 
    document.getElementById('pageAboutUs').classList.add('active'); 
    document.querySelectorAll('.nav-item[data-page="aboutus"]').forEach(el=>el.classList.add('active'));
    const sub=extra||'mission';
    document.body.dataset.aboutSubpage=sub;
    showAboutSub(sub);
    renderHeaderNav();
  }
  else if(p==='resources'){
    document.getElementById('pageResources').classList.add('active');
    showResSub(extra==='news'?'news':'webinars');
  }
  else if(p==='contact'){ document.getElementById('pageContact').classList.add('active'); document.querySelectorAll('.nav-item[data-page="contact"]').forEach(el=>el.classList.add('active')); renderContactView(); }
  updateDocTitle(p,extra);
  document.querySelectorAll('#headerNav .nav-item[data-kb]').forEach(el=>{ if(el.classList.contains('active')) el.setAttribute('aria-current','page'); else el.removeAttribute('aria-current'); });
};
// Browser-tab title (also the first thing a screen reader says on a new page).
function updateDocTitle(p,extra){
  let t='';
  if(p==='dict'){ const w=activeWord&&WORDS.find(x=>x.id===activeWord); t=w?`${w.en} — ASL sign`:'Dictionary'; }
  else if(p==='catopt') t='Topics';
  else if(p==='aboutus'){ const d=allAboutDefs().find(x=>x.key===(extra||'mission')); t=d?.label||'About us'; }
  else if(p==='resources') t=extra==='news'?'News':'Webinars';
  else if(p==='contact') t='Contact us';
  else if(p==='login') t='Sign in';
  else if(p==='admin') t='Admin';
  setDocTitle(t);
}


// The site itself isn't fully bilingual (only each sign's own EN/ES fields
// are), but the search box's static UI text — placeholder + "no results" —
// was hardcoded to English and never updated when switching to Spanish, even
// though the search logic itself already matches against w.es. This wires
// those specific strings to currentLang; it's not a full i18n system.
const SEARCH_I18N={
  en:{placeholder:'Search signs...', noResults:'No signs match your filters.'},
  es:{placeholder:'Buscar señas...', noResults:'Ninguna seña coincide con tus filtros.'}
};
function applySearchLangText(){
  const t=SEARCH_I18N[currentLang]||SEARCH_I18N.en;
  const d=document.getElementById('globalSearch'); if(d) d.placeholder=t.placeholder;
  const m=document.getElementById('mobileGlobalSearch'); if(m) m.placeholder=t.placeholder;
}

function esNoticeAcked(){ try{ return localStorage.getItem('signbiz_es_notice_ack')==='1'; }catch(e){ return false; } }
window.setLang=function(lang){
  const wasEn = currentLang==='en';
  currentLang=lang;
  document.querySelectorAll('.lang-btn').forEach((b,i)=>b.classList.toggle('active',(i===0&&lang==='en')||(i===1&&lang==='es')));
  applySearchLangText();
  doFilter();
  if(activeWord){ const w=WORDS.find(x=>x.id===activeWord); if(w) renderDetail(w); }
  // Auto-show the Spanish-translation notice the first time someone
  // switches INTO Spanish (en→es), unless they've already acknowledged
  // it before on this browser. Switching to English never triggers it —
  // English speakers are the default audience and don't need the notice.
  // Re-switching es→es (clicking ES again while already on ES) also
  // doesn't re-trigger it; only a fresh en→es transition does.
  if(lang==='es' && wasEn && !esNoticeAcked()){
    showEsNotice();
  } else if(lang==='en'){
    hideEsNotice();
  }
};

// Manual trigger (the info icon next to ES) always shows the notice,
// regardless of whether it's been acknowledged before — someone might
// want to re-read it on purpose.
window.showEsNotice=function(){
  document.getElementById('esNoticePop')?.classList.add('show');
};
window.hideEsNotice=function(){
  document.getElementById('esNoticePop')?.classList.remove('show');
};
window.ackEsNotice=function(){
  try{ localStorage.setItem('signbiz_es_notice_ack','1'); }catch(e){ /* storage blocked (private mode) — just close it */ }
  hideEsNotice();
};
// Clicking anywhere outside the popover (and outside the language
// toggle itself, whose own buttons already handle their own clicks)
// closes it without acknowledging — so the notice will still auto-show
// next time, same as if they'd never seen it. Only the explicit button
// inside the popover counts as acknowledgement.
document.addEventListener('click', e=>{
  const pop=document.getElementById('esNoticePop');
  if(!pop || !pop.classList.contains('show')) return;
  if(e.target.closest('.lang-toggle')) return;
  hideEsNotice();
});

/* ══ HANDSHAPE STRIP ══ */
function buildHsGrid(){
  const grid=document.getElementById('hsGrid'); grid.innerHTML='';
  grid.setAttribute('role','group'); grid.setAttribute('aria-label','Browse by handshape');
  const contextWords=visibleWords().filter(w=>wordMatchesFilters(w,{skipAZ:true}));
  const handSet=new Set(contextWords.flatMap(w=>Array.isArray(w.hand)?w.hand:(w.hand?[w.hand]:[])));
  HANDSHAPES.forEach(h=>{
    const l=h.value;
    const has=handSet.has(l);
    const clickable=has||activeAZ===l; // always allow deselecting the currently-active letter, even if it's since become empty
    const cell=document.createElement('div');
    cell.className='hs-cell'+(activeAZ===l?' active':'')+(clickable?'':' disabled');
    cell.style.opacity=has?'1':'0.35';
    if(!clickable) cell.title=`No signs for "${l}" in this view`;
    if(h.image){ const img=document.createElement('img'); img.src=h.image; img.alt=l; cell.appendChild(img); }
    else { const sp=document.createElement('span'); sp.className='hs-letter'; sp.textContent=l; cell.appendChild(sp); }
    const badge=document.createElement('span'); badge.className='hs-badge'; badge.textContent=l; badge.setAttribute('aria-hidden','true'); cell.appendChild(badge);
    cell.setAttribute('role','button'); // its name is the letter (picture alt text or the letter itself)
    cell.setAttribute('aria-pressed',String(activeAZ===l));
    if(clickable){ cell.tabIndex=0; cell.setAttribute('data-kb',''); } else cell.setAttribute('aria-disabled','true');
    cell.onclick=()=>{ if(!clickable) return; setAZ(activeAZ===l?null:l); };
    cell.addEventListener('dblclick',()=>{
      if(!currentUser) return; // admin image-upload shortcut stays available regardless of clickable, so admins can still manage handshape images for letters with no current signs
      const inp=document.createElement('input'); inp.type='file'; inp.accept='image/*';
      inp.onchange=async e=>{ const f=e.target.files[0]; if(!f) return; await uploadHandshapeImage(h,f); };
      inp.click();
    });
    grid.appendChild(cell);
  });
  document.getElementById('hsAllBtn').classList.toggle('active',activeAZ===null);
}
window.setAZ=function(l){ activeAZ=l; buildHsGrid(); doFilter(); };
function fileToB64(f){ return new Promise(res=>{ const r=new FileReader(); r.onload=e=>res(e.target.result); r.readAsDataURL(f); }); }
// Handshape pictures are shown at ~40–80 px but used to be stored at full size,
// and ALL of them live in one snapshot doc capped at 1 MiB. Resize to at most
// 240 px; keep PNG (transparent background) unless JPEG is much smaller.
const HS_IMG_MAX_SIDE=240;
async function shrinkImageSrc(src, maxSide=HS_IMG_MAX_SIDE){
  const img=await new Promise((res,rej)=>{ const i=new Image(); i.onload=()=>res(i); i.onerror=()=>rej(new Error('Could not read that image.')); i.src=src; });
  const scale=Math.min(1, maxSide/Math.max(img.naturalWidth||1, img.naturalHeight||1));
  const w=Math.max(1,Math.round(img.naturalWidth*scale)), h=Math.max(1,Math.round(img.naturalHeight*scale));
  const c=document.createElement('canvas'); c.width=w; c.height=h;
  c.getContext('2d').drawImage(img,0,0,w,h);
  const png=c.toDataURL('image/png');
  if(png.length<=60000) return png;
  const c2=document.createElement('canvas'); c2.width=w; c2.height=h;
  const x=c2.getContext('2d'); x.fillStyle='#fff'; x.fillRect(0,0,w,h); x.drawImage(img,0,0,w,h);
  const jpg=c2.toDataURL('image/jpeg',0.85);
  return jpg.length<png.length*0.7 ? jpg : png;
}
async function handshapeFileToDataUrl(f){
  if(!/^image\//.test(f.type||'')) throw new Error('Please choose an image file.');
  return shrinkImageSrc(await fileToB64(f));
}
async function uploadHandshapeImage(h, f){
  let b64;
  try{ b64=await handshapeFileToDataUrl(f); }catch(err){ showToast('⚠ '+err.message); return; }
  const ok=await ADMIN?.updateValueDoc('handshapes',h.id,{image:b64});
  if(!ok) return; // don't show a picture that wasn't saved
  h.image=b64; buildHsGrid(); ADMIN?.renderHsMgGrid(); showToast(`Handshape ${h.value} updated`);
}

/* ══ FILTER PANEL ══ */
function builtinCategoryDefs(){
  return [
    {key:'cat',   name:'Category',   arr:CATEGORIES,   field:'cat',   type:'multiselect'},
    {key:'topic', name:'Topic',      arr:TOPICS,       field:'topic', type:'multiselect'},
    {key:'diff',  name:'Difficulty', arr:DIFFICULTIES, field:'diff',  type:'singleselect'},
  ];
}
function customCategoryDefs(){
  return CUSTOM_FIELDS
    .filter(cf=> isAdmin || isResearcher || !cf.researcherOnly)
    .map(cf=>({
      key:'cf_'+cf.id, name:cf.name,
      arr:CUSTOM_OPTIONS.filter(o=>o.fieldId===cf.id),
      field:'cf_'+cf.id, type:cf.type,
      researcherOnly:cf.researcherOnly||false
    }));
}
function allCategoryDefs(){ return [...builtinCategoryDefs(), ...customCategoryDefs()]; }

function buildFilterPanel(){
  const wrap=document.getElementById('filterFieldsWrap'); wrap.innerHTML='';
  function makeSelect(id,label,values){
    const d=document.createElement('div'); d.className='adv-field';
    d.innerHTML=`<label for="${id}">${esc(label)}</label><select id="${id}" onchange="doFilter()"><option value="">All</option></select>`;
    const sel=d.querySelector('select');
    values.forEach(v=>{ const o=document.createElement('option'); o.value=v; o.textContent=v; sel.appendChild(o); });
    return d;
  }
  allCategoryDefs().forEach(def=>{
    // Skip paragraph fields (free text, not filterable) and researcher-only from filter panel for non-researchers/admins
    if(def.type==='paragraph') return;
    if(def.researcherOnly && !isAdmin && !isResearcher) return;
    wrap.appendChild(makeSelect('f_'+def.key, def.name, def.arr.map(x=>x.value)));
  });
  const hands=[...new Set(visibleWords().flatMap(w=>Array.isArray(w.hand)?w.hand:(w.hand?[w.hand]:[])))].sort();
  wrap.appendChild(makeSelect('fHand','Handshape',hands));
  const vd=document.createElement('div'); vd.className='adv-field';
  vd.innerHTML=`<label for="fVid">Videos</label><select id="fVid" onchange="doFilter()"><option value="">All</option><option value="how">Has How-to</option><option value="concept">Has Explanation</option><option value="example">Has Example</option></select>`;
  wrap.appendChild(vd);
}

function buildFilterTags(){
  const el=document.getElementById('filterTags'); el.innerHTML='';
  SPECIAL_TAGS.forEach(t=>{
    const s=document.createElement('span');
    s.className='adv-tag'+(activeSpecial.includes(t.value)?' on':''); s.textContent=t.value;
    s.setAttribute('role','button'); s.tabIndex=0; s.setAttribute('data-kb',''); s.setAttribute('aria-pressed',String(activeSpecial.includes(t.value)));
    s.onclick=()=>{ if(activeSpecial.includes(t.value)) activeSpecial=activeSpecial.filter(x=>x!==t.value); else activeSpecial.push(t.value); s.classList.toggle('on'); s.setAttribute('aria-pressed',String(activeSpecial.includes(t.value))); doFilter(); };
    el.appendChild(s);
  });
}

/* ══ TOPICS LANDING PAGE ══ */
const TOPIC_ICONS=['ti-bulb','ti-briefcase','ti-chart-bar','ti-users','ti-target','ti-currency-dollar','ti-presentation','ti-mail','ti-calendar-event','ti-building','ti-handshake','ti-trending-up'];
function iconFor(str){ let h=0; for(let i=0;i<str.length;i++) h=str.charCodeAt(i)+((h<<5)-h); return TOPIC_ICONS[Math.abs(h)%TOPIC_ICONS.length]; }
let topicsManageMode=false;

// Builds one combined, sorted list of "landing cards": every Topic (shown
// by default — showOnLanding defaults to true if unset) plus any custom
// category that opted in (showOnLanding defaults to false/unset for those,
// since surfacing a custom field like "Region" is optional). Each entry
// carries enough info to render the card AND to write back to the right
// Firestore collection (colName) if it's edited, reordered, or removed.
function landingCardItems(){
  const fromTopics = TOPICS.map(t=>({...t, colName:'topics', field:'topic', kind:'topic'}))
    .filter(t=>t.showOnLanding!==false);
  const fromCustom = CUSTOM_FIELDS.map(cf=>({...cf, value:cf.name, colName:'customFields', field:'cf_'+cf.id, kind:'custom'}))
    .filter(cf=>cf.showOnLanding===true);
  return [...fromTopics, ...fromCustom].sort((a,b)=>(a.order??9999)-(b.order??9999));
}

function countForCard(item){
  if(item.kind==='custom'){
    // A custom-category card represents the whole category, not one
    // option — count signs that have ANY value set for this field.
    return visibleWords().filter(w=>{
      const v=w[item.field];
      return Array.isArray(v) ? v.length>0 : !!v;
    }).length;
  }
  return visibleWords().filter(w=>{
    const v=w[item.field];
    const arr=Array.isArray(v)?v:(v?[v]:[]);
    return arr.includes(item.value);
  }).length;
}

window.renderTopicsLanding=function(){
  const grid=document.getElementById('topicsGrid'); if(!grid) return;
  // "What is SignBiz?" intro: the real number of public signs (the page says "1,100+" until loaded)
  const introCount=document.getElementById('introSignCount');
  const nPublic=WORDS.filter(w=>!w._hidden && !isDraftEntry(w)).length;
  if(introCount && nPublic) introCount.textContent=nPublic.toLocaleString('en-US');
  const toolbar=document.getElementById('topicsToolbar');
  if(toolbar) toolbar.style.display=isAdmin?'flex':'none';
  const editBtn=document.getElementById('topicsHeroEditBtn');
  if(editBtn) editBtn.style.display=isAdmin?'flex':'none';
  const mgBtn=document.getElementById('topicsManageBtn');
  if(mgBtn) mgBtn.innerHTML=topicsManageMode?'<i class="ti ti-check"></i> Done':'<i class="ti ti-adjustments-horizontal"></i> Manage cards';

  const allCard=`<div class="topic-card all-signs" onclick="${topicsManageMode?'':"goToTopic(null)"}"${topicsManageMode?'':' role="button" tabindex="0" data-kb'}>
      <div class="topic-card-icon"><i class="ti ti-list"></i></div>
      <div class="topic-card-name">All signs</div>
      <div class="topic-card-count">${visibleWords().length.toLocaleString('en-US')} sign${visibleWords().length===1?'':'s'}</div>
    </div>`;

  const items=landingCardItems();
  if(!items.length){
    grid.innerHTML=allCard+`<div class="topics-empty-state" style="grid-column:1/-1;"><i class="ti ti-category"></i>No topic cards yet. Add topics, or turn on a custom category, under Manage → Categories &amp; Tags.</div>`;
    return;
  }

  const cards=items.map(item=>{
    const count=countForCard(item);
    const cc=colorFor(item.value);
    const pending=item._pendingReviewId?`<span class="topic-card-pending">Pending removal review</span>`:'';
    const desc=item.description?`<div class="topic-card-desc">${esc(item.description)}</div>`:'';
    if(topicsManageMode){
      return `<div class="topic-card manage-mode${count===0?' topic-card-empty':''}" draggable="true" data-cid="${item.colName}:${item.id}">
        <span class="topic-card-drag-handle"><i class="ti ti-grip-vertical"></i></span>
        <div class="topic-card-icon" style="background:${cc[0]};color:${cc[1]}"><i class="ti ${iconFor(item.value)}"></i></div>
        <div class="topic-card-name">${esc(item.value)}</div>
        <div class="topic-card-count">${count.toLocaleString('en-US')} sign${count===1?'':'s'}</div>
        ${desc}${pending}
        <div class="topic-card-mg-actions">
          <button class="topic-card-mg-btn danger" onclick="event.stopPropagation();removeTopicsCard(${jsStr(item.colName)},${jsStr(item.id)})"><i class="ti ti-eye-off"></i> Remove card</button>
        </div>
      </div>`;
    }
    return `<div class="topic-card${count===0?' topic-card-empty':''}" onclick="${item.kind==='topic'?`goToTopic(${jsStr(item.value)})`:`goToCategoryOptions(${jsStr(item.id)})`}" role="button" tabindex="0" data-kb>
      <div class="topic-card-icon" style="background:${cc[0]};color:${cc[1]}"><i class="ti ${iconFor(item.value)}"></i></div>
      <div class="topic-card-name">${esc(item.value)}</div>
      <div class="topic-card-count">${count.toLocaleString('en-US')} sign${count===1?'':'s'}</div>
      ${desc}
    </div>`;
  }).join('');
  grid.innerHTML=allCard+cards;
  if(topicsManageMode) wireTopicsDrag();
};

// Drag-to-reorder is display-only (like handshapes) — it writes straight
// through for everyone, no review queue. Only removing a card is gated.
function wireTopicsDrag(){
  const grid=document.getElementById('topicsGrid');
  let dragSrc=null;
  grid.querySelectorAll('.topic-card[draggable="true"]').forEach(cell=>{
    cell.addEventListener('dragstart', e=>{ dragSrc=cell.dataset.cid; cell.classList.add('dragging'); e.dataTransfer.effectAllowed='move'; });
    cell.addEventListener('dragend', ()=>{ cell.classList.remove('dragging'); grid.querySelectorAll('.topic-card').forEach(c=>c.classList.remove('drag-over')); });
    cell.addEventListener('dragover', e=>{ e.preventDefault(); if(cell.dataset.cid!==dragSrc) cell.classList.add('drag-over'); });
    cell.addEventListener('dragleave', ()=>{ cell.classList.remove('drag-over'); });
    cell.addEventListener('drop', async e=>{
      e.preventDefault(); cell.classList.remove('drag-over');
      if(!dragSrc || dragSrc===cell.dataset.cid) return;
      await reorderTopicsCards(dragSrc, cell.dataset.cid);
    });
  });
}

async function reorderTopicsCards(srcCid, tgtCid){
  const items=landingCardItems();
  const srcIdx=items.findIndex(i=>`${i.colName}:${i.id}`===srcCid);
  const tgtIdx=items.findIndex(i=>`${i.colName}:${i.id}`===tgtCid);
  if(srcIdx===-1||tgtIdx===-1) return;
  const [moved]=items.splice(srcIdx,1);
  const newTgtIdx=items.findIndex(i=>`${i.colName}:${i.id}`===tgtCid);
  items.splice(newTgtIdx,0,moved);
  showSaving(true);
  try{
    const batch=writeBatch(db);
    items.forEach((it,i)=>{
      it.order=i;
      const arr = it.colName==='topics' ? TOPICS : CUSTOM_FIELDS;
      const live=arr.find(x=>x.id===it.id); if(live) live.order=i;
      batch.set(doc(db,it.colName,it.id), {order:i}, {merge:true});
    });
    await batch.commit();
  }catch(err){ console.error(err); showToast('⚠ Could not save new order.'); }
  showSaving(false);
  renderTopicsLanding();
}

window.toggleTopicsManageMode=function(){
  topicsManageMode=!topicsManageMode;
  renderTopicsLanding();
};

window.removeTopicsCard=async function(colName,id){
  if(!confirm('Remove this card from the Topics landing page? The category and its signs are not affected — this only hides the card.')) return;
  await window.toggleCategoryOnLanding?.(colName,id,false);
  rerenderActiveLandingSurface();
};

// Topics are flat values — clicking one goes straight to the Dictionary,
// pre-filtered. (Custom categories are a container with their own options
// underneath, so they route through goToCategoryOptions instead — see below.)
window.goToTopic=function(value){
  // A specific topic (e.g. "Finance") gets a title + "Back to Topics".
  // No value (the "All signs" card) is the plain unfiltered view — same
  // as landing on the Dictionary any other way, so no context bar at all.
  DICT_CONTEXT = value ? { title:value, backLabel:'Back to Topics', backAction:()=>showPage('topics') } : null;
  showPage('dict','keep-context');
  resetFilters();
  closeAdvPanel();
  clearDetailPanel();
  if(value){
    const sel=document.getElementById('f_topic');
    if(sel) sel.value=value;
  }
  buildHsGrid();
  doFilter();
};

// Custom categories (e.g. "Book") are a container: clicking the category
// card/nav item opens a second-layer page listing its OPTIONS (e.g.
// BUS201, BUS202) as cards. Only options that have at least one word
// tagged are shown — unlike Topics-landing cards (which show even at zero
// count, just faded), an option with zero words is fully filtered out here.
window.goToCategoryOptions=function(fieldId){
  showPage('catopt', fieldId);
};

/* ══ SECOND-LAYER CATEGORY-OPTIONS PAGE (e.g. Book → BUS201, BUS202) ══ */
let catOptManageMode=false;
// Optional "book" layer: category → BOOK (cover card) → CHAPTERS (the existing option cards) → signs.
// Books live on the category doc (customFields/{id}.books = [{id,title,cover,order}]); a chapter
// (customFieldOptions doc) points at its book with .bookId. A category with no books behaves exactly as before.
let catOptActiveBook=null, catOptKeepBook=false;
const BOOK_NONE='__none';

function optionItemsFor(fieldId){
  return CUSTOM_OPTIONS.filter(o=>o.fieldId===fieldId).sort((a,b)=>(a.order??9999)-(b.order??9999));
}
function countForOption(fieldId,value){
  const field='cf_'+fieldId;
  return visibleWords().filter(w=>{
    const v=w[field];
    const arr=Array.isArray(v)?v:(v?[v]:[]);
    return arr.includes(value);
  }).length;
}

// Rename an option (e.g. "MSSD Students") straight from its card in Manage mode. Reuses
// renameCustomValue(), so signs using the option are updated too and staff renames go to review.
window.renameCatOptCard=async function(fieldId,optId){
  const opt=CUSTOM_OPTIONS.find(o=>o.id===optId); if(!opt) return;
  const nv=prompt('Rename this option:', opt.value);
  if(nv===null || !nv.trim() || nv.trim()===opt.value) return;
  await window.renameCustomValue?.(fieldId,optId,nv);
  renderCategoryOptionsPage(fieldId);
};

/* ══ BOOKS (cover cards above the chapter cards) ══ */
function booksOf(cf){
  return (Array.isArray(cf && cf.books) ? cf.books : []).filter(b=>b && b.id && b.title)
    .slice().sort((a,b)=>(a.order??9999)-(b.order??9999));
}
// Covers are stored as small data: URLs; anything else in the field is ignored, never rendered.
function safeCover(src){
  return (typeof src==='string' && (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(src) || isSiteImage(src))) ? src : '';
}
function syncBookToolbar(){
  const tb=document.getElementById('catOptToolbar'); if(!tb) return;
  let b=document.getElementById('catOptAddBookBtn');
  if(!b){
    b=document.createElement('button'); b.className='btn'; b.id='catOptAddBookBtn';
    b.innerHTML='<i class="ti ti-book-2"></i> Add book';
    b.onclick=()=>openBookEditor(activeCatOptFieldId,null);
    tb.appendChild(b);
  }
  b.style.display=(isAdmin && catOptManageMode && !catOptActiveBook) ? 'inline-flex' : 'none';
}
function bookPickerHtml(fieldId,opt,books){
  if(!books.length) return '';
  const cur=books.some(b=>b.id===opt.bookId) ? opt.bookId : '';
  return `<select class="book-picker" draggable="false" onclick="event.stopPropagation()" onchange="assignChapterBook(${jsStr(fieldId)},${jsStr(opt.id)},this.value)" style="margin-top:6px;font-size:12px;max-width:100%;" title="Which book this chapter belongs to"><option value=""${cur===''?' selected':''}>— No book —</option>${books.map(b=>`<option value="${esc(b.id)}"${cur===b.id?' selected':''}>${esc(b.title)}</option>`).join('')}</select>`;
}
function renderBooksGrid(cf,books,allOptions,grid){
  const mg=catOptManageMode && isAdmin;
  const visCh=o=>o.showOnLanding!==false && countForOption(cf.id,o.value)>0;
  grid.style.gridTemplateColumns='repeat(auto-fill,minmax(180px,1fr))';
  const fid=jsStr(cf.id);
  const cards=[];
  books.forEach((b,i)=>{
    const chs=allOptions.filter(o=>o.bookId===b.id);
    const n=mg ? chs.length : chs.filter(visCh).length;
    if(!mg && n===0) return; // visitors only see books that have chapters with signs
    const cover=safeCover(b.cover);
    const coverHtml=cover
      ? `<img src="${cover}" alt="${esc(b.title)} — cover" loading="lazy">`
      : `<div class="book-ph"><i class="ti ti-book-2" style="font-size:34px;display:block;margin-bottom:8px;"></i>${esc(b.title)}</div>`;
    const actions=mg ? `<div class="topic-card-mg-actions" style="position:static;flex-wrap:wrap;justify-content:flex-start;margin-top:4px;">
        <button class="topic-card-mg-btn" title="Move left" ${i===0?'disabled':''} onclick="event.stopPropagation();moveBook(${fid},${jsStr(b.id)},-1)"><i class="ti ti-arrow-left"></i></button>
        <button class="topic-card-mg-btn" title="Move right" ${i===books.length-1?'disabled':''} onclick="event.stopPropagation();moveBook(${fid},${jsStr(b.id)},1)"><i class="ti ti-arrow-right"></i></button>
        <button class="topic-card-mg-btn" onclick="event.stopPropagation();openBookEditor(${fid},${jsStr(b.id)})"><i class="ti ti-pencil"></i> Edit</button>
        <button class="topic-card-mg-btn danger" onclick="event.stopPropagation();deleteBook(${fid},${jsStr(b.id)})"><i class="ti ti-trash"></i> Delete</button>
      </div>` : '';
    cards.push(`<div class="book-card" role="button" tabindex="0" onclick="openCatOptBook(${fid},${jsStr(b.id)})"  data-kb>
      <div class="book-cover">${coverHtml}</div>
      <div class="book-title">${esc(b.title)}</div>
      <div class="book-count">${n} chapter${n===1?'':'s'}</div>${actions}
    </div>`);
  });
  const un=allOptions.filter(o=>!books.some(b=>b.id===o.bookId));
  const nun=mg ? un.length : un.filter(visCh).length;
  if(nun>0){
    cards.push(`<div class="book-card" role="button" tabindex="0" onclick="openCatOptBook(${fid},${jsStr(BOOK_NONE)})"  data-kb>
      <div class="book-cover"><div class="book-ph"><i class="ti ti-folder" style="font-size:34px;display:block;margin-bottom:8px;"></i>${mg?'Chapters not in a book yet':'Other chapters'}</div></div>
      <div class="book-title">${mg?'Unassigned':'Other chapters'}</div>
      <div class="book-count">${nun} chapter${nun===1?'':'s'}</div>
    </div>`);
  }
  grid.innerHTML=cards.length ? cards.join('') : `<div class="topics-empty-state" style="grid-column:1/-1;"><i class="ti ti-book-2"></i>No books with chapters yet.</div>`;
}
window.openCatOptBook=function(fieldId,bookId){ catOptActiveBook=bookId; renderCategoryOptionsPage(fieldId); window.scrollTo(0,0); syncUrl(); };
window.closeCatOptBook=function(){ catOptActiveBook=null; renderCategoryOptionsPage(activeCatOptFieldId); window.scrollTo(0,0); syncUrl(); };

async function saveBooks(fieldId,newBooks){
  const cf=CUSTOM_FIELDS.find(f=>f.id===fieldId); if(!cf) return false;
  showSaving(true);
  try{ await setDoc(doc(db,'customFields',fieldId), {books:newBooks}, {merge:true}); }
  catch(err){ console.error(err); showToast('⚠ Could not save ('+(err&&err.code?err.code:'error')+').'); showSaving(false); return false; }
  showSaving(false);
  cf.books=newBooks;
  ADMIN?.patchGlobalAfterSave('customFields',fieldId,cf);
  regeneratePublicSnapshot();
  return true;
}
window.moveBook=async function(fieldId,bookId,dir){
  const cf=CUSTOM_FIELDS.find(f=>f.id===fieldId); if(!cf) return;
  const list=booksOf(cf); const i=list.findIndex(b=>b.id===bookId); const j=i+dir;
  if(i<0||j<0||j>=list.length) return;
  [list[i],list[j]]=[list[j],list[i]];
  if(await saveBooks(fieldId,list.map((b,k)=>({...b,order:k})))) renderCategoryOptionsPage(fieldId);
};
window.deleteBook=async function(fieldId,bookId){
  const cf=CUSTOM_FIELDS.find(f=>f.id===fieldId); if(!cf) return;
  const bk=booksOf(cf).find(b=>b.id===bookId); if(!bk) return;
  const chs=CUSTOM_OPTIONS.filter(o=>o.fieldId===fieldId && o.bookId===bookId);
  if(!confirm('Delete the book "'+bk.title+'"?\n\nIts '+chs.length+' chapter(s) and all signs are NOT deleted — the chapters just become "unassigned" until you move them to another book.')) return;
  if(!await saveBooks(fieldId,booksOf(cf).filter(b=>b.id!==bookId).map((b,k)=>({...b,order:k})))) return;
  try{
    for(let i=0;i<chs.length;i+=400){
      const batch=writeBatch(db);
      chs.slice(i,i+400).forEach(o=>batch.set(doc(db,'customFieldOptions',o.id),{bookId:deleteField()},{merge:true}));
      await batch.commit();
    }
    chs.forEach(o=>{ delete o.bookId; });
    regeneratePublicSnapshot();
  }catch(err){ console.error(err); showToast('⚠ Book deleted, but some chapters could not be unassigned.'); }
  catOptActiveBook=null;
  renderCategoryOptionsPage(fieldId);
  showToast('Book deleted');
};
window.assignChapterBook=async function(fieldId,optId,bookId){
  const opt=CUSTOM_OPTIONS.find(o=>o.id===optId); if(!opt) return;
  showSaving(true);
  try{ await setDoc(doc(db,'customFieldOptions',optId), bookId?{bookId}:{bookId:deleteField()}, {merge:true}); }
  catch(err){ console.error(err); showToast('⚠ Could not move chapter.'); showSaving(false); renderCategoryOptionsPage(fieldId); return; }
  showSaving(false);
  if(bookId) opt.bookId=bookId; else delete opt.bookId;
  regeneratePublicSnapshot();
  renderCategoryOptionsPage(fieldId);
  showToast('Chapter moved');
};

// Resize + recompress the chosen cover in the browser, so a 5 MB phone photo becomes ~40–60 KB.
async function coverFileToDataUrl(file){
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Please choose a JPG, PNG or WebP image.');
  if(file.size>15*1024*1024) throw new Error('That image is too large (max 15 MB).');
  const url=URL.createObjectURL(file);
  try{
    const img=await new Promise((res,rej)=>{ const i=new Image(); i.onload=()=>res(i); i.onerror=()=>rej(new Error('Could not read that image.')); i.src=url; });
    const scale=Math.min(1, 420/img.naturalWidth, 600/img.naturalHeight);
    const w=Math.max(1,Math.round(img.naturalWidth*scale)), hgt=Math.max(1,Math.round(img.naturalHeight*scale));
    const c=document.createElement('canvas'); c.width=w; c.height=hgt;
    const ctx=c.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,w,hgt); ctx.drawImage(img,0,0,w,hgt);
    let q=0.86, out=c.toDataURL('image/jpeg',q);
    while(out.length>200000 && q>0.5){ q-=0.1; out=c.toDataURL('image/jpeg',q); }
    return out;
  } finally { URL.revokeObjectURL(url); }
}
let bookEditState=null;
window.closeBookEditor=function(){ const o=document.getElementById('bookEditorOverlay'); if(o) o.remove(); bookEditState=null; };
function paintBookCoverPreview(){
  const el=document.getElementById('bookCoverPreview'); if(!el||!bookEditState) return;
  const c=bookEditState.cover;
  el.innerHTML=c
    ? `<img src="${c}" alt="Cover preview" style="width:130px;aspect-ratio:3/4;object-fit:cover;border-radius:8px;border:0.5px solid var(--border);"/> <button class="btn" type="button" onclick="clearBookCover()" style="margin-left:10px;">Remove cover</button>`
    : `<div style="font-size:12px;color:var(--text3);">No cover yet — the book shows its title on a plain tile.</div>`;
}
window.clearBookCover=function(){ if(bookEditState){ bookEditState.cover=''; const f=document.getElementById('bookCoverInput'); if(f) f.value=''; const pi=document.getElementById('bookCoverPathInput'); if(pi) pi.value=''; paintBookCoverPreview(); } };
window.openBookEditor=function(fieldId,bookId){
  const cf=CUSTOM_FIELDS.find(f=>f.id===fieldId); if(!cf) return;
  closeBookEditor();
  const book=bookId ? booksOf(cf).find(b=>b.id===bookId) : null;
  bookEditState={fieldId, bookId:book?book.id:null, cover:book?safeCover(book.cover):''};
  const ov=document.createElement('div'); ov.id='bookEditorOverlay';
  ov.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;';
  ov.innerHTML=`<div role="dialog" aria-modal="true" style="background:var(--bg);color:var(--text);border-radius:var(--r-lg);padding:22px;width:100%;max-width:420px;max-height:90vh;overflow:auto;box-shadow:0 10px 40px rgba(0,0,0,.3);">
    <h3 style="margin:0 0 14px;">${book?'Edit book':'Add book'}</h3>
    <div class="form-field"><label>Book title</label><input type="text" id="bookTitleInput" maxlength="80" value="${esc(book?book.title:'')}"/></div>
    <div class="form-field"><label>Cover image (JPG, PNG or WebP)</label><input type="file" id="bookCoverInput" accept="image/jpeg,image/png,image/webp"/></div>
    <div class="form-field"><label>…or a picture file on the website <span style="font-weight:400;color:var(--text3);">(faster for visitors)</span></label><input type="text" id="bookCoverPathInput" maxlength="120" placeholder="/images/book-cover.jpg" value="${esc(isSiteImage(bookEditState.cover)?bookEditState.cover:'')}"/>
      <p id="bookCoverPathNote" style="font-size:12px;color:var(--text3);margin-top:4px;">Upload the picture to the website’s images folder on GitHub first, then type its address here.</p></div>
    <div id="bookCoverPreview" style="display:flex;align-items:flex-end;margin:6px 0 4px;"></div>
    <div id="bookEditorErr" style="display:none;color:var(--vexample,#c0392b);font-size:12px;margin-top:8px;"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px;"><button class="btn" type="button" onclick="closeBookEditor()">Cancel</button><button class="btn btn-primary" type="button" id="bookSaveBtn" onclick="saveBookEditor()">Save</button></div>
  </div>`;
  document.body.appendChild(ov);
  ov.addEventListener('mousedown',e=>{ if(e.target===ov) closeBookEditor(); });
  ov.addEventListener('keydown',e=>{ if(e.key==='Escape') closeBookEditor(); });
  document.getElementById('bookCoverInput').onchange=async e=>{
    const f=e.target.files&&e.target.files[0]; const err=document.getElementById('bookEditorErr');
    err.style.display='none'; if(!f) return;
    try{ bookEditState.cover=await coverFileToDataUrl(f); document.getElementById('bookCoverPathInput').value=''; paintBookCoverPreview(); }
    catch(ex){ err.textContent=ex.message; err.style.display='block'; e.target.value=''; }
  };
  const pathIn=document.getElementById('bookCoverPathInput');
  pathIn.onchange=async ()=>{
    const v=pathIn.value.trim(), err=document.getElementById('bookEditorErr'); err.style.display='none';
    if(!v) return;
    if(!(await siteImageExists(v))){ err.textContent='No picture found at '+v+' — check the address (it starts with /images/) and that the file is uploaded.'; err.style.display='block'; return; }
    if(pathIn.value.trim()!==v || !bookEditState) return;
    bookEditState.cover=v; const f=document.getElementById('bookCoverInput'); if(f) f.value=''; paintBookCoverPreview();
  };
  // A cover still stored in the database that is also saved as a file: offer the file.
  if(book && String(book.cover||'').startsWith('data:')){
    siteFileFor(book.cover).then(p=>{
      if(!p || !bookEditState || bookEditState.cover!==safeCover(book.cover) || pathIn.value) return;
      pathIn.value=p; pathIn.onchange();
      const n=document.getElementById('bookCoverPathNote'); if(n) n.textContent='This cover is also saved as a file on the website, so the file will be used when you save. Visitors download it only when they open the books.';
    });
  }
  paintBookCoverPreview();
  document.getElementById('bookTitleInput').focus();
};
window.saveBookEditor=async function(){
  if(!bookEditState) return;
  const err=document.getElementById('bookEditorErr');
  const typed=(document.getElementById('bookCoverPathInput')?.value||'').trim();
  if(typed && typed!==bookEditState.cover){
    if(!(await siteImageExists(typed))){ err.textContent='No picture found at '+typed+' — check the address (it starts with /images/) and that the file is uploaded.'; err.style.display='block'; return; }
    bookEditState.cover=typed;
  }
  const {fieldId,bookId,cover}=bookEditState;
  const cf=CUSTOM_FIELDS.find(f=>f.id===fieldId); if(!cf) return;
  const title=document.getElementById('bookTitleInput').value.trim();
  if(!title){ err.textContent='Please enter the book title.'; err.style.display='block'; return; }
  const list=booksOf(cf);
  if(list.some(b=>b.id!==bookId && b.title.toLowerCase()===title.toLowerCase())){ err.textContent='A book with that title already exists.'; err.style.display='block'; return; }
  let next;
  if(bookId) next=list.map(b=>b.id===bookId?{...b,title,cover}:b);
  else next=[...list,{id:'book_'+Date.now().toString(36), title, cover, order:list.length}];
  document.getElementById('bookSaveBtn').disabled=true;
  const ok=await saveBooks(fieldId,next);
  if(!ok){ const b=document.getElementById('bookSaveBtn'); if(b) b.disabled=false; return; }
  closeBookEditor();
  renderCategoryOptionsPage(fieldId);
  showToast(bookId?'Book updated':'Book added');
};
window.renderCategoryOptionsPage=function(fieldId){
  const cf=CUSTOM_FIELDS.find(f=>f.id===fieldId);
  const grid=document.getElementById('catOptGrid'); if(!grid) return;
  if(!cf){ grid.innerHTML=`<div class="topics-empty-state" style="grid-column:1/-1;"><i class="ti ti-alert-circle"></i>This category no longer exists.</div>`; return; }

  const toolbar=document.getElementById('catOptToolbar');
  if(toolbar) toolbar.style.display=isAdmin?'flex':'none';
  const editBtn=document.getElementById('catOptHeroEditBtn');
  if(editBtn) editBtn.style.display=isAdmin?'flex':'none';
  const mgBtn=document.getElementById('catOptManageBtn');
  if(mgBtn) mgBtn.innerHTML=catOptManageMode?'<i class="ti ti-check"></i> Done':'<i class="ti ti-adjustments-horizontal"></i> Manage cards';

  document.getElementById('catOptHeroTitle').textContent=cf.heroTitle||cf.name;
  document.getElementById('catOptHeroBody').textContent=cf.heroBody||'';
  const crEl=document.getElementById('catOptHeroCredit'); if(crEl) crEl.textContent=cf.heroCredit||'';

  // Real filtering, not just fading: an option with zero tagged words, or
  // one a staff/admin turned off (showOnLanding===false), doesn't render
  // here at all — different from the Topics-landing page, where unused
  // cards still show (just faded) so admins can see what's empty.
  let allOptions=optionItemsFor(fieldId);
  const books=booksOf(cf);
  if(!books.length || (catOptActiveBook && catOptActiveBook!==BOOK_NONE && !books.some(b=>b.id===catOptActiveBook))) catOptActiveBook=null;
  syncBookToolbar();
  grid.style.gridTemplateColumns='';
  if(books.length && !catOptActiveBook){ renderBooksGrid(cf,books,allOptions,grid); return; }
  let chapterHeader='';
  if(catOptActiveBook){
    const bk=books.find(b=>b.id===catOptActiveBook);
    allOptions=allOptions.filter(o=> catOptActiveBook===BOOK_NONE ? !books.some(b=>b.id===o.bookId) : o.bookId===catOptActiveBook);
    chapterHeader=`<div style="grid-column:1/-1;display:flex;align-items:center;gap:12px;flex-wrap:wrap;"><button class="btn" onclick="closeCatOptBook()"><i class="ti ti-arrow-left"></i> All books</button><h2 style="margin:0;font-size:20px;">${esc(bk?bk.title:'Other chapters')}</h2></div>`;
  }
  let visibleOptions = allOptions
    .map(o=>({...o, count:countForOption(fieldId,o.value)}))
    .filter(o=>o.count>0 && o.showOnLanding!==false);

  if(catOptManageMode){
    // In manage mode, show every option (even zero-count / hidden ones)
    // faded, so admins/staff can still find and toggle them back on.
    visibleOptions = allOptions.map(o=>({...o, count:countForOption(fieldId,o.value)}));
  }

  if(!visibleOptions.length){
    grid.innerHTML=chapterHeader+`<div class="topics-empty-state" style="grid-column:1/-1;"><i class="ti ti-category"></i>No ${esc(cf.name)} options with signs yet.</div>`;
    return;
  }

  const cards=visibleOptions.map(opt=>{
    const cc=colorFor(opt.value);
    const pending=opt._pendingReviewId?`<span class="topic-card-pending">Pending removal review</span>`:'';
    const desc=opt.description?`<div class="topic-card-desc">${esc(opt.description)}</div>`:'';
    const hidden = opt.showOnLanding===false || opt.count===0;
    if(catOptManageMode){
      return `<div class="topic-card manage-mode${hidden?' topic-card-empty':''}" draggable="true" data-cid="${opt.id}">
        <span class="topic-card-drag-handle"><i class="ti ti-grip-vertical"></i></span>
        <div class="topic-card-icon" style="background:${cc[0]};color:${cc[1]}"><i class="ti ${iconFor(opt.value)}"></i></div>
        <div class="topic-card-name">${esc(chapterCardLabel(opt,books))}</div>
        <div class="topic-card-count">${opt.count.toLocaleString('en-US')} sign${opt.count===1?'':'s'}</div>
        ${desc}${pending}
        ${bookPickerHtml(fieldId,opt,books)}
        <div class="topic-card-mg-actions">
          <button class="topic-card-mg-btn" onclick="event.stopPropagation();renameCatOptCard(${jsStr(fieldId)},${jsStr(opt.id)})"><i class="ti ti-pencil"></i> Rename</button>
          <button class="topic-card-mg-btn danger" onclick="event.stopPropagation();removeCatOptCard(${jsStr(fieldId)},${jsStr(opt.id)})"><i class="ti ti-eye-off"></i> Remove card</button>
        </div>
      </div>`;
    }
    return `<div class="topic-card" onclick="goToCategoryOption(${jsStr(fieldId)},${jsStr(opt.value)})" role="button" tabindex="0" data-kb>
      <div class="topic-card-icon" style="background:${cc[0]};color:${cc[1]}"><i class="ti ${iconFor(opt.value)}"></i></div>
      <div class="topic-card-name">${esc(chapterCardLabel(opt,books))}</div>
      <div class="topic-card-count">${opt.count.toLocaleString('en-US')} sign${opt.count===1?'':'s'}</div>
      ${desc}
    </div>`;
  }).join('');
  grid.innerHTML=chapterHeader+cards;
  if(catOptManageMode) wireCatOptDrag(fieldId);
};

// Inside a book, a chapter card drops the book name from its label, so every book shows
// plain "Chapter 1, Chapter 2 …". The stored value stays unique (e.g. "BUS 250 Chapter 1")
// so a sign in BUS 250's Chapter 1 never shows up in another book's Chapter 1.
function chapterCardLabel(opt,books){
  const bk=(books||[]).find(b=>b.id===opt.bookId);
  const v=String(opt.value||'');
  if(!bk || !bk.title) return v;
  const t=bk.title.trim();
  if(v.toLowerCase().startsWith(t.toLowerCase())){
    const rest=v.slice(t.length).replace(/^[\s\-–—:|·•]+/,'');
    if(rest) return rest;
  }
  // Still works after the book is renamed (e.g. "BUS 250 Chapter 1" inside a book now called
  // "Billingsley, … 16th Edition"): show the label from the word "Chapter" onward.
  const m=/\bchapter\s*\d+/i.exec(v);
  if(m && m.index>0) return v.slice(m.index).replace(/^chapter/i,'Chapter');
  return v;
}

function wireCatOptDrag(fieldId){
  const grid=document.getElementById('catOptGrid');
  let dragSrc=null;
  grid.querySelectorAll('.topic-card[draggable="true"]').forEach(cell=>{
    cell.addEventListener('dragstart', e=>{ dragSrc=cell.dataset.cid; cell.classList.add('dragging'); e.dataTransfer.effectAllowed='move'; });
    cell.addEventListener('dragend', ()=>{ cell.classList.remove('dragging'); grid.querySelectorAll('.topic-card').forEach(c=>c.classList.remove('drag-over')); });
    cell.addEventListener('dragover', e=>{ e.preventDefault(); if(cell.dataset.cid!==dragSrc) cell.classList.add('drag-over'); });
    cell.addEventListener('dragleave', ()=>{ cell.classList.remove('drag-over'); });
    cell.addEventListener('drop', async e=>{
      e.preventDefault(); cell.classList.remove('drag-over');
      if(!dragSrc || dragSrc===cell.dataset.cid) return;
      await reorderCatOptCards(fieldId, dragSrc, cell.dataset.cid);
    });
  });
}

async function reorderCatOptCards(fieldId, srcId, tgtId){
  const items=optionItemsFor(fieldId);
  const srcIdx=items.findIndex(i=>i.id===srcId);
  const tgtIdx=items.findIndex(i=>i.id===tgtId);
  if(srcIdx===-1||tgtIdx===-1) return;
  const [moved]=items.splice(srcIdx,1);
  const newTgtIdx=items.findIndex(i=>i.id===tgtId);
  items.splice(newTgtIdx,0,moved);
  showSaving(true);
  try{
    const batch=writeBatch(db);
    items.forEach((it,i)=>{
      it.order=i;
      const live=CUSTOM_OPTIONS.find(x=>x.id===it.id); if(live) live.order=i;
      batch.set(doc(db,'customFieldOptions',it.id), {order:i}, {merge:true});
    });
    await batch.commit();
  }catch(err){ console.error(err); showToast('⚠ Could not save new order.'); }
  showSaving(false);
  regeneratePublicSnapshot();
  renderCategoryOptionsPage(fieldId);
}

window.toggleCatOptManageMode=function(){
  catOptManageMode=!catOptManageMode;
  renderCategoryOptionsPage(activeCatOptFieldId);
};

window.removeCatOptCard=async function(fieldId,optId){
  if(!confirm('Remove this card from this category page? The option and its signs are not affected — this only hides the card.')) return;
  await window.toggleCategoryOnLanding?.('customFieldOptions',optId,false);
};

// Clicking an option card (e.g. BUS201) is the bottom of the hierarchy —
// it jumps to the Dictionary filtered to signs carrying that option value
// for this specific custom field. The Back button returns to THIS
// category's own options page (e.g. "Back to Book"), not the Topics
// landing page — Book is where this option card lived, two layers down.
window.goToCategoryOption=function(fieldId,value){
  const cf=CUSTOM_FIELDS.find(f=>f.id===fieldId);
  const optDoc=CUSTOM_OPTIONS.find(o=>o.fieldId===fieldId && o.value===value);
  const fbooks=booksOf(cf);
  const bk=fbooks.length ? (fbooks.find(b=>b.id===(optDoc&&optDoc.bookId))||null) : null;
  const bookKey=fbooks.length ? (bk?bk.id:BOOK_NONE) : null;
  DICT_CONTEXT = { title:value, bookTitle:bk?bk.title:null, backLabel:'Back to '+(bk?bk.title:(cf?cf.name:'category')), backAction:()=>{ catOptActiveBook=bookKey; catOptKeepBook=true; showPage('catopt',fieldId); }, optionRef:{fieldId,value} };
  showPage('dict','keep-context');
  resetFilters();
  closeAdvPanel();
  clearDetailPanel();
  const sel=document.getElementById('f_cf_'+fieldId);
  if(sel) sel.value=value;
  buildHsGrid();
  doFilter();
};

// Paints the bar above the Dictionary's right-hand panel that shows
// where the current filtered view came from — e.g. "Finance" with a
// "Back to Topics" button, or "BUS202" with a "Back to Book" button.
// When DICT_CONTEXT is null (plain "All signs", reached via the nav bar
// or any other unfiltered entry point), the whole bar is hidden — no
// title, no Back button, matching the look of a normal full-dictionary
// view.
function renderDictContextBar(){
  const bar=document.getElementById('dictContextBar'); if(!bar) return;
  if(!DICT_CONTEXT){ bar.style.display='none'; return; }
  bar.style.display='flex';
  document.getElementById('dictContextBackLabel').textContent=DICT_CONTEXT.backLabel;
  const dctT=document.getElementById('dictContextTitle'); dctT.textContent=DICT_CONTEXT.title;
  if(DICT_CONTEXT.title){ dctT.setAttribute('role','heading'); dctT.setAttribute('aria-level','2'); } else { dctT.removeAttribute('role'); dctT.removeAttribute('aria-level'); }

  // Lesson materials for category options (e.g. MSSD Students → "Chapter 9").
  // Stored as customFieldOptions/{id}.lessons = [{title, packetUrl, slidesUrl}].
  // An older single pptUrl is still shown if no lessons exist.
  const opt=currentContextOption();
  const lessons=lessonsOf(opt);
  const legacy=lessons.length?'':safePptUrl(opt && opt.pptUrl);
  const actions=document.getElementById('dictContextActions');
  const toggle=document.getElementById('dictLessonToggle');
  const panel=document.getElementById('dictLessonPanel');
  const link=document.getElementById('dictContextPptLink');
  const editBtn=document.getElementById('dictContextPptEdit');
  if(toggle){
    toggle.style.display=lessons.length?'inline-flex':'none';
    toggle.setAttribute('aria-expanded','false');
    document.getElementById('dictLessonToggleLabel').textContent='Lesson Materials ('+lessons.length+')';
  }
  if(panel){
    panel.style.display='none';
    panel.innerHTML=lessons.map(l=>`
      <div class="lesson-row">
        <div class="lesson-title">${esc(l.title)}</div>
        <div class="lesson-links">
          ${l.packetUrl?`<a class="lesson-link" href="${esc(l.packetUrl)}" target="_blank" rel="noopener noreferrer"><i class="ti ti-file-text"></i> Student Activity Packet</a>`:''}
          ${l.slidesUrl?`<a class="lesson-link" href="${esc(l.slidesUrl)}" target="_blank" rel="noopener noreferrer"><i class="ti ti-presentation"></i> Google Slides</a>`:''}
        </div>
      </div>`).join('');
  }
  if(link){ link.style.display=legacy?'inline-flex':'none'; if(legacy) link.href=legacy; }
  if(editBtn){
    editBtn.style.display=(opt && isAdmin)?'inline-flex':'none';
    document.getElementById('dictContextPptEditLabel').textContent=lessons.length?'Edit lessons':'Add lessons';
  }
  if(actions) actions.style.display=(lessons.length||legacy||(opt&&isAdmin))?'flex':'none';
}
// Picking a word closes the Lesson Materials panel, so the sign is right there (no second click).
function closeLessonPanel(){
  const panel=document.getElementById('dictLessonPanel'); if(!panel || panel.style.display==='none') return;
  panel.style.display='none';
  document.getElementById('dictLessonToggle')?.setAttribute('aria-expanded','false');
  const ch=document.getElementById('dictLessonChevron'); if(ch) ch.className='ti ti-chevron-down';
}
window.toggleLessonPanel=function(){
  const panel=document.getElementById('dictLessonPanel'), btn=document.getElementById('dictLessonToggle');
  const open=panel.style.display==='none';
  panel.style.display=open?'block':'none';
  btn.setAttribute('aria-expanded',open?'true':'false');
  document.getElementById('dictLessonChevron').className='ti '+(open?'ti-chevron-up':'ti-chevron-down');
};
function currentContextOption(){
  const ref=DICT_CONTEXT && DICT_CONTEXT.optionRef; if(!ref) return null;
  return CUSTOM_OPTIONS.find(o=>o.fieldId===ref.fieldId && o.value===ref.value) || null;
}
// Only plain https links are ever used as an href (blocks javascript:, data:, http:).
function safePptUrl(u){
  if(typeof u!=='string') return '';
  try{ const x=new URL(u.trim()); return x.protocol==='https:' ? x.href : ''; }catch(e){ return ''; }
}
// Only lessons with a title and at least one valid link are shown to visitors.
function lessonsOf(opt){
  if(!opt || !Array.isArray(opt.lessons)) return [];
  return opt.lessons.map(l=>({title:String((l&&l.title)||'').trim(),packetUrl:safePptUrl(l&&l.packetUrl),slidesUrl:safePptUrl(l&&l.slidesUrl)}))
    .filter(l=>l.title && (l.packetUrl||l.slidesUrl));
}

// ── Admin: batch editor with a preview + checks before anything is saved ──
const MAX_LESSONS=30;
const KNOWN_LESSON_HOSTS=/(^|\.)(docs\.google\.com|drive\.google\.com|onedrive\.live\.com|1drv\.ms|sharepoint\.com|dropbox\.com|canva\.com)$/i;
function parseLessonLines(text){
  const rows=[]; let n=0;
  String(text||'').split(/\r?\n/).forEach(raw=>{
    if(!raw.trim() || raw.trim().startsWith('#')) return;
    n++;
    const parts=(raw.includes('\t')?raw.split('\t'):raw.split('|')).map(x=>x.trim());
    const r={n,title:parts[0]||'',packet:parts[1]||'',slides:parts[2]||'',pu:'',su:'',errors:[],warnings:[]};
    if(parts.length>3) r.errors.push('More than 3 columns (is there an extra “|” in the title?)');
    if(!r.title) r.errors.push('Missing lesson title');
    if(r.title.length>200) r.errors.push('Title is longer than 200 characters');
    const check=(val,label)=>{
      if(!val) return '';
      const u=safePptUrl(val);
      if(!u){ r.errors.push(label+': link must start with https://'); return ''; }
      const host=new URL(u).hostname;
      if(!KNOWN_LESSON_HOSTS.test(host)) r.warnings.push(label+': unfamiliar website ('+host+')');
      if(host==='docs.google.com' && /\/edit(\?|#|$)/.test(new URL(u).pathname+new URL(u).search)) r.warnings.push(label+': “edit” link — make sure sharing is Viewer, or end it with /copy');
      return u;
    };
    r.pu=check(r.packet,'Packet'); r.su=check(r.slides,'Slides');
    if(r.pu && /\/presentation\//.test(r.pu)) r.warnings.push('Packet link looks like Google Slides — columns swapped?');
    if(r.su && /docs\.google\.com/.test(r.su) && !/\/presentation\//.test(r.su)) r.warnings.push('Slides link is not a Google Slides link');
    if(!r.packet && !r.slides) r.errors.push('No links — add a Packet or Slides link');
    if(r.pu && r.pu===r.su) r.errors.push('Packet and Slides link are identical');
    rows.push(r);
  });
  const seenT={}, seenU={};
  rows.forEach(r=>{
    const t=r.title.toLowerCase(); if(t){ if(seenT[t]) r.warnings.push('Same title as row '+seenT[t]); else seenT[t]=r.n; }
    [r.pu,r.su].forEach(u=>{ if(!u) return; if(seenU[u]&&seenU[u]!==r.n) r.warnings.push('Link already used in row '+seenU[u]); else seenU[u]=r.n; });
  });
  if(rows.length>MAX_LESSONS && rows.length) rows[0].errors.push('Too many lessons ('+rows.length+'); the limit is '+MAX_LESSONS);
  return rows;
}
let LESSON_EDIT_ROWS=[];
window.renderLessonsPreview=function(){
  const rows=LESSON_EDIT_ROWS=parseLessonLines(document.getElementById('lessonsText').value);
  const errs=rows.reduce((a,r)=>a+r.errors.length,0), warns=rows.reduce((a,r)=>a+r.warnings.length,0);
  const cell=(raw,u)=>u?`${esc(new URL(u).hostname)} <a href="${esc(u)}" target="_blank" rel="noopener noreferrer">Test ↗</a>`:(raw?`<span class="lesson-note-err">${esc(raw)}</span>`:'<span style="color:var(--text3);">—</span>');
  document.getElementById('lessonsSummary').innerHTML=rows.length
    ? `${rows.length} lesson${rows.length===1?'':'s'} · <span class="${errs?'lesson-note-err':''}">${errs} error${errs===1?'':'s'}</span> · <span class="${warns?'lesson-note-warn':''}">${warns} warning${warns===1?'':'s'}</span>`
    : 'No lessons — saving will remove all lesson materials from this chapter.';
  const lpT=document.getElementById('lessonsPreview'); if(rows.length) lpT.removeAttribute('role'); else lpT.setAttribute('role','presentation');
  lpT.innerHTML=rows.length
    ? '<tr><th>#</th><th>Lesson</th><th>Student Activity Packet</th><th>Google Slides</th><th>Checks</th></tr>'+rows.map(r=>`
      <tr class="${r.errors.length?'err':(r.warnings.length?'warn':'')}">
        <td>${r.n}</td><td>${esc(r.title)}</td><td>${cell(r.packet,r.pu)}</td><td>${cell(r.slides,r.su)}</td>
        <td>${r.errors.map(e=>`<div class="lesson-note-err">✖ ${esc(e)}</div>`).join('')}${r.warnings.map(w=>`<div class="lesson-note-warn">⚠ ${esc(w)}</div>`).join('')}${(!r.errors.length&&!r.warnings.length)?'✓':''}</td>
      </tr>`).join('') : '';
  document.getElementById('lessonsSaveBtn').disabled = errs>0 || !document.getElementById('lessonsConfirm').checked;
};
window.openLessonsEditor=function(){
  if(!isAdmin) return;
  const opt=currentContextOption(); if(!opt) return;
  document.getElementById('lessonsModalTitle').textContent='Lesson materials — '+opt.value;
  const lines=(Array.isArray(opt.lessons)?opt.lessons:[]).map(l=>[l.title||'',l.packetUrl||'',l.slidesUrl||''].join(' | '));
  document.getElementById('lessonsText').value=lines.join('\n');
  document.getElementById('lessonsConfirm').checked=false;
  document.getElementById('lessonsModal').classList.add('show');
  renderLessonsPreview();
};
window.closeLessonsEditor=function(){ document.getElementById('lessonsModal').classList.remove('show'); };
window.saveLessonsEditor=async function(){
  if(!isAdmin) return;
  renderLessonsPreview();
  if(document.getElementById('lessonsSaveBtn').disabled) return;
  const opt=currentContextOption(); if(!opt) return;
  const lessons=LESSON_EDIT_ROWS.map(r=>({title:r.title,packetUrl:r.pu,slidesUrl:r.su}));
  const before={...opt}, after={...opt, lessons};
  showSaving(true);
  try{
    await ADMIN?.submitEditWithReview('customFieldOptions', opt.id, opt.value, before, after);
    ADMIN?.patchGlobalAfterSave('customFieldOptions', opt.id, after);
    regeneratePublicSnapshot();
    showToast(lessons.length?'Lessons saved':'Lessons removed');
    closeLessonsEditor();
  }catch(err){ console.error(err); showToast('⚠ Could not save lessons.'); }
  finally{ showSaving(false); }
  renderDictContextBar();
};
window.dictContextBack=function(){
  if(DICT_CONTEXT && DICT_CONTEXT.backAction) DICT_CONTEXT.backAction();
};

/* ── Per-category hero text (stored on the customFields/{id} doc itself,
   since each category's second-layer page needs its own title/blurb —
   unlike the single shared Topics-landing hero in siteContent) ── */
window.enterCatOptHeroEdit=function(){
  const cf=CUSTOM_FIELDS.find(f=>f.id===activeCatOptFieldId); if(!cf) return;
  document.getElementById('catOptHeroTitleInput').value=cf.heroTitle||cf.name;
  document.getElementById('catOptHeroBodyInput').value=cf.heroBody||'';
  document.getElementById('catOptHeroCreditInput').value=cf.heroCredit||'';
  document.getElementById('catOptHeroView').style.display='none';
  document.getElementById('catOptHeroEditBtn').style.display='none';
  document.getElementById('catOptHeroForm').style.display='block';
};
window.cancelCatOptHeroEdit=function(){
  document.getElementById('catOptHeroView').style.display='';
  document.getElementById('catOptHeroEditBtn').style.display=isAdmin?'flex':'none';
  document.getElementById('catOptHeroForm').style.display='none';
};
window.saveCatOptHeroContent=async function(){
  const cf=CUSTOM_FIELDS.find(f=>f.id===activeCatOptFieldId); if(!cf) return;
  const title=document.getElementById('catOptHeroTitleInput').value.trim()||cf.name;
  const body=document.getElementById('catOptHeroBodyInput').value.trim();
  const credit=document.getElementById('catOptHeroCreditInput').value.trim();
  // The title is also the category's real name, so the top nav, the Topics
  // card and the "Back to ..." buttons all change together with the heading.
  if(title.toLowerCase()!==cf.name.toLowerCase() && CUSTOM_FIELDS.some(f=>f.id!==cf.id && f.name.toLowerCase()===title.toLowerCase())){
    showToast('A category with that name already exists.'); return;
  }
  const updates={name:title,heroTitle:title,heroBody:body,heroCredit:credit};
  showSaving(true);
  try{ await setDoc(doc(db,'customFields',cf.id),updates,{merge:true}); }
  catch(err){
    console.error('saveCatOptHeroContent failed:',err);
    showToast('⚠ Could not save ('+(err&&err.code?err.code:'error')+'). Are you signed in with a verified admin email?');
    showSaving(false); return;
  }
  showSaving(false);
  Object.assign(cf,updates);
  ADMIN?.patchGlobalAfterSave('customFields',cf.id,cf);
  // Visitors read publicSnapshot, not the live collections — without this the
  // edit looks saved for the admin but visitors (and a refresh) get the old text.
  regeneratePublicSnapshot();
  cancelCatOptHeroEdit();
  renderCategoryOptionsPage(cf.id);
  if(typeof renderHeaderNav==='function') renderHeaderNav();
  if(typeof rerenderActiveLandingSurface==='function') rerenderActiveLandingSurface();
  showToast('Category page header updated');
};

/* ══ ABOUT-STYLE HERO TEXT FOR TOPICS LANDING (siteContent/topicsLanding) ══ */
let TOPICS_HERO={
  title:'Browse by topic',
  body:'Choose a subject to see the business signs that belong to it, or jump straight to the full dictionary.'
};
async function loadTopicsHeroContent(){
  try{
    const snap=await getSiteDoc('topicsLanding');
    if(snap.exists()){
      const d=snap.data();
      if(d.title) TOPICS_HERO.title=d.title;
      if(d.body)  TOPICS_HERO.body=d.body;
    }
  }catch(err){ console.error('loadTopicsHeroContent failed:',err); }
  renderTopicsHeroView();
}
function renderTopicsHeroView(){
  const tEl=document.getElementById('topicsHeroTitle');
  const bEl=document.getElementById('topicsHeroBody');
  if(tEl) tEl.textContent=TOPICS_HERO.title;
  if(bEl) bEl.textContent=TOPICS_HERO.body;
}
window.enterTopicsHeroEdit=function(){
  document.getElementById('topicsHeroTitleInput').value=TOPICS_HERO.title;
  document.getElementById('topicsHeroBodyInput').value=TOPICS_HERO.body;
  document.getElementById('topicsHeroView').style.display='none';
  document.getElementById('topicsHeroEditBtn').style.display='none';
  document.getElementById('topicsHeroForm').style.display='block';
};
window.cancelTopicsHeroEdit=function(){
  document.getElementById('topicsHeroView').style.display='';
  document.getElementById('topicsHeroEditBtn').style.display=isAdmin?'flex':'none';
  document.getElementById('topicsHeroForm').style.display='none';
};
window.saveTopicsHeroContent=async function(){
  const title=document.getElementById('topicsHeroTitleInput').value.trim()||'Browse by topic';
  const body=document.getElementById('topicsHeroBodyInput').value.trim();
  showSaving(true);
  try{ await setDoc(doc(db,'siteContent','topicsLanding'),{title,body},{merge:true}); siteContentChanged(); }
  catch(err){ console.error('saveTopicsHeroContent failed:',err); showToast('⚠ Could not save. Try again.'); showSaving(false); return; }
  showSaving(false);
  TOPICS_HERO.title=title; TOPICS_HERO.body=body;
  renderTopicsHeroView();
  cancelTopicsHeroEdit();
  showToast('Topics page header updated');
};

/* ══════════════════════════════════════
   RESOURCES PAGE — webinar series
   Stored in siteContent/webinars as
     {title, body, seriesTitle, items:[{title,date,desc,video,register}]}
   `video` = YouTube ID (any pasted YouTube link is reduced to the ID).
   `register` = optional Zoom/registration link for an upcoming webinar.
   A webinar with a video shows as "Recording available"; without one it
   shows as "Upcoming". Admin edits write straight through (display-only
   content, same as the Topics header and nav order).
══════════════════════════════════════ */
const RES_DEFAULT={ title:'Webinars', body:'', seriesTitle:'Webinar series', items:[] };
let RES_CONTENT=JSON.parse(JSON.stringify(RES_DEFAULT));

// Only plain http(s) links are allowed into an href — blocks javascript: etc.
function safeHttpUrl(u){
  const s=String(u||'').trim(); if(!s) return '';
  try{ const x=new URL(/^https?:\/\//i.test(s)?s:'https://'+s); return (x.protocol==='https:'||x.protocol==='http:')?x.href:''; }
  catch(e){ return ''; }
}
function cleanResItem(it){
  it=it||{};
  return {
    title:String(it.title||'').trim().slice(0,200),
    date:String(it.date||'').trim().slice(0,120),
    desc:String(it.desc||'').trim().slice(0,2000),
    video:extractYtId(it.video||''),
    register:safeHttpUrl(it.register||'')
  };
}

async function loadResourcesContent(){
  try{
    const snap=await getSiteDoc('webinars');
    if(snap.exists()){
      const d=snap.data()||{};
      RES_CONTENT={
        title:d.title||RES_DEFAULT.title,
        body:typeof d.body==='string'?d.body:RES_DEFAULT.body,
        seriesTitle:d.seriesTitle||RES_DEFAULT.seriesTitle,
        items:Array.isArray(d.items)?d.items.map(cleanResItem):RES_DEFAULT.items.map(cleanResItem)
      };
    }
  }catch(err){ console.error('loadResourcesContent failed:',err); }
}

window.renderResourcesPage=function(){
  const c=RES_CONTENT;
  const editBtn=document.getElementById('resEditBtn');
  if(editBtn) editBtn.style.display=isAdmin?'flex':'none';
  document.getElementById('resHeroTitle').textContent=c.title||'Webinars';
  document.getElementById('resHeroBody').textContent=c.body||'';
  document.getElementById('resSeriesTitle').textContent=c.seriesTitle||'Webinar series';
  const items=c.items||[];
  const total=items.length, done=items.filter(it=>YT_ID_RE.test(it.video)).length;
  document.getElementById('resSeriesSub').textContent = total
    ? `${total} webinar${total===1?'':'s'} · ${done} recording${done===1?'':'s'} available`
    : '';
  document.getElementById('resProgress').innerHTML = total>1
    ? `<div class="res-progress-dots" aria-hidden="true">${items.map(it=>`<span class="res-progress-dot${YT_ID_RE.test(it.video)?' done':''}"></span>`).join('')}</div><span>${done} of ${total}</span>`
    : '';
  const grid=document.getElementById('resGrid');
  if(!total){ grid.innerHTML='<div class="res-empty">No webinars yet — check back soon.</div>'; return; }
  grid.innerHTML=items.map((it,i)=>{
    const n=i+1;
    const title=it.title||`Webinar ${n}`;
    const hasVid=YT_ID_RE.test(it.video);
    const reg=safeHttpUrl(it.register);
    const media = hasVid
      ? `<div class="res-media" id="resMedia_${i}">
           <button class="res-thumb" type="button" onclick="playResVideo(${i})" aria-label="Play recording: ${esc(title)}">
             <img src="https://img.youtube.com/vi/${it.video}/hqdefault.jpg" alt="" loading="lazy"/>
             <span class="res-play"><i class="ti ti-player-play-filled"></i></span>
           </button>
           <span class="res-num">Webinar ${n}</span>
         </div>`
      : `<div class="res-media"><div class="res-upcoming">
           <span class="res-num">Webinar ${n}</span>
           <i class="ti ti-calendar-event"></i>
           <div class="res-upcoming-big">Coming soon</div>
           <div class="res-upcoming-small">${esc(it.date||'Date to be announced')}</div>
         </div></div>`;
    const pill = hasVid
      ? `<span class="res-pill rec"><i class="ti ti-circle-check"></i> Recording available</span>`
      : `<span class="res-pill soon"><i class="ti ti-clock"></i> Upcoming</span>`;
    const meta = (hasVid && it.date) ? `<div class="res-meta"><i class="ti ti-calendar"></i> ${esc(it.date)}</div>` : '';
    const actions=[];
    if(hasVid) actions.push(`<a class="res-link" href="https://www.youtube.com/watch?v=${it.video}" target="_blank" rel="noopener noreferrer"><i class="ti ti-brand-youtube"></i> Watch on YouTube</a>`);
    if(!hasVid && reg) actions.push(`<a class="res-link primary" href="${esc(reg)}" target="_blank" rel="noopener noreferrer"><i class="ti ti-video"></i> Register on Zoom</a>`);
    return `<article class="res-card">
      ${media}
      <div class="res-body">
        ${pill}
        <h3 class="res-title">${esc(title)}</h3>
        ${meta}
        ${it.desc?`<p class="res-desc" id="resDesc_${i}">${esc(it.desc)}</p><button type="button" class="res-more" id="resMore_${i}" aria-expanded="false" aria-controls="resDesc_${i}" onclick="toggleResDesc(${i})"><span>Show more</span><i class="ti ti-chevron-down"></i></button>`:''}
        ${actions.length?`<div class="res-actions">${actions.join('')}</div>`:''}
      </div>
    </article>`;
  }).join('');
  resMarkLongDescs();
};
// "Show more" only appears on descriptions that are actually cut off
// (longer than 3 lines at the current card width).
function resMarkLongDescs(){
  document.querySelectorAll('#resGrid .res-desc').forEach(d=>{
    const btn=document.getElementById(d.id.replace('resDesc_','resMore_')); if(!btn) return;
    if(d.classList.contains('open')){ btn.classList.add('show'); return; }
    btn.classList.toggle('show', d.scrollHeight > d.clientHeight+2);
  });
}
window.addEventListener('resize',()=>{ if(document.getElementById('pageResources')?.classList.contains('active')) resMarkLongDescs(); });
window.toggleResDesc=function(i){
  const d=document.getElementById('resDesc_'+i), b=document.getElementById('resMore_'+i); if(!d||!b) return;
  const open=!d.classList.contains('open');
  d.classList.toggle('open',open);
  b.setAttribute('aria-expanded',open?'true':'false');
  b.querySelector('span').textContent=open?'Show less':'Show more';
};

// Thumbnail first, real player only on click (keeps the page fast — no
// YouTube iframes load until someone actually wants to watch).
window.playResVideo=function(i){
  const it=RES_CONTENT.items[i]; if(!it) return;
  const id=safeYtId(it.video); if(!YT_ID_RE.test(id)) return;
  const box=document.getElementById('resMedia_'+i); if(!box) return;
  box.innerHTML=`<iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&cc_load_policy=1" title="${esc(it.title||'Webinar recording')}" allow="autoplay;encrypted-media;picture-in-picture;fullscreen" allowfullscreen></iframe>`;
};


/* ── Resources sub-pages (Webinars / News) ── */
const RES_SUBPAGES=[{key:'webinars',label:'Webinars'},{key:'news',label:'News'}];
window.showResSub=function(sub){
  if(!RES_SUBPAGES.some(x=>x.key===sub)) sub='webinars';
  document.body.dataset.resSubpage=sub;
  syncUrl();
  RES_SUBPAGES.forEach(x=>{
    const panel=document.getElementById('resPanel_'+x.key), tab=document.getElementById('resTab_'+x.key);
    if(panel) panel.style.display = x.key===sub ? '' : 'none';
    if(tab){ tab.classList.toggle('active',x.key===sub); tab.setAttribute('aria-selected',x.key===sub?'true':'false'); }
  });
  if(sub==='news') renderNewsPage(); else renderResourcesPage();
  renderHeaderNav();
};

/* ══════════════════════════════════════
   NEWS — a list of links to outside news stories.
   Stored in siteContent/news as
     {title, body, items:[{url,title,desc,image,source,date}]}
   Admins just paste a link: the title / picture / summary are looked up
   ONCE in the editor (microlink.io, a free link-preview service — browsers
   can't read other sites' pages directly) and saved with the item, so
   visitors never call that service. date = YYYY-MM-DD (optional); items
   from the last 30 days get a "NEW" badge. Shown in the order saved.
══════════════════════════════════════ */
const NEWS_DEFAULT={ title:'News', body:'', items:[] };
const NEWS_DATE_RE=/^\d{4}-\d{2}-\d{2}$/;
let NEWS_CONTENT={...NEWS_DEFAULT, items:NEWS_DEFAULT.items.map(x=>cleanNewsItem(x))};

// A news picture is either an https:// link, or a picture uploaded from the admin's computer.
// Uploads are shrunk in the browser (see newsImageFileToDataUrl) and saved as text inside
// siteContent/news itself — this site has no Firebase Storage — so each one is capped.
const NEWS_IMG_MAX_CHARS=110000;   // ≈ 80 KB per uploaded picture
const NEWS_DATA_IMG_RE=/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
function cleanNewsImage(v){
  const s=String(v||'').trim();
  if(s.startsWith('data:')) return (s.length<=NEWS_IMG_MAX_CHARS && NEWS_DATA_IMG_RE.test(s)) ? s : '';
  return /^https:\/\//i.test(s) ? safeHttpUrl(s) : '';
}
function cleanNewsItem(it){
  it=it||{};
  const url=safeHttpUrl(it.url);
  let source=String(it.source||'').trim().slice(0,80);
  if(!source && url){ try{ source=new URL(url).hostname.replace(/^www\./,''); }catch(e){} }
  const date=String(it.date||'').trim();
  const image=cleanNewsImage(it.image);
  const out={
    url,
    title:String(it.title||'').trim().slice(0,300),
    desc:String(it.desc||'').trim().slice(0,1000),
    image,
    source,
    date:NEWS_DATE_RE.test(date)?date:'',
    fit:it.fit==='contain'?'contain':''
  };
  // imgCustom = the admin chose this picture themselves → "Get preview" won't replace it.
  if(image && (it.imgCustom || image.startsWith('data:'))) out.imgCustom=true;
  return out;
}
function newsDateLabel(d){
  if(!NEWS_DATE_RE.test(d||'')) return '';
  const [y,m,dd]=d.split('-').map(Number);
  return new Date(Date.UTC(y,m-1,dd)).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
}
function newsIsNew(d){
  if(!NEWS_DATE_RE.test(d||'')) return false;
  const [y,m,dd]=d.split('-').map(Number);
  const age=Date.now()-Date.UTC(y,m-1,dd);
  return age>=-86400000 && age<30*86400000;
}

async function loadNewsContent(){
  try{
    const snap=await getSiteDoc('news');
    if(snap.exists()){
      const d=snap.data()||{};
      NEWS_CONTENT={
        title:d.title||NEWS_DEFAULT.title,
        body:typeof d.body==='string'?d.body:NEWS_DEFAULT.body,
        items:Array.isArray(d.items)?d.items.map(cleanNewsItem).filter(x=>x.url):[]
      };
    }
  }catch(err){ console.error('loadNewsContent failed:',err); }
}

window.renderNewsPage=function(){
  const c=NEWS_CONTENT;
  const editBtn=document.getElementById('newsEditBtn');
  if(editBtn) editBtn.style.display=isAdmin?'flex':'none';
  document.getElementById('newsHeroTitle').textContent=c.title||'News';
  document.getElementById('newsHeroBody').textContent=c.body||'';
  const grid=document.getElementById('newsGrid');
  const items=(c.items||[]).filter(x=>x.url);
  if(!items.length){ grid.innerHTML='<div class="res-empty" style="grid-column:1/-1;">No news yet — check back soon.</div>'; return; }
  grid.innerHTML=items.map(it=>{
    const title=it.title||it.url;
    const fallback=`<div class="news-img-fallback"${it.image?' style="display:none;"':''}><i class="ti ti-news"></i>${esc(it.source||'')}</div>`;
    const img = it.image
      ? `<img src="${esc(it.image)}" alt="" loading="lazy" referrerpolicy="no-referrer"${it.fit==='contain'?' class="contain"':''} onerror="this.style.display='none';this.nextElementSibling.style.display='flex';"/>`
      : '';
    const dateLbl=newsDateLabel(it.date);
    return `<a class="news-card" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">
      <div class="news-img">${img}${fallback}</div>
      <div class="news-body">
        <div class="news-meta">
          ${it.source?`<span class="news-source">${esc(it.source)}</span>`:''}
          ${it.source&&dateLbl?'<span>·</span>':''}
          ${dateLbl?`<span>${esc(dateLbl)}</span>`:''}
          ${newsIsNew(it.date)?'<span class="news-new">NEW</span>':''}
        </div>
        <h3 class="news-title">${esc(title)}</h3>
        ${it.desc?`<p class="news-desc">${esc(it.desc)}</p>`:''}
        <span class="news-read">Read more <i class="ti ti-arrow-up-right"></i></span>
      </div>
    </a>`;
  }).join('');
};


/* ══════════════════════════════════════
   TOP NAV BAR — admin-configurable order + optional custom-category items
   Independent from the Topics-landing-page card system (separate switch:
   showInNav vs showOnLanding). Order lives in siteContent/navOrder as a
   single ordered list mixing the 3 fixed items (Topics/Dictionary/About)
   with any custom category that has opted in. Fixed items can be dragged
   too — nothing about their position is hardcoded once this loads.
══════════════════════════════════════ */
const NAV_FIXED_DEFS={
  topics:  {label:'Topics',     page:'topics'},
  dict:    {label:'Dictionary', page:'dict'},
  resources:{label:'Resources', page:'resources', hasDropdown:true},
  aboutus: {label:'About us',   page:'aboutus', hasDropdown:true}
  // 'contact' removed as a standalone top-level nav item — Contact already
  // lives as a tab inside the "About us" dropdown, so a separate top-level
  // link was redundant. Kept out of NAV_FIXED_DEFS entirely (not just
  // unlisted) so navRenderList() can't resurrect it.
};
// Keep legacy 'about' key in saved navOrder working by aliasing it
const NAV_KEY_ALIAS={'about':'aboutus'};
let NAV_ORDER=[ {type:'fixed',key:'topics'}, {type:'fixed',key:'dict'}, {type:'fixed',key:'resources'}, {type:'fixed',key:'aboutus'} ];
let navManageMode=false;
let activeCatOptFieldId=null; // which custom category's options page is currently shown, if any
let DICT_CONTEXT=null; // {title, backLabel, backAction} when Dictionary was entered via a Topic/category-option card; null = plain "All signs" view, no Back button
let navDragSrc=null;

async function loadNavOrder(){
  try{
    const snap=await getSiteDoc('navOrder');
    if(snap.exists() && Array.isArray(snap.data().items) && snap.data().items.length){
      const saved=snap.data().items;
      // Ensure every fixed key is present even if the saved navOrder
      // pre-dates it. New keys are appended at the end so existing
      // ordering is preserved. (Any stale 'contact' entry from a
      // previously-saved navOrder is harmless — navRenderList() below
      // skips fixed entries that no longer have a NAV_FIXED_DEFS match.)
      const savedKeys=new Set(saved.filter(e=>e.type==='fixed').map(e=>e.key));
      // Migrate legacy 'about' key to 'aboutus'
      const migrated=saved.map(e=>e.type==='fixed'&&e.key==='about'?{...e,key:'aboutus'}:e);
      const mergedKeys=new Set(migrated.filter(e=>e.type==='fixed').map(e=>e.key));
      const merged=[...migrated];
      Object.keys(NAV_FIXED_DEFS).forEach(key=>{
        if(mergedKeys.has(key)) return;
        // New 'resources' item: slot it in right before "About us" so it
        // lands in a sensible spot for sites whose order was saved earlier.
        const aboutIdx = key==='resources' ? merged.findIndex(e=>e.type==='fixed'&&e.key==='aboutus') : -1;
        if(aboutIdx!==-1) merged.splice(aboutIdx,0,{type:'fixed',key});
        else merged.push({type:'fixed',key});
      });
      NAV_ORDER=merged;
    }
  }catch(err){ console.error('loadNavOrder failed:',err); }
}

// Builds the renderable nav list: fixed items always included; custom
// items only if they exist AND have showInNav===true. Any custom field
// with showInNav===true that isn't yet in NAV_ORDER (e.g. just turned on)
// is appended at the end — it still renders even before anyone reorders it.
function navRenderList(){
  const list=[];
  NAV_ORDER.forEach(entry=>{
    if(entry.type==='fixed'){
      if(NAV_FIXED_DEFS[entry.key]) list.push({...entry, ...NAV_FIXED_DEFS[entry.key]});
    } else {
      const cf=CUSTOM_FIELDS.find(f=>f.id===entry.fieldId);
      if(cf && cf.showInNav===true) list.push({type:'custom', fieldId:cf.id, label:cf.name, page:'catopt', _pendingReviewId:cf._pendingReviewId});
    }
  });
  CUSTOM_FIELDS.forEach(cf=>{
    if(cf.showInNav===true && !NAV_ORDER.some(e=>e.type==='custom'&&e.fieldId===cf.id)){
      list.push({type:'custom', fieldId:cf.id, label:cf.name, page:'catopt', _pendingReviewId:cf._pendingReviewId});
    }
  });
  return list;
}

// Menu entries are <div>s: make them reachable with Tab and usable with Enter (see the keydown
// handler below); the current page is announced as "current page" by screen readers.
function navKb(el, current){
  el.setAttribute('role','link'); el.tabIndex=0; el.setAttribute('data-kb','');
  if(current) el.setAttribute('aria-current','page');
}
window.renderHeaderNav=function(){
  const nav=document.getElementById('headerNav'); if(!nav) return;
  const mgBtn=document.getElementById('navManageBtn');
  if(mgBtn) mgBtn.style.display=isAdmin?'flex':'none';
  if(mgBtn) mgBtn.innerHTML=navManageMode?'<i class="ti ti-check"></i> Done':'<i class="ti ti-arrows-move"></i> Manage nav';

  const currentActive = document.querySelector('.page.active')?.id;
  const activePage = (currentActive==='pageTopics'||currentActive==='pageCategoryOptions') ? 'topics' : currentActive==='pageDict'?'dict' : currentActive==='pageResources'?'resources' : (currentActive==='pageAboutUs'||currentActive==='pageContact')?'aboutus' : '';
  const activeSubPage = document.body.dataset.aboutSubpage||'';
  const activeFieldId = currentActive==='pageCategoryOptions' ? activeCatOptFieldId : null;

  nav.innerHTML='';
  navRenderList().forEach(item=>{
    const el=document.createElement('div');
    const isItemActive = item.page===activePage && (item.type!=='custom' || item.fieldId===activeFieldId);
    if(!navManageMode && item.key==='resources'){
      const wrap=document.createElement('div');
      wrap.className='nav-dropdown-wrap';
      const navEl=document.createElement('div');
      navEl.className='nav-item'+(isItemActive?' active':'');
      navEl.dataset.page='resources';
      navEl.textContent='Resources ▾';
      navKb(navEl, isItemActive);
      navEl.onclick=()=>showPage('resources','webinars');
      wrap.appendChild(navEl);
      const menu=document.createElement('div');
      menu.className='nav-dropdown-menu';
      const curRes=document.body.dataset.resSubpage||'';
      RES_SUBPAGES.forEach(sp=>{
        const it=document.createElement('div');
        it.className='nav-dropdown-item'+(isItemActive&&curRes===sp.key?' active':'');
        it.textContent=sp.label;
        navKb(it, isItemActive&&curRes===sp.key);
        it.onclick=(e)=>{ e.stopPropagation(); showPage('resources',sp.key); };
        menu.appendChild(it);
      });
      wrap.appendChild(menu);
      nav.appendChild(wrap);
      return;
    }
    if(!navManageMode && item.key==='aboutus'){
      // About us with dropdown
      const wrap=document.createElement('div');
      wrap.className='nav-dropdown-wrap';
      const navEl=document.createElement('div');
      navEl.className='nav-item'+(isItemActive?' active':'');
      navEl.dataset.page='aboutus';
      navEl.textContent='About us ▾';
      navKb(navEl, isItemActive);
      navEl.onclick=()=>showPage('aboutus','mission');
      wrap.appendChild(navEl);
      const menu=document.createElement('div');
      menu.className='nav-dropdown-menu';
      // Was hardcoded to just Mission/Conditions/Privacy — Contact and
      // any custom "+ New page" tabs (e.g. the "A"/"ss" pages from the
      // screenshot) never showed up here even though they existed as
      // real tabs on the About Us page. allAboutDefs() is the same
      // source of truth the tab bar uses, already in the live drag order,
      // so the dropdown and the tab bar can never drift apart again.
      allAboutDefs().forEach(si=>{
        if(si._pendingDeleteReviewId) return; // hide tabs awaiting removal approval
        const it=document.createElement('div');
        it.className='nav-dropdown-item'+(activeSubPage===si.key?' active':'');
        it.textContent=si.label;
        navKb(it, activeSubPage===si.key);
        it.onclick=(e)=>{ e.stopPropagation(); showPage('aboutus',si.key); };
        menu.appendChild(it);
      });
      wrap.appendChild(menu);
      nav.appendChild(wrap);
      return;
    }
    el.className='nav-item'+(isItemActive?' active':'');
    el.dataset.page=item.page;
    if(item.type==='custom') el.dataset.fieldId=item.fieldId;
    if(navManageMode){
      el.classList.add('nav-manage-mode');
      el.draggable=true;
      el.dataset.navKey = item.type==='fixed' ? `fixed:${item.key}` : `custom:${item.fieldId}`;
      const pendingNote = item._pendingReviewId ? ' title="Pending removal review"' : '';
      el.innerHTML = `<span${pendingNote}>${esc(item.label)}${item._pendingReviewId?' <i class="ti ti-clock" style="font-size:11px;"></i>':''}</span>` +
        (item.type==='custom' ? `<span class="nav-item-remove" onclick="event.stopPropagation();removeNavItem(${jsStr(item.fieldId)})"><i class="ti ti-x" style="font-size:11px;"></i></span>` : '');
      el.addEventListener('dragstart', e=>{ navDragSrc=el.dataset.navKey; el.classList.add('nav-dragging'); e.dataTransfer.effectAllowed='move'; });
      el.addEventListener('dragend', ()=>{ el.classList.remove('nav-dragging'); nav.querySelectorAll('.nav-item').forEach(n=>n.classList.remove('nav-drag-over')); });
      el.addEventListener('dragover', e=>{ e.preventDefault(); if(el.dataset.navKey!==navDragSrc) el.classList.add('nav-drag-over'); });
      el.addEventListener('dragleave', ()=>{ el.classList.remove('nav-drag-over'); });
      el.addEventListener('drop', async e=>{
        e.preventDefault(); el.classList.remove('nav-drag-over');
        if(!navDragSrc || navDragSrc===el.dataset.navKey) return;
        await reorderNavItems(navDragSrc, el.dataset.navKey);
      });
    } else {
      el.textContent=item.label;
      navKb(el, isItemActive);
      el.onclick = item.type==='custom' ? ()=>goToCategoryOptions(item.fieldId) : item.contactSub ? ()=>showPage('aboutus','contact_sub') : ()=>showPage(item.page);
    }
    nav.appendChild(el);
  });
};

window.toggleNavManageMode=function(){
  navManageMode=!navManageMode;
  renderHeaderNav();
};

// Reordering the nav is display-only — writes straight through for
// everyone (main admin or staff), no review queue, same as handshape
// and topic-card reordering.
async function reorderNavItems(srcKey, tgtKey){
  const keyOf=e=>e.type==='fixed'?`fixed:${e.key}`:`custom:${e.fieldId}`;
  // Make sure every rendered item (including just-appended new custom
  // ones not yet in NAV_ORDER) is represented before reordering.
  const present=new Set(NAV_ORDER.map(keyOf));
  navRenderList().forEach(item=>{
    const k=item.type==='fixed'?`fixed:${item.key}`:`custom:${item.fieldId}`;
    if(!present.has(k)){ NAV_ORDER.push(item.type==='fixed'?{type:'fixed',key:item.key}:{type:'custom',fieldId:item.fieldId}); present.add(k); }
  });
  const srcIdx=NAV_ORDER.findIndex(e=>keyOf(e)===srcKey);
  const tgtIdx=NAV_ORDER.findIndex(e=>keyOf(e)===tgtKey);
  if(srcIdx===-1||tgtIdx===-1) return;
  const [moved]=NAV_ORDER.splice(srcIdx,1);
  const newTgtIdx=NAV_ORDER.findIndex(e=>keyOf(e)===tgtKey);
  NAV_ORDER.splice(newTgtIdx,0,moved);
  showSaving(true);
  try{ await setDoc(doc(db,'siteContent','navOrder'),{items:NAV_ORDER}); siteContentChanged(); }
  catch(err){ console.error(err); showToast('⚠ Could not save nav order.'); }
  showSaving(false);
  renderHeaderNav();
}

// Removing a custom category's nav item works exactly like
// toggleCategoryOnLanding, but on the showInNav field instead of
// showOnLanding — a fully independent switch on the same customFields doc.
// Main Admin: immediate. Staff: optimistic hide + pendingReview, with the
// nav item reappearing if Main Admin rejects the review.
window.toggleCategoryInNav=async function(fieldId,showOn){
  const item=CUSTOM_FIELDS.find(x=>x.id===fieldId); if(!item) return;
  const before={...item};
  item.showInNav=showOn;
  renderHeaderNav();
  if(showOn || isMainAdmin){
    try{ await setDoc(doc(db,'customFields',fieldId), {showInNav:showOn, _pendingReviewId:null}, {merge:true}); }
    catch(err){ console.error(err); showToast('⚠ Could not save. Try again.'); item.showInNav=before.showInNav; renderHeaderNav(); return; }
    item._pendingReviewId=null;
    showToast(showOn?'Added to top navigation':'Removed from top navigation');
  } else {
    try{
      await setDoc(doc(db,'customFields',fieldId), {showInNav:false}, {merge:true});
      const reviewId=await ADMIN?.createPendingReview('customFields', fieldId, item.name, 'edit', before, {...item, showInNav:false});
      await setDoc(doc(db,'customFields',fieldId), {_pendingReviewId:reviewId}, {merge:true});
      item._pendingReviewId=reviewId;
    }catch(err){ console.error(err); showToast('⚠ Could not save. Try again.'); return; }
    showToast('Removed from nav — sent to Main Admin for review');
  }
};

window.removeNavItem=async function(fieldId){
  if(!confirm('Remove this from the top navigation? The category and its signs are not affected — this only hides the nav item.')) return;
  await toggleCategoryInNav(fieldId,false);
};


/* ══ SEARCH AUTOCOMPLETE ══ */
let acFocusIndex=-1;
// Accent/case-insensitive comparison key ("senal" finds "señal"). Folds per character so the
// string length never changes and highlightMatch() can keep using index positions.
function foldText(s){ return Array.from(String(s??'')).map(c=>c.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()).join(''); }
// Search ranking: 0 = exact, 1 = starts with the query ("PAY" → PAYBACK PERIOD, PAYCHECK…),
// 2 = a later word starts with it (DOWN PAYMENT), 3 = contains it anywhere (AUTOPAY, COPAY),
// 4 = only the other language matches. Same rank → A–Z.
function searchRankText(text,ql){
  const t=noApos(foldText(text)); if(!t) return 9;
  ql=noApos(ql);
  if(t===ql) return 0;
  if(t.startsWith(ql)) return 1;
  if(t.split(/[^a-z0-9]+/).some(part=>part.startsWith(ql))) return 2;
  if(t.includes(ql)) return 3;
  return 9;
}
function searchRank(w,ql){
  const primary=(currentLang==='es'&&w.es)?w.es:w.en;
  const other=(currentLang==='es'&&w.es)?w.en:w.es;
  const r=searchRankText(primary,ql);
  if(r<9) return r;
  if(searchRankText(other,ql)<9) return 4;
  // Matched only through an "also called" name. An exact or starts-with alias hit
  // ("AI", "USD") ranks right after the same kind of direct hit, so a short alias
  // isn't buried under every word that merely contains those letters; any other
  // alias hit is listed after all direct hits.
  const ra=Math.min(9,...wordAliases(w).map(a=>searchRankText(a,ql)));
  if(ra<=1) return ra+0.5;
  return ra<9 ? 5 : 9;
}
function sortBySearchRank(list,ql){
  const label=w=>(currentLang==='es'&&w.es)?w.es:w.en;
  return list.map(w=>({w,r:searchRank(w,ql)}))
    .sort((a,b)=>a.r-b.r || String(label(a.w)).localeCompare(String(label(b.w)),undefined,{sensitivity:'base'}))
    .map(x=>x.w);
}
function buildAcItems(q){
  if(!q || q.length<1) return [];
  const ql=foldText(q);
  const matches=visibleWords().filter(w=>wordMatchesQuery(w,ql));
  return collapseMeanings(sortBySearchRank(matches,ql))
    .slice(0,10)
    .map(w=>{
      const name=groupedName(w), es=groupedEs(w);
      const showEs=currentLang==='es'&&es;
      const it=showEs?{id:w.id,label:es,sub:name}:{id:w.id,label:name,sub:es||''};
      // If the hit came only from an alias, say so ("JUNK BOND · also called high-yield bond")
      // so it's clear why this entry showed up for what was typed.
      if(!searchHas(w.en,ql) && !searchHas(w.es,ql)){
        const al=aliasMatch(w,ql);
        if(al){ it.sub='also called '+al; it.aliasHit=al; }
      }
      return it;
    });
}
function highlightMatch(text,q){
  if(!q) return esc(text);
  const idx=foldText(text).indexOf(foldText(q));
  if(idx===-1) return esc(text);
  return esc(text.slice(0,idx))+'<em>'+esc(text.slice(idx,idx+q.length))+'</em>'+esc(text.slice(idx+q.length));
}
function renderAcDropdownInto(ddId,q){
  const dd=document.getElementById(ddId); if(!dd) return;
  const items=buildAcItems(q);
  if(!items.length||!q){ dd.classList.remove('show'); dd.innerHTML=''; return; }
  dd.innerHTML=items.map((it,i)=>`<div class="search-ac-item" data-id="${esc(it.id)}" onmousedown="acSelect(${jsStr(it.id)})" onmouseover="acHover(${i})">${highlightMatch(it.label,q)}${it.sub?`<span style="font-size:11px;color:var(--text3);margin-left:6px;">${it.aliasHit?'also called '+highlightMatch(it.aliasHit,q):esc(it.sub)}</span>`:''}</div>`).join('');
  dd.classList.add('show');
}
function renderAcDropdown(q){ renderAcDropdownInto('searchAutocomplete',q); acFocusIndex=-1; }
// Mobile has its own dropdown next to the mobile search bar, since the
// desktop one (#searchAutocomplete) lives inside .header-search, which is
// completely hidden on mobile — without this, searching while viewing a
// sign's detail (word list hidden behind it) had visibly nothing happen,
// even though doFilter() was quietly updating the (invisible) list underneath.
function renderMobileAcDropdown(q){ renderAcDropdownInto('mobileSearchAutocomplete',q); }
window.acSelect=function(id){
  closeAcDropdown();
  window.closeSearchPop(false);
  document.getElementById('globalSearch').value='';
  const mSearch=document.getElementById('mobileGlobalSearch'); if(mSearch) mSearch.value='';
  // Search is a global, cross-topic lookup — always clear whatever Topic/
  // Category filter and context bar happen to be active right now, even
  // if already on the Dictionary page. Otherwise a search result from a
  // different topic than the one currently being browsed would show up
  // still labeled with the old (wrong) topic in the context bar, and
  // still restricted by the old topic's filter underneath.
  DICT_CONTEXT=null;
  document.querySelectorAll('.page').forEach(el=>el.classList.remove('active'));
  document.getElementById('pageDict').classList.add('active');
  document.querySelectorAll('.nav-item').forEach(el=>el.classList.remove('active'));
  document.querySelectorAll('.nav-item[data-page="dict"]').forEach(el=>el.classList.add('active'));
  const searchWrap=document.querySelector('.header-search');
  if(searchWrap) searchWrap.classList.add('hs-visible');
  resetFilters();
  closeAdvPanel();
  renderDictContextBar();
  selectWord(id);
};
window.acHover=function(i){ acFocusIndex=i; document.querySelectorAll('#searchAutocomplete .search-ac-item').forEach((el,j)=>el.classList.toggle('focused',j===i)); };
function closeAcDropdown(){
  const dd=document.getElementById('searchAutocomplete'); if(dd){dd.classList.remove('show'); dd.innerHTML='';}
  const mdd=document.getElementById('mobileSearchAutocomplete'); if(mdd){mdd.classList.remove('show'); mdd.innerHTML='';}
  acFocusIndex=-1;
}
window.onSearchInput=function(val){
  doFilter();
  renderAcDropdown(val.trim());
};
window.onSearchKeydown=function(e){
  const dd=document.getElementById('searchAutocomplete');
  const items=dd?dd.querySelectorAll('.search-ac-item'):[];
  if(e.key==='ArrowDown'){ e.preventDefault(); acFocusIndex=Math.min(acFocusIndex+1,items.length-1); items.forEach((el,i)=>el.classList.toggle('focused',i===acFocusIndex)); }
  else if(e.key==='ArrowUp'){ e.preventDefault(); acFocusIndex=Math.max(acFocusIndex-1,0); items.forEach((el,i)=>el.classList.toggle('focused',i===acFocusIndex)); }
  else if(e.key==='Enter'){ if(acFocusIndex>=0 && items[acFocusIndex]){ acSelect(items[acFocusIndex].dataset.id); } }
  else if(e.key==='Escape'){ const dd2=document.getElementById('searchAutocomplete'); if(dd2 && dd2.classList.contains('show')) closeAcDropdown(); else window.closeSearchPop(true); }
};
document.addEventListener('click',e=>{ if(!e.target.closest('.header-search') && !e.target.closest('.mobile-search-bar')) closeAcDropdown(); });
// A click elsewhere closes the tablet pop-up search box, unless something is typed in it.
document.addEventListener('click',e=>{ if(e.target.closest('.header-search') || e.target.closest('#mobileSearchBtn')) return; if(!(document.getElementById('globalSearch').value||'').trim()) window.closeSearchPop(false); });


let filteredWordList=[];
let wordListPage=1;
const WORD_LIST_PAGE_SIZE=50;

// Shared by doFilter() and buildHsGrid(). skipAZ=true lets buildHsGrid ask
// "what would match if I ignore the AZ letter itself" — i.e. the current
// Topic/Category/search/etc context — so the AZ grid can grey out letters
// that have zero signs in that context, instead of every letter always
// looking available regardless of what's actually in the current Topic.
function wordMatchesFilters(w, opts={}){
  const q=foldText((document.getElementById('globalSearch').value||'').trim());
  const fHand=document.getElementById('fHand')?.value||'';
  const fVid=document.getElementById('fVid')?.value||'';
  if(q && !wordMatchesQuery(w,q)) return false;
  const hands=Array.isArray(w.hand)?w.hand:(w.hand?[w.hand]:[]);
  if(!opts.skipAZ && activeAZ && !hands.includes(activeAZ)) return false;
  if(fHand && !hands.includes(fHand)) return false;
  if(fVid && !vidArr(w,fVid).length) return false;
  if(activeSpecial.length && !activeSpecial.every(s=>(w.special||[]).includes(s))) return false;
  for(const def of allCategoryDefs()){
    const fVal=document.getElementById('f_'+def.key)?.value||'';
    if(!fVal) continue;
    const wVal=w[def.field];
    if(def.type==='singleselect'){ if(wVal!==fVal) return false; }
    else { const arr=Array.isArray(wVal)?wVal:(wVal?[wVal]:[]); if(!arr.includes(fVal)) return false; }
  }
  return true;
}

// (i) next to the list count ("32 words · 35 signs"): explains the list being looked at —
// the whole dictionary, a topic, a lessons chapter, or a search — with a real example.
const COUNT_EXAMPLES=['ACCIDENT','INTEREST','CREDIT','BALANCE','ABANDON'];
// Where the list came from (a Topic card or a lessons chapter), if its filter is still the one in use.
function countContext(es){
  if(!DICT_CONTEXT) return null;
  const arr=v=>Array.isArray(v)?v:(v?[v]:[]);
  const ref=DICT_CONTEXT.optionRef, val=DICT_CONTEXT.title;
  if(ref){
    if((document.getElementById('f_cf_'+ref.fieldId)?.value||'')!==ref.value) return null;
    const book=DICT_CONTEXT.bookTitle;
    const l=`<b>${esc(val)}</b>`+(book?(es?` de <i>${esc(book)}</i>`:` of <i>${esc(book)}</i>`):'');
    return { match:w=>arr(w['cf_'+ref.fieldId]).includes(ref.value), label:l, inLabel:l };
  }
  if((document.getElementById('f_topic')?.value||'')!==val) return null;
  return { match:w=>arr(w.topic).includes(val), label:(es?'El tema ':'The topic ')+`<b>${esc(val)}</b>`, inLabel:(es?'el tema ':'the topic ')+`<b>${esc(val)}</b>` };
}
function countInfoHtml(o){
  const {es, grouped, ctx, narrowed}=o, fmt=n=>n.toLocaleString('en-US');
  const nW=fmt(o.nWords), nS=fmt(o.nSigns);
  const what = grouped
    ? (es?`<b>${nW} palabras</b> y <b>${nS} señas</b>`:`<b>${nW} word${o.nWords===1?'':'s'}</b> and <b>${nS} sign${o.nSigns===1?'':'s'}</b>`)
    : (es?`<b>${nS} señas</b>`:`<b>${nS} sign${o.nSigns===1?'':'s'}</b>`);
  let line1;
  if(narrowed) line1 = es ? `${what} coinciden con tu búsqueda o filtros${ctx?' en '+ctx.inLabel:''}.`
                          : `${what} match${(grouped?o.nWords+o.nSigns:o.nSigns)===1?'es':''} your search or filters${ctx?' in '+ctx.inLabel:''}.`;
  else if(ctx) line1 = es ? `${ctx.label} tiene ${what} en video.` : `${ctx.label} has ${what} on video.`;
  else line1 = es ? `La lista tiene ${what} en video.` : `The list has ${what} on video.`;
  // a real example from this list
  let line2='';
  if(grouped){
    // how many signs each word has, counted once for the whole list (not once per word)
    const cnt=new Map(); visibleWords().forEach(x=>{ const k=meaningKey(x); cnt.set(k,(cnt.get(k)||0)+1); });
    const gsize=w=>cnt.get(meaningKey(w))||1;
    const multi=o.shown.filter(w=>gsize(w)>1);
    let ex=null;
    for(const name of COUNT_EXAMPLES){ ex=multi.find(w=>meaningBase(w.en).toUpperCase()===name); if(ex) break; }
    if(!ex) ex=multi.slice().sort((a,b)=>meaningBase(a.en).localeCompare(meaningBase(b.en)))[0];
    if(ex){
      const n=gsize(ex), name=esc((es && groupedEs(ex)) || meaningBase(ex.en));
      line2 = es ? ` Algunas palabras tienen más de una seña, según el significado. Por ejemplo, <b>${name}</b> tiene ${n} señas; en la lista aparece “${n} significados” a su lado.`
                 : ` Some words have more than one sign, depending on the meaning. For example, <b>${name}</b> has ${n} signs; the list shows “${n} meanings” next to it.`;
    }
  } else {
    const ex=o.list.find(w=>meaningNum(w.en)>1);
    if(ex) line2 = es ? ` Cada seña tiene su propia fila, así que una palabra con varios significados puede aparecer más de una vez (por ejemplo, <b>${esc(ex.en)}</b>).`
                      : ` Each sign has its own row here, so a word with more than one meaning can appear more than once (for example, <b>${esc(ex.en)}</b>).`;
  }
  const whole = (ctx||narrowed)
    ? (es?` El diccionario completo tiene ${fmt(o.totalWords)} palabras y ${fmt(o.totalSigns)} señas.`:` The whole dictionary has ${fmt(o.totalWords)} words and ${fmt(o.totalSigns)} signs.`)
    : '';
  return `<span class="count-info-wrap" onmouseenter="this.classList.remove('dismissed')" onfocusout="this.classList.remove('dismissed')"><button type="button" class="count-info" aria-label="${es?'¿Qué significan estos números?':'What do these numbers mean?'}" aria-expanded="false" aria-controls="countInfoPop" onclick="toggleCountInfo(event)"><i class="ti ti-info-circle" aria-hidden="true"></i></button><span class="count-info-pop" id="countInfoPop" role="note">${line1}${line2}${whole}</span></span>`;
}
window.toggleCountInfo=function(e){
  e.stopPropagation();
  const b=e.currentTarget, p=document.getElementById('countInfoPop'); if(!p) return;
  const open=!p.classList.contains('open');
  p.classList.toggle('open',open); b.setAttribute('aria-expanded',String(open));
};
function closeCountInfo(byKey){
  document.getElementById('countInfoPop')?.classList.remove('open');
  if(byKey) document.querySelector('.count-info-wrap')?.classList.add('dismissed');   // stay closed until the pointer/focus leaves
  document.querySelector('.count-info')?.setAttribute('aria-expanded','false');
}
document.addEventListener('click',e=>{ if(!e.target.closest('.count-info-wrap')) closeCountInfo(); });
document.addEventListener('keydown',e=>{ if(e.key==='Escape') closeCountInfo(true); });

window.doFilter=function(){
  const words=visibleWords();
  const list=words.filter(w=>wordMatchesFilters(w)).sort((a,b)=>{
    const av=(currentLang==='es'&&a.es)?a.es:a.en;
    const bv=(currentLang==='es'&&b.es)?b.es:b.en;
    return av.localeCompare(bv,undefined,{sensitivity:'base'});
  });
  const searchQ=foldText((document.getElementById('globalSearch')?.value||'').trim());
  if(searchQ){ const ranked=sortBySearchRank(list,searchQ); list.length=0; list.push(...ranked); }
  const grouped=groupingMeanings();
  const shown=grouped?collapseMeanings(list):list;
  const total=grouped?new Set(words.map(meaningKey)).size:words.length;

  // The list shows each WORD once; a word with several meanings has several signs
  // (videos). The label says what is shown ("32 words · 35 signs"); the (i) button explains
  // it for this list (whole dictionary, a topic, a lessons chapter, a search).
  const es=currentLang==='es', fmt=n=>n.toLocaleString('en-US');
  const rc=document.getElementById('resultCount');
  rc.removeAttribute('title');
  const ctx=countContext(es);
  const narrowed=list.length!==(ctx?words.filter(ctx.match).length:words.length);
  const label = grouped
    ? (es?`${fmt(shown.length)} palabras · ${fmt(list.length)} señas`:`${fmt(shown.length)} word${shown.length===1?'':'s'} · ${fmt(list.length)} sign${list.length===1?'':'s'}`)
    : (es?`${fmt(list.length)} señas`:`${fmt(list.length)} sign${list.length===1?'':'s'}`);
  rc.innerHTML=`<span>${label}</span>`+countInfoHtml({es, grouped, ctx, narrowed, shown, list,
    nWords:shown.length, nSigns:list.length, totalWords:new Set(words.map(meaningKey)).size, totalSigns:words.length});
  filteredWordList=shown;
  if(document.getElementById('pageDict')?.classList.contains('active')) srSay(label);
  wordListPage=1; // any new search/filter always starts back at page 1
  renderWordListPage();
  buildHsGrid(); // keep the AZ letter grid in sync with whatever's currently filtered (e.g. inside a Topic), not the whole dictionary
};

function renderWordListPage(){
  const list=filteredWordList;
  const el=document.getElementById('wordList');
  const pagEl=document.getElementById('wordListPagination');
  if(!list.length){
    el.innerHTML=`<div class="no-results">${esc((SEARCH_I18N[currentLang]||SEARCH_I18N.en).noResults)}</div>`;
    if(pagEl) pagEl.innerHTML='';
    return;
  }
  const totalPages=Math.max(1,Math.ceil(list.length/WORD_LIST_PAGE_SIZE));
  wordListPage=Math.min(Math.max(1,wordListPage),totalPages);
  const start=(wordListPage-1)*WORD_LIST_PAGE_SIZE;
  const pageItems=list.slice(start,start+WORD_LIST_PAGE_SIZE);

  el.innerHTML=pageItems.map(w=>{
    const cats=Array.isArray(w.cat)?w.cat:(w.cat?[w.cat]:[]);
    const cc=cats[0]?colorFor(cats[0]):CAT_C._default;
    const grouped=groupingMeanings();
    const es=grouped?groupedEs(w):w.es;
    const showEs=currentLang==='es'&&es;
    const primary=showEs?es:(grouped?groupedName(w):w.en); // Spanish mode shows the translated word as primary — falls back to English if this sign has no translation yet
    const nMeanings=grouped?meaningGroup(w).length:1;
    const sub=(cats[0]||'')+(nMeanings>1?` · ${nMeanings} ${currentLang==='es'?'significados':'meanings'}`:'');
    const hands=Array.isArray(w.hand)?w.hand:(w.hand?[w.hand]:[]);
    const isActive=activeWord===w.id || (grouped && nMeanings>1 && meaningGroup(w).some(x=>x.id===activeWord));
    return `<div class="word-row${isActive?' active':''}" onclick="selectWord(${jsStr(w.id)})" role="button" tabindex="0" data-kb${isActive?' aria-current="true"':''}>
      <span class="word-en"${showEs?' lang="es"':''}>${esc(primary)}</span>
      <span class="word-sub">${esc(sub)}</span>
      <span class="pill" style="background:${cc[0]};color:${cc[1]}">${hands[0]?'<span class="sr-only">Handshape </span>':''}${esc(hands[0]||'')}</span>
    </div>`;
  }).join('');

  renderWordListPagination(totalPages);
}

function renderWordListPagination(totalPages){
  const pagEl=document.getElementById('wordListPagination');
  if(!pagEl) return;
  if(totalPages<=1){ pagEl.innerHTML=''; return; }

  // Always show first, last, current +/-1, with ellipses for gaps —
  // keeps the control usable even with dozens of pages (800+ signs / 50 per page = 16-17 pages).
  const pages=[];
  for(let p=1;p<=totalPages;p++){
    if(p===1||p===totalPages||Math.abs(p-wordListPage)<=1) pages.push(p);
    else if(pages[pages.length-1]!=='…') pages.push('…');
  }

  const es=currentLang==='es';
  const btn=(label,page,opts={})=>`<button class="wlp-btn${opts.active?' active':''}" ${opts.disabled?'disabled':''} ${page?`onclick="goToWordPage(${page})"`:''} aria-label="${opts.aria||((es?'Página ':'Page ')+label)}"${opts.active?' aria-current="page"':''}>${label}</button>`;

  pagEl.innerHTML=
    btn('<i class="ti ti-chevron-left" aria-hidden="true"></i>',wordListPage-1,{disabled:wordListPage===1,aria:es?'Página anterior':'Previous page'})+
    pages.map(p=>p==='…'?`<span class="wlp-ellipsis">…</span>`:btn(String(p),p,{active:p===wordListPage})).join('')+
    btn('<i class="ti ti-chevron-right" aria-hidden="true"></i>',wordListPage+1,{disabled:wordListPage===totalPages,aria:es?'Página siguiente':'Next page'});
}

window.goToWordPage=function(page){
  wordListPage=page;
  renderWordListPage();
  window.scrollTo({top:0,behavior:'smooth'});
  document.getElementById('wordList')?.scrollTo(0,0);
};

window.resetFilters=function(){
  allCategoryDefs().forEach(def=>{ const el=document.getElementById('f_'+def.key); if(el) el.value=''; });
  ['fHand','fVid'].forEach(id=>{ const el=document.getElementById(id); if(el) el.value=''; });
  activeSpecial=[]; activeAZ=null;
  document.querySelectorAll('#filterTags .adv-tag').forEach(t=>t.classList.remove('on'));
  buildHsGrid(); doFilter();
};
window.toggleAdv=function(){ document.getElementById('advPanel').classList.toggle('show'); document.getElementById('advToggle').classList.toggle('open'); };

// Closes the Advanced filters panel if it's open. Used whenever navigating
// INTO the Dictionary from elsewhere (a topic card, a category option,
// the nav bar) — arriving at a fresh filtered view with the panel still
// open from a previous visit is confusing, since the panel's own fields
// no longer reflect how the list actually got filtered.
function closeAdvPanel(){
  document.getElementById('advPanel')?.classList.remove('show');
  document.getElementById('advToggle')?.classList.remove('open');
}
// Clears the right-hand detail panel back to its empty placeholder and
// forgets the previously-selected word. Used for the same reason as
// closeAdvPanel above — landing on a new filtered view (e.g. a different
// Topic) shouldn't keep showing whatever sign was selected last time.
function clearDetailPanel(){
  activeWord=null;
  destroyGifPlayer();
  const rp=document.getElementById('rightPanel');
  if(rp) rp.innerHTML=`<div class="empty-state"><i class="ti ti-hand-finger"></i><p>Select a sign from the list<br>to view its videos and description.</p></div>`;
  if(document.getElementById('pageDict')?.classList.contains('active')) setDocTitle('Dictionary');
}

/* ══ DETAIL VIEW ══ */
window.selectWord=async function(id){
  const w=WORDS.find(x=>x.id===id); if(!w) return;
  if(isDraftEntry(w) && !isAdmin) return; // not ready for the public yet
  activeWord=w.id; activeVideoType='how'; activeVideoIndices={how:0, concept:0, example:0};
  closeLessonPanel();
  syncUrl();
  renderWordListPage();
  renderDetail(w); // render immediately with whatever's cached (fast UI)
  document.getElementById('rightPanel')?.scrollTo(0,0);
  showMobileDetail(); // on mobile, slide from list to detail view
  if(feedbackLoadedAt[id]) return; // already loaded this visit — no new reads
  await loadFeedbackForSign(id); // then refresh feedback async
  if(activeWord===id) renderDetail(w); // re-render only if still viewing same sign
};

/* ── Mobile list↔detail view toggle ──
   On screens ≤768px the dictionary's list and detail panes are stacked
   and only one is shown at a time. .mobile-detail-active on .main-layout
   switches which one is visible. On wider screens these classes have no
   effect (both panes are already shown side by side by the CSS grid). */
window.showMobileDetail=function(){
  const layout=document.querySelector('#pageDict .main-layout');
  if(layout) layout.classList.add('mobile-detail-active');
  const bar=document.getElementById('mobileBackBar');
  if(bar) bar.classList.add('show');
  window.scrollTo(0,0);
};
window.showMobileWordList=function(){
  const layout=document.querySelector('#pageDict .main-layout');
  if(layout) layout.classList.remove('mobile-detail-active');
  const bar=document.getElementById('mobileBackBar');
  if(bar) bar.classList.remove('show');
};
window.backToWordList=function(){
  activeWord=null;
  syncUrl();
  showMobileWordList();
  renderWordListPage();
};

// The detail is redrawn when its feedback arrives; keep the keyboard / screen-reader place
// on the word title, and name the browser tab after the word.
function renderDetail(w){
  const ae=document.activeElement, keepFocus=ae && ae.id==='entryTitle';
  renderDetailInner(w);
  if(keepFocus) document.getElementById('entryTitle')?.focus({preventScroll:true});
  if(document.getElementById('pageDict')?.classList.contains('active')) setDocTitle(`${w.en} — ASL sign`);
}
function renderDetailInner(w){
  // Previous/Next Word navigation is based on position within the current
  // filtered+sorted list (filteredWordList) — i.e. whatever Topic, search,
  // or other filters are currently active — so it stays within the same
  // context the user is browsing rather than jumping across the whole
  // dictionary. Hidden at either end of the list (no prevId/nextId).
  const grouped=groupingMeanings();
  const mGroup=grouped?meaningGroup(w):[w];
  const multiMeaning=mGroup.length>1;
  const navIdx=filteredWordList.findIndex(x=>x.id===w.id || (multiMeaning && meaningKey(x)===meaningKey(w)));
  const prevId=navIdx>0?filteredWordList[navIdx-1].id:null;
  const nextId=navIdx!==-1&&navIdx<filteredWordList.length-1?filteredWordList[navIdx+1].id:null;

  const dc=DIFF_C[w.diff]||CAT_C._default;
  const defs=allCategoryDefs();
  const pillsHtml=defs.filter(def=>!def.researcherOnly).map(def=>{
    const wVal=w[def.field];
    if(def.type==='paragraph') return ''; // paragraphs shown below, not as pills
    const vals=def.type==='singleselect'?(wVal?[wVal]:[]):(Array.isArray(wVal)?wVal:(wVal?[wVal]:[]));
    if(!vals.length) return '';
    if(def.key==='diff') return vals.map(v=>`<span class="pill" style="background:${dc[0]};color:${dc[1]}">${esc(v)}</span>`).join('');
    return vals.map(v=>{ const cc=colorFor(def.name+v); return `<span class="pill" style="background:${cc[0]};color:${cc[1]}">${def.key.startsWith('cf_')?esc(def.name)+': ':''}${esc(v)}</span>`; }).join('');
  }).join('');
  const hands=Array.isArray(w.hand)?w.hand:(w.hand?[w.hand]:[]);
  const handPills=hands.map(h=>`<span class="pill" style="background:var(--accent-light);color:var(--accent)">Handshape ${esc(h)}</span>`).join('');
  const specialPills=(w.special||[]).map(s=>`<span class="pill" style="background:var(--bg2);color:var(--text2);border:0.5px solid var(--border)">${esc(s)}</span>`).join('');

  // Researcher-only fields section (only visible to researchers and admins)
  const researcherDefs=CUSTOM_FIELDS.filter(cf=>cf.researcherOnly && (isAdmin||isResearcher));
  const viewDataBtn=(isAdmin||isResearcher)?`<button class="view-data-btn" onclick="openVdModal(${jsStr(w.en)},${typeof w.signDataTokenIndex==='number'?w.signDataTokenIndex:'undefined'})"><i class="ti ti-table"></i> View Data</button>`:'';
  const researcherHtml=(researcherDefs.length||isAdmin||isResearcher) ? `
    <div class="researcher-only-section">
      <div class="researcher-only-section-title"><i class="ti ti-microscope"></i> Researcher metadata</div>
      ${researcherDefs.map(cf=>{
        const val=w['cf_'+cf.id];
        if(!val && !isAdmin) return '';
        const display=cf.type==='paragraph'
          ? `<p style="font-size:13px;color:var(--text2);line-height:1.65;white-space:pre-wrap;">${esc(val||'—')}</p>`
          : (Array.isArray(val)?val:(val?[val]:[])).map(v=>`<span class="pill" style="background:#ede9fe;color:#7c3aed;">${esc(v)}</span>`).join('')||'<span style="font-size:12px;color:var(--text3);">—</span>';
        return `<div style="margin-bottom:8px;"><p style="font-size:11px;color:#7c3aed;font-weight:600;margin-bottom:4px;">${esc(cf.name)}</p>${display}</div>`;
      }).join('')}
      ${viewDataBtn}
    </div>` : '';

  // Concept/Example each only get a tab once that specific video is filled
  // in — for everyone except admins/staff, who keep seeing all three tabs
  // (with a "No video yet" placeholder) so they can track what's left to do.
  const visibleTypes=['how','concept','example'].filter(type=>isAdmin || vidArr(w,type).length);
  if(!visibleTypes.includes(activeVideoType)) activeVideoType='how';
  const tabs=visibleTypes.map(type=>{
    const m=VID_META[type]; const isActive=type===activeVideoType;
    return `<div class="vid-tab${isActive?' active':''}" data-type="${type}" onclick="switchVideoTab(${jsStr(w.id)},${jsStr(type)})" role="tab" tabindex="0" data-kb aria-selected="${isActive?'true':'false'}"><i class="ti ${m.icon}" aria-hidden="true"></i><span>${m.label}</span></div>`;
  }).join('');

  // Some words have more than one accepted way to sign the same concept.
  // When the active tab has more than one video, show a row of small
  // "Option N" buttons underneath the main tabs to switch between them.
  const curVidList=vidArr(w,activeVideoType);
  let curVidIdx=activeVideoIndices[activeVideoType]||0;
  if(curVidIdx>=curVidList.length) curVidIdx=0;
  activeVideoIndices[activeVideoType]=curVidIdx;
  const vidOptionsHtml=curVidList.length>1
    ? `<div class="vid-options">${curVidList.map((o,i)=>`<div class="vid-opt-btn${i===curVidIdx?' active':''}" onclick="switchVideoOption(${jsStr(w.id)},${i})" role="button" tabindex="0" data-kb aria-pressed="${i===curVidIdx?'true':'false'}" title="${o.label?esc(o.label):''}">${esc(o.label||('Option '+(i+1)))}</div>`).join('')}</div>`
    : '';

  const ytId=safeYtId(curVidList[curVidIdx] && curVidList[curVidIdx].id);
  const videoHtml=ytId
    ?`<div id="ytGifTarget"></div>
      <div class="gif-tap-catcher" onclick="toggleGifControlsVisible(event)"></div>
      <div class="gif-controls">
        <button class="gif-ctrl-btn" id="gifPlayBtn" onclick="toggleGifPlay()" title="Play/Pause" aria-label="Pause video"><i class="ti ti-player-pause-filled" aria-hidden="true"></i></button>
        <div class="gif-speed-group" id="gifSpeedGroup" role="group" aria-label="Video speed">
          <button class="gif-speed-btn" aria-pressed="false" onclick="setGifSpeed(0.25,this)">0.25x</button>
          <button class="gif-speed-btn" aria-pressed="false" onclick="setGifSpeed(0.5,this)">0.5x</button>
          <button class="gif-speed-btn active" aria-pressed="true" onclick="setGifSpeed(1,this)">1x</button>
          <button class="gif-speed-btn" aria-pressed="false" onclick="setGifSpeed(1.5,this)">1.5x</button>
        </div>
        <button class="gif-ctrl-btn" onclick="openFsModal(${jsStr(ytId)})" title="Fullscreen" aria-label="Fullscreen video"><i class="ti ti-maximize" aria-hidden="true"></i></button>
      </div>`
    :`<div class="vid-ph"><i class="ti ti-video-off"></i><p>No video yet for <strong>${VID_META[activeVideoType].label}</strong></p></div>`;

  // Each video tab has its own text block. A block is only shown when it has
  // text, so students never see an empty "How to sign:" / "Example:" label.
  const DESC_BY_TAB={
    how:{label:'How to sign',text:w.desc},
    concept:{label:'English Definition',text:w.descConcept},
    example:{label:'Example',text:w.descExample},
  };
  const tabDesc={...(DESC_BY_TAB[activeVideoType]||DESC_BY_TAB.how)};
  // A video can carry its own text (e.g. a second meaning); when the selected
  // video has one, show it instead of the tab's shared text.
  const ownText=curVidList[curVidIdx] && curVidList[curVidIdx].text;
  if(ownText && String(ownText).trim()) tabDesc.text=ownText;
  const descHtml=(tabDesc.text&&String(tabDesc.text).trim())
    ? `<p class="entry-desc"><strong>${tabDesc.label}${multiMeaning?' — '+esc(meaningLabel(w, mGroup.findIndex(x=>x.id===w.id)+1)):''}:</strong> ${esc(tabDesc.text||'')}</p>` : '';

  const meaningHtml=multiMeaning
    ? `<div class="meaning-bar"><p class="meaning-bar-title"><i class="ti ti-list-numbers"></i> ${currentLang==='es'?`Esta palabra tiene ${mGroup.length} señas según el significado:`:`This word has ${mGroup.length} signs, depending on the meaning:`}</p>
        <div class="meaning-bar-list">${mGroup.map((m,i)=>`<button class="meaning-btn${m.id===w.id?' active':''}" onclick="selectWord(${jsStr(m.id)})"><span class="meaning-num">${i+1}.</span>${esc(meaningLabel(m,i+1))}</button>`).join('')}</div></div>`
    : '';
  const titleEn=multiMeaning?meaningBase(w.en):w.en;
  const titleEs=multiMeaning?groupedEs(w):w.es;
  const aliasList=wordAliases(w);
  const aliasHtml=aliasList.length
    ? `<p class="entry-aliases"><span>Also called:</span> ${aliasList.map(a=>esc(a)).join(', ')}</p>` : '';
  // Only APPROVED links are shown (pending/rejected ones never reach this list).
  const relWords=approvedRelatedWords(w);
  const relatedHtml=relWords.length
    ? `<div class="entry-related"><p class="entry-related-title"><i class="ti ti-arrows-exchange"></i> Related signs</p>
        <div class="entry-related-list">${relWords.map(r=>{
          const rName=grouped?groupedName(r):r.en, rEs=grouped?groupedEs(r):r.es;
          const rMulti=grouped && meaningGroup(r).length>1;
          const lbl=((currentLang==='es'&&rEs)?rEs:rName)+(rMulti&&String(r.meaningLabel||'').trim()?' ('+String(r.meaningLabel).trim()+')':'');
          return `<button class="entry-related-chip" onclick="selectWord(${jsStr(r.id)})">${esc(lbl)}</button>`;
        }).join('')}</div></div>` : '';

  document.getElementById('rightPanel').innerHTML=`
    <div class="detail-card">
      <div class="entry-header-row">
        <div class="entry-title-block">
          ${currentLang==='es'&&titleEs
            ? `<p class="entry-en solo" id="entryTitle" role="heading" aria-level="2" tabindex="-1"><span lang="es">${esc(titleEs)}</span> <span class="entry-en-secondary">| ${esc(titleEn)}</span></p>`
            : `<p class="entry-en" id="entryTitle" role="heading" aria-level="2" tabindex="-1">${esc(titleEn)}</p>${titleEs?`<p class="entry-es" lang="es">${esc(titleEs)}</p>`:''}`
          }
          ${aliasHtml}
        </div>
        <div class="entry-nav-buttons">
          ${prevId?`<button class="entry-nav-btn" onclick="selectWord(${jsStr(prevId)})" title="Previous word"><i class="ti ti-chevron-left"></i><span class="entry-nav-label">Previous</span></button>`:''}
          ${nextId?`<button class="entry-nav-btn" onclick="selectWord(${jsStr(nextId)})" title="Next word"><span class="entry-nav-label">Next Word</span><i class="ti ti-chevron-right"></i></button>`:''}
        </div>
      </div>
      ${meaningHtml}
      <div class="entry-tags">${pillsHtml}${handPills}${specialPills}</div>
      <div class="vid-tabs" role="tablist" aria-label="Video type">${tabs}</div>
      ${vidOptionsHtml}
      <div class="video-box">${videoHtml}</div>
      ${descHtml}
      ${relatedHtml}
      ${researcherHtml}
      <div class="feedback-wrap" id="feedbackWrap_${w.id}">
        ${renderFeedbackSection(w)}
      </div>
    </div>`;
  fbRating=0; fbType='';
  if(ytId) initGifPlayer(ytId); else destroyGifPlayer();
}

/* ══ FEEDBACK SECTION (rating average + public comments + comment box) ══ */
function renderFeedbackSection(w){
  const list = feedbackBySign[w.id] || [];
  const stats = ratingStatsBySign[w.id] || {count:0, avg:0};
  const avg = stats.avg;
  const avgRounded = Math.round(avg*10)/10;

  const avgStars = avg>0
    ? `<span class="fb-avg-stars">${'★'.repeat(Math.round(avg))}${'☆'.repeat(5-Math.round(avg))}</span>
       <span class="fb-avg-num">${avgRounded}</span>
       <span class="fb-avg-count">(${stats.count} rating${stats.count===1?'':'s'})</span>`
    : `<span class="fb-avg-count">No ratings yet — be the first!</span>`;

  // Comments (written feedback only — _kind==='comment'). Public ones are
  // visible to everyone; admins also see private ones, clearly marked.
  // (The comments query already applies the isPublic filter server-side for
  // non-admins, so this is just separating comments from rating docs.)
  // Defence in depth: after an admin signs out in the same tab, feedbackBySign may still hold
  // PRIVATE comments loaded under the admin session — never render those for non-admins.
  const visibleComments = list.filter(f=>f._kind==='comment' && (isAdmin || f.isPublic===true));
  const commentsHtml = visibleComments.map(f=>{
    const stars = f.rating ? `<span class="fb-comment-stars">${'★'.repeat(f.rating)}${'☆'.repeat(5-f.rating)}</span>` : '';
    const date = f.ts ? new Date(f.ts).toLocaleDateString() : '';
    const name = f.displayName || 'Anonymous';
    const privacyBadge = !f.isPublic ? `<span class="fb-badge" style="background:var(--bg2);color:var(--text3);">Private</span>` : '';
    const reply = f.teamReply
      ? `<div class="fb-team-reply"><div class="fb-team-reply-header"><i class="ti ti-shield-check" style="margin-right:3px;"></i>Response from the team</div><div class="fb-team-reply-text">${esc(f.teamReply)}</div></div>`
      : '';
    const adminActions = isAdmin ? `
      <div class="fb-comment-actions">
        ${f.isPublic
          ? `<button class="fb-mini-btn" onclick="toggleFeedbackPublic(${jsStr(w.id)},'${safeDocId(f.id)}',false)"><i class="ti ti-eye-off"></i> Hide</button>`
          : `<button class="fb-mini-btn" onclick="toggleFeedbackPublic(${jsStr(w.id)},'${safeDocId(f.id)}',true)"><i class="ti ti-eye"></i> Make public</button>`}
        <button class="fb-mini-btn" onclick="openTeamReplyPrompt(${jsStr(w.id)},'${safeDocId(f.id)}')"><i class="ti ti-message-reply"></i> ${f.teamReply?'Edit reply':'Reply'}</button>
        <button class="fb-mini-btn danger" onclick="deleteFeedback('${safeDocId(f.id)}',${jsStr(w.id)})"><i class="ti ti-trash"></i> Delete</button>
      </div>` : '';
    return `<div class="fb-comment">
      <div class="fb-comment-header"><span class="fb-comment-name">${esc(name)}</span>${stars}${privacyBadge}<span class="fb-comment-date">${date}</span></div>
      <div class="fb-comment-text">${esc(f.text)}</div>
      ${reply}
      ${adminActions}
    </div>`;
  }).join('');

  // Comment box: requires guest Google login (separate from admin login)
  const isLoggedIn = !!currentUser;
  const prefNick = userPrefs?.nickname || currentUser?.displayName || '';
  const prefAnon = !!userPrefs?.anonymous;
  const commentBox = isLoggedIn
    ? `<div class="fb-name-row">
         <input type="text" class="fb-name-input" id="fbNick_${w.id}" maxlength="50" placeholder="Your display name" value="${prefAnon?'':esc(prefNick)}" ${prefAnon?'disabled':''} oninput="onNickInput(${jsStr(w.id)})"/>
         <label class="fb-anon-toggle">
           <input type="checkbox" id="fbAnon_${w.id}" ${prefAnon?'checked':''} onchange="onAnonToggle(${jsStr(w.id)})"/>
           <span>Post anonymously<span class="fb-anon-preview" id="fbAnonPreview_${w.id}">${prefAnon?` (shown as ${anonLabelFor(currentUser.uid)})`:''}</span></span>
         </label>
       </div>
       <div class="star-row" id="starRow_${w.id}">
         ${[1,2,3,4,5].map(n=>`<span class="star" onclick="setFbRating(${n},${jsStr(w.id)})" role="button" tabindex="0" data-kb aria-label="${n} star${n===1?'':'s'}" onmouseover="hoverStars(${n},${jsStr(w.id)})" onmouseout="resetStarHover(${jsStr(w.id)})">★</span>`).join('')}
       </div>
       <div class="fb-type-row">${['Bug','Suggestion','Other'].map(t=>`<span class="fb-type" onclick="setFbType(${jsStr(t)},${jsStr(w.id)})" role="button" tabindex="0" data-kb>${t}</span>`).join('')}</div>
       <textarea class="fb-textarea" id="fbText_${w.id}" maxlength="2000" placeholder="Your feedback (optional)..."></textarea>
       <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
         <button class="fb-submit" onclick="submitFeedback(${jsStr(w.id)})">Send feedback</button>
         <span class="fb-success" id="fbSuccess_${w.id}"><i class="ti ti-circle-check"></i> Thank you!</span>
       </div>
       <p class="fb-privacy-note"><i class="ti ti-lock" style="margin-right:3px;"></i>Your comment is private by default. Our team may choose to make helpful comments public for discussion. Only your chosen name and comment are ever shown — never your email.</p>`
    : (hasRatedBefore(w.id)
       ? `<div class="fb-guest-login">
            <p><i class="ti ti-circle-check" style="color:var(--success);margin-right:4px;"></i>You've already rated this sign on this device. Thanks!</p>
            <button class="google-btn" style="margin-top:8px;" onclick="loginGoogleForComment(${jsStr(w.id)})">
              <svg viewBox="0 0 24 24" width="16" height="16"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
              Sign in with Google to leave a comment
            </button>
          </div>`
       : `<div class="fb-guest-login">
         <p>Rate this sign with stars right away, or sign in with Google to leave a written comment.</p>
         <div class="star-row" id="starRow_${w.id}" style="justify-content:center;">
           ${[1,2,3,4,5].map(n=>`<span class="star" onclick="quickRate(${n},${jsStr(w.id)})" role="button" tabindex="0" data-kb aria-label="Rate ${n} out of 5" onmouseover="hoverStars(${n},${jsStr(w.id)})" onmouseout="resetStarHover(${jsStr(w.id)})">★</span>`).join('')}
         </div>
         <button class="google-btn" style="margin-top:8px;" onclick="loginGoogleForComment(${jsStr(w.id)})">
           <svg viewBox="0 0 24 24" width="16" height="16"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
           Sign in with Google to comment
         </button>
       </div>`);

  return `
    <div class="feedback-title"><i class="ti ti-message-circle"></i> Feedback</div>
    <div class="fb-avg-row">${avgStars}</div>
    ${commentBox}
    ${commentsHtml ? `<div class="fb-comment-list">${commentsHtml}</div>` : ''}
  `;
}

/* ══ "GIF-style" sign video player ══
   The Dictionary shows each sign's video as something closer to a
   looping, speed-adjustable GIF than a normal embedded YouTube player —
   no YouTube controls/branding, autoplay + loop, custom play/pause and
   speed buttons instead. Built on the YouTube IFrame Player API (needed
   for programmatic play/pause/speed — URL params alone can't do that).
   Only one sign video is ever shown at a time (renderDetail fully
   replaces the panel on every tab/option/word change), so a single
   global player instance is enough — no per-video bookkeeping needed. */
let ytApiReady=false, ytApiLoading=false, ytGifPlayer=null, pendingGifYtId=null;

function ensureYtApi(cb){
  if(ytApiReady){ cb(); return; }
  const prevCb = window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady=()=>{ ytApiReady=true; if(typeof prevCb==='function') prevCb(); cb(); };
  if(!ytApiLoading){
    ytApiLoading=true;
    const tag=document.createElement('script');
    tag.src='https://www.youtube.com/iframe_api';
    document.head.appendChild(tag);
  }
}

let gifLoopWatcher=null;
function stopGifLoopWatcher(){ if(gifLoopWatcher){ clearInterval(gifLoopWatcher); gifLoopWatcher=null; } }
function destroyGifPlayer(){
  stopGifLoopWatcher();
  if(ytGifPlayer){ try{ ytGifPlayer.destroy(); }catch(e){} ytGifPlayer=null; }
}

// Autoplay + continuous loop, GIF-style. Note: for clips under ~5 seconds,
// YouTube's own center pause/replay icon can briefly flash regardless of
// what we do here — this is a known YouTube platform limitation on very
// short embeds, not something fixable from our side (confirmed after
// trying several approaches). Since most of these sign clips are under
// 5 seconds, continuous auto-loop was chosen over a "play once, click to
// replay" alternative, since that traded away the auto-loop behavior
// without actually eliminating the icon either.
function initGifPlayer(ytId){
  destroyGifPlayer();
  pendingGifYtId=ytId;
  ensureYtApi(()=>{
    // The detail panel may have re-rendered again (or navigated away)
    // before the API finished loading — only proceed if this is still
    // the video that should be showing, and its target div still exists.
    if(pendingGifYtId!==ytId) return;
    const target=document.getElementById('ytGifTarget');
    if(!target) return;
    ytGifPlayer=new YT.Player('ytGifTarget',{
      videoId:ytId,
      playerVars:{autoplay:1,mute:1,controls:0,modestbranding:1,rel:0,disablekb:1,iv_load_policy:3,fs:0,playsinline:1},
      events:{
        onReady:(e)=>{ e.target.mute(); e.target.playVideo(); startGifLoopWatcher(e.target); },
        // Fallback only — the watcher below should normally catch it first
        // by seeking back just shy of the true end, but if it's ever
        // missed, still restart rather than leaving the video frozen.
        onStateChange:(e)=>{ if(e.data===YT.PlayerState.ENDED){ e.target.seekTo(0); e.target.playVideo(); } }
      }
    });
  });
}

// Checks playback position ~6x/sec and seeks back to the start just
// before the true end, so the player stays continuously in the PLAYING
// state — avoids the extra icon-flash that a genuine ended→restart
// transition causes on top of the baseline short-clip limitation above.
function startGifLoopWatcher(player){
  stopGifLoopWatcher();
  gifLoopWatcher=setInterval(()=>{
    try{
      const dur=player.getDuration(), cur=player.getCurrentTime();
      if(dur>0 && cur>0 && dur-cur<0.35) player.seekTo(0,true);
    }catch(e){}
  },150);
}

// Controls are hover-to-reveal on desktop (see .video-box:hover CSS), but
// hover doesn't exist on touch devices. This gives touch users an
// equivalent: tap the video to show the controls, tap it again to hide.
// Bound to the transparent .gif-tap-catcher layer rather than the video
// itself, because a cross-origin YouTube iframe swallows clicks — they
// never bubble out to the parent page's own click handlers.
window.toggleGifControlsVisible=function(e){
  e.currentTarget.closest('.video-box')?.classList.toggle('controls-visible');
};

window.toggleGifPlay=function(){
  if(!ytGifPlayer) return;
  const btn=document.getElementById('gifPlayBtn');
  const playing=ytGifPlayer.getPlayerState()===1; // 1 = YT.PlayerState.PLAYING
  if(playing){ ytGifPlayer.pauseVideo(); if(btn){ btn.innerHTML='<i class="ti ti-player-play-filled" aria-hidden="true"></i>'; btn.setAttribute('aria-label','Play video'); } }
  else { ytGifPlayer.playVideo(); if(btn){ btn.innerHTML='<i class="ti ti-player-pause-filled" aria-hidden="true"></i>'; btn.setAttribute('aria-label','Pause video'); } }
};

window.setGifSpeed=function(rate,btnEl){
  if(ytGifPlayer) ytGifPlayer.setPlaybackRate(rate);
  btnEl.closest('#gifSpeedGroup')?.querySelectorAll('.gif-speed-btn').forEach(b=>{ b.classList.remove('active'); b.setAttribute('aria-pressed','false'); });
  btnEl.classList.add('active'); btnEl.setAttribute('aria-pressed','true');
};

window.switchVideoTab=function(wId,type){ const w=WORDS.find(x=>x.id===wId); if(!w) return; activeVideoType=type; activeVideoIndices[type]=0; renderDetail(w); };
window.switchVideoOption=function(wId,idx){ const w=WORDS.find(x=>x.id===wId); if(!w) return; activeVideoIndices[activeVideoType]=idx; renderDetail(w); };
window.openFsModal=function(ytId){ ytId=safeYtId(ytId); document.getElementById('fsIframe').src=`https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0`; document.getElementById('fsModal').classList.add('show'); };
window.closeFsModal=function(){ document.getElementById('fsIframe').src=''; document.getElementById('fsModal').classList.remove('show'); };

/* ══ FEEDBACK (public submit) ══ */
window.setFbRating=function(n,wId){ fbRating=n; updateStars(n,wId); };
window.hoverStars=function(n,wId){ updateStars(n,wId); };
window.resetStarHover=function(wId){ updateStars(fbRating,wId); };
function updateStars(n,wId){ document.querySelectorAll(`#starRow_${wId} .star`).forEach((s,i)=>s.classList.toggle('on',i<n)); }
window.setFbType=function(t,wId){ fbType=t; document.querySelectorAll('#rightPanel .fb-type').forEach(el=>el.classList.toggle('on',el.textContent===t)); };

// Debounced-ish save: persists nickname as the user types
let nickSaveTimer;
window.onNickInput=function(wId){
  if(!currentUser) return;
  const val=document.getElementById(`fbNick_${wId}`)?.value||'';
  clearTimeout(nickSaveTimer);
  nickSaveTimer=setTimeout(()=>{ saveUserPrefs(val, !!userPrefs?.anonymous); }, 500);
};

window.onAnonToggle=function(wId){
  if(!currentUser) return;
  const checked=document.getElementById(`fbAnon_${wId}`)?.checked||false;
  const nickInput=document.getElementById(`fbNick_${wId}`);
  const preview=document.getElementById(`fbAnonPreview_${wId}`);
  if(nickInput) nickInput.disabled=checked;
  if(preview) preview.textContent = checked ? ` (shown as ${anonLabelFor(currentUser.uid)})` : '';
  saveUserPrefs(nickInput?.value||'', checked);
};

window.submitFeedback=async function(wId){
  if(!currentUser){ showToast('Please sign in with Google to comment.'); return; }
  const text=document.getElementById(`fbText_${wId}`)?.value.trim()||'';
  if(!fbRating&&!text){ showToast('Please add a rating or comment.'); return; }
  if(!text && fbRating && hasRatedBefore(wId)){ showToast('You already rated this sign on this device.'); return; }
  const w=WORDS.find(x=>x.id===wId);
  const displayName=resolveDisplayName().slice(0,100); // firestore.rules: displayName <= 100 chars
  const ts=Date.now();
  try{
    // Written feedback goes to the private-by-default comments collection. The rating
    // is duplicated here too (display-only, next to the comment) — it is NOT re-counted
    // toward the average; that only ever comes from the dedicated rating doc below.
    // Writes are now SEQUENTIAL (comment first). They used to run in parallel, so if the
    // comment failed after the rating had already been saved, the retry added the rating
    // a second time and double-counted it in the average.
    if(text) await addDoc(collection(db,'feedbackComments'),{
      signId:wId, signName:(w?.en||'').slice(0,300),
      rating:fbRating, type:fbType||'Other', text,
      displayName, // chosen nickname or Anonymous_#### — email intentionally NOT stored
      isPublic:false, // private by default; admin can make public
      teamReply:'',
      ts
    });
    // A star rating always goes to the dedicated (public, average-only) collection, once per
    // device per sign (signed-in users could previously re-rate the same sign endlessly).
    if(fbRating && !hasRatedBefore(wId)){
      try{
        await addDoc(collection(db,'feedback'),{ signId:wId, rating:fbRating, ts });
        markRated(wId);
      }catch(e){ if(!text) throw e; console.error('Rating write failed (comment was saved):', e); }
    }
  }catch(err){
    console.error('Feedback submit failed:',err);
    showToast('⚠ Could not send feedback — please try again later.');
    return;
  }
  const sEl=document.getElementById(`fbSuccess_${wId}`);
  if(sEl){ sEl.style.display='flex'; setTimeout(()=>sEl.style.display='none',3000); }
  document.getElementById(`fbText_${wId}`).value='';
  fbRating=0; fbType=''; updateStars(0,wId);
  document.querySelectorAll('#rightPanel .fb-type').forEach(el=>el.classList.remove('on'));
  await loadFeedbackForSign(wId, true);
  if(activeWord===wId) renderDetail(w);
  showToast('Feedback submitted — thank you!');
};

// Quick star-only rating for guests who aren't signed in (no comment, no name needed)
function hasRatedBefore(wId){
  try{ return localStorage.getItem('signbiz_rated_'+wId)==='1'; }
  catch(e){ return false; }
}
function markRated(wId){
  try{ localStorage.setItem('signbiz_rated_'+wId,'1'); }catch(e){}
}

window.quickRate=async function(n,wId){
  if(hasRatedBefore(wId)){ showToast('You already rated this sign on this device.'); return; }
  const w=WORDS.find(x=>x.id===wId);
  try{
    await addDoc(collection(db,'feedback'),{ signId:wId, rating:n, ts:Date.now() });
  }catch(err){
    console.error('Quick rate failed:',err);
    showToast('⚠ Could not save rating — please try again later.');
    return;
  }
  markRated(wId);
  await loadFeedbackForSign(wId, true);
  if(activeWord===wId) renderDetail(w);
  showToast('Thanks for rating!');
};


/* ══ ADMIN: SIGNS TABLE ══ */
let adminTablePage=1;


/* ══ CHIPS HELPER ══ */
function buildChips(containerId, values, selected, onToggle, singleSelect=false){
  const el=document.getElementById(containerId); if(!el) return;
  el.innerHTML='';
  if(!values.length){ el.innerHTML='<p style="font-size:11px;color:var(--text3);">No options yet — use the + button to add one.</p>'; return; }
  values.forEach(v=>{
    const on=Array.isArray(selected)?selected.includes(v):selected===v;
    const chip=document.createElement('span'); chip.className='ms-chip'+(on?' on':''); chip.textContent=v;
    chip.onclick=()=>{ if(singleSelect){ onToggle(v); return; } const nowOn=chip.classList.toggle('on'); onToggle(v,nowOn); };
    el.appendChild(chip);
  });
}


function termKey(s){
  return foldText(String(s??'').replace(/[’‘`´']/g,'')).replace(/[.,;:!?"]+$/,'').replace(/\s+/g,' ').trim();
}

   // termKey → [entry, ...]
        // multi-word terms + acronyms, longest first (for YouTube titles)


// ── Existing "Financial Literacy Lessons" category → 📘 BUS 250 book → Chapter 1 … 15 → signs ──
// Uses the category you already have (it is never created here). The first time an admin opens
// the sign editor, the BUS 250 book and its Chapter 1–15 cards are added inside it — only the
// missing pieces, so nothing that's already in the category is touched. The book and the chapter
// cards can be renamed later; they're recognised by an internal key / chapter number.
const BUS250_FIELD_NAME = 'Financial Literacy Lessons';
const squash = s => termKey(s).replace(/[^a-z0-9]/g,'');
function bus250BookField(){
  return CUSTOM_FIELDS.find(cf=>cf.type!=='paragraph' && squash(cf.name)===squash(BUS250_FIELD_NAME));
}


   // don't ask twice about the same video + sign(s)
          // {matches, chosenId, row, videoId, ytTitle}


window.closeEditModal=function(){ document.getElementById('editModal').classList.remove('show'); };


window.closeDeleteModal=function(){ document.getElementById('deleteModal').classList.remove('show'); };


function rerenderActiveLandingSurface(){
  if(document.getElementById('pageTopics')?.classList.contains('active')) renderTopicsLanding();
  if(document.getElementById('pageCategoryOptions')?.classList.contains('active') && activeCatOptFieldId) renderCategoryOptionsPage(activeCatOptFieldId);
}


/* ══ TOAST ══ */
let toastTimer;
window.showToast=function(msg, ms=2600){ const t=document.getElementById('toast'); t.textContent=msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.classList.remove('show'),ms); };

document.addEventListener('keydown',e=>{ if(e.key==='Escape'){
  // The phone menu closes too; the keyboard goes back to the ☰ button that opened it.
  if(document.getElementById('headerNav')?.classList.contains('mobile-open')){ closeMobileMenu(); document.querySelector('.mobile-menu-btn')?.focus(); }
  closeFsModal(); closeEditModal(); closeDeleteModal(); hideEsNotice(); } });

/* ══ CONTACT PAGE ══ */
let CONTACT_CONTENT={
  title:'Get in Touch',
  body:'Have a question about SignBiz? Fill in the form below and we\'ll get back to you.'
};
let CONTACTS=[]; // cached for admin tab

async function loadContactContent(){
  try{
    const snap=await getSiteDoc('contact');
    if(snap.exists()){
      const d=snap.data();
      if(d.title) CONTACT_CONTENT.title=d.title;
      if(d.body)  CONTACT_CONTENT.body=d.body;
    }
  }catch(err){ console.error('loadContactContent failed:',err); }
  renderContactView();
}

function renderContactView(){
  const tEl=document.getElementById('contactTitleView');
  const bEl=document.getElementById('contactBodyView');
  if(tEl) tEl.textContent=CONTACT_CONTENT.title;
  if(bEl) bEl.textContent=CONTACT_CONTENT.body;
  const editBtn=document.getElementById('contactEditBtn');
  if(editBtn) editBtn.style.display=isAdmin?'flex':'none';
}

window.enterContactEdit=function(){
  const cl=document.getElementById('contactLabelInput'); if(cl) cl.value=CONTACT_TAB_LABEL;
  document.getElementById('contactTitleInput').value=CONTACT_CONTENT.title;
  document.getElementById('contactBodyInput').value=CONTACT_CONTENT.body;
  document.getElementById('contactTitleView').style.display='none';
  document.getElementById('contactBodyView').style.display='none';
  document.getElementById('contactEditBtn').style.display='none';
  document.getElementById('contactEditForm').style.display='block';
};

window.cancelContactEdit=function(){
  document.getElementById('contactTitleView').style.display='';
  document.getElementById('contactBodyView').style.display='';
  document.getElementById('contactEditBtn').style.display=isAdmin?'flex':'none';
  document.getElementById('contactEditForm').style.display='none';
};

window.saveContactContent=async function(){
  const title=document.getElementById('contactTitleInput').value.trim()||'Get in Touch';
  const body=document.getElementById('contactBodyInput').value.trim();
  showSaving(true);
  const lblEl=document.getElementById('contactLabelInput');
  const label=lblEl?(lblEl.value.trim()||CONTACT_TAB_LABEL):CONTACT_TAB_LABEL;
  try{
    await setDoc(doc(db,'siteContent','contact'),{title,body},{merge:true});
    if(label!==CONTACT_TAB_LABEL) await setDoc(doc(db,'siteContent','aboutContact'),{label},{merge:true});
    siteContentChanged();
  }
  catch(err){ console.error('saveContactContent failed:',err); showToast('⚠ Could not save ('+(err&&err.code?err.code:'error')+').'); showSaving(false); return; }
  showSaving(false);
  CONTACT_CONTENT.title=title; CONTACT_CONTENT.body=body; CONTACT_TAB_LABEL=label;
  renderAboutTabBar(); renderHeaderNav();
  renderContactView();
  cancelContactEdit();
  showToast('Contact page header updated');
};

window.onContactTypeChange=function(){
  const type=document.querySelector('input[name="contactType"]:checked')?.value||'';
  const orgField=document.getElementById('contactOrgField');
  const researcherNotice=document.getElementById('contactResearcherNotice');
  if(orgField) orgField.style.display=(type==='teacher'||type==='researcher')?'block':'none';
  if(researcherNotice) researcherNotice.style.display=(type==='researcher')?'block':'none';
  // Highlight selected type radio label
  document.querySelectorAll('#contactTypeGroup label').forEach(lbl=>{
    const inp=lbl.querySelector('input[type="radio"]');
    const selected=inp && inp.checked;
    lbl.style.borderColor=selected?'var(--accent)':'var(--border2)';
    lbl.style.background=selected?'var(--accent-light)':'var(--bg2)';
    lbl.style.color=selected?'var(--accent)':'var(--text)';
  });
};

window.submitContactForm=async function(){
  const type=document.querySelector('input[name="contactType"]:checked')?.value||'';
  const name=document.getElementById('contactName').value.trim();
  const email=document.getElementById('contactEmail').value.trim();
  const message=document.getElementById('contactMessage').value.trim();
  const org=document.getElementById('contactOrg').value.trim();
  const errEl=document.getElementById('contactError');
  const successEl=document.getElementById('contactSuccess');
  const submitBtn=document.getElementById('contactSubmitBtn');
  errEl.style.display='none';
  successEl.style.display='none';

  // Honeypot check — a real visitor never sees or fills this field, so any
  // value here means a bot filled every input blindly. Silently pretend
  // success (don't write anything, don't show an error) rather than
  // telling the bot its submission was rejected — that just teaches it
  // to look for a different tell to work around.
  const honeypot=document.getElementById('contactHoneypot')?.value||'';
  if(honeypot){
    successEl.innerHTML=`<strong>Message sent!</strong> Thanks, ${esc(name||'there')}. We'll get back to you soon.`;
    successEl.style.display='block';
    document.querySelectorAll('input[name="contactType"]').forEach(r=>r.checked=false);
    ['contactName','contactEmail','contactOrg','contactMessage','contactHoneypot'].forEach(id=>{ const el=document.getElementById(id); if(el) el.value=''; });
    return;
  }

  // Validate. The message is read out (role="alert"), the field is marked as wrong and gets the
  // keyboard, so people using a screen reader know what to fix and where.
  ['contactName','contactEmail','contactOrg','contactMessage'].forEach(id=>document.getElementById(id)?.removeAttribute('aria-invalid'));
  const fail=(msg,id)=>{ errEl.textContent=msg; errEl.style.display='block';
    const f=id&&document.getElementById(id); if(f){ f.setAttribute('aria-invalid','true'); f.setAttribute('aria-describedby','contactError'); f.focus(); }
    else document.querySelector('input[name="contactType"]')?.focus(); };
  if(!type){ fail('Please select a type of enquiry.'); return; }
  if(!name){ fail('Please enter your name.','contactName'); return; }
  if(!/^[^\s@?&,;<>"']+@[^\s@?&,;<>"']+\.[^\s@?&,;<>"']+$/.test(email)){ fail('Please enter a valid email address.','contactEmail'); return; }
  if((type==='teacher'||type==='researcher')&&!org){ fail('Please enter your organisation or institution.','contactOrg'); return; }
  if(!message){ fail('Please enter a message.','contactMessage'); return; }
  if(name.length>200||email.length>300||org.length>300||message.length>5000){ fail('One of the fields is too long (name 200, organisation 300, message 5000 characters).', name.length>200?'contactName':email.length>300?'contactEmail':org.length>300?'contactOrg':'contactMessage'); return; }

  submitBtn.disabled=true;
  submitBtn.innerHTML='<i class="ti ti-loader"></i> Sending…';

  try{
    await addDoc(collection(db,'contacts'),{
      type, name, email, message,
      org: org||'',
      ts: Date.now()
    });
    successEl.innerHTML=`<strong>Message sent!</strong> Thanks, ${esc(name)}. We'll get back to you at ${esc(email)} soon.`;
    successEl.style.display='block';
    // Reset form
    document.querySelectorAll('input[name="contactType"]').forEach(r=>r.checked=false);
    document.getElementById('contactName').value='';
    document.getElementById('contactEmail').value='';
    document.getElementById('contactOrg').value='';
    document.getElementById('contactMessage').value='';
    document.getElementById('contactOrgField').style.display='none';
    document.getElementById('contactResearcherNotice').style.display='none';
    onContactTypeChange();
  }catch(err){
    console.error('submitContactForm failed:',err);
    errEl.textContent='⚠ Could not send. Please try again.';
    errEl.style.display='block';
  }finally{
    submitBtn.disabled=false;
    submitBtn.innerHTML='<i class="ti ti-send"></i> Send message';
  }
};


/* ══ KEYBOARD & SCREEN READERS ══
   Cards, word rows, menu entries, video tabs and stars are not <button>s. They carry a role,
   tabindex="0" and data-kb, and Enter or Space "clicks" them, like a real button. */
document.addEventListener('keydown',e=>{
  if((e.key!=='Enter' && e.key!==' ') || e.altKey || e.ctrlKey || e.metaKey) return;
  const el=e.target;
  if(!(el instanceof Element) || !el.hasAttribute('data-kb') || el.isContentEditable) return;
  e.preventDefault();
  const inMenu=!!el.closest('#headerNav'), isWord=el.classList.contains('word-row');
  const key={cls:el.classList[0], label:el.getAttribute('aria-label'), text:el.textContent.trim()};
  el.click();
  // Many lists are redrawn on click (handshapes, video tabs, stars…): put the keyboard back on
  // the same control in the new drawing instead of losing it to the top of the page.
  if(!el.isConnected && !inMenu && !isWord && key.cls) setTimeout(()=>{
    if(document.activeElement && document.activeElement!==document.body) return;
    const m=[...document.querySelectorAll('.'+CSS.escape(key.cls)+'[data-kb]')].find(x=>x.getAttribute('aria-label')===key.label && x.textContent.trim()===key.text);
    m?.focus();
  }, 30);
  // Like following a link: carry on reading the new page / the chosen word.
  if(inMenu || el.classList.contains('topic-card') || el.classList.contains('book-card')) setTimeout(focusPageContent, 60);
  else if(isWord) setTimeout(()=>{ const t=document.getElementById('entryTitle'); if(t) t.focus(); }, 60);
});
// Text boxes show their focus ring only for people moving with the Tab key, not on a click or tap.
document.addEventListener('keydown',e=>{ if(e.key==='Tab') document.documentElement.classList.add('kb-nav'); },true);
// Tablets / zoomed-in desktops: when the full header is wider than the screen, step it
// down one stage at a time until it fits (see the matching CSS in index.html):
// search box → 🔍 pop-up, no Gallaudet logo, tighter spacing, icon-only buttons,
// and only as a last resort the phone-style ☰ menu.
(function(){
  const root=document.documentElement; let raf=0;
  const STAGES=['hdr-search-pop','hdr-snug','hdr-no-galla','hdr-tight','hdr-compact'];   // lightest change first
  function fitHeader(){
    const h=document.getElementById('mainHeader'); if(!h) return;
    // Too wide: something runs past the header's side padding. Too tall: menu words wrap onto
    // three lines (the normal header is about 66px high), which looks crowded.
    // Menu words broken onto two lines ("Resources" / "▾") also count, but only for the light
    // steps (search icon, hide Gallaudet logo, tighter spacing) — never as a reason for icon-only
    // buttons or the ☰ menu.
    const wraps=()=>[...h.querySelectorAll('.header-nav:not(.mobile-open) > .nav-item')].some(el=>{
      if(!el.offsetParent) return false; const r=document.createRange(); r.selectNodeContents(el);
      const tops=[...r.getClientRects()].filter(x=>x.width>0).map(x=>Math.round(x.top)); return tops.length>1 && Math.max(...tops)-Math.min(...tops)>4; });
    const tooWide=(checkWrap)=>{ if(h.scrollWidth>h.clientWidth+1) return true; const hr=h.getBoundingClientRect(), pad=parseFloat(getComputedStyle(h).paddingRight)||0;
      if([...h.children].some(c=>c.offsetParent!==null && getComputedStyle(c).position!=='fixed' && c.getBoundingClientRect().right>hr.right-pad+1)) return true;
      return window.innerWidth>768 && (hr.height>72 || (checkWrap && wraps())); };
    root.classList.remove(...STAGES);
    if(h.style.display!=='none'){
      if(window.innerWidth<=768){ if(tooWide()) root.classList.add('hdr-tight'); }
      else for(const c of STAGES){ if(!tooWide(c==='hdr-search-pop'||c==='hdr-no-galla'||c==='hdr-snug')) break; root.classList.add(c); }
    }
    if(!root.classList.contains('hdr-search-pop')) window.closeSearchPop?.(false);
    if(window.innerWidth>768 && !root.classList.contains('hdr-compact')){ const nav=document.getElementById('headerNav'); if(nav && nav.classList.contains('mobile-open')) window.closeMobileMenu?.(); }
  }
  const sched=()=>{ cancelAnimationFrame(raf); raf=requestAnimationFrame(fitHeader); };
  window.addEventListener('resize',sched);
  const start=()=>{ const h=document.getElementById('mainHeader'); if(!h) return;
    // typing in the search box redraws its suggestion list; that never changes the header width
    new MutationObserver(ms=>{ if(ms.some(m=>!m.target.closest?.('.search-autocomplete'))) sched(); }).observe(h,{childList:true,subtree:true,attributes:true,attributeFilter:['style']}); sched(); };
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',start); else start();
})();
document.addEventListener('pointerdown',()=>document.documentElement.classList.remove('kb-nav'),true);
// Menu dropdowns (Resources ▾, About us ▾) open on mouse hover; for the keyboard they open
// while Tab is on the menu entry or inside its list, and Escape closes them.
document.addEventListener('focusin',e=>{
  const w=e.target.closest?.('.nav-dropdown-wrap');
  document.querySelectorAll('.nav-dropdown-wrap.kb-open').forEach(x=>{ if(x!==w) x.classList.remove('kb-open'); });
  if(w && e.target.matches(':focus-visible')) w.classList.add('kb-open');
});
document.addEventListener('focusout',e=>{
  const w=e.target.closest?.('.nav-dropdown-wrap');
  if(w && !(e.relatedTarget && w.contains(e.relatedTarget))) setTimeout(()=>{ if(!w.contains(document.activeElement)) w.classList.remove('kb-open'); },0);
});
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape') return;
  const w=document.activeElement?.closest?.('.nav-dropdown-wrap.kb-open'); if(!w) return;
  w.classList.remove('kb-open'); w.querySelector('.nav-item')?.focus();
});
// Move the keyboard / screen-reader position to the start of the page now on screen.
window.focusPageContent=function(){
  const pg=document.querySelector('.page.active'); if(!pg) return false;
  const vis=e=>e && e.offsetParent!==null;
  const t=[...pg.querySelectorAll('h1,[role=heading][aria-level="1"],h2,[role=heading][aria-level="2"]')].find(vis) || pg;
  if(!t.hasAttribute('tabindex')) t.setAttribute('tabindex','-1');
  t.focus({preventScroll:false});
  if(document.activeElement!==t){ pg.setAttribute('tabindex','-1'); pg.focus(); }
  return false;
};
// Browser-tab / screen-reader title for the page on screen.
function setDocTitle(part){
  const base='SignBiz — Business Sign Language Dictionary';
  document.title = part ? part+' | SignBiz' : base;
}
// Short spoken update (search results, …) for screen-reader users; shown to no one.
let srSayTimer=null;
function srSay(text){
  const el=document.getElementById('srStatus'); if(!el) return;
  clearTimeout(srSayTimer);
  srSayTimer=setTimeout(()=>{ el.textContent=''; setTimeout(()=>{ el.textContent=text; },50); }, 700);
}

/* ══ INIT ══ */
async function init(){
  // No waiting for reCAPTCHA here any more: the public snapshot was already requested by
  // index.html (see readPublicSnapshot); only reads that go through Firebase wait for it.
  // The dictionary snapshot and the 4 siteContent docs don't depend on each other, so they
  // are fetched at the same time (used to be one after the other = an extra round-trip).
  dataLoadedPromise = loadAllPublic();
  // One read for all About/Contact/nav content (publicSnapshot/site); each loader
  // below then reads from that bundle, or straight from siteContent if it's missing.
  siteSnapshotLoaded = loadSiteSnapshot();
  const siteContentPromise = siteSnapshotLoaded.then(()=>Promise.all([loadAboutContent(), loadContactContent(), loadTopicsHeroContent(), loadNavOrder(), loadResourcesContent(), loadNewsContent()]));
  try{ await dataLoadedPromise; }
  catch(e){ console.error(e); showToast('⚠ Firebase connection error. Check your config and Firestore rules.'); }
  try{ await siteContentPromise; }
  catch(e){ console.error('site content load failed:', e); }
  renderHeaderNav();
  document.getElementById('appLoading').style.display='none';
  document.getElementById('mainHeader').style.display='flex';
  // Hide search bar initially (only shown on Dictionary page)
  const sw=document.querySelector('.header-search');
  if(sw) sw.classList.remove('hs-visible');
  const msb=document.getElementById('mobileSearchBtn');
  if(msb) msb.style.display='none';
  buildFilterPanel(); buildFilterTags(); buildHsGrid(); doFilter();
  // Pre-render first About Us sub-panel so it's ready
  document.body.dataset.aboutSubpage='mission';
  renderAboutTabBar();
  showPage('topics');
  // Deep link from the static SEO pages (/sign/<slug>/ → "/?sign=<id>"): open that sign directly.
  try{
    _urlReady=true;
    await restoreFromUrl();
  }catch(e){ console.warn('deep link failed', e); }
}

/* ══ SIGN DATA (ELAN annotation lookup) ══
   Loaded from Firestore's signData collection via loadSignData(), called
   from onAuthStateChanged() — only for admins/researchers, since this is
   consent-restricted research data (see firestore.rules). Keyed by WORD
   (uppercase). Each entry is an array of
   tokens (GLOSS occurrences). Each token:
   { gloss: {tag,begin_tc,begin_sec,end_tc,end_sec,value}, rows: [...] }
   New Group uploads (Group 5, 6, ...) just need new documents added to
   that collection -- no code changes needed here.
*/

/* ══ VIEW DATA MODAL ══ */
const TAG_ORDER=['GLOSS','HS_R_Append','HS_R','HS_L_Append','HS_L','Movement','Merge','Notes'];

function vdTagClass(tag){
  const map={'GLOSS':'vd-tag-GLOSS','HS_R':'vd-tag-HS_R','HS_L':'vd-tag-HS_L',
    'HS_R_Append':'vd-tag-HS_R_Append','HS_L_Append':'vd-tag-HS_L_Append',
    'Movement':'vd-tag-Movement','Merge':'vd-tag-Merge','Notes':'vd-tag-Notes'};
  return map[tag]||'vd-tag-default';
}

function vdDur(beginSec, endSec){
  const d=(parseFloat(endSec)-parseFloat(beginSec));
  return d>0?d.toFixed(3):'—';
}

// Remembered so the CSV export doesn't have to re-derive the word from the badge text
// (which reads "WORD — selected recording" when one recording is selected, so the export
// looked up a non-existent key and always said "No data to export").
let vdCurrentWord='', vdCurrentTokens=[];
window.openVdModal=function(wordEn, onlyTokenIndex){
  const key=wordEn.toUpperCase();
  const allTokens=SIGN_DATA[key]||[];
  const filtered = (typeof onlyTokenIndex==='number' && allTokens[onlyTokenIndex])
    ? [allTokens[onlyTokenIndex]] : null;
  const tokens = filtered || allTokens;
  vdCurrentWord = wordEn; vdCurrentTokens = tokens;
  document.getElementById('vdWordBadge').textContent = filtered
    ? `${wordEn} — selected recording`
    : wordEn;

  // Stats
  let totalRows=0;
  tokens.forEach(t=>{ totalRows+=1+t.rows.length; });
  const tagCounts={};
  tokens.forEach(t=>{
    t.rows.forEach(r=>{ tagCounts[r.tag]=(tagCounts[r.tag]||0)+1; });
  });
  const statEl=document.getElementById('vdStats');
  statEl.innerHTML=`
    ${filtered ? `<div class="vd-stat" style="color:var(--accent);"><i class="ti ti-filter" style="font-size:13px;"></i> Showing only the recording you selected · <a href="#" onclick="openVdModal(${jsStr(wordEn)});return false;" style="color:var(--accent);text-decoration:underline;">view all ${allTokens.length}</a></div>` : ''}
    <div class="vd-stat"><i class="ti ti-repeat" style="font-size:13px;"></i> <strong>${tokens.length}</strong> token${tokens.length===1?'':'s'}</div>
    <div class="vd-stat"><i class="ti ti-table-row" style="font-size:13px;"></i> <strong>${totalRows}</strong> rows</div>
    ${Object.entries(tagCounts).map(([t,n])=>`<div class="vd-stat"><span class="vd-tag ${vdTagClass(t)}">${esc(t)}</span> <strong>${n}</strong></div>`).join('')}
  `;
  
  // Body — one block per token
  if(!tokens.length){
    document.getElementById('vdBody').innerHTML='<div style="padding:32px;text-align:center;color:var(--text3);font-size:13px;"><i class="ti ti-database-off" style="font-size:28px;display:block;margin-bottom:8px;"></i>No data found for this word.</div>';
  }else{
    const html=tokens.map((tok,i)=>{
      const dur=vdDur(tok.gloss.begin_sec,tok.gloss.end_sec);
      const allRows=[
        {...tok.gloss, tag:'GLOSS', _isGloss:true},
        ...tok.rows
      ];
      const rows=allRows.map(r=>`
        <tr>
          <td><span class="vd-tag ${vdTagClass(r.tag)}">${esc(r.tag)}</span></td>
          <td style="font-family:monospace;font-size:11px;">${esc(r.begin_tc)}</td>
          <td style="font-family:monospace;font-size:11px;color:var(--text3);">${esc(r.begin_sec)}</td>
          <td style="font-family:monospace;font-size:11px;">${esc(r.end_tc)}</td>
          <td style="font-family:monospace;font-size:11px;color:var(--text3);">${esc(r.end_sec)}</td>
          <td style="font-family:monospace;font-size:11px;color:var(--text3);">${vdDur(r.begin_sec,r.end_sec)}</td>
          <td style="font-weight:${r._isGloss?'600':'400'};color:${r._isGloss?'var(--accent)':'var(--text)'};">${esc(r.value)}</td>
        </tr>`).join('');
      return `<div class="vd-token">
        <div class="vd-token-header">
          <i class="ti ti-point-filled" style="font-size:10px;"></i> Token ${filtered ? onlyTokenIndex+1 : i+1}
          <span class="vd-token-tc">${esc(tok.gloss.begin_tc)} → ${esc(tok.gloss.end_tc)} &nbsp;·&nbsp; ${dur}s</span>
        </div>
        <table class="vd-table">
          <thead><tr>
            <th>Tag</th><th>Begin (TC)</th><th>Begin (sec)</th>
            <th>End (TC)</th><th>End (sec)</th><th>Duration</th><th>Value</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
    }).join('');
    document.getElementById('vdBody').innerHTML=html;
  }
  
  document.getElementById('vdFooterNote').textContent=`${tokens.length} token${tokens.length===1?'':'s'} · ELAN data`;
  document.getElementById('vdModal').classList.add('show');
  document.body.style.overflow='hidden';
};

window.closeVdModal=function(){
  document.getElementById('vdModal').classList.remove('show');
  document.body.style.overflow='';
};

// Close on backdrop click
document.getElementById('vdModal')?.addEventListener('click',e=>{
  if(e.target===document.getElementById('vdModal')) closeVdModal();
});

window.vdExportCSV=function(){
  const word=vdCurrentWord;
  const tokens=vdCurrentTokens;
  if(!word || !tokens.length){ showToast('No data to export.'); return; }
  const allTokens=SIGN_DATA[word.toUpperCase()]||[];
  // Spreadsheet apps treat cells starting with = + - @ as formulas — neutralise them.
  const cell=v=>{ let s=String(v??''); if(/^[=+\-@\t\r]/.test(s)) s="'"+s; return `"${s.replace(/"/g,'""')}"`; };
  const rows=[['Token','Tag','Begin TC','Begin Sec','End TC','End Sec','Duration','Value']];
  tokens.forEach(tok=>{
    const tokenNo=Math.max(0,allTokens.indexOf(tok))+1; // keep the real recording number even when only one is shown
    [{...tok.gloss,tag:'GLOSS'},...tok.rows].forEach(r=>{
      const dur=(parseFloat(r.end_sec)-parseFloat(r.begin_sec)).toFixed(3);
      rows.push([tokenNo,r.tag,r.begin_tc,r.begin_sec,r.end_tc,r.end_sec,dur,r.value]);
    });
  });
  const csv='\ufeff'+rows.map(r=>r.map(cell).join(',')).join('\n'); // BOM so Excel reads UTF-8
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a'); a.href=url; a.download=`signdata_${word.replace(/\s+/g,'_')}.csv`; a.click();
  URL.revokeObjectURL(url);
  showToast('CSV exported');
};

// Some mobile browsers (iOS Safari/Chrome especially, since iOS Chrome is
// WebKit under the hood too) don't always fully repaint after an
// orientation change, even once the CSS itself (dvh units, the landscape
// media query) has the right values — occasionally leaving stale blank
// space, AND separately carry the user's pinch-zoom SCALE across the
// rotation instead of resetting it, so right after rotating the page can
// look "zoomed in" relative to the new screen width.
//
// Fix: briefly force the viewport's max-scale down to 1 (makes the browser
// drop whatever zoom it was carrying over), force a repaint, then restore
// the ORIGINAL unrestricted viewport and force a SECOND repaint. Both
// repaints matter — skipping the second one leaves hit-testing (tap
// targets like the nav menu) computed against the temporarily-locked
// zoom state, which is what caused taps on Topics/Dictionary/About to stop
// registering after rotating back.
//
// The original viewport content is captured ONCE at load, not re-read from
// the DOM on each rotation — reading it live meant that rotating quickly
// (before the previous cycle's restore had run) could capture an
// already-locked value as "original" and get stuck restoring to that
// instead of the real thing. A rotationToken additionally makes a rapid
// second rotation fully supersede an in-flight first one (rather than the
// two interleaving) — only the latest rotation's lock→repaint→restore→
// repaint sequence is allowed to finish.
const ORIGINAL_VIEWPORT_CONTENT = document.querySelector('meta[name="viewport"]')?.getAttribute('content') || 'width=device-width, initial-scale=1.0';
let rotationToken = 0;
function forceRepaint(){
  window.scrollTo(0,0);
  document.body.style.display='none'; document.body.offsetHeight; document.body.style.display='';
}
// The repaint trick above scrolls to the top (and hiding <body> resets the
// inner scroll areas), which threw a student back to the top of the list or
// the sign page on every rotation. Remember where each area was — as a
// fraction of its scrollable height, since the layout changes width — and
// put it back once the fix-up is finished.
const ROTATE_SCROLL_IDS=['wordList','rightPanel'];
function captureScroll(){
  const frac=el=>{ const max=el.scrollHeight-el.clientHeight; return max>0 ? el.scrollTop/max : 0; };
  const se=document.scrollingElement||document.documentElement;
  const out={page:frac(se)};
  ROTATE_SCROLL_IDS.forEach(id=>{ const el=document.getElementById(id); if(el) out[id]=frac(el); });
  return out;
}
function restoreScroll(pos){
  if(!pos) return;
  const put=(el,f)=>{ const max=el.scrollHeight-el.clientHeight; if(max>0) el.scrollTop=Math.round(f*max); };
  ROTATE_SCROLL_IDS.forEach(id=>{ const el=document.getElementById(id); if(el && pos[id]!=null) put(el,pos[id]); });
  put(document.scrollingElement||document.documentElement, pos.page||0);
}
// Keep a fresh copy of the positions while the user scrolls: by the time
// 'orientationchange' fires, some browsers have already re-laid-out the page.
let lastScrollPos=null, scrollPosTimer=null;
function noteScroll(){ clearTimeout(scrollPosTimer); scrollPosTimer=setTimeout(()=>{ if(!rotationBusy) lastScrollPos=captureScroll(); },120); }
let rotationBusy=false;
window.addEventListener('scroll', noteScroll, {passive:true});
document.addEventListener('scroll', e=>{ if(e.target && ROTATE_SCROLL_IDS.includes(e.target.id)) noteScroll(); }, {capture:true, passive:true});
window.addEventListener('orientationchange',()=>{
  const myToken = ++rotationToken;
  const savedPos = lastScrollPos || captureScroll();
  rotationBusy=true;
  setTimeout(()=>{
    if(myToken!==rotationToken) return; // a newer rotation already superseded this one
    const nav=document.getElementById('headerNav');
    const menuOpen = !!nav && nav.classList.contains('mobile-open');
    if(menuOpen){
      // A student mid-interaction with the open drawer shouldn't have it
      // snapped shut or visually disturbed out from under them just
      // because they rotated the phone — that reads as the phone
      // glitching, not as a fix. The aggressive part of this handler
      // (locking/restoring the viewport's zoom + toggling body display to
      // force a repaint) is what was corrupting the drawer's
      // position:fixed layout when it ran while the drawer was open — so
      // skip that entirely here. A plain scroll-reset is harmless and
      // enough to avoid stale blank space without touching the drawer.
      // The full zoom/repaint fix-up simply runs next time they rotate
      // with the menu closed (including right after they close it).
      window.scrollTo(0,0);
      rotationBusy=false;
      return;
    }
    const vp = document.querySelector('meta[name="viewport"]');
    if(vp) vp.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1.0');
    forceRepaint();
    setTimeout(()=>{
      if(myToken!==rotationToken) return;
      if(vp) vp.setAttribute('content', ORIGINAL_VIEWPORT_CONTENT);
      forceRepaint();
      // Wait one frame so the new layout has its final heights, then go back.
      requestAnimationFrame(()=>{
        if(myToken!==rotationToken) return;
        restoreScroll(savedPos);
        rotationBusy=false;
        lastScrollPos=captureScroll();
      });
    }, 120);
  },50);
});

init();
