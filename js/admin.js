/* ══════════════════════════════════════
   SignBiz — ADMIN TOOLS (js/admin.js)
   Only loaded for signed-in admins (main/staff) — see loadAdminTools()
   in js/app.js. Visitors never download this file.

   Everything here runs inside install(): `$` is the live shared state
   from js/app.js ($.WORDS, $.isAdmin, …; assigning to it updates app.js),
   and the helpers/constants listed below come straight from app.js.
   Functions that onclick="…" handlers call are put on window as before.
   install() returns the few functions app.js itself calls (ADMIN?.…).

   Adding code here that needs another helper or variable from app.js?
   Add it to adminContext() in js/app.js AND to the list below — otherwise
   it is undefined here and only fails when that admin button is used.
   Always upload index.html, js/app.js and js/admin.js together.
══════════════════════════════════════ */
export function install(ctx){
const $=ctx;
const {
  BUS250_FIELD_NAME, CAT_C, HS_IMG_MAX_SIDE, NEWS_DEFAULT, NEWS_IMG_MAX_CHARS, RES_DEFAULT, VID_META,
  YT_ID_RE, addDoc, allAboutDefs, allCategoryDefs, booksOf, buildChips, buildFilterPanel,
  buildFilterTags, buildHsGrid, builtinFieldByCol, builtinFieldByKey, bus250BookField,
  cleanNewsImage, cleanNewsItem, cleanResItem, collection, colorFor, dataUrlBytes, db, deleteDoc,
  deleteField, doc, esc, extractYtId, fileToB64, findWordById, getDoc, getDocs, isDraftEntry, jsStr,
  loadAboutSubContent, loadAll, loadCollection, loadFeedback, meaningBase, meaningGroup, meaningKey,
  meaningNum, onSnapshot, orderBy, parseAliasInput, query, regeneratePublicSnapshot,
  regenerateSiteSnapshot, relIds, relatedPairStatus, relatedPairsByStatus, renderAboutTabBar,
  renderDetail, rerenderActiveLandingSurface, safeDocId, safeHttpUrl, safeYtId, sanitizeRichHtml, richView, rteHasBlankLines,
  saveAboutExtraPagesRegistry, saveAboutTabOrder, saveBooks, setDoc, showSaving, shrinkImageSrc,
  siteContentChanged, sortHandshapes, squash, tabText, termKey, uploadHandshapeImage, vidArr, where,
  wordAliases, writeBatch, isSiteImage, siteFileFor, siteImageExists
}=ctx;
/* ══════════════════════════════════════
   ELAN DATA IMPORT — raw "Group" .txt files
   Parses the same export format every Group file comes in (the one with the
   "Tag,,Begin Time,Begin Time sec,End Time,End Time sec,Word" header), then
   writes straight into the signData collection. Lets a non-technical admin
   just pick the file in the browser — no console, no scripts.
══════════════════════════════════════ */

// Splits a raw CSV-ish line the same way the original Python importer did:
// respects quoted commas, trims each field.
function elanSplitLine(line){
  const out=[]; let cur=''; let inQuotes=false;
  for(let i=0;i<line.length;i++){
    const c=line[i];
    if(c==='"'){ inQuotes=!inQuotes; continue; }
    if(c===',' && !inQuotes){ out.push(cur); cur=''; continue; }
    cur+=c;
  }
  out.push(cur);
  return out.map(s=>s.trim());
}
// Parses one raw ELAN-export file's full text into { WORD: [tokens...] }.
function parseElanText(text){
  const lines = text.split(/\r?\n/);
  let headerIdx = -1;
  for(let i=0;i<lines.length;i++){
    if(lines[i].startsWith('Tag,,Begin Time')){ headerIdx=i; break; }
  }
  if(headerIdx===-1) throw new Error('Could not find the "Tag,,Begin Time..." header row in this file. Is this the right export format?');

  const result = {};
  let curWord=null, curGloss=null, curRows=[];
  function flush(){
    if(curWord!==null && curGloss!==null){
      if(!result[curWord]) result[curWord]=[];
      result[curWord].push({gloss:curGloss, rows:curRows});
    }
    curWord=null; curGloss=null; curRows=[];
  }

  for(let i=headerIdx+1;i<lines.length;i++){
    const raw=lines[i];
    if(!raw || !raw.trim()) continue;
    const row=elanSplitLine(raw);
    if(row.length<7) continue;
    const tag=row[0], begin_tc=row[2], begin_sec=row[3], end_tc=row[4], end_sec=row[5], value=row[6];
    if(tag==='GLOSS'){
      flush();
      curWord=value.toUpperCase();
      curGloss={tag:'GLOSS', begin_tc, begin_sec, end_tc, end_sec, value:value.toUpperCase()};
      curRows=[];
    } else if(curWord!==null){
      curRows.push({tag, begin_tc, begin_sec, end_tc, end_sec, value});
    }
  }
  flush();
  return result;
}
window.handleElanFileSelected=function(){
  const input=document.getElementById('elanFileInput');
  const file=input.files[0];
  const nameEl=document.getElementById('elanFileName');
  const resultEl=document.getElementById('elanUploadResult');
  resultEl.style.display='none';
  if(!file){ nameEl.textContent='No file selected'; return; }
  nameEl.textContent=`Selected: ${file.name} (${(file.size/1024).toFixed(0)} KB) — uploading...`;

  const reader=new FileReader();
  reader.onload=async (e)=>{
    try{
      const parsed=parseElanText(e.target.result);
      await uploadParsedSignData(parsed, file.name);
    }catch(err){
      console.error(err);
      resultEl.style.display='block';
      resultEl.style.background='var(--vexample-light)'; resultEl.style.color='var(--vexample)';
      resultEl.textContent=`⚠ Could not read this file: ${err.message}`;
      nameEl.textContent='No file selected';
      input.value='';
    }
  };
  reader.onerror=()=>{
    nameEl.textContent='No file selected';
    const resultEl=document.getElementById('elanUploadResult');
    resultEl.style.display='block';
    resultEl.style.background='var(--vexample-light)'; resultEl.style.color='var(--vexample)';
    resultEl.textContent='⚠ Could not read this file from your computer. Please try again.';
  };
  reader.readAsText(file);
};
// Two tokens are "the same recording" if their gloss + every annotation row match.
// Used so re-uploading a file (or a Group file that overlaps an earlier one) does NOT
// append every token a second time — the old merge simply concatenated, doubling the data
// and breaking the "which recording is #N" index saved on each sign.
function elanTokenSignature(tok){
  const g=(tok&&tok.gloss)||{};
  const rows=(tok&&tok.rows)||[];
  return [g.begin_tc,g.end_tc,g.value].join('|')+'#'+rows.map(r=>[r.tag,r.begin_tc,r.end_tc,r.value].join('~')).join('^');
}
// Firestore doc IDs can't be empty, "." / "..", contain "/", match __.*__, or exceed 1500 bytes.
// One such word used to make the whole 400-word batch throw and abort the upload.
function isValidSignDataDocId(word){
  if(!word || word==='.' || word==='..') return false;
  if(word.includes('/')) return false;
  if(/^__.*__$/.test(word)) return false;
  return new TextEncoder().encode(word).length<=1500;
}
async function uploadParsedSignData(parsed, fileName){
  const allWords=Object.keys(parsed);
  const words=allWords.filter(isValidSignDataDocId);
  const skippedWords=allWords.filter(w=>!isValidSignDataDocId(w));
  const progWrap=document.getElementById('elanUploadProgress');
  const progBar=document.getElementById('elanProgressBar');
  const progText=document.getElementById('elanProgressText');
  const resultEl=document.getElementById('elanUploadResult');
  const nameEl=document.getElementById('elanFileName');
  progWrap.style.display='block'; resultEl.style.display='none';
  progBar.style.width='0%'; progText.textContent=`Found ${words.length} words. Checking for existing data...`;

  try{
    const BATCH_SIZE=400;
    let done=0, addedTokens=0, dupTokens=0;
    const tooBig=[];
    for(let i=0;i<words.length;i+=BATCH_SIZE){
      const chunk=words.slice(i,i+BATCH_SIZE);
      // Read the existing docs in parallel groups (was: one sequential await per word).
      // A read ERROR must abort — the old code swallowed it and then overwrote the
      // existing tokens with only the new ones, silently destroying saved data.
      const existing={};
      for(let j=0;j<chunk.length;j+=25){
        await Promise.all(chunk.slice(j,j+25).map(async word=>{
          const snap=await getDoc(doc(db,'signData',word));
          existing[word]=snap.exists() ? (snap.data().tokens||[]) : [];
        }));
      }
      const batch=writeBatch(db);
      let writes=0;
      for(const word of chunk){
        const seen=new Set(existing[word].map(elanTokenSignature));
        const fresh=[];
        parsed[word].forEach(t=>{
          const sig=elanTokenSignature(t);
          if(seen.has(sig)){ dupTokens++; return; }
          seen.add(sig); fresh.push(t);
        });
        if(!fresh.length) continue;
        const mergedTokens=[...existing[word], ...fresh];
        if(new TextEncoder().encode(JSON.stringify(mergedTokens)).length>900000){ tooBig.push(word); continue; } // Firestore 1 MiB/doc limit
        batch.set(doc(db,'signData',word), {tokens:mergedTokens});
        $.SIGN_DATA[word]=mergedTokens; // keep the in-memory copy in sync immediately
        addedTokens+=fresh.length; writes++;
      }
      if(writes) await batch.commit();
      done+=chunk.length;
      const pct=Math.round((done/Math.max(1,words.length))*100);
      progBar.style.width=pct+'%';
      progText.textContent=`Processed ${done} / ${words.length} words...`;
    }
    progText.textContent=`Done — ${addedTokens} new token(s) added.`;
    resultEl.style.display='block';
    const notes=[];
    if(dupTokens) notes.push(`${dupTokens} token(s) were already in the database and were skipped`);
    if(skippedWords.length) notes.push(`${skippedWords.length} word(s) skipped because they can't be used as a document ID (e.g. contain "/"): ${skippedWords.slice(0,5).join(', ')}${skippedWords.length>5?'…':''}`);
    if(tooBig.length) notes.push(`${tooBig.length} word(s) skipped because their data would exceed the 1 MiB document limit: ${tooBig.slice(0,5).join(', ')}`);
    const warn=skippedWords.length||tooBig.length;
    resultEl.style.background=warn?'var(--vhow-light)':'var(--accent-light)'; resultEl.style.color=warn?'var(--vhow)':'var(--accent)';
    resultEl.textContent=`${warn?'⚠':'✓'} Imported "${fileName}": ${addedTokens} new token(s) across ${words.length} word(s).${notes.length?' '+notes.join('; ')+'.':''}`;
    nameEl.textContent='No file selected';
    document.getElementById('elanFileInput').value='';
  }catch(err){
    console.error(err);
    resultEl.style.display='block';
    resultEl.style.background='var(--vexample-light)'; resultEl.style.color='var(--vexample)';
    resultEl.textContent=`⚠ Upload stopped: ${err.message}. Nothing from the failed batch was written. It is safe to upload the same file again — tokens that were already saved are detected and skipped.`;
  }
}
/* ══════════════════════════════════════
   REVIEW QUEUE (pendingReviews collection)
   Main Admin acts immediately, no review trail.
   Staff edits/deletes write through right away (guests see the new
   content instantly) but leave a "before" snapshot Main Admin can
   approve (keep) or reject (roll back). Hard deletes by staff are
   soft (sets _hidden:true) until Main Admin approves the real delete.
══════════════════════════════════════ */
let PENDING_REVIEWS=[];
let pendingReviewsUnsub=null;
let pendingReviewsLoaded=false;
// Firestore throws on `undefined` values (common in sign objects), which made
// the review doc silently fail to save. JSON round-trip strips them.
function cleanForFirestore(obj){
  if(obj==null) return obj;
  try{ return JSON.parse(JSON.stringify(obj)); }catch(e){ return obj; }
}
async function createPendingReview(colName, docId, docLabel, action, snapshotBefore, snapshotAfter, isNew){
  snapshotBefore = cleanForFirestore(snapshotBefore);
  snapshotAfter = cleanForFirestore(snapshotAfter);
  const ref = await addDoc(collection(db,'pendingReviews'),{
    collection: colName,
    docId: String(docId),
    docLabel: docLabel || String(docId),
    action, // 'edit' | 'delete'
    snapshotBefore,
    snapshotAfter: snapshotAfter || null,
    editedByEmail: $.currentUser?.email || '',
    editedByName: $.adminName || $.currentUser?.email || '',
    ts: Date.now(),
    status: 'pending',
    isNew: !!isNew // true = the doc did not exist before this staff edit (rejecting must delete it)
  });
  return ref.id;
}
// Wraps a write (create/update) to a doc. Main Admin: writes straight through,
// no review trail. Staff: writes straight through too (so guests see the
// change immediately) but also files a pendingReview with the prior state,
// and stamps the doc with _pendingReviewId so the UI can show "under review".
async function submitEditWithReview(colName, docId, docLabel, beforeData, afterData, opts={}){
  await setDoc(doc(db,colName,String(docId)), afterData, {merge:true});
  if($.isMainAdmin) return null; // main admin edits are final, no review needed
  const reviewId = await createPendingReview(colName, docId, docLabel, 'edit', beforeData, afterData, !!opts.isNew);
  await setDoc(doc(db,colName,String(docId)), {_pendingReviewId:reviewId}, {merge:true});
  return reviewId;
}
// Wraps a delete. Main Admin: real deleteDoc, immediate, no trail.
// Staff: soft-hides the doc (_hidden:true) and files a pendingReview;
// the doc is NOT actually removed until Main Admin approves.
async function submitDeleteWithReview(colName, docId, docLabel, fullDocData){
  if($.isMainAdmin){
    await deleteDoc(doc(db,colName,String(docId)));
    return null;
  }
  const reviewId = await createPendingReview(colName, docId, docLabel, 'delete', fullDocData, null);
  await setDoc(doc(db,colName,String(docId)), {_hidden:true, _pendingReviewId:reviewId}, {merge:true});
  return reviewId;
}
// One-shot fetch — kept around as the manual "Refresh" button's fallback
// (and for any caller that needs a guaranteed-fresh read right now).
// Day-to-day updates come from the realtime listener below instead, so this
// generally does NOT need to be called after every review action anymore.
async function loadPendingReviews(){
  try{
    const snap = await getDocs(collection(db,'pendingReviews'));
    PENDING_REVIEWS = snap.docs.map(d=>({id:d.id,...d.data()})).filter(r=>r.status==='pending').sort((a,b)=>(b.ts||0)-(a.ts||0));
    pendingReviewsLoaded = true;
  }catch(err){ console.error('loadPendingReviews failed:',err); PENDING_REVIEWS=[]; }
  return PENDING_REVIEWS;
}
// Keeps PENDING_REVIEWS (and the review-count badge / open review tab) live
// for Main Admin, without polling. This is deliberately NOT the pattern used
// for public data like signs/categories (see loadAll(), which stays one-shot
// getDocs()): pendingReviews is small, admin-only, and only ever has one
// reader class (Main Admin), so a persistent listener costs at most a
// handful of extra reads per staff edit/delete — nothing like the traffic-
// multiplying cost a listener on a public, visitor-facing collection would have.
// The "Refresh" button on the Pending Review tab calls this from an inline onclick, which only
// sees window.* — without this line that button threw "loadPendingReviews is not defined".
window.loadPendingReviews=loadPendingReviews;
function subscribePendingReviews(){
  if(pendingReviewsUnsub) return; // already subscribed, avoid double-listening
  // No orderBy here: where(status)+orderBy(ts) needs a composite index, and
  // without it the listener errors out and the tab stays empty. Sort locally.
  const q = query(collection(db,'pendingReviews'), where('status','==','pending'));
  pendingReviewsUnsub = onSnapshot(q, snap=>{
    PENDING_REVIEWS = snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(b.ts||0)-(a.ts||0));
    pendingReviewsLoaded = true;
    renderReviewBadgeFromCache();
    // Only re-render the review list itself if it's actually the visible tab —
    // no point rebuilding hidden DOM on every push.
    if(document.getElementById('pageAdmin')?.classList.contains('active') &&
       document.getElementById('apReview')?.classList.contains('active')){
      renderPendingReviewsAdmin();
    }
  }, err=>{
    console.error('pendingReviews listener failed:',err);
    pendingReviewsUnsub=null;
    // Fall back to a one-shot read so the tab still works
    loadPendingReviews().then(()=>{ renderReviewBadgeFromCache(); renderPendingReviewsAdmin(); });
  });
}
// Tears the listener down (on logout, or losing Main Admin status) so it
// doesn't keep billing reads against a session nobody's using anymore.
function unsubscribePendingReviews(){
  if(pendingReviewsUnsub){ pendingReviewsUnsub(); pendingReviewsUnsub=null; }
  PENDING_REVIEWS=[];
  pendingReviewsLoaded=false;
}
// Safety check before Main Admin approves/rejects a review. A review entry is
// written by the staff member's own browser, so nothing guarantees that its
// collection/docId, isNew flag and snapshotBefore really belong together.
// The real staff flows always mark the target with this review's id
// (_pendingReviewId on the doc itself, or _pendingDeleteReviewId in the
// siteContent/aboutExtraPages registry for a custom About page). If that mark
// is missing, the item was changed again after the review was filed, or the
// review doesn't belong to it — so instead of silently deleting/overwriting,
// Main Admin is told exactly what the button would do and has to confirm.
// (Reads the live docs, not the cached copies, so the check is current.)
async function reviewMarkMatches(r, reviewId){
  if(r.collection==='siteContent' && r.action==='delete'){
    const reg=await getDoc(doc(db,'siteContent','aboutExtraPages'));
    const pages=(reg.exists() && Array.isArray(reg.data().pages)) ? reg.data().pages : [];
    return pages.some(p=>p && p.fsKey===r.docId && p._pendingDeleteReviewId===reviewId);
  }
  const snap=await getDoc(doc(db,r.collection,r.docId));
  return snap.exists() && snap.data()._pendingReviewId===reviewId;
}
function confirmUnmarkedReview(r, what, extra=''){
  return confirm(
    `⚠ "${r.docLabel||r.docId}" is not marked as waiting for this review.\n\n`+
    `It may have been changed again after this review was filed, or this review may not belong to it (${r.collection}/${r.docId}).\n\n`+
    `Continuing will ${what}.`+(extra?`\n\n${extra}`:'')+`\n\nContinue?`
  );
}
// Main Admin approves a staff edit/delete: the change stands as-is.
window.approveReview=async function(reviewId){
  const r=PENDING_REVIEWS.find(x=>x.id===reviewId); if(!r) return;
  showSaving(true);
  try{
    const marked=await reviewMarkMatches(r,reviewId);
    if(r.action==='delete'){
      if(!marked && !confirmUnmarkedReview(r,'permanently delete it')){ showSaving(false); return; }
      await deleteDoc(doc(db,r.collection,r.docId));
      // Now that the delete is final, strip the removed category/tag/option/handshape
      // from the signs that still reference it.
      await cleanupSignsAfterApprovedDelete(r);
      // About-Us custom sub-pages also need their registry entry and
      // order slot removed — a plain deleteDoc on siteContent/{fsKey}
      // alone would leave a dangling, now-broken tab in aboutExtraPages.
      if(r.collection==='siteContent'){ await finalizeAboutPageDeletion(r.docId); }
    }else if(marked){
      await setDoc(doc(db,r.collection,r.docId),{_pendingReviewId:null},{merge:true});
    }
    // An approved edit whose item is no longer marked with it: leave the item
    // alone (its mark, if any, belongs to a newer review) and just close this one.
    await setDoc(doc(db,'pendingReviews',reviewId),{status:'approved'},{merge:true});
  }catch(err){ console.error('approveReview failed:',err); showToast('⚠ Could not approve. Try again.'); showSaving(false); return; }
  showSaving(false);
  showToast('Approved');
  await refreshAfterReviewAction();
};
// Main Admin rejects a staff edit/delete: roll back to the pre-change state.
window.rejectReview=async function(reviewId){
  const r=PENDING_REVIEWS.find(x=>x.id===reviewId); if(!r) return;
  showSaving(true);
  try{
    if(!(await reviewMarkMatches(r,reviewId))){
      const what = r.action==='delete' ? 'replace it with the copy saved in this review'
                 : r.isNew             ? 'PERMANENTLY DELETE it'
                 :                       'replace it with the earlier version saved in this review';
      const extra = r.action==='delete' ? ''
                  : 'To just close an outdated review without changing anything, press Cancel and use Approve instead.';
      if(!confirmUnmarkedReview(r,what,extra)){ showSaving(false); return; }
    }
    if(r.action==='delete'){
      // Restore the doc exactly as it was (clears _hidden and _pendingReviewId)
      const restored={...r.snapshotBefore, _hidden:false, _pendingReviewId:null};
      await setDoc(doc(db,r.collection,r.docId), restored);
      // Clear the "pending removal" flag on the About-Us tab so it's a
      // normal tab again instead of staying stuck in limbo.
      if(r.collection==='siteContent'){ await clearAboutPagePendingDelete(r.docId); }
    }else if(r.isNew){
      // A staff-CREATED doc: there is no earlier state to restore. Writing {id} back (the old
      // behaviour) left an empty shell sign with no name that crashed search + the admin table.
      await deleteDoc(doc(db,r.collection,r.docId));
    }else{
      await revertSignValuesAfterRejectedRename(r);
      const restored={...r.snapshotBefore, _pendingReviewId:null};
      await setDoc(doc(db,r.collection,r.docId), restored);
    }
    await setDoc(doc(db,'pendingReviews',reviewId),{status:'rejected'},{merge:true});
  }catch(err){ console.error('rejectReview failed:',err); showToast('⚠ Could not reject. Try again.'); showSaving(false); return; }
  showSaving(false);
  showToast('Reverted to previous version');
  await refreshAfterReviewAction();
};
// Called after Main Admin approves the deletion of a custom About-Us
// page: removes it from the registry doc and from the shared tab order.
async function finalizeAboutPageDeletion(fsKey){
  const def=$.ABOUT_EXTRA_DEFS.find(d=>d.fsKey===fsKey);
  $.ABOUT_EXTRA_DEFS=$.ABOUT_EXTRA_DEFS.filter(d=>d.fsKey!==fsKey);
  await saveAboutExtraPagesRegistry();
  if(def){
    $.ABOUT_TAB_ORDER=$.ABOUT_TAB_ORDER.filter(k=>k!==def.key);
    await saveAboutTabOrder();
    delete $.ABOUT_SUB_CONTENT[def.key];
  }
}
// Called after Main Admin rejects the deletion of a custom About-Us
// page: clears the pending-removal flag so the tab is normal again.
async function clearAboutPagePendingDelete(fsKey){
  const def=$.ABOUT_EXTRA_DEFS.find(d=>d.fsKey===fsKey);
  if(def) def._pendingDeleteReviewId=null;
  await saveAboutExtraPagesRegistry();
}
async function refreshAfterReviewAction(){
  await loadAll();
  $.SITE_CACHE=null;            // admin needs the real pages here, not the visitor bundle
  await loadAboutSubContent();
  regenerateSiteSnapshot();
  // No loadPendingReviews() here anymore — approveReview/rejectReview's own
  // writes to pendingReviews land through the realtime listener (see
  // subscribePendingReviews) a moment later and update PENDING_REVIEWS,
  // the badge, and the open review tab on their own.
  buildFilterPanel(); buildFilterTags(); buildHsGrid(); doFilter();
  rerenderActiveLandingSurface();
  renderHeaderNav();
  renderAboutTabBar();
  if(document.getElementById('pageAdmin').classList.contains('active')){
    renderAdminTable();
    if(document.getElementById('apRelated')?.classList.contains('active')) renderRelatedAdmin();
  }
  refreshRelatedBadge();
}
;
// Pure render from whatever's currently cached in PENDING_REVIEWS — no
// network call. The realtime listener (subscribePendingReviews) is what
// keeps that cache fresh; this just reflects it into the badge DOM.
function renderReviewBadgeFromCache(){
  if(!$.isMainAdmin) return;
  const badge=document.getElementById('reviewCountBadge');
  if(!badge) return;
  if(PENDING_REVIEWS.length){ badge.textContent=PENDING_REVIEWS.length; badge.style.display='inline'; }
  else { badge.style.display='none'; }
}
// Kept as a thin alias so existing call sites (login, showPage('admin'), etc.)
// don't need to change — it now just re-renders from cache instead of doing
// its own getDocs(), since subscribePendingReviews() keeps the cache live.
function refreshReviewBadge(){ renderReviewBadgeFromCache(); }
/* ══ FEEDBACK / CONTACTS UNREAD BADGES (per-admin read state) ══
   An item counts as unread for THIS admin if it arrived after their
   lastSeen*Ts AND its id isn't in their personal ignore list — either
   condition (auto-seen-by-opening-the-tab, or manual ignore) silences it.
   Read state lives on admins/{email} (see adminReadState + firestore.rules);
   it never affects what other admins see. ══ */
function unreadFeedbackCount(){
  return $.FEEDBACKS.filter(f=>
    (f.ts||0) > $.adminReadState.lastSeenFeedbackTs &&
    !$.adminReadState.ignoredFeedbackIds.includes(f.id)
  ).length;
}
function unreadContactsCount(){
  return $.CONTACTS.filter(c=>
    (c.ts||0) > $.adminReadState.lastSeenContactsTs &&
    !$.adminReadState.ignoredContactIds.includes(c.id)
  ).length;
}
function paintCountBadge(elId, count){
  const badge=document.getElementById(elId);
  if(!badge) return;
  if(count>0){ badge.textContent=count; badge.style.display='inline'; }
  else { badge.style.display='none'; }
}
// Loads feedback/contacts fresh if we don't have them cached yet, then
// paints the tab badge. Safe to call any time an admin is signed in —
// doesn't require the tab to be open.
async function refreshFeedbackBadge(){
  if(!$.isAdmin) return;
  if(!$.FEEDBACKS.length) await loadFeedback();
  paintCountBadge('feedbackCountBadge', unreadFeedbackCount());
}
async function refreshContactsBadge(){
  if(!$.isAdmin) return;
  if(!$.CONTACTS.length) await loadContacts();
  paintCountBadge('contactsCountBadge', unreadContactsCount());
}
// Persists ONE read-state field to the admin's own admins/{email} doc.
// Firestore rules only allow an admin to touch their own doc, and only
// these four fields (onlySelfReadStateFields) — role/name are untouchable.
async function saveReadStateField(field, value){
  $.adminReadState[field]=value;
  if(!$.currentUser?.email) return;
  try{ await setDoc(doc(db,'admins',$.currentUser.email), {[field]:value}, {merge:true}); }
  catch(err){ console.error('saveReadStateField failed:',err); }
}
// Called when the Feedback/Contacts tab is opened: everything currently in
// the list becomes "seen" (lastSeenTs = now). Items that arrive AFTER this
// point will show up as unread again next time.
window.markFeedbackSeen=async function(){
  await saveReadStateField('lastSeenFeedbackTs', Date.now());
  paintCountBadge('feedbackCountBadge', unreadFeedbackCount());
};
window.markContactsSeen=async function(){
  await saveReadStateField('lastSeenContactsTs', Date.now());
  paintCountBadge('contactsCountBadge', unreadContactsCount());
};
// Per-item manual "ignore" — lets an admin silence one item without waiting
// to open the whole tab (or to keep tracking it in the list while no longer
// nagging the badge). Personal only; toggleable.
window.toggleIgnoreFeedback=async function(id){
  const list=$.adminReadState.ignoredFeedbackIds.slice();
  const i=list.indexOf(id);
  if(i===-1) list.push(id); else list.splice(i,1);
  await saveReadStateField('ignoredFeedbackIds', list);
  paintCountBadge('feedbackCountBadge', unreadFeedbackCount());
  renderFeedbackAdmin();
};
window.toggleIgnoreContact=async function(id){
  const list=$.adminReadState.ignoredContactIds.slice();
  const i=list.indexOf(id);
  if(i===-1) list.push(id); else list.splice(i,1);
  await saveReadStateField('ignoredContactIds', list);
  paintCountBadge('contactsCountBadge', unreadContactsCount());
  renderContactsAdmin();
};
// Renders a readable summary of what changed for an "edit" review:
// only the fields that actually differ between before/after.
// Arrays/objects (e.g. vid_how) used to print as "[object Object]".
function fmtDiffVal(v){
  if(v===undefined || v===null || v==='') return '—';
  return (typeof v==='object') ? JSON.stringify(v) : String(v);
}
function diffSummary(before, after){
  const skip=new Set(['id','_pendingReviewId','_hidden']);
  const keys=new Set([...Object.keys(before||{}), ...Object.keys(after||{})]);
  const rows=[];
  keys.forEach(k=>{
    if(skip.has(k)) return;
    const bv=JSON.stringify(before?.[k]??'');
    const av=JSON.stringify(after?.[k]??'');
    if(bv!==av) rows.push(`<div class="diff-row"><span class="diff-field">${esc(k)}</span><span class="diff-before">${esc(fmtDiffVal(before?.[k]))}</span><i class="ti ti-arrow-right"></i><span class="diff-after">${esc(fmtDiffVal(after?.[k]))}</span></div>`);
  });
  return rows.length ? rows.join('') : '<p style="font-size:12px;color:var(--text3);">No visible field differences.</p>';
}
// Small click-to-load video thumbnails for a pending sign review, so Main
// Admin can sanity-check "how/concept/example" videos right on the Pending
// Review tab instead of having to open the Dictionary page first. Shows the
// proposed (after) ID for each of the three video slots — that's the value
// being approved. The iframe is only created once the admin clicks the
// thumbnail (not on render), so loading the review list never silently
// fires off three YouTube embeds per pending item.
function videoPreviewRow(data, reviewId, caption){
  const types=['how','concept','example'];
  const cells=types.map(t=>{
    const m=VID_META[t];
    const opts=vidArr(data,t); // handles array-of-{id,label}, plain strings, legacy shapes
    if(!opts.length){
      return `<div class="rv-vid-cell" style="border-color:${m.light};">
        <div class="rv-vid-label" style="color:${m.color};"><i class="ti ${m.icon}"></i> ${m.label}</div>
        <div class="rv-vid-empty">No video</div>
      </div>`;
    }
    const thumbs=opts.map((o,i)=>{
      const ytId=safeYtId(o.id);
      if(!ytId) return '';
      const cellId=`rvVid_${safeDocId(reviewId)}_${t}_${i}`;
      return `<div style="margin-bottom:6px;">
        ${o.label?`<div style="font-size:10px;color:var(--text3);margin-bottom:3px;">${esc(o.label)}</div>`:''}
        <div class="rv-vid-thumb" id="${cellId}" onclick="loadReviewVideo(${jsStr(cellId)},${jsStr(ytId)})">
          <img src="https://i.ytimg.com/vi/${ytId}/hqdefault.jpg" loading="lazy" alt=""/>
          <div class="rv-vid-play"><i class="ti ti-player-play-filled"></i></div>
        </div></div>`;
    }).join('');
    return `<div class="rv-vid-cell" style="border-color:${m.light};">
      <div class="rv-vid-label" style="color:${m.color};"><i class="ti ${m.icon}"></i> ${m.label}</div>
      ${thumbs}
    </div>`;
  }).join('');
  return `${caption?`<div style="font-size:11px;color:var(--text3);margin-top:10px;">${caption}</div>`:''}<div class="rv-vid-row">${cells}</div>`;
}
window.loadReviewVideo=function(cellId, ytId){
  const el=document.getElementById(cellId); if(!el) return;
  el.innerHTML=`<iframe src="https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0" allow="autoplay;encrypted-media;picture-in-picture" allowfullscreen></iframe>`;
};
// Pure render from PENDING_REVIEWS — no fetch. Kept live by the
// subscribePendingReviews() listener, so switching to this tab (or the
// listener pushing an update) both just call this directly now.
function deleteDetails(d){
  if(!d) return '';
  const skip=new Set(['id','_pendingReviewId','_hidden','vid_how','vid_concept','vid_example']);
  const rows=Object.keys(d).filter(k=>!skip.has(k) && d[k]!==''&&d[k]!=null&&!(Array.isArray(d[k])&&!d[k].length))
    .slice(0,12).map(k=>{
      const v=typeof d[k]==='object'?JSON.stringify(d[k]):d[k];
      return `<div class="diff-row"><span class="diff-field">${esc(k)}</span><span class="diff-before">${esc(String(v).slice(0,200))}</span></div>`;
    }).join('');
  return rows?`<div class="diff-list" style="margin-top:6px;">${rows}</div>`:'';
}
window.renderPendingReviewsAdmin=function(){
  const el=document.getElementById('reviewAdminList');
  renderReviewBadgeFromCache();
  if(!el) return;
  if(!pendingReviewsLoaded){ el.innerHTML='<p style="color:var(--text3);font-size:13px;">Loading…</p>'; return; }
  if(!PENDING_REVIEWS.length){ el.innerHTML='<p style="color:var(--text3);font-size:13px;">Nothing pending — all clear.</p>'; return; }
  el.innerHTML=PENDING_REVIEWS.map(r=>{
    const date=r.ts?new Date(r.ts).toLocaleString():'';
    const actionBadge=r.action==='delete'
      ? `<span class="fb-badge" style="background:var(--danger-light);color:var(--danger);">Delete</span>`
      : `<span class="fb-badge" style="background:var(--vexample-light);color:var(--vexample);">Edit</span>`;
    const body = r.action==='delete'
      ? `<p style="font-size:12px;color:var(--text2);margin-top:6px;">Will be permanently removed from <strong>${esc(r.collection)}</strong> if approved. Currently hidden from guests and staff.</p>${deleteDetails(r.snapshotBefore)}`
      : `<div class="diff-list">${diffSummary(r.snapshotBefore, r.snapshotAfter)}</div>`;
    // Video thumbnails only make sense for sign edits (that's the only
    // collection with vid_how/vid_concept/vid_example fields).
    // Edit: preview the proposed (after) videos. Delete: preview the videos of
    // the sign being deleted (snapshotBefore) so Main Admin can see what it is.
    const videoRow = (r.collection==='signs')
      ? (r.action==='edit'
          ? videoPreviewRow(r.snapshotAfter, r.id, 'Proposed videos')
          : videoPreviewRow(r.snapshotBefore, r.id, 'Videos of the sign to be deleted'))
      : '';
    return `<div class="fb-card">
      <div class="fb-card-header">
        <span style="font-size:12px;font-weight:600;">${esc(r.docLabel)}</span>
        ${actionBadge}
        <span class="fb-sign-ref">${esc(r.collection)}</span>
        <span class="fb-sign-ref">by ${esc(r.editedByName)}</span>
      </div>
      ${body}
      ${videoRow}
      <div class="row-actions" style="margin-top:8px;">
        <button class="row-btn" onclick="approveReview('${safeDocId(r.id)}')"><i class="ti ti-check"></i> Approve</button>
        <button class="row-btn del" onclick="rejectReview('${safeDocId(r.id)}')"><i class="ti ti-rotate"></i> Reject &amp; revert</button>
      </div>
      <p class="fb-card-meta">${date}</p>
    </div>`;
  }).join('');
};
async function seedDefaults(){
  const cats=["Greetings","Meetings","Time","Documents","Communication","Numbers","Other"];
  const tops=["Workplace","Finance","HR","Customer Service","Technology","Leadership"];
  const diffs=["Beginner","Intermediate","Advanced"];
  const tags=["Two-handed","One-handed","Symmetric","Body contact","Facial expression","Slow motion","High frequency"];
  const hands="ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  await Promise.all([
    ...cats.map(v=>addDoc(collection(db,'categories'),{value:v})),
    ...tops.map(v=>addDoc(collection(db,'topics'),{value:v})),
    ...diffs.map(v=>addDoc(collection(db,'difficulties'),{value:v})),
    ...tags.map(v=>addDoc(collection(db,'tags'),{value:v})),
    ...hands.map((v,i)=>addDoc(collection(db,'handshapes'),{value:v,order:i})),
  ]);
  [$.CATEGORIES, $.TOPICS, $.DIFFICULTIES, $.SPECIAL_TAGS, $.HANDSHAPES] =
    await Promise.all(['categories','topics','difficulties','tags','handshapes'].map(loadCollection));
}
// Generic CRUD for a "simple value" collection (categories/topics/difficulties/tags/handshapes)
// New values are never gated behind review (only edits/deletes to EXISTING data are).
async function addValue(colName, value, extra={}){
  showSaving(true);
  try{ const ref=await addDoc(collection(db,colName),{value,...extra}); return {id:ref.id,value,...extra}; }
  catch(err){ console.error(err); showToast('⚠ Could not save. Try again.'); return null; }
  finally{ showSaving(false); }
}
// Keeps the in-memory globals (WORDS/CATEGORIES/etc) correct immediately
// after a write, WITHOUT a network refetch, so regeneratePublicSnapshot()
// (called right after these) always serializes the up-to-date state.
// Reassigns the actual module-level `let` binding in each branch (rather
// than mutating a reference handed back from a lookup) so it stays correct
// even where callers elsewhere also reassign WORDS/CATEGORIES/etc wholesale.
function patchGlobalAfterSave(colName, id, newData){
  const upsert=(arr)=>{ const i=arr.findIndex(x=>String(x.id)===String(id)); if(i!==-1){ arr[i]=newData; } else { arr.push(newData); } return arr; };
  if(colName==='signs') upsert($.WORDS);
  else if(colName==='categories') upsert($.CATEGORIES);
  else if(colName==='topics') upsert($.TOPICS);
  else if(colName==='difficulties') upsert($.DIFFICULTIES);
  else if(colName==='tags') upsert($.SPECIAL_TAGS);
  else if(colName==='handshapes'){ upsert($.HANDSHAPES); sortHandshapes(); }
  else if(colName==='customFields') upsert($.CUSTOM_FIELDS);
  else if(colName==='customFieldOptions') upsert($.CUSTOM_OPTIONS);
}
function patchGlobalAfterDelete(colName, id){
  const drop=(arr)=>arr.filter(x=>String(x.id)!==String(id));
  if(colName==='signs') $.WORDS=drop($.WORDS);
  else if(colName==='categories') $.CATEGORIES=drop($.CATEGORIES);
  else if(colName==='topics') $.TOPICS=drop($.TOPICS);
  else if(colName==='difficulties') $.DIFFICULTIES=drop($.DIFFICULTIES);
  else if(colName==='tags') $.SPECIAL_TAGS=drop($.SPECIAL_TAGS);
  else if(colName==='handshapes') $.HANDSHAPES=drop($.HANDSHAPES);
  else if(colName==='customFields') $.CUSTOM_FIELDS=drop($.CUSTOM_FIELDS);
  else if(colName==='customFieldOptions') $.CUSTOM_OPTIONS=drop($.CUSTOM_OPTIONS);
}
// Signs store category/topic/difficulty/tag/handshape/custom-option values as plain STRINGS.
// So renaming or deleting a value must also rewrite the sign docs that use it — before this,
// only the in-memory copy was patched, and the next reload (or any later snapshot rebuild)
// brought the old value back on the signs while the option list had the new name.
const SIGN_FIELD_FOR_VALUE_COL={categories:'cat', topics:'topic', difficulties:'diff', tags:'special', handshapes:'hand'};
function signFieldForValueDoc(colName, data){
  if(SIGN_FIELD_FOR_VALUE_COL[colName]) return SIGN_FIELD_FOR_VALUE_COL[colName];
  if(colName==='customFieldOptions' && data && data.fieldId) return 'cf_'+data.fieldId;
  return null;
}
function remapSignValue(v, oldVal, newVal){
  if(Array.isArray(v)) return newVal==null ? v.filter(x=>x!==oldVal) : [...new Set(v.map(x=>x===oldVal?newVal:x))];
  return newVal==null ? '' : newVal;
}
// newVal === null  → remove oldVal from every sign; otherwise rename oldVal → newVal.
async function propagateValueToSigns(colName, data, oldVal, newVal){
  const field=signFieldForValueDoc(colName, data);
  if(!field || oldVal==null || oldVal==='') return 0;
  let touched=0;
  try{
    // Query Firestore (not the in-memory list) so a stale admin session can't miss signs.
    const [arrSnap, eqSnap]=await Promise.all([
      getDocs(query(collection(db,'signs'), where(field,'array-contains',oldVal))),
      getDocs(query(collection(db,'signs'), where(field,'==',oldVal)))
    ]);
    const ops=[];
    arrSnap.docs.forEach(d=>{ const v=d.data()[field]; if(Array.isArray(v)) ops.push({id:d.id, nv:remapSignValue(v,oldVal,newVal)}); });
    eqSnap.docs.forEach(d=>ops.push({id:d.id, nv:remapSignValue('',oldVal,newVal)}));
    for(let i=0;i<ops.length;i+=400){
      const batch=writeBatch(db);
      ops.slice(i,i+400).forEach(o=>batch.set(doc(db,'signs',o.id), {[field]:o.nv}, {merge:true}));
      await batch.commit();
    }
    touched=ops.length;
  }catch(err){
    console.error('propagateValueToSigns failed:', err);
    showToast('⚠ The list was updated, but updating the signs that use it failed. Please try again.');
    return -1;
  }
  $.WORDS.forEach(w=>{
    const v=w[field];
    if(Array.isArray(v)){ if(v.includes(oldVal)) w[field]=remapSignValue(v,oldVal,newVal); }
    else if(v===oldVal) w[field]=remapSignValue('',oldVal,newVal);
  });
  regeneratePublicSnapshot();
  return touched;
}
// Removes a whole custom field (cf_<id>) from every sign that carries it.
async function purgeFieldFromSigns(fieldKey){
  const hits=$.WORDS.filter(w=>Object.prototype.hasOwnProperty.call(w,fieldKey));
  try{
    for(let i=0;i<hits.length;i+=400){
      const batch=writeBatch(db);
      hits.slice(i,i+400).forEach(w=>batch.set(doc(db,'signs',String(w.id)), {[fieldKey]:deleteField()}, {merge:true}));
      await batch.commit();
    }
  }catch(err){ console.error('purgeFieldFromSigns failed:', err); return -1; }
  hits.forEach(w=>{ delete w[fieldKey]; });
  if(hits.length) regeneratePublicSnapshot();
  return hits.length;
}
async function cleanupSignsAfterApprovedDelete(r){
  const d=r.snapshotBefore||{};
  if(r.collection==='customFields') return purgeFieldFromSigns('cf_'+r.docId);
  if(SIGN_FIELD_FOR_VALUE_COL[r.collection] || r.collection==='customFieldOptions') return propagateValueToSigns(r.collection, d, d.value, null);
}
// A staff rename wrote the new name onto the signs immediately; if Main Admin rejects it,
// the option goes back to its old name, so the signs must follow.
async function revertSignValuesAfterRejectedRename(r){
  const b=r.snapshotBefore||{}, a=r.snapshotAfter||{};
  if(!(SIGN_FIELD_FOR_VALUE_COL[r.collection] || r.collection==='customFieldOptions')) return;
  if(b.value==null || a.value==null || b.value===a.value) return;
  await propagateValueToSigns(r.collection, b, a.value, b.value);
}
// data = partial fields being changed (e.g. {value:'X'} or {image:b64}).
// Returns true on success / false on failure so callers don't announce "Renamed"/"Deleted"
// (and patch their own state) after a failed write.
async function updateValueDoc(colName, id, data, label){
  showSaving(true);
  try{
    const snap = await getDoc(doc(db,colName,id));
    const before = snap.exists() ? {id, ...snap.data()} : {id};
    const after = {...before, ...data};
    await submitEditWithReview(colName, id, label||before.value, before, after, {isNew:!snap.exists()});
    patchGlobalAfterSave(colName, id, after);
    regeneratePublicSnapshot();
    return true;
  }
  catch(err){ console.error(err); showToast('⚠ Could not save. Try again.'); return false; }
  finally{ showSaving(false); }
}
async function deleteValueDoc(colName, id, label){
  showSaving(true);
  try{
    const snap = await getDoc(doc(db,colName,id));
    const fullData = snap.exists() ? {id, ...snap.data()} : {id};
    await submitDeleteWithReview(colName, id, label||fullData.value, fullData);
    patchGlobalAfterDelete(colName, id);
    regeneratePublicSnapshot();
    return true;
  }
  catch(err){ console.error(err); showToast('⚠ Could not delete. Try again.'); return false; }
  finally{ showSaving(false); }
}
async function saveWord(w){
  showSaving(true);
  try{
    const existing = $.WORDS.find(x=>String(x.id)===String(w.id));
    const before = existing || {id:w.id};
    await submitEditWithReview('signs', w.id, w.en||before.en, before, w, {isNew:!existing});
    // Firestore wrote with {merge:true}, so fields the edit form doesn't touch
    // (related / relatedPending / relatedRejected, etc.) still exist on the doc.
    // Mirror that here — replacing the object outright dropped them from WORDS,
    // and therefore from the next public snapshot.
    patchGlobalAfterSave('signs', w.id, existing ? {...existing, ...w} : w);
    regeneratePublicSnapshot();
  }
  catch(err){ console.error(err); showToast('⚠ Could not save sign.'); }
  finally{ showSaving(false); }
}
async function deleteWordDoc(id){
  showSaving(true);
  try{
    const fullData = $.WORDS.find(x=>String(x.id)===String(id)) || {id};
    await submitDeleteWithReview('signs', id, fullData.en, fullData);
    patchGlobalAfterDelete('signs', id);
    regeneratePublicSnapshot();
    return true;
  }
  catch(err){ console.error(err); showToast('⚠ Could not delete: '+(err?.message||err)); return false; }
  finally{ showSaving(false); }
}
/* ── Insert image (rich text editor) ──
   Images are embedded as base64 data-URIs directly in the saved HTML,
   the same approach already used for handshape images — Firebase Storage
   isn't used here since the free Spark plan no longer includes Cloud
   Storage access (it requires the paid Blaze plan as of Oct 2025). Kept
   under 1MB per image keeps each siteContent doc comfortably inside
   Firestore's 1MB-per-document limit. */
let rteImageTargetSub=null;
let rteImageSavedRange=null;
let rteImagePendingDataUrl=null;
const RTE_IMAGE_MAX_BYTES=1024*1024;        // GIF / SVG are kept as they are, so they must be under this
const RTE_IMAGE_MAX_SIDE=1400;               // px — twice the page width, sharp on phones and Retina screens
const RTE_IMAGE_TARGET=220000;               // data-URL length to aim for (~160 KB): every visitor downloads it
// Photos straight from a camera or phone are often 1–5 MB. They are resized and re-saved as JPEG
// in the browser, because the About/Contact pages are sent to every visitor in one bundle
// (publicSnapshot/site, max ~900 KB) — one big photo can make every page of the site slower.
async function rteImageToDataUrl(file){
  if(/^image\/(gif|svg\+xml)$/.test(file.type)){
    if(file.size>RTE_IMAGE_MAX_BYTES) throw new Error(`That file is ${(file.size/1024/1024).toFixed(2)}MB — please choose a GIF or SVG under 1MB.`);
    return {url:await fileToB64(file), note:''};
  }
  if(!/^image\//.test(file.type)) throw new Error('Please choose an image file (JPG, PNG, WebP…).');
  if(file.size>20*1024*1024) throw new Error('That image is too large (max 20 MB).');
  const src=URL.createObjectURL(file);
  try{
    const img=await new Promise((res,rej)=>{ const i=new Image(); i.onload=()=>res(i); i.onerror=()=>rej(new Error('Could not read that image.')); i.src=src; });
    let scale=Math.min(1, RTE_IMAGE_MAX_SIDE/img.naturalWidth, RTE_IMAGE_MAX_SIDE/img.naturalHeight);
    const kbOf=u=>Math.round(u.length*0.75/1024);
    // Already small enough (an optimized logo or photo): keep the file exactly as it is.
    if(scale===1 && file.size*1.37<=RTE_IMAGE_TARGET){
      const url=await fileToB64(file);
      return {url, note:`Kept as it is: ${img.naturalWidth} × ${img.naturalHeight} px, about ${kbOf(url)} KB.`};
    }
    let out='', w=0, h=0, q=0.85;
    // Logos, drawings and screenshots (PNG/WebP) stay PNG when that is small enough:
    // sharp edges and a see-through background are kept. Photos become JPEG.
    if(/^image\/(png|webp)$/.test(file.type)){
      w=Math.max(1,Math.round(img.naturalWidth*scale)); h=Math.max(1,Math.round(img.naturalHeight*scale));
      const c=document.createElement('canvas'); c.width=w; c.height=h; c.getContext('2d').drawImage(img,0,0,w,h);
      const png=c.toDataURL('image/png');
      // The browser does not squeeze PNGs much: if the original file is smaller, use the original.
      if(file.size*1.37<=RTE_IMAGE_TARGET && file.size*1.37<png.length){
        const url=await fileToB64(file);
        return {url, note:`Kept as it is (smaller than a resized copy): ${img.naturalWidth} × ${img.naturalHeight} px, about ${kbOf(url)} KB.`};
      }
      if(png.length<=RTE_IMAGE_TARGET) return {url:png, note:`Will be saved as ${w} × ${h} px, about ${kbOf(png)} KB.`};
    }
    for(let tries=0; tries<8; tries++){
      w=Math.max(1,Math.round(img.naturalWidth*scale)); h=Math.max(1,Math.round(img.naturalHeight*scale));
      const c=document.createElement('canvas'); c.width=w; c.height=h;
      const ctx=c.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,w,h); ctx.drawImage(img,0,0,w,h);
      out=c.toDataURL('image/jpeg',q);
      if(out.length<=RTE_IMAGE_TARGET) break;
      if(q>0.65) q-=0.1; else scale*=0.85;      // first lower the quality a little, then the size
    }
    return {url:out, note:`Will be saved as ${w} × ${h} px, about ${kbOf(out)} KB.`};
  } finally { URL.revokeObjectURL(src); }
}
window.openRteImageModal=function(sub){
  rteImageTargetSub=sub;
  // Save the current cursor position in the editor so we can restore it
  // after the modal (and its file picker) steals focus.
  const ed=document.getElementById('asRteBody_'+sub);
  const sel=window.getSelection();
  rteImageSavedRange = (sel && sel.rangeCount && ed && ed.contains(sel.anchorNode)) ? sel.getRangeAt(0).cloneRange() : null;
  document.getElementById('rteImageFileInput').value='';
  const altIn=document.getElementById('rteImageAltInput'); if(altIn) altIn.value='';
  const infoEl=document.getElementById('rteImageInfo'); if(infoEl) infoEl.textContent='';
  document.getElementById('rteImageError').style.display='none';
  document.getElementById('rteImagePreviewWrap').style.display='none';
  document.getElementById('rteImageInsertBtn').disabled=true;
  rteImagePendingDataUrl=null;
  document.getElementById('rteImageModal').classList.add('show');
};
window.closeRteImageModal=function(){
  document.getElementById('rteImageModal').classList.remove('show');
};
window.onRteImageFileChosen=async function(){
  const inp=document.getElementById('rteImageFileInput');
  const errEl=document.getElementById('rteImageError');
  const f=inp.files[0];
  errEl.style.display='none';
  document.getElementById('rteImagePreviewWrap').style.display='none';
  document.getElementById('rteImageInsertBtn').disabled=true;
  rteImagePendingDataUrl=null;
  if(!f) return;
  let res;
  try{ res=await rteImageToDataUrl(f); }
  catch(err){ errEl.textContent=err?.message||String(err); errEl.style.display='block'; inp.value=''; return; }
  if(inp.files[0]!==f) return;   // another file was chosen meanwhile
  const dataUrl=res.url;
  rteImagePendingDataUrl=dataUrl;
  const info=document.getElementById('rteImageInfo'); if(info) info.textContent=res.note;
  const previewImg=document.getElementById('rteImagePreview');
  previewImg.src=dataUrl;
  document.getElementById('rteImagePreviewWrap').style.display='block';
  document.getElementById('rteImageInsertBtn').disabled=false;
};
window.confirmRteImageInsert=function(){
  const sub=rteImageTargetSub;
  if(!sub||!rteImagePendingDataUrl) return;
  const ed=rteEd(sub); if(!ed) return;
  ed.focus();
  const sel=window.getSelection();
  if(rteImageSavedRange){ sel.removeAllRanges(); sel.addRange(rteImageSavedRange); }
  else if(!(sel.rangeCount && ed.contains(sel.anchorNode))) rteCaretToEnd(ed);
  // One <img> with its own description. (Before, the description was copied onto every
  // image of the page that had been saved earlier.)
  const alt=(document.getElementById('rteImageAltInput')?.value||'').trim();
  document.execCommand('insertHTML', false, `<img src="${rteImagePendingDataUrl}" alt="${esc(alt)}" style="max-width:100%;">`);
  closeRteImageModal();
  rteChanged(sub);
};

/* ══════════════════════════════════════
   RICH TEXT EDITOR (About us pages)
   Toolbar buttons (built by buildRteToolbar() in js/app.js) call the window.rte… functions
   below. Saved HTML always goes through sanitizeRichHtml(), which also removes the
   editor-only marks used here (class, contenteditable).
══════════════════════════════════════ */
const RTE={};                                   // per page: {range, start}
const rteEd=sub=>document.getElementById('asRteBody_'+sub);
const rteEl=n=>n ? (n.nodeType===1 ? n : n.parentElement) : null;
function rteCaretToEnd(ed){ const r=document.createRange(); r.selectNodeContents(ed); r.collapse(false); const s=getSelection(); s.removeAllRanges(); s.addRange(r); }
function rteSelInside(ed){ const s=getSelection(); return !!(s.rangeCount && ed.contains(s.getRangeAt(0).commonAncestorContainer)); }
// Focus the editor and put the selection back where it was before a toolbar control
// (colour picker, dialog…) took the focus.
function rteFocus(sub){
  const ed=rteEd(sub); if(!ed) return null;
  const inside=rteSelInside(ed), saved=RTE[sub]?.range;
  if(document.activeElement!==ed) ed.focus({preventScroll:true});
  if(!inside || !rteSelInside(ed)){
    const s=getSelection();
    if(saved && ed.contains(saved.commonAncestorContainer)){ s.removeAllRanges(); s.addRange(saved); }
    else rteCaretToEnd(ed);
  }
  return ed;
}
function rteCurrentBlock(sub){
  const ed=rteEd(sub), s=getSelection(); if(!ed||!s.rangeCount) return 'p';
  let n=rteEl(s.anchorNode);
  if(n && n.closest('blockquote') && ed.contains(n.closest('blockquote'))) return 'blockquote';
  while(n && n!==ed){ if(/^(P|H[1-6]|LI|DIV)$/.test(n.tagName)) return n.tagName.toLowerCase(); n=n.parentElement; }
  return 'p';
}
function rteSyncToolbar(sub){
  const tb=document.getElementById('rteToolbar_'+sub), ed=rteEd(sub); if(!tb||!ed||!rteSelInside(ed)) return;
  const n=rteEl(getSelection().anchorNode);
  tb.querySelectorAll('[data-cmd]').forEach(bt=>{
    const c=bt.dataset.cmd; let on=false;
    try{
      if(c==='link') on=!!(n && n.closest('a') && ed.contains(n.closest('a')));
      else if(c==='blockquote') on=!!(n && n.closest('blockquote') && ed.contains(n.closest('blockquote')));
      else on=document.queryCommandState(c);
    }catch(e){}
    bt.classList.toggle('active', on);
  });
  const sel=document.getElementById('rteHeading_'+sub), blk=rteCurrentBlock(sub);
  if(sel) sel.value=/^h[1-4]$/.test(blk) ? blk : 'p';
}
let rteMeterTimer=null;
function rteChanged(sub){
  rteSyncToolbar(sub);
  if(rteObj && !document.contains(rteObj.el)) rteObjClose(); else rteObjPlace();
  clearTimeout(rteMeterTimer); rteMeterTimer=setTimeout(()=>rteMeter(sub), 250);
}
// "Page size" line under the editor: About pages are sent to every visitor in one bundle,
// so big pictures make the whole site slower (and a page over ~950 KB cannot be saved).
function rteMeter(sub){
  const ed=rteEd(sub), m=document.getElementById('rteMeter_'+sub); if(!ed||!m) return;
  const kb=Math.round(new Blob([ed.innerHTML]).size/1024);
  const imgs=ed.querySelectorAll('img').length, vids=ed.querySelectorAll('iframe').length;
  const parts=[`Page size: <b>${kb} KB</b>`];
  if(imgs) parts.push(`${imgs} picture${imgs>1?'s':''}`);
  if(vids) parts.push(`${vids} video${vids>1?'s':''}`);
  let cls='', tip='';
  if(kb>800){ cls='bad'; tip='Too large — remove or replace a picture, or the page may not save.'; }
  else if(kb>350){ cls='warn'; tip='Large — every visitor downloads the About pages, so keep pictures few and small.'; }
  m.className='rte-meter'+(cls?' '+cls:'');
  m.innerHTML=parts.join(' · ')+(tip?` — ${tip}`:'')+'<span class="rte-meter-hint">Tip: click a picture or video to resize it, move it or add a description.</span>';
}
const rteStartHtml=sub=>sanitizeRichHtml(rteEd(sub)?.innerHTML||'');
const rteDirty=sub=>RTE[sub]?.start!=null && rteStartHtml(sub)!==RTE[sub].start;
// Videos can't be edited as text: mark their box as one block (removed again when saved).
function rteMarkVideos(ed){
  ed.querySelectorAll('iframe').forEach(f=>{ const w=f.parentElement; if(w && w!==ed){ w.setAttribute('contenteditable','false'); w.classList.add('rte-vid'); } });
  // a video can't hold the cursor: keep an empty line before/after one that starts or ends the page
  const v=ed.lastElementChild; if(v?.classList.contains('rte-vid')) v.after(Object.assign(document.createElement('p'),{innerHTML:'<br>'}));
  const f=ed.firstElementChild; if(f?.classList.contains('rte-vid')) f.before(Object.assign(document.createElement('p'),{innerHTML:'<br>'}));
}
// Even paragraph spacing unless the page still uses typed empty lines (see richView)
const rteFlowMode=ed=>ed.classList.toggle('rte-flow', !rteHasBlankLines(ed));
function rteSetup(sub){
  const ed=rteEd(sub); if(!ed) return;
  rteMarkVideos(ed); rteFlowMode(ed);
  RTE[sub]={range:null, start:rteStartHtml(sub)};
  if(!document.getElementById('rteMeter_'+sub)){ const m=document.createElement('div'); m.id='rteMeter_'+sub; m.className='rte-meter'; ed.after(m); }
  rteMeter(sub);
  if(ed.dataset.rteReady) return;
  ed.dataset.rteReady='1';
  ed.addEventListener('focus',()=>{ try{ document.execCommand('defaultParagraphSeparator', false, 'p'); }catch(e){} });
  ed.addEventListener('input',()=>{ if(RTE[sub]) RTE[sub].snap=null; rteChanged(sub); });
  ed.addEventListener('paste',e=>rtePaste(sub,e));
  ed.addEventListener('drop',e=>rteDrop(sub,e));
  ed.addEventListener('dragover',e=>{ if([...(e.dataTransfer?.types||[])].includes('Files')) e.preventDefault(); });
  ed.addEventListener('click',e=>{ const t=e.target.closest('img,.rte-vid'); if(t && ed.contains(t)) rteObjOpen(sub,t); else rteObjClose(); });
  ed.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase()==='k'){ e.preventDefault(); window.rteInsertLink(sub); }
    if(e.key==='Escape') rteObjClose();
    if((e.ctrlKey||e.metaKey) && !e.altKey){
      const k=e.key.toLowerCase();
      if(k==='z' && !e.shiftKey && rteSnapUndo(sub)) e.preventDefault();
      else if(((k==='z' && e.shiftKey) || k==='y') && rteSnapRedo(sub)) e.preventDefault();
    }
  });
}
if(!window.__rteGlobal){
  window.__rteGlobal=true;
  document.addEventListener('selectionchange',()=>{
    const s=getSelection(); if(!s.rangeCount) return;
    const ed=rteEl(s.anchorNode)?.closest('.rte-editor'); if(!ed || !ed.id.startsWith('asRteBody_')) return;
    const sub=ed.id.slice('asRteBody_'.length);
    (RTE[sub]||(RTE[sub]={})).range=s.getRangeAt(0).cloneRange();
    rteSyncToolbar(sub);
  });
  document.addEventListener('mousedown',e=>{ if(rteObj && !e.target.closest('#rteObjBar,[data-rte-dialog]') && e.target.closest('img,.rte-vid')!==rteObj.el) rteObjClose(); });
  window.addEventListener('scroll',()=>rteObjPlace(),{passive:true});
  window.addEventListener('resize',()=>rteObjPlace());
  window.addEventListener('beforeunload',e=>{
    const open=Object.keys(RTE).filter(sub=>document.getElementById('asEditForm_'+sub)?.style.display==='block' && rteDirty(sub));
    if(open.length){ e.preventDefault(); e.returnValue=''; }
  });
}

// Simple dialog with text fields → Promise of {id: value} (null = cancelled, {remove:true} = remove button).
function rteDialog({title, fields, ok='OK', remove=null, note=''}){
  return new Promise(resolve=>{
    const ov=document.createElement('div');
    ov.className='modal-overlay show'; ov.style.zIndex='1200'; ov.dataset.rteDialog='1';
    ov.innerHTML=`<div class="modal-box" style="max-width:440px;" role="dialog" aria-label="${esc(title)}">
      <div class="modal-title"><span>${esc(title)}</span><button class="modal-close" type="button" data-x aria-label="Close"><i class="ti ti-x"></i></button></div>
      <div style="padding:12px 0 4px;">${fields.map(f=>`<div class="form-field"><label>${esc(f.label)}</label><input type="text" data-f="${esc(f.id)}" value="${esc(f.value||'')}" placeholder="${esc(f.placeholder||'')}"/></div>`).join('')}
      ${note?`<p style="font-size:12px;color:var(--text3);margin-top:2px;">${esc(note)}</p>`:''}</div>
      <div class="modal-footer">${remove?`<button class="btn" type="button" data-rm style="margin-right:auto;color:var(--danger);">${esc(remove)}</button>`:''}<button class="btn" type="button" data-x>Cancel</button><button class="btn btn-primary" type="button" data-ok>${esc(ok)}</button></div>
    </div>`;
    const done=v=>{ ov.remove(); resolve(v); };
    ov.addEventListener('click',e=>{
      if(e.target===ov || e.target.closest('[data-x]')) done(null);
      else if(e.target.closest('[data-ok]')) done(Object.fromEntries([...ov.querySelectorAll('[data-f]')].map(i=>[i.dataset.f, i.value])));
      else if(e.target.closest('[data-rm]')) done({remove:true});
    });
    ov.addEventListener('keydown',e=>{ if(e.key==='Enter'){ e.preventDefault(); ov.querySelector('[data-ok]').click(); } else if(e.key==='Escape') done(null); });
    document.body.appendChild(ov);
    setTimeout(()=>{ const i=ov.querySelector('[data-f]'); if(i){ i.focus(); i.select(); } }, 30);
  });
}
function rteSelectNode(node){ const r=document.createRange(); r.selectNode(node); const s=getSelection(); s.removeAllRanges(); s.addRange(r); }
function rteRestore(ed, range){ ed.focus({preventScroll:true}); if(range){ const s=getSelection(); s.removeAllRanges(); s.addRange(range); } }

window.rteExec=function(sub, cmd, val){
  const ed=rteFocus(sub); if(!ed) return;
  if(cmd==='undo' && rteSnapUndo(sub)) return;
  if(cmd==='redo' && rteSnapRedo(sub)) return;
  // Colours as <span style="color:…"> — the browser's default <font color> was dropped when saving.
  const css=(cmd==='foreColor'||cmd==='hiliteColor');
  if(css) document.execCommand('styleWithCSS', false, true);
  document.execCommand(cmd, false, val ?? null);
  if(css) document.execCommand('styleWithCSS', false, false);
  rteChanged(sub);
};
window.rteBlock=function(sub, tag){
  const ed=rteFocus(sub); if(!ed) return;
  if(tag==='blockquote' && rteCurrentBlock(sub)==='blockquote') tag='p';      // second click = back to normal text
  document.execCommand('formatBlock', false, '<'+tag+'>');
  rteChanged(sub);
};
// "www.nefe.org" → https://www.nefe.org/ (it used to become a broken link on our own site),
// "name@example.com" → mailto:, "/signs/" and "#…" stay as they are.
function rteNormalizeUrl(u){
  const s=String(u||'').trim(); if(!s) return '';
  if(/^(mailto|tel):/i.test(s)) return s;
  if(/^[^\s@\/]+@[^\s@\/]+\.[a-z]{2,}$/i.test(s)) return 'mailto:'+s;
  if(/^[\/#?]/.test(s)) return s;
  return safeHttpUrl(s);
}
const RTE_SAME_SITE=/^https?:\/\/(www\.)?signbusiness\.org(?=\/|$)/i;
const rteIsExternal=href=>/^https?:/i.test(href) && !RTE_SAME_SITE.test(href) && !href.startsWith(location.origin+'/');
// "https://signbusiness.org/?page=contact" (copied from the site) → "/?page=contact"
function rteRelativeHref(a){
  const h=a.getAttribute('href')||'';
  const m=h.match(RTE_SAME_SITE) || (h.startsWith(location.origin+'/') ? [location.origin] : null);
  if(m) a.setAttribute('href', h.slice(m[0].length) || '/');
}
function rteLinkTarget(a){
  if(rteIsExternal(a.getAttribute('href')||'')){ a.target='_blank'; a.rel='noopener noreferrer'; }
  else { a.removeAttribute('target'); a.removeAttribute('rel'); }
}
window.rteInsertLink=async function(sub){
  const ed=rteFocus(sub); if(!ed) return;
  const s=getSelection(), range=s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
  const a0=rteEl(s.anchorNode)?.closest('a'), a=(a0 && ed.contains(a0)) ? a0 : null;
  const selText=range ? range.toString() : '';
  const res=await rteDialog({
    title: a ? 'Edit link' : 'Insert link',
    fields:[{id:'url', label:'Web address', value:a ? a.getAttribute('href') : '', placeholder:'e.g. www.nefe.org, /signs/ or name@example.com'},
            {id:'text', label:'Text to show', value:a ? a.textContent : selText, placeholder:'Leave empty to show the web address'}],
    ok: a ? 'Update' : 'Insert', remove: a ? 'Remove link' : null,
    note:'Links to other websites open in a new tab.'
  });
  rteRestore(ed, range);
  if(!res) return;
  if(res.remove){ if(a){ rteSelectNode(a); document.execCommand('unlink'); } rteChanged(sub); return; }
  const href=rteNormalizeUrl(res.url);
  if(!href){ showToast('⚠ That web address does not look right. Example: www.nefe.org'); return; }
  const text=(res.text||'').trim();
  if(a){
    a.setAttribute('href', href); if(text && text!==a.textContent) a.textContent=text; rteLinkTarget(a);
  } else if(range && !range.collapsed && (!text || text===selText)){
    document.execCommand('createLink', false, href);
    ed.querySelectorAll('a').forEach(x=>{ if(x.getAttribute('href')===href) rteLinkTarget(x); });
  } else {
    const label=text || href.replace(/^mailto:/i,'').replace(/^https?:\/\//i,'').replace(/\/$/,'');
    const ext=rteIsExternal(href);
    document.execCommand('insertHTML', false, `<a href="${esc(href)}"${ext?' target="_blank" rel="noopener noreferrer"':''}>${esc(label)}</a>&nbsp;`);
  }
  rteChanged(sub);
};
window.rteUnlink=function(sub){
  const ed=rteFocus(sub); if(!ed) return;
  const s=getSelection(), a=rteEl(s.anchorNode)?.closest('a');
  if(s.isCollapsed && a && ed.contains(a)) rteSelectNode(a);
  document.execCommand('unlink');
  rteChanged(sub);
};

/* ── Videos (YouTube) ── */
function rteVideoHtml(id, title){
  return `<div style="position:relative;width:100%;padding-top:56.25%;margin:12px 0;border-radius:8px;overflow:hidden;background:#000;">`
    +`<iframe src="https://www.youtube-nocookie.com/embed/${id}?rel=0" title="${esc(title||'Video')}" style="position:absolute;top:0;left:0;width:100%;height:100%;border:0;" `
    +`allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
}
window.rteInsertVideo=async function(sub){
  const ed=rteFocus(sub); if(!ed) return;
  const s=getSelection(), range=s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
  const res=await rteDialog({
    title:'Insert YouTube video',
    fields:[{id:'url', label:'YouTube link', placeholder:'https://youtu.be/… or https://www.youtube.com/watch?v=…'},
            {id:'title', label:'Video title (for screen readers)', placeholder:'e.g. About SignBiz in ASL'}],
    ok:'Insert', note:'Tip: an ASL video of this page makes it easier to read for many Deaf visitors.'
  });
  rteRestore(ed, range);
  if(!res) return;
  const id=extractYtId(res.url);
  if(!YT_ID_RE.test(id)){ showToast('⚠ That does not look like a YouTube link.'); return; }
  document.execCommand('insertHTML', false, rteVideoHtml(id, (res.title||'').trim())+'<p><br></p>');
  rteMarkVideos(ed);
  rteChanged(sub);
};

/* ── Picture / video tools: click one in the editor ── */
let rteObj=null;            // {sub, el}
function rteObjClose(){
  document.getElementById('rteObjBar')?.remove();
  if(rteObj) rteObj.el.classList.remove('rte-selected');
  rteObj=null;
}
function rteObjPlace(){
  const bar=document.getElementById('rteObjBar'); if(!bar||!rteObj) return;
  const r=rteObj.el.getBoundingClientRect();
  const above=r.top - bar.offsetHeight - 8;
  bar.style.top=(window.scrollY + (above>70 ? above : r.top+8))+'px';
  bar.style.left=(window.scrollX + Math.max(8, Math.min(r.left, window.innerWidth - bar.offsetWidth - 8)))+'px';
}
function rteObjOpen(sub, el){
  if(rteObj && rteObj.el===el) return;
  rteObjClose();
  rteObj={sub, el}; el.classList.add('rte-selected');
  const isImg=el.tagName==='IMG';
  const B=(act, inner, title)=>`<button type="button" class="rte-btn" data-act="${act}" title="${title}">${inner}</button>`;
  const bar=document.createElement('div'); bar.id='rteObjBar'; bar.className='rte-objbar';
  bar.innerHTML=(isImg
      ? B('w33','S','Small (one third of the width)')+B('w50','M','Medium (half the width)')+B('w100','L','Full width')
        +'<div class="rte-sep"></div>'
        +B('left','<i class="ti ti-float-left"></i>','Left — text flows around it')+B('center','<i class="ti ti-float-center"></i>','Centre')+B('right','<i class="ti ti-float-right"></i>','Right — text flows around it')
        +'<div class="rte-sep"></div>'+B('alt','<i class="ti ti-text-caption"></i> <span class="rte-btn-label">Description</span>','Image description (for screen readers)')
        +B('file','<i class="ti ti-file-check"></i> <span class="rte-btn-label">Use file</span>','Use a picture file on the website instead (faster for visitors)')
      : B('vtitle','<i class="ti ti-text-caption"></i> <span class="rte-btn-label">Title</span>','Video title (for screen readers)'))
    +B('remove','<i class="ti ti-trash"></i>', isImg?'Remove picture':'Remove video');
  bar.addEventListener('mousedown',e=>e.preventDefault());
  bar.addEventListener('click',e=>{ const b=e.target.closest('[data-act]'); if(b) rteObjAction(b.dataset.act); });
  document.body.appendChild(bar);
  rteObjPlace();
}
async function rteObjAction(act){
  if(!rteObj) return;
  const {sub, el}=rteObj, st=el.style;
  if(/^w\d+$/.test(act)){
    st.width=act.slice(1)+'%'; st.maxWidth='100%'; st.height='auto';
    if(act==='w100'){ st.float=''; st.margin=''; }
  } else if(act==='left' || act==='right'){
    st.float=act; st.margin=(act==='left') ? '4px 18px 10px 0' : '4px 0 10px 18px';
    if(!st.width || st.width==='100%') st.width='50%';
  } else if(act==='center'){
    st.float=''; st.display='block'; st.margin='10px auto';
    if(!st.width) st.width='50%';
  } else if(act==='alt'){
    const res=await rteDialog({title:'Image description', fields:[{id:'alt', label:'Describe the picture for people who cannot see it', value:el.getAttribute('alt')||'', placeholder:'e.g. The SignBiz research team at Gallaudet University'}], ok:'Save'});
    if(res) el.setAttribute('alt', (res.alt||'').trim());
  } else if(act==='file'){
    // Swap the picture stored in the page for the same picture saved as a file in images/.
    // Size, position and description stay exactly as they are.
    const cur=el.getAttribute('src')||'';
    const guess=isSiteImage(cur) ? cur : await siteFileFor(cur);
    const res=await rteDialog({title:'Picture file on the website',
      fields:[{id:'p', label:'Address of the picture file', value:guess, placeholder:'/images/our-team.jpg'}],
      note:(guess && !isSiteImage(cur)) ? 'This picture is already saved as a file on the website. Click “Use this file”, then Save the page.' : 'Upload the picture to the website’s images folder on GitHub first, then type its address here (it starts with /images/).',
      ok:'Use this file'});
    if(!res) return;
    const p=(res.p||'').trim();
    if(!isSiteImage(p)){ showToast('⚠ Please type an address like /images/our-team.jpg', 4500); return; }
    if(!(await siteImageExists(p))){ showToast('⚠ No picture found at '+p+' — upload it to the images folder on GitHub first.', 5000); return; }
    if(!document.contains(el)) return;
    el.setAttribute('src', p);
    rteObjPlace();
    showToast('Picture now comes from '+p+' — remember to Save the page.', 4000);
  } else if(act==='vtitle'){
    const f=el.querySelector('iframe');
    const res=await rteDialog({title:'Video title', fields:[{id:'t', label:'Title (read by screen readers)', value:f?.getAttribute('title')||'', placeholder:'e.g. About SignBiz in ASL'}], ok:'Save'});
    if(res && f) f.setAttribute('title', (res.t||'').trim()||'Video');
  } else if(act==='remove'){
    const ed=rteEd(sub); rteObjClose(); ed.focus({preventScroll:true}); rteSelectNode(el);
    document.execCommand('delete');                       // through the editor, so Undo brings it back
    if(document.contains(el)) el.remove();
    rteChanged(sub); return;
  }
  rteChanged(sub);
}

/* ── Paste & drop ── */
function rteUnwrap(n){ const p=n.parentNode; if(!p) return; while(n.firstChild) p.insertBefore(n.firstChild, n); p.removeChild(n); }
// Text pasted from Word, Google Docs or a web page brings its own fonts, sizes and colours
// (the "Our Team" page had Arial / rgb(34,34,34) leftovers). Keep the structure only.
function rteCleanPaste(html){
  const body=new DOMParser().parseFromString(html, 'text/html').body;
  let dropped=0;
  body.querySelectorAll('style,meta,link,script,title,xml,template').forEach(n=>n.remove());
  try{ body.querySelectorAll('o\\:p').forEach(rteUnwrap); }catch(e){}
  // Pictures copied from a page of this site (already small, stored in the page) are kept
  // with their description and size; other pictures must go through the image button.
  const keep=new Map();
  body.querySelectorAll('img').forEach(n=>{
    const src=n.getAttribute('src')||'';
    if((/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+\/=]+$/.test(src) && src.length<=RTE_IMAGE_TARGET*2) || isSiteImage(src)){
      const st=n.style, css=['max-width: 100%;'];
      if(/^\d+(\.\d+)?%$/.test(st.width)) css.push(`width: ${st.width};`, 'height: auto;');
      if(/^(left|right)$/.test(st.cssFloat)) css.push(`float: ${st.cssFloat};`, st.cssFloat==='left'?'margin: 4px 18px 10px 0;':'margin: 4px 0 10px 18px;');
      const id='rteKeepImg'+keep.size; keep.set(id,{src, alt:n.getAttribute('alt')||'', css:css.join(' ')});
      const ph=document.createElement('img'); ph.setAttribute('data-keep',id); n.replaceWith(ph);
    }
  });
  body.querySelectorAll('img:not([data-keep]),picture,svg,video,iframe,object,embed').forEach(n=>{ dropped+=n.tagName==='IMG'?1:0; n.remove(); });
  body.querySelectorAll('b,strong').forEach(n=>{ const w=n.style.fontWeight; if(n.id?.startsWith('docs-internal-guid') || w==='normal' || w==='400') rteUnwrap(n); });
  // Bold / italic / underline written as CSS (Google Docs) → real tags
  body.querySelectorAll('span[style]').forEach(sp=>{
    const st=sp.style, wrap=tag=>{ const t=document.createElement(tag); while(sp.firstChild) t.appendChild(sp.firstChild); sp.appendChild(t); };
    if(st.fontWeight==='bold' || +st.fontWeight>=600) wrap('b');
    if(st.fontStyle==='italic') wrap('i');
    if(/underline/.test(st.textDecoration||'')) wrap('u');
  });
  body.querySelectorAll('*').forEach(n=>{
    const ta=n.style?.textAlign;
    const k=n.getAttribute('data-keep'), kept=k && keep.get(k);
    [...n.attributes].forEach(at=>{ if(!['href','colspan','rowspan'].includes(at.name)) n.removeAttribute(at.name); });
    if(kept){ n.setAttribute('src', kept.src); n.setAttribute('alt', kept.alt); n.setAttribute('style', kept.css); }
    if(ta && /^(center|right|justify)$/.test(ta) && /^(P|H[1-6]|DIV|LI)$/.test(n.tagName)) n.style.textAlign=ta;
  });
  body.querySelectorAll('font,span').forEach(rteUnwrap);
  body.querySelectorAll('h5,h6').forEach(h=>{ const t=document.createElement('h4'); while(h.firstChild) t.appendChild(h.firstChild); h.replaceWith(t); });
  body.querySelectorAll('a[href]').forEach(rteLinkTarget);
  return {html: rteTidyDom(sanitizeRichHtml(body.innerHTML)).html, dropped};
}
async function rteInsertImageFiles(sub, files, range){
  for(const f of files){
    try{
      const r=await rteImageToDataUrl(f);
      const ed=rteEd(sub); if(!ed) return;
      rteRestore(ed, range && ed.contains(range.commonAncestorContainer) ? range : null);
      if(!rteSelInside(ed)) rteCaretToEnd(ed);
      document.execCommand('insertHTML', false, `<img src="${r.url}" alt="" style="max-width:100%;">`);
      range=null;
      showToast('Picture added — '+r.note+' Click it to add a description.', 4500);
    }catch(err){ showToast('⚠ '+(err?.message||err), 4000); }
  }
  rteChanged(sub);
}
async function rtePaste(sub, e){
  const cd=e.clipboardData; if(!cd) return;
  const files=[...(cd.files||[])].filter(f=>/^image\//.test(f.type));
  const html=cd.getData('text/html');
  const htmlText=html ? new DOMParser().parseFromString(html,'text/html').body.textContent.trim() : '';
  if(files.length && !htmlText){          // a picture (screenshot, copied image): resize it like the image button does
    e.preventDefault();
    const s=getSelection();
    await rteInsertImageFiles(sub, files, s.rangeCount ? s.getRangeAt(0).cloneRange() : null);
    return;
  }
  if(html){
    e.preventDefault();
    const {html:clean, dropped}=rteCleanPaste(html);
    if(rteSelectsAll(sub)) rteReplaceAll(sub, clean);
    else document.execCommand('insertHTML', false, clean);
    if(dropped) showToast(`Pasted. ${dropped} picture${dropped>1?'s were':' was'} left out — add pictures with the image button.`, 4500);
    rteChanged(sub);
  }
  // plain text: the browser pastes it as it is
}
function rteDrop(sub, e){
  const files=[...(e.dataTransfer?.files||[])].filter(f=>/^image\//.test(f.type));
  if(!files.length) return;
  e.preventDefault();
  const ed=rteEd(sub), r=document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null;
  rteInsertImageFiles(sub, files, (r && ed.contains(r.startContainer)) ? r : null);
}

/* ── Clean up ── leftover styles from pasted text, loose lines and empty lines ── */
const RTE_JUNK_CSS=/^(font-family|font-size|font-variant.*|font-feature-settings|letter-spacing|word-spacing|orphans|widows|text-indent|text-transform|white-space|line-height|caret-color|-webkit-.*|text-decoration-(thickness|style|color)|font-stretch|font-optical-sizing|font-kerning|vertical-align|margin.*|padding.*)$/;
const RTE_BLOCK=/^(P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|HR|TABLE|IFRAME)$/;
function rteTidyDom(html){
  const box=document.createElement('div'); box.innerHTML=html;
  const before=box.innerHTML;
  box.querySelectorAll('[style]').forEach(n=>{
    if(n.tagName==='IMG' || n.querySelector(':scope > iframe')) return;          // picture size/position, video box
    const st=n.style;
    for(let i=st.length-1;i>=0;i--){
      const p=st[i], v=st.getPropertyValue(p).trim().toLowerCase();
      const plain=(p==='color' && /^(rgb\(34, 34, 34\)|rgb\(0, 0, 0\)|black|#000|#000000|rgb\(26, 26, 24\)|rgb\(33, 33, 33\)|rgb\(51, 51, 51\))$/.test(v))
        || (p==='background-color' && /^(rgb\(255, 255, 255\)|white|#fff|#ffffff|transparent|rgba\(0, 0, 0, 0\))$/.test(v))
        || (p==='font-weight' && /^(400|normal)$/.test(v)) || (p==='font-style' && v==='normal')
        || (p==='text-align' && /^(start|left)$/.test(v));
      if(RTE_JUNK_CSS.test(p) || plain) st.removeProperty(p);
    }
    if(!st.length) n.removeAttribute('style');
  });
  box.querySelectorAll('span:not([style]),font').forEach(rteUnwrap);
  box.querySelectorAll('b,strong,i,em,u,s').forEach(n=>{ if(!n.textContent.trim() && !n.querySelector('img,br')) n.remove(); });
  // Lines typed outside a paragraph (<div> lines, text straight after a heading) → paragraphs
  const hasBlock=n=>[...n.children].some(c=>RTE_BLOCK.test(c.tagName));
  let again=true;
  while(again){
    again=false;
    [...box.children].forEach(n=>{
      if(n.tagName!=='DIV' || n.querySelector('iframe')) return;
      if(hasBlock(n)){ rteUnwrap(n); again=true; }
      else { const p=document.createElement('p'); if(n.getAttribute('style')) p.setAttribute('style', n.getAttribute('style')); while(n.firstChild) p.appendChild(n.firstChild); n.replaceWith(p); }
    });
  }
  let run=null;
  [...box.childNodes].forEach(n=>{
    const inline=n.nodeType===3 || (n.nodeType===1 && !RTE_BLOCK.test(n.tagName) && !(n.tagName==='DIV'));
    if(!inline){ run=null; return; }
    if(n.nodeType===1 && n.tagName==='BR'){ n.remove(); run=null; return; }   // a line break between loose lines = a new paragraph
    if(n.nodeType===3 && !n.data.trim() && !run){ n.remove(); return; }
    if(!run){ run=document.createElement('p'); box.insertBefore(run, n); }
    run.appendChild(n);
  });
  // Spaces: no runs of "&nbsp; ", none at the start or end of a paragraph or heading
  const tw=document.createTreeWalker(box, NodeFilter.SHOW_TEXT); const texts=[]; let t; while((t=tw.nextNode())) texts.push(t);
  texts.forEach(x=>{ if(x.parentElement?.closest('pre')) return; x.data=x.data.replace(/[ \u00a0]{2,}/g,' '); });
  box.querySelectorAll('p,h1,h2,h3,h4,li,blockquote').forEach(b=>{
    const w=document.createTreeWalker(b, NodeFilter.SHOW_TEXT); const ts=[]; let x; while((x=w.nextNode())) ts.push(x);
    if(ts.length){ ts[0].data=ts[0].data.replace(/^[ \u00a0\n]+/,''); const l=ts[ts.length-1]; l.data=l.data.replace(/[ \u00a0\n]+$/,''); }
    const isBr=n=>n && (n.nodeName==='BR' || (n.nodeType===3 && !n.data.trim()));
    while(b.childNodes.length>1 && isBr(b.lastChild)) b.lastChild.remove();     // stray line breaks at the end
    while(b.childNodes.length>1 && isBr(b.firstChild)) b.firstChild.remove();   // ... and at the start
  });
  // Empty lines are not needed any more: paragraphs get even spacing of their own.
  const blank=n=>/^(P|DIV|H[1-6])$/.test(n.tagName) && !n.textContent.replace(/\u00a0/g,' ').trim() && !n.querySelector('img,iframe,hr,table');
  box.querySelectorAll('p,div,h1,h2,h3,h4').forEach(n=>{ if(blank(n)) n.remove(); });
  [...box.childNodes].forEach(n=>{ if(n.nodeType===3 && !n.data.trim()) n.remove(); });
  box.querySelectorAll('a[href]').forEach(a=>{ rteRelativeHref(a); rteLinkTarget(a); });
  const out=box.innerHTML;
  return {html:out, changes: out===before ? 0 : 1};
}
// Swap the whole page at once (Clean up, pasting over everything). The browser's own
// insert keeps the old first paragraph's font, so this keeps its own one-step Undo.
function rteReplaceAll(sub, html){
  const ed=rteEd(sub); if(!ed) return;
  const before=ed.innerHTML;
  ed.innerHTML=html; rteMarkVideos(ed); rteFlowMode(ed);
  RTE[sub].snap={before, after:ed.innerHTML};
  rteCaretToEnd(ed);
  rteChanged(sub);
}
function rteSnapUndo(sub){
  const ed=rteEd(sub), s=RTE[sub]?.snap; if(!ed || !s || ed.innerHTML!==s.after) return false;
  rteObjClose(); ed.innerHTML=s.before; rteFlowMode(ed); rteCaretToEnd(ed); rteChanged(sub); return true;
}
function rteSnapRedo(sub){
  const ed=rteEd(sub), s=RTE[sub]?.snap; if(!ed || !s || ed.innerHTML!==s.before) return false;
  rteObjClose(); ed.innerHTML=s.after; rteFlowMode(ed); rteCaretToEnd(ed); rteChanged(sub); return true;
}
function rteSelectsAll(sub){
  const ed=rteEd(sub), s=getSelection(); if(!ed || !s.rangeCount) return false;
  const r=s.getRangeAt(0); if(!ed.contains(r.commonAncestorContainer)) return false;
  const txt=x=>x.replace(/[\s\u00a0]+/g,'');
  const all=txt(ed.textContent);
  return !all ? !ed.querySelector('img,iframe') : (!r.collapsed && txt(r.toString())===all);
}
window.rteTidy=function(sub){
  const ed=rteFocus(sub); if(!ed) return;
  rteObjClose();
  const {html, changes}=rteTidyDom(rteStartHtml(sub));
  if(!changes){ showToast('Nothing to clean up — the page is already tidy.'); return; }
  rteReplaceAll(sub, html);
  showToast('Cleaned up: leftover fonts, loose lines and empty lines. Press Undo if you don\'t like it.', 4500);
};

window.enterAboutSubEdit=function(sub){
  const ed=document.getElementById('asRteBody_'+sub);
  if(ed) ed.innerHTML=sanitizeRichHtml($.ABOUT_SUB_CONTENT[sub].body);
  document.getElementById('asTitleInput_'+sub).value=$.ABOUT_SUB_CONTENT[sub].title;
  const lblIn=document.getElementById('asLabelInput_'+sub); const curDef=allAboutDefs().find(d=>d.key===sub); if(lblIn&&curDef) lblIn.value=curDef.label;
  document.getElementById('asBodyView_'+sub).style.display='none';
  document.getElementById('asTitleView_'+sub).style.display='none';
  document.getElementById('asEditBtn_'+sub).style.display='none';
  document.getElementById('asEditForm_'+sub).style.display='block';
  rteSetup(sub);
};
window.cancelAboutSubEdit=function(sub, force){
  if(!force && rteDirty(sub) && !confirm('Discard your changes to this page?')) return;
  rteObjClose();
  if(RTE[sub]) RTE[sub].start=null;
  document.getElementById('asBodyView_'+sub).style.display='';
  document.getElementById('asTitleView_'+sub).style.display='';
  document.getElementById('asEditBtn_'+sub).style.display=$.isAdmin?'flex':'none';
  document.getElementById('asEditForm_'+sub).style.display='none';
};
window.saveAboutSub=async function(sub){
  // Was: ABOUT_SUB_DEFS.find(...) — that array only holds the 3 built-in
  // pages (mission/conditions/privacy). Saving a page created via
  // "+ New page" (stored in ABOUT_EXTRA_DEFS) looked up nothing here,
  // silently `return`ed, and the Save button did nothing — no Firestore
  // write, no toast, no error. Using allAboutDefs() covers both.
  const def=allAboutDefs().find(d=>d.key===sub); if(!def) return;
  const title=document.getElementById('asTitleInput_'+sub).value.trim()||def.defaultTitle;
  const label=(document.getElementById('asLabelInput_'+sub)?.value||'').trim()||def.label;
  rteObjClose();
  const edEl=document.getElementById('asRteBody_'+sub);
  let body=sanitizeRichHtml(edEl.innerHTML);
  if(edEl.classList.contains('rte-flow')){
    // evenly spaced page: empty lines typed by accident would switch it back to the old look
    const box=document.createElement('div'); box.innerHTML=body;
    box.querySelectorAll('p,div').forEach(n=>{ if(!n.textContent.replace(/\u00a0/g,' ').trim() && !n.querySelector('img,iframe,hr,table')) n.remove(); });
    body=box.innerHTML;
  }
  // Firestore documents max out at 1 MiB; embedded base64 images are the usual culprit.
  if(new Blob([title+body]).size>950000){ showToast('⚠ This page is too large to save (images count). Remove or shrink an image.'); return; }
  showSaving(true);
  try{
    await setDoc(doc(db,'siteContent',def.fsKey),{title,body,label},{merge:true});
    siteContentChanged();
    const labelChanged=label!==def.label;
    def.label=label; // built-in and custom defs are live objects, so this updates the tab + dropdown
    if(labelChanged && $.ABOUT_EXTRA_DEFS.some(d=>d.key===sub)) await saveAboutExtraPagesRegistry();
    $.ABOUT_SUB_CONTENT[sub]={title,body};
    document.getElementById('asTitleView_'+sub).textContent=title;
    document.getElementById('asBodyView_'+sub).innerHTML=richView(body);
    cancelAboutSubEdit(sub, true);
    renderAboutTabBar();
    renderHeaderNav();
    showToast('Saved');
  }catch(err){ console.error(err); showToast('⚠ Could not save ('+(err&&err.code?err.code:'error')+'). Are you signed in with a verified admin email?'); }
  finally{ showSaving(false); }
};
/* ── Delete a custom ("+ New page") About Us sub-page ──
   Only custom pages can be deleted this way — Mission / Conditions of
   use / Privacy Policy / Contact are core pages and aren't offered a
   delete button. Follows the same staff-vs-Main-Admin pattern used
   everywhere else in the app (see submitDeleteWithReview): Main Admin
   deletes immediately and for good; Staff can only request a deletion,
   which hides the tab from guests right away but leaves it recoverable
   until Main Admin approves (removes it for real) or rejects (restores
   it) from the Review queue. */
let pendingDeleteAboutKey=null;
window.openDeleteAboutPageModal=function(sub){
  const def=$.ABOUT_EXTRA_DEFS.find(d=>d.key===sub); if(!def) return;
  pendingDeleteAboutKey=sub;
  document.getElementById('deleteSignName').textContent=`"${def.label}"`;
  document.querySelector('#deleteModal .modal-title span:first-child').textContent='Delete page';
  document.getElementById('deleteModal').dataset.mode='aboutpage';
  setDeleteModalNote();
  document.getElementById('deleteModal').classList.add('show');
};
window.confirmDeleteAboutPage=async function(){
  const key=pendingDeleteAboutKey; if(!key) return;
  const idx=$.ABOUT_EXTRA_DEFS.findIndex(d=>d.key===key); if(idx===-1) return;
  const def=$.ABOUT_EXTRA_DEFS[idx];
  showSaving(true);
  try{
    if($.isMainAdmin){
      // Permanent: drop the content doc, the registry entry, and the
      // tab's slot in the shared order.
      await deleteDoc(doc(db,'siteContent',def.fsKey));
      siteContentChanged();
      $.ABOUT_EXTRA_DEFS.splice(idx,1);
      await saveAboutExtraPagesRegistry();
      $.ABOUT_TAB_ORDER=$.ABOUT_TAB_ORDER.filter(k=>k!==key);
      await saveAboutTabOrder();
      delete $.ABOUT_SUB_CONTENT[key];
      document.getElementById('aboutSubPanel_'+key)?.remove();
    } else {
      // Soft: file a pendingReview with the page's current content as
      // the "before" snapshot (so Reject can restore it verbatim), then
      // flag the registry entry so the tab shows a "pending removal"
      // badge and is skipped in the nav dropdown until resolved.
      const fullDocData={title:$.ABOUT_SUB_CONTENT[key]?.title||def.defaultTitle, body:$.ABOUT_SUB_CONTENT[key]?.body||def.defaultBody, label:def.label};
      const reviewId=await createPendingReview('siteContent', def.fsKey, def.label, 'delete', fullDocData, null);
      def._pendingDeleteReviewId=reviewId;
      await saveAboutExtraPagesRegistry();
    }
    if($.aboutCurrentSub===key){ $.aboutCurrentSub='mission'; }
    renderAboutTabBar();
    renderHeaderNav();
    if(document.body.dataset.aboutSubpage===key){ showAboutSub('mission'); }
  }catch(err){ console.error(err); showToast('⚠ Could not delete. Try again.'); showSaving(false); return; }
  showSaving(false);
  closeDeleteModal();
  pendingDeleteAboutKey=null;
  showToast($.isMainAdmin?`"${def.label}" deleted`:`"${def.label}" removed — sent to Main Admin for review`);
};
/* ── Admin editor ── */
let resEdItems=[];
function resEdCollect(){
  return resEdItems.map((_,i)=>({
    title:document.getElementById('resEdT_'+i)?.value||'',
    date:document.getElementById('resEdD_'+i)?.value||'',
    desc:document.getElementById('resEdS_'+i)?.value||'',
    video:document.getElementById('resEdV_'+i)?.value||'',
    register:document.getElementById('resEdR_'+i)?.value||''
  }));
}
function resEdRender(){
  const wrap=document.getElementById('resEdRows');
  wrap.innerHTML=resEdItems.map((it,i)=>`
    <div class="res-ed-row">
      <div class="res-ed-row-head"><span>Webinar ${i+1}</span>
        <span class="row-btns">
          <button class="row-btn" title="Move up" ${i===0?'disabled':''} onclick="moveResourcesEditorRow(${i},-1)"><i class="ti ti-arrow-up"></i></button>
          <button class="row-btn" title="Move down" ${i===resEdItems.length-1?'disabled':''} onclick="moveResourcesEditorRow(${i},1)"><i class="ti ti-arrow-down"></i></button>
          <button class="row-btn del" title="Remove" onclick="removeResourcesEditorRow(${i})"><i class="ti ti-trash"></i></button>
        </span>
      </div>
      <div class="res-ed-two">
        <div class="form-field"><label>Title</label><input type="text" id="resEdT_${i}" value="${esc(it.title)}" placeholder="e.g. Understanding Credit Scores"/></div>
        <div class="form-field"><label>Date</label><input type="text" id="resEdD_${i}" value="${esc(it.date)}" placeholder="e.g. January 22, 2027 · 7 PM ET"/></div>
      </div>
      <div class="form-field"><label>Description <span style="font-weight:400;color:var(--text3);">— first 3 lines show on the card; longer text gets a “Show more” toggle</span></label><textarea id="resEdS_${i}" rows="4">${esc(it.desc)}</textarea></div>
      <div class="res-ed-two">
        <div class="form-field"><label><i class="ti ti-brand-youtube" style="color:#FF0000;"></i> YouTube recording link</label><input type="text" id="resEdV_${i}" value="${esc(it.video?('https://youtu.be/'+it.video):'')}" placeholder="Paste after the webinar" oninput="resEdCheckVideo(${i})"/><div class="res-ed-hint" id="resEdVh_${i}"></div></div>
        <div class="form-field"><label><i class="ti ti-video"></i> Zoom registration link (optional)</label><input type="text" id="resEdR_${i}" value="${esc(it.register)}" placeholder="Shown only before the recording is up"/></div>
      </div>
    </div>`).join('') || '<p style="font-size:12px;color:var(--text3);margin-bottom:10px;">No webinars. Click “Add webinar”.</p>';
  resEdItems.forEach((_,i)=>resEdCheckVideo(i));
}
window.resEdCheckVideo=function(i){
  const v=(document.getElementById('resEdV_'+i)?.value||'').trim();
  const h=document.getElementById('resEdVh_'+i); if(!h) return;
  if(!v){ h.className='res-ed-hint'; h.textContent='Empty → shows as “Upcoming”.'; return; }
  const ok=YT_ID_RE.test(extractYtId(v));
  h.className='res-ed-hint '+(ok?'ok':'bad');
  h.textContent= ok ? '✓ Valid YouTube link' : 'Not a valid YouTube link';
};
window.openResourcesEditor=function(){
  if(!$.isAdmin) return;
  document.getElementById('resEdTitle').value=$.RES_CONTENT.title||'';
  document.getElementById('resEdBody').value=$.RES_CONTENT.body||'';
  document.getElementById('resEdSeries').value=$.RES_CONTENT.seriesTitle||'';
  resEdItems=($.RES_CONTENT.items||[]).map(it=>({...it}));
  resEdRender();
  document.getElementById('resEditorModal').classList.add('show');
};
window.closeResourcesEditor=function(){ document.getElementById('resEditorModal').classList.remove('show'); };
window.addResourcesEditorRow=function(){
  resEdItems=resEdCollect().map(cleanResItemLoose);
  resEdItems.push({title:`Webinar ${resEdItems.length+1}`,date:'',desc:'',video:'',register:''});
  resEdRender();
};
window.removeResourcesEditorRow=function(i){
  resEdItems=resEdCollect().map(cleanResItemLoose);
  resEdItems.splice(i,1); resEdRender();
};
window.moveResourcesEditorRow=function(i,dir){
  resEdItems=resEdCollect().map(cleanResItemLoose);
  const j=i+dir; if(j<0||j>=resEdItems.length) return;
  [resEdItems[i],resEdItems[j]]=[resEdItems[j],resEdItems[i]]; resEdRender();
};
// While editing, keep what was typed (even an invalid link) so nothing is lost on re-render.
function cleanResItemLoose(it){ return {...it, video:extractYtId(it.video)||String(it.video||'').trim()}; }
window.saveResourcesEditor=async function(){
  const raw=resEdCollect();
  const bad=raw.findIndex(it=>String(it.video||'').trim() && !YT_ID_RE.test(extractYtId(it.video)));
  if(bad!==-1){ showToast(`⚠ Webinar ${bad+1}: the YouTube link isn't valid.`); return; }
  const badReg=raw.findIndex(it=>String(it.register||'').trim() && !safeHttpUrl(it.register));
  if(badReg!==-1){ showToast(`⚠ Webinar ${badReg+1}: the Zoom link isn't a valid web address.`); return; }
  const data={
    title:document.getElementById('resEdTitle').value.trim()||RES_DEFAULT.title,
    body:document.getElementById('resEdBody').value.trim(),
    seriesTitle:document.getElementById('resEdSeries').value.trim()||RES_DEFAULT.seriesTitle,
    items:raw.map(cleanResItem)
  };
  showSaving(true);
  try{ await setDoc(doc(db,'siteContent','webinars'),data); siteContentChanged(); }
  catch(err){ console.error('saveResourcesEditor failed:',err); showToast('⚠ Could not save ('+(err&&err.code?err.code:'error')+').'); showSaving(false); return; }
  showSaving(false);
  $.RES_CONTENT=data;
  closeResourcesEditor();
  renderResourcesPage();
  showToast('Webinars updated');
};
/* ── News editor ── */
let newsEdItems=[];
async function fetchLinkPreview(url){
  const res=await fetch('https://api.microlink.io/?url='+encodeURIComponent(url));
  const j=await res.json();
  if(!j || j.status!=='success' || !j.data) throw new Error('no preview');
  const d=j.data;
  const date=typeof d.date==='string' ? d.date.slice(0,10) : '';
  return cleanNewsItem({
    url,
    title:d.title||'',
    desc:d.description||'',
    image:(d.image&&d.image.url)||'',
    source:(d.publisher||'').replace(/\s*[|\-–—].*$/,'').trim(),
    date
  });
}
function newsEdCollect(){
  return newsEdItems.map((old,i)=>({
    url:document.getElementById('newsEdU_'+i)?.value||'',
    title:document.getElementById('newsEdT_'+i)?.value||'',
    desc:document.getElementById('newsEdS_'+i)?.value||'',
    source:document.getElementById('newsEdSrc_'+i)?.value||'',
    date:document.getElementById('newsEdD_'+i)?.value||'',
    image:old.image||'',
    imgCustom:!!old.imgCustom,
    fit:document.getElementById('newsEdF_'+i)?.checked?'contain':''
  }));
}
function newsEdPreviewHtml(it){
  const thumb = it.image ? `<img src="${esc(it.image)}" alt="" referrerpolicy="no-referrer"${it.fit==='contain'?' class="contain"':''} onerror="this.remove();"/>` : '';
  return `<div class="thumb">${thumb||'<i class="ti ti-news"></i>'}</div>
    <div class="txt"><b>${esc(it.title||'(no title yet)')}</b>${esc(it.source||'')}${it.image?` · <a href="#" onclick="event.preventDefault();removeNewsImage(this)">remove picture</a>`:''}</div>`;
}
function newsEdRender(){
  const wrap=document.getElementById('newsEdRows');
  wrap.innerHTML=newsEdItems.map((it,i)=>`
    <div class="res-ed-row" data-i="${i}">
      <div class="res-ed-row-head"><span>News ${i+1}</span>
        <span class="row-btns">
          <button class="row-btn" title="Move up" ${i===0?'disabled':''} onclick="moveNewsEditorRow(${i},-1)"><i class="ti ti-arrow-up"></i></button>
          <button class="row-btn" title="Move down" ${i===newsEdItems.length-1?'disabled':''} onclick="moveNewsEditorRow(${i},1)"><i class="ti ti-arrow-down"></i></button>
          <button class="row-btn del" title="Remove" onclick="removeNewsEditorRow(${i})"><i class="ti ti-trash"></i></button>
        </span>
      </div>
      <div class="form-field"><label><i class="ti ti-link"></i> Link</label>
        <div class="news-ed-url">
          <input type="text" id="newsEdU_${i}" value="${esc(it.url)}" placeholder="Paste the news link here" onpaste="setTimeout(()=>newsEdFetch(${i},true),0)"/>
          <button class="btn" type="button" onclick="newsEdFetch(${i},false)"><i class="ti ti-refresh"></i> Get preview</button>
        </div>
        <div class="news-ed-status" id="newsEdSt_${i}"></div>
      </div>
      <div class="news-ed-preview" id="newsEdPv_${i}">${newsEdPreviewHtml(it)}</div>
      <div class="news-ed-img">
        <div class="news-ed-img-h">Don’t like this picture? Use your own <span>${it.imgCustom?'— your own picture is in use':''}</span></div>
        <div class="news-ed-url">
          <input type="text" id="newsEdImgU_${i}" placeholder="Paste a picture link (ends in .jpg, .png or .webp)"/>
          <button class="btn" type="button" onclick="newsEdUseImageUrl(${i})"><i class="ti ti-photo"></i> Use this picture</button>
        </div>
        <div class="news-ed-img-or">or</div>
        <label class="btn news-ed-upload"><i class="ti ti-upload"></i> Upload from computer<input type="file" accept="image/jpeg,image/png,image/webp" hidden onchange="newsEdUploadImage(${i},this)"/></label>
        <div class="news-ed-status" id="newsEdImgSt_${i}"></div>
      </div>
      <div class="form-field"><label>Title</label><input type="text" id="newsEdT_${i}" value="${esc(it.title)}" oninput="newsEdRefreshPreview(${i})"/></div>
      <div class="form-field"><label>Summary</label><textarea id="newsEdS_${i}" rows="3">${esc(it.desc)}</textarea></div>
      <div class="res-ed-two">
        <div class="form-field"><label>Source (shown above the title)</label><input type="text" id="newsEdSrc_${i}" value="${esc(it.source)}" placeholder="e.g. Gallaudet University" oninput="newsEdRefreshPreview(${i})"/></div>
        <div class="form-field"><label>Date</label><input type="date" id="newsEdD_${i}" value="${esc(it.date)}"/></div>
      </div>
      ${it.image?`<label style="display:flex;align-items:center;gap:7px;font-size:12px;color:var(--text2);margin:-4px 0 12px;cursor:pointer;"><input type="checkbox" id="newsEdF_${i}" ${it.fit==='contain'?'checked':''} onchange="newsEdRefreshPreview(${i})"/> Show the whole picture (use this when the picture is a logo, so it isn’t cut off)</label>`:''}
    </div>`).join('') || '<p style="font-size:12px;color:var(--text3);margin-bottom:10px;">No news yet. Click “Add news link”.</p>';
}
window.newsEdRefreshPreview=function(i){
  const cur=newsEdCollect()[i]; if(!cur) return;
  const pv=document.getElementById('newsEdPv_'+i); if(pv) pv.innerHTML=newsEdPreviewHtml(cur);
};
window.removeNewsImage=function(a){
  const row=a.closest('.res-ed-row'); if(!row) return;
  const i=Number(row.dataset.i); newsEdItems=newsEdCollect(); newsEdItems[i].image=''; newsEdItems[i].imgCustom=false; newsEdRender();
};
function newsImgStatus(i,cls,msg){ const st=document.getElementById('newsEdImgSt_'+i); if(st){ st.className='news-ed-status'+(cls?' '+cls:''); st.textContent=msg; } }
function newsEdSetImage(i,image,msg){
  newsEdItems=newsEdCollect();
  newsEdItems[i].image=image; newsEdItems[i].imgCustom=true; newsEdItems[i].fit='';
  newsEdRender();
  newsImgStatus(i,'ok',msg);
}
// Resolves true only if the browser can actually show the picture (some sites block it).
function testNewsImageUrl(url){
  return new Promise(res=>{
    const im=new Image(); im.referrerPolicy='no-referrer';
    const t=setTimeout(()=>{ im.src=''; res(false); },10000);
    im.onload=()=>{ clearTimeout(t); res(im.naturalWidth>0); };
    im.onerror=()=>{ clearTimeout(t); res(false); };
    im.src=url;
  });
}
window.newsEdUseImageUrl=async function(i){
  const inp=document.getElementById('newsEdImgU_'+i);
  const raw=(inp?.value||'').trim();
  const url=cleanNewsImage(/^https?:\/\//i.test(raw)?raw.replace(/^http:/i,'https:'):raw);
  if(!url || url.startsWith('data:')){ newsImgStatus(i,'bad','Paste a full picture link that starts with https://'); return; }
  let path=''; try{ path=new URL(url).pathname; }catch(e){}
  const looksLikeImage=/\.(jpe?g|png|webp|gif|avif)$/i.test(path);
  newsImgStatus(i,'','Checking the picture…');
  if(!await testNewsImageUrl(url)){
    newsImgStatus(i,'bad', looksLikeImage
      ? 'This picture can’t be shown here (the website blocks it). Download it and use “Upload from computer” instead.'
      : 'That link isn’t a picture. Right-click the picture → “Copy image address” — the link usually ends in .jpg, .png or .webp.');
    return;
  }
  newsEdSetImage(i,url,'✓ Your picture is in use — press Save to keep it.');
};
// Shrinks the picture in the browser: a 5 MB phone photo becomes ~50–80 KB.
// Max 800×600 is still sharp on the news card (it shows at most ~400 px wide).
async function newsImageFileToDataUrl(file){
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Please choose a JPG, PNG or WebP picture.');
  if(file.size>15*1024*1024) throw new Error('That picture is too large (max 15 MB).');
  const objUrl=URL.createObjectURL(file);
  try{
    const img=await new Promise((res,rej)=>{ const im=new Image(); im.onload=()=>res(im); im.onerror=()=>rej(new Error('Could not read that picture.')); im.src=objUrl; });
    let scale=Math.min(1, 800/img.naturalWidth, 600/img.naturalHeight);
    for(let tries=0; tries<4; tries++, scale*=0.75){
      const w=Math.max(1,Math.round(img.naturalWidth*scale)), h=Math.max(1,Math.round(img.naturalHeight*scale));
      const c=document.createElement('canvas'); c.width=w; c.height=h;
      const ctx=c.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,w,h); ctx.drawImage(img,0,0,w,h);
      for(let q=0.82; q>=0.5; q-=0.08){
        const out=c.toDataURL('image/jpeg',q);
        if(out.length<=NEWS_IMG_MAX_CHARS) return out;
      }
    }
    throw new Error('Could not make that picture small enough — try a different one.');
  } finally { URL.revokeObjectURL(objUrl); }
}
window.newsEdUploadImage=async function(i,input){
  const file=input?.files?.[0]; if(!file) return;
  newsImgStatus(i,'','Preparing the picture…');
  try{
    const dataUrl=await newsImageFileToDataUrl(file);
    newsEdSetImage(i,dataUrl,`✓ Uploaded (${Math.round(dataUrl.length*0.75/1024)} KB) — press Save to keep it.`);
  }catch(err){ newsImgStatus(i,'bad',err.message||'Could not use that picture.'); }
  finally{ if(input) input.value=''; }
};
// onPaste=true: only auto-fill fields that are still empty (never overwrite
// something the admin typed). The button always refreshes everything.
window.newsEdFetch=async function(i,onPaste){
  const urlEl=document.getElementById('newsEdU_'+i), st=document.getElementById('newsEdSt_'+i);
  const url=safeHttpUrl(urlEl?.value);
  if(!url){ if(!onPaste){ st.className='news-ed-status bad'; st.textContent='Paste a full link first (https://…).'; } return; }
  urlEl.value=url;
  st.className='news-ed-status'; st.textContent='Getting preview…';
  try{
    const pv=await fetchLinkPreview(url);
    const cur=newsEdCollect()[i];
    const pick=(k)=> (onPaste && cur[k]) ? cur[k] : (pv[k]||cur[k]);
    newsEdItems=newsEdCollect();
    // A picture the admin chose themselves (link or upload) is never replaced by the preview's.
    const keepImg=cur.imgCustom || (onPaste&&cur.image);
    const image=keepImg?cur.image:(pv.image||cur.image);
    newsEdItems[i]={url, title:pick('title'), desc:pick('desc'), source:pick('source'), date:pick('date'), image,
      imgCustom:!!(keepImg&&cur.imgCustom), fit:(!cur.imgCustom&&/logo/i.test(image))?'contain':cur.fit};
    newsEdRender();
    const st2=document.getElementById('newsEdSt_'+i);
    st2.className='news-ed-status ok'; st2.textContent='✓ Preview filled in — check it and edit anything you like.';
  }catch(err){
    console.warn('link preview failed:',err);
    const cur=newsEdCollect()[i];
    if(!cur.source){ try{ document.getElementById('newsEdSrc_'+i).value=new URL(url).hostname.replace(/^www\./,''); }catch(e){} }
    st.className='news-ed-status bad'; st.textContent='Couldn’t get a preview for this link — please type the title and summary yourself.';
  }
};
window.openNewsEditor=function(){
  if(!$.isAdmin) return;
  document.getElementById('newsEdTitle').value=$.NEWS_CONTENT.title||'';
  document.getElementById('newsEdBody').value=$.NEWS_CONTENT.body||'';
  newsEdItems=($.NEWS_CONTENT.items||[]).map(it=>({...it}));
  newsEdRender();
  document.getElementById('newsEditorModal').classList.add('show');
};
window.closeNewsEditor=function(){ document.getElementById('newsEditorModal').classList.remove('show'); };
window.addNewsEditorRow=function(){
  newsEdItems=newsEdCollect();
  newsEdItems.unshift({url:'',title:'',desc:'',source:'',date:new Date().toISOString().slice(0,10),image:''}); // newest on top
  newsEdRender();
  document.getElementById('newsEdU_0')?.focus();
};
window.removeNewsEditorRow=function(i){ newsEdItems=newsEdCollect(); newsEdItems.splice(i,1); newsEdRender(); };
window.moveNewsEditorRow=function(i,dir){
  newsEdItems=newsEdCollect(); const j=i+dir; if(j<0||j>=newsEdItems.length) return;
  [newsEdItems[i],newsEdItems[j]]=[newsEdItems[j],newsEdItems[i]]; newsEdRender();
};
window.saveNewsEditor=async function(){
  const raw=newsEdCollect();
  const bad=raw.findIndex(it=>String(it.url||'').trim() && !safeHttpUrl(it.url));
  if(bad!==-1){ showToast(`⚠ News ${bad+1}: the link isn't a valid web address.`); return; }
  const data={
    title:document.getElementById('newsEdTitle').value.trim()||NEWS_DEFAULT.title,
    body:document.getElementById('newsEdBody').value.trim(),
    items:raw.map(cleanNewsItem).filter(x=>x.url)   // rows left without a link are dropped
  };
  // Uploaded pictures live inside this one Firestore document (1 MB limit), and the
  // whole siteContent collection is also bundled into publicSnapshot/site (≈900 KB).
  const bytes=new TextEncoder().encode(JSON.stringify(data)).length;
  if(bytes>600000){ showToast(`⚠ The News page is too large (${Math.round(bytes/1024)} KB). Use a picture link instead of an upload for some items, or remove old ones.`); return; }
  showSaving(true);
  try{ await setDoc(doc(db,'siteContent','news'),data); siteContentChanged(); }
  catch(err){ console.error('saveNewsEditor failed:',err); showToast('⚠ Could not save ('+(err&&err.code?err.code:'error')+').'); showSaving(false); return; }
  showSaving(false);
  $.NEWS_CONTENT=data;
  closeNewsEditor();
  renderNewsPage();
  showToast(bytes>350000 ? `News updated — note: the News page is getting large (${Math.round(bytes/1024)} KB) because of uploaded pictures.` : 'News updated');
};
/* ══ ADMIN FEEDBACK MODERATION (on the sign detail panel) ══ */
// Finds a feedback item by id from whichever cache currently has it
// (feedbackBySign is only populated for signs the user has viewed in
// the dictionary; the admin panel works off the global FEEDBACKS list).
function findFeedbackItem(signId, feedbackId){
  const fromSign = ($.feedbackBySign[signId]||[]).find(f=>f.id===feedbackId);
  if(fromSign) return fromSign;
  return $.FEEDBACKS.find(f=>f.id===feedbackId);
}
window.toggleFeedbackPublic=async function(signId,feedbackId,makePublic){
  showSaving(true);
  try{ await setDoc(doc(db,'feedbackComments',feedbackId),{isPublic:makePublic},{merge:true}); }
  catch(err){ console.error(err); showToast('⚠ Could not update.'); showSaving(false); return; }
  showSaving(false);
  const item=findFeedbackItem(signId,feedbackId);
  if(item) item.isPublic=makePublic;
  const w=$.WORDS.find(x=>x.id===signId); if(w) renderDetail(w);
  showToast(makePublic?'Comment made public':'Comment hidden');
};
window.openTeamReplyPrompt=async function(signId,feedbackId){
  const item=findFeedbackItem(signId,feedbackId);
  if(!item){ showToast('⚠ Could not find that feedback — try refreshing.'); return; }
  const val=prompt('Response from the team:', item.teamReply||'');
  if(val===null) return;
  showSaving(true);
  try{ await setDoc(doc(db,'feedbackComments',feedbackId),{teamReply:val.trim()},{merge:true}); }
  catch(err){ console.error(err); showToast('⚠ Could not save reply.'); showSaving(false); return; }
  showSaving(false);
  item.teamReply=val.trim();
  const w=$.WORDS.find(x=>x.id===signId); if(w) renderDetail(w);
  showToast('Reply saved');
};
const ADMIN_TABLE_PAGE_SIZE=50;
window.onAdminSearchInput=function(){ $.adminTablePage=1; renderAdminTable(); };
window.goToAdminTablePage=function(page){
  $.adminTablePage=page;
  renderAdminTable();
  window.scrollTo({top:0,behavior:'smooth'});
};
function renderAdminTable(){
  document.getElementById('adminSub').textContent=`${$.WORDS.length} signs · ${$.CATEGORIES.length} categories · ${$.SPECIAL_TAGS.length} tags`;

  const q=(document.getElementById('adminSearchInput')?.value||'').trim().toLowerCase();
  const filtered=q
    ? $.WORDS.filter(w=>w.en.toLowerCase().includes(q)||(w.es||'').toLowerCase().includes(q)||wordAliases(w).some(a=>a.toLowerCase().includes(q)))
    : $.WORDS;
  const sorted=[...filtered].sort((a,b)=>a.en.localeCompare(b.en,undefined,{sensitivity:'base'}));

  const totalPages=Math.max(1,Math.ceil(sorted.length/ADMIN_TABLE_PAGE_SIZE));
  $.adminTablePage=Math.min(Math.max(1,$.adminTablePage),totalPages);
  const start=($.adminTablePage-1)*ADMIN_TABLE_PAGE_SIZE;
  const pageItems=sorted.slice(start,start+ADMIN_TABLE_PAGE_SIZE);

  document.getElementById('adminTbody').innerHTML=pageItems.map(w=>{
    const cats=Array.isArray(w.cat)?w.cat:(w.cat?[w.cat]:[]);
    const cc=cats[0]?colorFor(cats[0]):CAT_C._default;
    const hands=Array.isArray(w.hand)?w.hand:(w.hand?[w.hand]:[]);
    const dots=['how','concept','example'].map(t=>`<span class="vdot ${vidArr(w,t).length?'on':'off'}" title="${VID_META[t].label}"></span>`).join('');
    const reviewBadge=w._pendingReviewId?`<span class="fb-badge" style="background:var(--vexample-light);color:var(--vexample);margin-left:4px;" title="Edited by staff, awaiting Main Admin review">Pending review</span>`:'';
    const draftBadge=isDraftEntry(w)?`<span class="fb-badge" style="background:var(--vhow-light);color:var(--vhow);margin-left:4px;" title="No How-to-Sign video yet — hidden from the public dictionary until one is added">Draft</span>`:'';
    return `<tr>
      <td style="font-weight:500">${esc(w.en||'(untitled)')}${reviewBadge}${draftBadge}</td>
      <td style="color:var(--text2);font-style:italic">${esc(w.es||'—')}</td>
      <td>${cats.map(c=>{const x=colorFor(c);return `<span class="pill" style="background:${x[0]};color:${x[1]};margin-right:2px;">${esc(c)}</span>`;}).join('')}</td>
      <td>${hands.map(h=>`<span class="pill" style="background:var(--accent-light);color:var(--accent);margin-right:2px;">${esc(h)}</span>`).join('')}</td>
      <td style="color:var(--text2)">${esc(w.diff||'')}</td>
      <td><div style="display:flex;gap:4px;">${dots}</div></td>
      <td><div class="row-actions">
        <button class="row-btn" onclick="openEditModal(${jsStr(w.id)})"><i class="ti ti-pencil"></i> Edit</button>
        <button class="row-btn del" onclick="openDeleteModal(${jsStr(w.id)})"><i class="ti ti-trash"></i> Delete</button>
      </div></td>
    </tr>`;
  }).join('') || `<tr><td colspan="7" style="text-align:center;color:var(--text3);padding:24px;">No signs match "${esc(q)}"</td></tr>`;

  renderAdminTablePagination(totalPages);
}
function renderAdminTablePagination(totalPages){
  const pagEl=document.getElementById('adminTablePagination');
  if(!pagEl) return;
  if(totalPages<=1){ pagEl.innerHTML=''; return; }
  const pages=[];
  for(let p=1;p<=totalPages;p++){
    if(p===1||p===totalPages||Math.abs(p-$.adminTablePage)<=1) pages.push(p);
    else if(pages[pages.length-1]!=='…') pages.push('…');
  }
  const btn=(label,page,opts={})=>`<button class="wlp-btn${opts.active?' active':''}" ${opts.disabled?'disabled':''} ${page?`onclick="goToAdminTablePage(${page})"`:''}>${label}</button>`;
  pagEl.innerHTML=
    btn('<i class="ti ti-chevron-left"></i>',$.adminTablePage-1,{disabled:$.adminTablePage===1})+
    pages.map(p=>p==='…'?`<span class="wlp-ellipsis">…</span>`:btn(String(p),p,{active:p===$.adminTablePage})).join('')+
    btn('<i class="ti ti-chevron-right"></i>',$.adminTablePage+1,{disabled:$.adminTablePage===totalPages});
}
/* ══ AUTO-SUGGEST TOPIC — older keyword tables (exact-match fallback for non-BUS250 words; BUS250 terms use BUSterm.xlsx below) ══ */
// Generated from Financial_Literacy_Glossary_Chapter_Allocation_Expanded.xlsx
// ("Allocated Terms" sheet: Term -> Chapter Title, 463 terms across 15 chapters).
// Topic name = chapter title; any topic not already in your Topics collection
// gets auto-created the first time it's matched (see suggestTopicFromInputs below).
const TOPIC_KEYWORDS = {
  'Understanding the Financial Planning Process': ["average", "base period", "benefit", "client", "deflation", "depression", "domestic", "ethics", "expansion", "finance", "goal", "gross domestic product gdp", "horizontal expansion", "human capital", "inflation", "money", "peak economy", "person", "personal", "planned economy", "price", "price index", "product", "profession", "recession", "standard", "tangible", "wealth"],
  'Using Financial Statements and Budgets': ["acceleration", "accounting", "accounts receivable", "accrual", "allowance", "annuity", "asset", "balance sheet", "balanced budget", "basis", "bill", "bookkeeper", "break even analysis", "budget deficit", "cash", "cash flow", "control", "cooperation", "cost", "debt", "deficit", "equity", "equity balance sheet", "estimate", "expense", "expiration", "fair market", "fee", "financial statements", "fixed assets", "fixed expenses", "flat expenses", "for profit corporation", "funding", "home equity", "household", "income", "income tax", "integration", "investment", "liabilities", "liquid asset", "liquidity", "luxury", "market", "master budget", "matching", "net income", "net worth", "passive income", "payback", "paycheck", "property", "public corporation", "ratio", "rationalize", "receipt", "reliability", "remuneration", "report", "service", "solvency", "spending", "statement", "surplus", "unearned income revenue", "unlimited liability", "variable", "variable expense", "variance", "voucher"],
  'Preparing your taxes': ["abatement", "adjust", "alimony", "auditing", "bonus", "child tax credit", "contribution", "deadline", "declaration", "declare", "deduction", "dependent", "effective tax rate", "estimated tax", "evasion", "excise tax", "exclusion", "exemption", "gross pay", "home office", "insurance", "itemized deduction", "justification", "law", "loophole", "marginal", "payroll", "payroll tax", "recapture", "refund", "social security", "structure", "tax return", "tax shelter", "void", "wage", "withholding", "write off"],
  'Managing Your Cash and Savings': ["account", "accountability", "autopay", "bank", "bond", "bounce", "cashier", "certificate of deposit", "check", "checking account", "compound interest", "debit", "debit card", "demand", "deposit", "digital", "digital wallet", "elect", "endorsement", "float", "management", "mobile banking", "negotiable", "outstanding check", "overdraft", "overdraft fee", "payment", "petty cash", "public interest", "reconciliation", "reserve", "routing number", "savings", "share", "simple interest", "system", "transaction", "treasury", "us dollar", "wire transfer", "withdrawal"],
  'Making Automobile and Housing Decisions': ["accumulated depreciation", "adjustable rate", "agreement", "amenities", "amortization", "anchoring", "appraisal", "auction", "automation", "balloon loan", "bargain", "broker", "buy", "cap", "capacity", "capitalized value", "carryover", "clause", "condominium", "consideration", "construction", "contingency", "contract", "conventional", "cooperative organization", "dealer", "deed", "depreciation", "down payment", "due care", "easement", "escrow", "escrow account", "eviction", "factor", "foreclosure", "franchise", "homeowner", "homework", "inspection", "intellectual property", "junior mortgage", "landlord", "lease", "loan", "maintenance", "margin", "mortgage", "neighborhood", "offer", "owner", "paid in capital", "parent company", "period", "purchase", "real estate", "realtor", "registration", "rent", "repurchase", "residual value", "sale", "scarcity", "shop", "startup capital", "sublease", "tenant", "title insurance", "title loan", "upfront payment", "useful life", "utilities", "vacancy", "warranty"],
  'Using Credit': ["advance", "bankruptcy", "charge", "credit card", "credit score", "data breach", "default", "delinquent", "due date", "embezzlement", "entity", "forgery", "fraud", "fraud alert", "grace period", "identity theft", "limit", "money laundering", "phishing", "retail"],
  'Using Consumer Loans': ["application", "bad debt", "collateral", "company", "consumer", "debt security", "disclosure", "discount", "grant", "guaranty", "install", "installment", "junk debt", "lender", "national debt", "penalty", "pledge", "predatory lending", "principal debt", "refinancing", "release", "rollover", "scholarship", "tuition", "unsecured debt"],
  'Insuring Your Life': ["actuary", "analysis", "beneficiary", "event", "forfeiture", "monetary policy", "policy", "premium", "term", "term policy", "underwriting"],
  'Protecting Your Health': ["advantage", "affordable", "association", "community", "coordination", "copay", "deductible", "disability", "flexible spending account", "hazard insurance", "healthcare", "internal", "medicaid", "medicare", "opportunity cost", "organization", "pool", "reimbursement", "savings account", "supplement", "testing", "unit", "workers compensation"],
  'Insuring Your Property': ["accident", "agency", "agent", "claim", "coverage", "damage", "disaster", "disclaimer", "exposure", "loss", "moral hazard", "negligence", "net loss", "prevention", "probability", "responsibility", "risk management", "settle", "settlement", "umbrella policy"],
  'Investment Planning': ["allocation", "arbitration", "bear", "bid", "bitcoin", "blockchain", "brokerage", "bull market", "capital", "commission", "commoditiy", "cryptocurrency", "derivative", "diversification", "fair trade", "illiquid", "intermediary", "invest", "market crash", "mission", "national", "nominal return", "passive investing", "portfolio", "portfolio beta", "primary market", "prospectus", "regulation", "return on investment", "speculation", "spread", "trade", "trademark", "window dressing"],
  'Investing in Stocks and Bonds': ["bond premium", "book value", "business", "capital gains", "capitalization", "common stock", "conversion", "convertible", "corporate", "coupon", "dividends", "earnings", "face value", "growth", "holding period", "issue of stocks", "junk bond", "maturity", "maturity value", "par value", "preferred stock", "profit", "proxy", "purchasing power", "rating", "redeem", "register", "retained earnings", "revenue", "securities", "shareholder", "sinking fund", "stock split", "stockholder", "valuation", "value", "volatility", "yield"],
  'Investing in Mutual Funds, ETFs, and Real Estate': ["emergency fund", "exchange traded fund", "fund", "mutual fund", "reinvestment", "seed funding"],
  'Planning for Retirement': ["deferred", "defined benefit plan", "defined contribution plan", "distribution", "employee", "lump sum", "media", "pension", "qualified", "reduction", "retirement", "roth ira", "salary", "sponsor", "suspension", "vesting"],
  'Preserving Your Estate': ["amend", "amendment", "amount", "charity", "endowment", "fiduciary", "goodwill", "guardian", "inherit", "inheritance", "irrevocable", "joint", "power of attorney", "remainder", "revocation", "trust organization", "trustee", "will"],
};
/* ══ AUTO-SUGGEST CATEGORY (keyword match on English name + YouTube oEmbed title) ══ */
// Covers all 800 glossary terms:
//  - The 463 terms already allocated to a BUS 250 chapter (see TOPIC_KEYWORDS
//    above) get that same chapter title as their Category — reusing the
//    Excel's own classification rather than guessing a separate breakdown.
//  - The 337 "Unallocated" terms get one of the 9 general business domains
//    below. "General Business" is the catch-all for terms that are business
//    vocabulary but too generic for a specific domain.
const BUSINESS_DOMAIN_KEYWORDS = {
  'Business Law & Legal': ["abandon", "acceptance", "acknowledgment", "addendum", "allegation", "argument", "assign", "assignment", "binding", "breach", "bribe", "burden", "civil law", "collusion", "complaint", "copyright", "court", "discovery", "discrimination", "dispute", "dissolution", "due diligence", "execute", "exploitation", "express contract", "extension", "good faith", "illegal", "judgment", "know how", "litigation", "mediation", "notarize", "notice", "patent", "plaintiff", "private law", "proprietary", "public law", "renewal", "rescind", "restitution", "restriction", "retroactive", "seal", "third party", "to exercise rights", "unilateral contract", "valid", "waiver", "welfare", "whistle blower"],
  'Marketing & Sales': ["advertising", "brand", "campaign", "customer", "customize", "demographics", "launch", "marketing", "markup", "merchant", "pitch", "promotion", "rebate", "reputation", "sample", "selling", "survey", "target", "targeting", "trend"],
  'Human Resources & Labor': ["accommodation", "attrition", "bargaining", "dismissal", "employer", "empowerment", "evaluator", "furlough", "human relations", "interview", "job", "labor", "labor union", "lay off", "merit", "motivation", "occupation", "overtime", "performance", "personnel", "recruitment", "redundancy", "résumé", "screening", "selection", "severance pay", "skill", "staff", "strike", "supervisor", "team", "temporary", "training", "turnover", "workforce"],
  'Economics & Trade': ["agriculture", "authoritarian", "barrier", "barter", "capitalism", "competition", "customs duty", "cycle", "deindustrialization", "deregulation", "devaluation", "dominant", "duty", "economics", "economy", "embargo", "exchange rate", "export", "fiscal", "fragmentation", "globalization", "import", "macroeconomics", "monopoly", "nationalization", "offshore", "oligopoly", "population", "price discrimination", "prosperity", "protectionism", "recovery", "regression", "repatriation", "socialism", "stabilization", "stimulus", "subsidy", "substitution", "supply", "tariff", "unemployment"],
  'Accounting & Corporate Finance': ["absorb", "appropriated expenditure", "appropriation", "comparability", "consistency", "cost of goods sold", "delisting", "depletion", "dilution", "disbursement", "discrepancy", "forward", "historical cost", "insider", "instrument", "invoice", "liquidate", "liquidation", "materiality", "net sales", "obsolescence", "outstanding", "period cost", "perpetual", "perpetuity", "recognition", "relevance", "revaluation", "royalty", "subordination", "sunk cost", "swap"],
  'Operations & Supply Chain': ["archive", "assembly", "bar code", "buffer", "byproduct", "consignment", "contractor", "delivery", "demolition", "development", "deviation", "discontinuance", "distributor", "efficiency", "efficient", "facility", "factory", "goods", "infrastructure", "input", "integrate", "inventory", "laborintensive", "machinery", "manufacture", "materials", "merchandise", "middleman", "output", "outsourcing", "plant", "procurement", "produce", "production", "productivity", "quality", "raw material", "resource", "seasonality", "shrinkage", "slack", "sourcing", "storage", "store", "subcontractor", "supplier", "supply chain", "tender", "vendor", "warehouse", "wares"],
  'Corporate Structure & Governance': ["acquisition", "affiliated", "authority", "board of directors", "bureaucracy", "buyout", "bylaws", "censure", "centralization", "conflict", "consolidation", "decentralization", "delegate", "department", "director", "division", "enterprise", "entrepreneur", "executive", "firm", "guideline", "hierarchy", "holding company", "lobbyism", "merger", "partnership", "reorganization", "resolution", "restructuring", "shell company", "sole proprietorship", "stakeholder", "startup", "subsidiary", "synergy", "takeover", "venture", "voting right"],
  'Technology & Information Systems': ["analog", "artificial intelligence", "authentication", "backup", "block", "digitalization", "domain", "malware", "multi factor authentication", "networking", "technology", "upgrade"],
  'General Business': ["access", "aggressive", "award", "basic", "benchmark", "boundary", "commitment", "culture", "decision", "description", "diplomacy", "document", "duplicate", "field", "formal", "former", "frequency", "function", "homogeneous", "honor", "hybrid", "hypothesis", "improvement", "influence", "initial", "initiative", "innovation", "integrity", "interpolation", "key terms", "latent", "local", "lottery", "mean", "mode", "model", "negotiation", "norm", "paperwork", "priority", "proactive", "project", "range", "research", "resident", "sabotage", "standalone", "statistics", "strategy", "survive", "through", "unofficial", "variety", "volume", "voluntary"],
};
// Regroup the 15 (chapter-level) Topics into 6 broader personal-finance
// domains for Category, so Category is a coarser, different-purpose
// classification instead of just repeating the Topic value on every sign.
const CHAPTER_TO_CATEGORY = {
  'Understanding the Financial Planning Process': 'Budgeting & Financial Planning',
  'Using Financial Statements and Budgets':       'Budgeting & Financial Planning',
  'Preparing your taxes':                         'Taxes',
  'Managing Your Cash and Savings':                'Banking & Cash Management',
  'Making Automobile and Housing Decisions':       'Real Estate & Auto',
  'Using Credit':                                  'Credit & Debt',
  'Using Consumer Loans':                          'Credit & Debt',
  'Insuring Your Life':                            'Insurance',
  'Protecting Your Health':                        'Insurance',
  'Insuring Your Property':                        'Insurance',
  'Investment Planning':                           'Investing & Securities',
  'Investing in Stocks and Bonds':                 'Investing & Securities',
  'Investing in Mutual Funds, ETFs, and Real Estate': 'Investing & Securities',
  'Planning for Retirement':                       'Retirement & Estate Planning',
  'Preserving Your Estate':                        'Retirement & Estate Planning',
};
const PERSONAL_FINANCE_DOMAIN_KEYWORDS = {};
for(const [chapter,keywords] of Object.entries(TOPIC_KEYWORDS)){
  const cat=CHAPTER_TO_CATEGORY[chapter];
  (PERSONAL_FINANCE_DOMAIN_KEYWORDS[cat] ??= []).push(...keywords);
}
// Merge: 6 personal-finance domains (463 terms) + 9 business domains (337 terms) = all 800 terms.
const CATEGORY_KEYWORDS = {...PERSONAL_FINANCE_DOMAIN_KEYWORDS, ...BUSINESS_DOMAIN_KEYWORDS};
// Also add the 9 business domains to Topic itself (adds 9 new homepage
// browse cards, on top of the 15 finance chapters — 24 total). Done after
// PERSONAL_FINANCE_DOMAIN_KEYWORDS above, so that regrouping still only
// sees the original 15 finance chapters.
Object.assign(TOPIC_KEYWORDS, BUSINESS_DOMAIN_KEYWORDS);
function guessFromKeywordTable(text, table){
  const t=(text||'').toLowerCase();
  return Object.keys(table).filter(k=>table[k].some(kw=>t.includes(kw)));
}
/* ══ AUTO-SUGGEST SPANISH TRANSLATION (business/financial glossary lookup) ══ */
// ⚠️ DRAFT — AI-assisted, covers all 800 terms from the financial literacy
// glossary (TOPIC_KEYWORDS + BUSINESS_DOMAIN_KEYWORDS combined). NOT yet
// reviewed by a bilingual finance/education professional. These are a
// starting suggestion the admin can accept-as-is or correct, never an
// authoritative source of truth for what gets taught to students. Known
// limitations to weigh before trusting an entry as-is:
//   1. Spanish financial terminology varies by region (Latin America vs.
//      Spain, and even within Latin America) — most entries picked one
//      common/neutral form where multiple legitimate options exist.
//   2. Entries marked `// ⚑ review` (62 of them) are the ones most likely
//      to need a second look — genuinely ambiguous words, terms with
//      multiple valid translations depending on context, or ones where a
//      wrong guess would actually teach something incorrect. Start review
//      there rather than reading top to bottom.
//   3. At this scale (800 terms, many single common words with no
//      surrounding sentence for context) even the unflagged entries should
//      be treated as "probably fine" rather than "verified" — this is a
//      first pass to save typing, not a substitute for a bilingual
//      reviewer signing off before it reaches students.
// Keys are lowercase, matched against the exact text typed into the
// English field (fEn) — same normalization style as guessFromKeywordTable.
const BUSINESS_ES_GLOSSARY = {
  'abandon':'abandonar',
  'abatement':'reducción', // ⚑ review
  'absorb':'absorber',
  'acceleration':'aceleración',
  'acceptance':'aceptación',
  'access':'acceso',
  'accident':'accidente',
  'accommodation':'adaptación',
  'account':'cuenta',
  'accountability':'responsabilidad',
  'accounting':'contabilidad',
  'accounts receivable':'cuentas por cobrar',
  'accrual':'devengo', // ⚑ review
  'accumulated depreciation':'depreciación acumulada',
  'acknowledgment':'reconocimiento',
  'acquisition':'adquisición',
  'actuary':'actuario',
  'addendum':'anexo',
  'adjust':'ajustar',
  'adjustable rate':'tasa ajustable',
  'advance':'anticipo',
  'advantage':'ventaja',
  'advertising':'publicidad',
  'affiliated':'afiliado',
  'affordable':'asequible',
  'agency':'agencia',
  'agent':'agente',
  'aggressive':'agresivo',
  'agreement':'acuerdo',
  'agriculture':'agricultura',
  'alimony':'pensión alimenticia',
  'allegation':'alegación',
  'allocation':'asignación',
  'allowance':'provisión', // ⚑ review
  'amend':'enmendar',
  'amendment':'enmienda',
  'amenities':'comodidades',
  'amortization':'amortización',
  'amount':'monto',
  'analog':'analógico',
  'analysis':'análisis',
  'anchoring':'anclaje',
  'annuity':'anualidad',
  'application':'solicitud',
  'appraisal':'tasación',
  'appropriated expenditure':'gasto asignado',
  'appropriation':'asignación presupuestaria',
  'arbitration':'arbitraje',
  'archive':'archivo',
  'argument':'argumento',
  'artificial intelligence':'inteligencia artificial',
  'assembly':'ensamblaje',
  'asset':'activo',
  'assign':'asignar',
  'assignment':'cesión', // ⚑ review
  'association':'asociación',
  'attrition':'desgaste', // ⚑ review
  'auction':'subasta',
  'auditing':'auditoría',
  'authentication':'autenticación',
  'authoritarian':'autoritario',
  'authority':'autoridad',
  'automation':'automatización',
  'autopay':'pago automático',
  'average':'promedio',
  'award':'adjudicación', // ⚑ review
  'backup':'respaldo',
  'bad debt':'deuda incobrable',
  'balance sheet':'balance general',
  'balanced budget':'presupuesto equilibrado',
  'balloon loan':'préstamo globo',
  'bank':'banco',
  'bankruptcy':'bancarrota',
  'bar code':'código de barras',
  'bargain':'ganga', // ⚑ review
  'bargaining':'negociación',
  'barrier':'barrera',
  'barter':'trueque',
  'base period':'período base',
  'basic':'básico',
  'basis':'base',
  'bear':'bajista', // ⚑ review
  'benchmark':'referencia', // ⚑ review
  'beneficiary':'beneficiario',
  'benefit':'beneficio',
  'bid':'oferta',
  'bill':'factura',
  'binding':'vinculante',
  'bitcoin':'bitcoin',
  'block':'bloque',
  'blockchain':'cadena de bloques',
  'board of directors':'junta directiva',
  'bond':'bono',
  'bond premium':'prima de bono',
  'bonus':'bonificación', // ⚑ review
  'book value':'valor en libros',
  'bookkeeper':'tenedor de libros',
  'bounce':'rebotar',
  'boundary':'límite',
  'brand':'marca',
  'breach':'incumplimiento',
  'break even analysis':'análisis del punto de equilibrio',
  'bribe':'soborno',
  'broker':'corredor',
  'brokerage':'correduría',
  'budget deficit':'déficit presupuestario',
  'buffer':'colchón',
  'bull market':'mercado alcista',
  'burden':'carga',
  'bureaucracy':'burocracia',
  'business':'negocio',
  'buy':'comprar',
  'buyout':'adquisición', // ⚑ review
  'bylaws':'estatutos',
  'byproduct':'subproducto',
  'campaign':'campaña',
  'cap':'tope', // ⚑ review
  'capacity':'capacidad',
  'capital':'capital',
  'capital gains':'ganancias de capital',
  'capitalism':'capitalismo',
  'capitalization':'capitalización',
  'capitalized value':'valor capitalizado',
  'carryover':'arrastre', // ⚑ review
  'cash':'efectivo',
  'cash flow':'flujo de caja',
  'cashier':'cajero',
  'censure':'censura',
  'centralization':'centralización',
  'certificate of deposit':'certificado de depósito',
  'charge':'cargo',
  'charity':'caridad',
  'check':'cheque',
  'checking account':'cuenta corriente',
  'child tax credit':'crédito tributario por hijos',
  'civil law':'derecho civil',
  'claim':'reclamo',
  'clause':'cláusula',
  'client':'cliente',
  'collateral':'garantía',
  'collusion':'colusión',
  'commission':'comisión',
  'commitment':'compromiso',
  'commoditiy':'materia prima',
  'common stock':'acción ordinaria',
  'community':'comunidad',
  'company':'empresa',
  'comparability':'comparabilidad',
  'competition':'competencia',
  'complaint':'queja',
  'compound interest':'interés compuesto',
  'condominium':'condominio',
  'conflict':'conflicto',
  'consideration':'contraprestación', // ⚑ review
  'consignment':'consignación',
  'consistency':'consistencia',
  'consolidation':'consolidación',
  'construction':'construcción',
  'consumer':'consumidor',
  'contingency':'contingencia',
  'contract':'contrato',
  'contractor':'contratista',
  'contribution':'contribución',
  'control':'control',
  'conventional':'convencional',
  'conversion':'conversión',
  'convertible':'convertible',
  'cooperation':'cooperación',
  'cooperative organization':'organización cooperativa',
  'coordination':'coordinación',
  'copay':'copago',
  'copyright':'derechos de autor',
  'corporate':'corporativo',
  'cost':'costo',
  'cost of goods sold':'costo de los bienes vendidos',
  'coupon':'cupón',
  'court':'tribunal',
  'coverage':'cobertura',
  'credit card':'tarjeta de crédito',
  'credit score':'puntaje de crédito',
  'cryptocurrency':'criptomoneda',
  'culture':'cultura',
  'customer':'cliente',
  'customize':'personalizar',
  'customs duty':'arancel aduanero',
  'cycle':'ciclo',
  'damage':'daño',
  'data breach':'filtración de datos',
  'deadline':'fecha límite',
  'dealer':'distribuidor', // ⚑ review
  'debit':'débito',
  'debit card':'tarjeta de débito',
  'debt':'deuda',
  'debt security':'título de deuda',
  'decentralization':'descentralización',
  'decision':'decisión',
  'declaration':'declaración',
  'declare':'declarar',
  'deductible':'deducible',
  'deduction':'deducción',
  'deed':'escritura',
  'default':'incumplimiento',
  'deferred':'diferido',
  'deficit':'déficit',
  'defined benefit plan':'plan de beneficios definidos',
  'defined contribution plan':'plan de contribución definida',
  'deflation':'deflación',
  'deindustrialization':'desindustrialización',
  'delegate':'delegar',
  'delinquent':'moroso',
  'delisting':'exclusión de la bolsa', // ⚑ review
  'delivery':'entrega',
  'demand':'demanda',
  'demographics':'demografía',
  'demolition':'demolición',
  'department':'departamento',
  'dependent':'dependiente',
  'depletion':'agotamiento',
  'deposit':'depósito',
  'depreciation':'depreciación',
  'depression':'depresión',
  'deregulation':'desregulación',
  'derivative':'derivado',
  'description':'descripción',
  'devaluation':'devaluación',
  'development':'desarrollo',
  'deviation':'desviación',
  'digital':'digital',
  'digital wallet':'billetera digital',
  'digitalization':'digitalización',
  'dilution':'dilución',
  'diplomacy':'diplomacia',
  'director':'director',
  'disability':'discapacidad',
  'disaster':'desastre',
  'disbursement':'desembolso',
  'disclaimer':'descargo de responsabilidad',
  'disclosure':'divulgación',
  'discontinuance':'descontinuación',
  'discount':'descuento',
  'discovery':'descubrimiento', // ⚑ review
  'discrepancy':'discrepancia',
  'discrimination':'discriminación',
  'dismissal':'despido',
  'dispute':'disputa',
  'dissolution':'disolución',
  'distribution':'distribución',
  'distributor':'distribuidor',
  'diversification':'diversificación',
  'dividends':'dividendos',
  'division':'división',
  'document':'documento',
  'domain':'dominio',
  'domestic':'nacional', // ⚑ review
  'dominant':'dominante',
  'down payment':'pago inicial',
  'due care':'diligencia debida',
  'due date':'fecha de vencimiento',
  'due diligence':'debida diligencia',
  'duplicate':'duplicado',
  'duty':'deber', // ⚑ review
  'earnings':'ganancias',
  'easement':'servidumbre',
  'economics':'economía',
  'economy':'economía',
  'effective tax rate':'tasa impositiva efectiva',
  'efficiency':'eficiencia',
  'efficient':'eficiente',
  'elect':'elegir',
  'embargo':'embargo',
  'embezzlement':'malversación',
  'emergency fund':'fondo de emergencia',
  'employee':'empleado',
  'employer':'empleador',
  'empowerment':'empoderamiento',
  'endorsement':'endoso',
  'endowment':'dotación',
  'enterprise':'empresa',
  'entity':'entidad',
  'entrepreneur':'emprendedor',
  'equity':'patrimonio',
  'equity balance sheet':'balance de patrimonio',
  'escrow':'depósito en garantía',
  'escrow account':'cuenta en garantía',
  'estimate':'estimación',
  'estimated tax':'impuesto estimado',
  'ethics':'ética',
  'evaluator':'evaluador',
  'evasion':'evasión',
  'event':'evento',
  'eviction':'desalojo',
  'exchange rate':'tipo de cambio',
  'exchange traded fund':'fondo cotizado en bolsa',
  'excise tax':'impuesto especial',
  'exclusion':'exclusión',
  'execute':'ejecutar',
  'executive':'ejecutivo',
  'exemption':'exención',
  'expansion':'expansión',
  'expense':'gasto',
  'expiration':'vencimiento',
  'exploitation':'explotación',
  'export':'exportación',
  'exposure':'exposición',
  'express contract':'contrato expreso',
  'extension':'extensión',
  'face value':'valor nominal',
  'facility':'instalación',
  'factor':'factor',
  'factory':'fábrica',
  'fair market':'mercado justo',
  'fair trade':'comercio justo',
  'fee':'tarifa',
  'fiduciary':'fiduciario',
  'field':'campo',
  'finance':'finanzas',
  'financial statements':'estados financieros',
  'firm':'empresa',
  'fiscal':'fiscal',
  'fixed assets':'activos fijos',
  'fixed expenses':'gastos fijos',
  'flat expenses':'gastos uniformes', // ⚑ review
  'flexible spending account':'cuenta de gastos flexibles',
  'float':'flotación', // ⚑ review
  'for profit corporation':'corporación con fines de lucro',
  'foreclosure':'ejecución hipotecaria',
  'forfeiture':'decomiso', // ⚑ review
  'forgery':'falsificación',
  'formal':'formal',
  'former':'anterior',
  'forward':'contrato a plazo', // ⚑ review
  'fragmentation':'fragmentación',
  'franchise':'franquicia',
  'fraud':'fraude',
  'fraud alert':'alerta de fraude',
  'frequency':'frecuencia',
  'function':'función',
  'fund':'fondo',
  'funding':'financiamiento',
  'furlough':'suspensión temporal',
  'globalization':'globalización',
  'goal':'meta',
  'good faith':'buena fe',
  'goods':'bienes',
  'goodwill':'plusvalía', // ⚑ review
  'grace period':'período de gracia',
  'grant':'subvención',
  'gross domestic product gdp':'producto interno bruto',
  'gross pay':'salario bruto',
  'growth':'crecimiento',
  'guaranty':'garantía',
  'guardian':'tutor',
  'guideline':'directriz',
  'hazard insurance':'seguro contra riesgos',
  'healthcare':'atención médica',
  'hierarchy':'jerarquía',
  'historical cost':'costo histórico',
  'holding company':'sociedad controladora', // ⚑ review
  'holding period':'período de tenencia',
  'home equity':'valor líquido de la vivienda', // ⚑ review
  'home office':'oficina en casa',
  'homeowner':'propietario de vivienda',
  'homework':'tarea',
  'homogeneous':'homogéneo',
  'honor':'honrar',
  'horizontal expansion':'expansión horizontal',
  'household':'hogar',
  'human capital':'capital humano',
  'human relations':'relaciones humanas',
  'hybrid':'híbrido',
  'hypothesis':'hipótesis',
  'identity theft':'robo de identidad',
  'illegal':'ilegal',
  'illiquid':'ilíquido',
  'import':'importación',
  'improvement':'mejora',
  'income':'ingreso',
  'income tax':'impuesto sobre la renta',
  'inflation':'inflación',
  'influence':'influencia',
  'infrastructure':'infraestructura',
  'inherit':'heredar',
  'inheritance':'herencia',
  'initial':'inicial',
  'initiative':'iniciativa',
  'innovation':'innovación',
  'input':'insumo',
  'insider':'persona con información privilegiada', // ⚑ review
  'inspection':'inspección',
  'install':'instalar',
  'installment':'cuota',
  'instrument':'instrumento',
  'insurance':'seguro',
  'integrate':'integrar',
  'integration':'integración',
  'integrity':'integridad',
  'intellectual property':'propiedad intelectual',
  'intermediary':'intermediario',
  'internal':'interno',
  'interpolation':'interpolación',
  'interview':'entrevista',
  'inventory':'inventario',
  'invest':'invertir',
  'investment':'inversión',
  'invoice':'factura',
  'irrevocable':'irrevocable',
  'issue of stocks':'emisión de acciones',
  'itemized deduction':'deducción detallada',
  'job':'empleo',
  'joint':'conjunto',
  'judgment':'sentencia',
  'junior mortgage':'hipoteca subordinada',
  'junk bond':'bono basura',
  'junk debt':'deuda basura',
  'justification':'justificación',
  'key terms':'términos clave',
  'know how':'conocimientos técnicos',
  'labor':'mano de obra',
  'labor union':'sindicato',
  'laborintensive':'intensivo en mano de obra',
  'landlord':'arrendador',
  'latent':'latente',
  'launch':'lanzamiento',
  'law':'ley',
  'lay off':'despedir',
  'lease':'arrendamiento',
  'lender':'prestamista',
  'liabilities':'pasivos',
  'limit':'límite',
  'liquid asset':'activo líquido',
  'liquidate':'liquidar',
  'liquidation':'liquidación',
  'liquidity':'liquidez',
  'litigation':'litigio',
  'loan':'préstamo',
  'lobbyism':'cabildeo',
  'local':'local',
  'loophole':'vacío legal',
  'loss':'pérdida',
  'lottery':'lotería',
  'lump sum':'suma global',
  'luxury':'lujo',
  'machinery':'maquinaria',
  'macroeconomics':'macroeconomía',
  'maintenance':'mantenimiento',
  'malware':'malware',
  'management':'gestión',
  'manufacture':'fabricar',
  'margin':'margen',
  'marginal':'marginal',
  'market':'mercado',
  'market crash':'colapso del mercado',
  'marketing':'mercadeo',
  'markup':'margen de ganancia', // ⚑ review
  'master budget':'presupuesto maestro',
  'matching':'correspondencia', // ⚑ review
  'materiality':'materialidad',
  'materials':'materiales',
  'maturity':'vencimiento',
  'maturity value':'valor al vencimiento',
  'mean':'media',
  'media':'medios',
  'mediation':'mediación',
  'medicaid':'Medicaid',
  'medicare':'Medicare',
  'merchandise':'mercancía',
  'merchant':'comerciante',
  'merger':'fusión',
  'merit':'mérito',
  'middleman':'intermediario',
  'mission':'misión',
  'mobile banking':'banca móvil',
  'mode':'moda',
  'model':'modelo',
  'monetary policy':'política monetaria',
  'money':'dinero',
  'money laundering':'lavado de dinero',
  'monopoly':'monopolio',
  'moral hazard':'riesgo moral',
  'mortgage':'hipoteca',
  'motivation':'motivación',
  'multi factor authentication':'autenticación multifactor',
  'mutual fund':'fondo mutuo',
  'national':'nacional',
  'national debt':'deuda nacional',
  'nationalization':'nacionalización',
  'negligence':'negligencia',
  'negotiable':'negociable',
  'negotiation':'negociación',
  'neighborhood':'vecindario',
  'net income':'ingreso neto',
  'net loss':'pérdida neta',
  'net sales':'ventas netas',
  'net worth':'patrimonio neto',
  'networking':'establecer contactos', // ⚑ review
  'nominal return':'rendimiento nominal',
  'norm':'norma',
  'notarize':'notariar', // ⚑ review
  'notice':'aviso',
  'obsolescence':'obsolescencia',
  'occupation':'ocupación',
  'offer':'oferta',
  'offshore':'en el extranjero', // ⚑ review
  'oligopoly':'oligopolio',
  'opportunity cost':'costo de oportunidad',
  'organization':'organización',
  'output':'producción', // ⚑ review
  'outsourcing':'subcontratación',
  'outstanding':'pendiente',
  'outstanding check':'cheque pendiente de cobro',
  'overdraft':'sobregiro',
  'overdraft fee':'comisión por sobregiro',
  'overtime':'horas extras',
  'owner':'propietario',
  'paid in capital':'capital pagado',
  'paperwork':'papeleo',
  'par value':'valor nominal',
  'parent company':'empresa matriz',
  'partnership':'sociedad',
  'passive income':'ingreso pasivo',
  'passive investing':'inversión pasiva',
  'patent':'patente',
  'payback':'recuperación', // ⚑ review
  'paycheck':'cheque de pago',
  'payment':'pago',
  'payroll':'nómina',
  'payroll tax':'impuesto sobre la nómina',
  'peak economy':'auge económico', // ⚑ review
  'penalty':'penalización',
  'pension':'pensión',
  'performance':'desempeño',
  'period':'período',
  'period cost':'costo del período',
  'perpetual':'perpetuo',
  'perpetuity':'perpetuidad',
  'person':'persona',
  'personal':'personal',
  'personnel':'personal', // ⚑ review
  'petty cash':'caja chica',
  'phishing':'suplantación de identidad',
  'pitch':'propuesta de venta', // ⚑ review
  'plaintiff':'demandante',
  'planned economy':'economía planificada',
  'plant':'planta',
  'pledge':'prenda', // ⚑ review
  'policy':'póliza',
  'pool':'fondo común',
  'population':'población',
  'portfolio':'cartera',
  'portfolio beta':'beta de la cartera',
  'power of attorney':'poder notarial',
  'predatory lending':'préstamos abusivos',
  'preferred stock':'acción preferente',
  'premium':'prima',
  'prevention':'prevención',
  'price':'precio',
  'price discrimination':'discriminación de precios',
  'price index':'índice de precios',
  'primary market':'mercado primario',
  'principal debt':'deuda principal',
  'priority':'prioridad',
  'private law':'derecho privado',
  'proactive':'proactivo',
  'probability':'probabilidad',
  'procurement':'adquisiciones',
  'produce':'producir',
  'product':'producto',
  'production':'producción',
  'productivity':'productividad',
  'profession':'profesión',
  'profit':'ganancia',
  'project':'proyecto',
  'promotion':'promoción',
  'property':'propiedad',
  'proprietary':'de propiedad exclusiva', // ⚑ review
  'prospectus':'prospecto',
  'prosperity':'prosperidad',
  'protectionism':'proteccionismo',
  'proxy':'poder', // ⚑ review
  'public corporation':'corporación pública',
  'public interest':'interés público',
  'public law':'derecho público',
  'purchase':'compra',
  'purchasing power':'poder adquisitivo',
  'qualified':'calificado',
  'quality':'calidad',
  'range':'rango',
  'rating':'calificación',
  'ratio':'razón', // ⚑ review
  'rationalize':'racionalizar',
  'raw material':'materia prima',
  'real estate':'bienes raíces',
  'realtor':'agente inmobiliario',
  'rebate':'reembolso', // ⚑ review
  'recapture':'recuperación', // ⚑ review
  'receipt':'recibo',
  'recession':'recesión',
  'recognition':'reconocimiento',
  'reconciliation':'conciliación',
  'recovery':'recuperación',
  'recruitment':'reclutamiento',
  'redeem':'canjear',
  'reduction':'reducción',
  'redundancy':'redundancia',
  'refinancing':'refinanciamiento',
  'refund':'reembolso',
  'register':'registrar',
  'registration':'registro',
  'regression':'regresión',
  'regulation':'regulación',
  'reimbursement':'reembolso',
  'reinvestment':'reinversión',
  'release':'liberación', // ⚑ review
  'relevance':'relevancia',
  'reliability':'confiabilidad',
  'remainder':'remanente',
  'remuneration':'remuneración',
  'renewal':'renovación',
  'rent':'alquiler',
  'reorganization':'reorganización',
  'repatriation':'repatriación',
  'report':'informe',
  'repurchase':'recompra',
  'reputation':'reputación',
  'rescind':'rescindir',
  'research':'investigación',
  'reserve':'reserva',
  'resident':'residente',
  'residual value':'valor residual',
  'resolution':'resolución',
  'resource':'recurso',
  'responsibility':'responsabilidad',
  'restitution':'restitución',
  'restriction':'restricción',
  'restructuring':'reestructuración',
  'retail':'venta minorista', // ⚑ review
  'retained earnings':'utilidades retenidas',
  'retirement':'jubilación',
  'retroactive':'retroactivo',
  'return on investment':'retorno de la inversión',
  'revaluation':'revalorización',
  'revenue':'ingresos',
  'revocation':'revocación',
  'risk management':'gestión de riesgos',
  'rollover':'traspaso', // ⚑ review
  'roth ira':'cuenta Roth IRA', // ⚑ review
  'routing number':'número de ruta bancaria',
  'royalty':'regalía',
  'résumé':'currículum',
  'sabotage':'sabotaje',
  'salary':'salario',
  'sale':'venta',
  'sample':'muestra',
  'savings':'ahorros',
  'savings account':'cuenta de ahorros',
  'scarcity':'escasez',
  'scholarship':'beca',
  'screening':'evaluación', // ⚑ review
  'seal':'sello',
  'seasonality':'estacionalidad',
  'securities':'valores',
  'seed funding':'capital semilla',
  'selection':'selección',
  'selling':'venta',
  'service':'servicio',
  'settle':'saldar', // ⚑ review
  'settlement':'liquidación',
  'severance pay':'indemnización por despido',
  'share':'acción',
  'shareholder':'accionista',
  'shell company':'empresa fantasma',
  'shop':'tienda',
  'shrinkage':'merma',
  'simple interest':'interés simple',
  'sinking fund':'fondo de amortización',
  'skill':'habilidad',
  'slack':'holgura',
  'social security':'seguro social',
  'socialism':'socialismo',
  'sole proprietorship':'empresa unipersonal',
  'solvency':'solvencia',
  'sourcing':'abastecimiento',
  'speculation':'especulación',
  'spending':'gasto',
  'sponsor':'patrocinador',
  'spread':'diferencial', // ⚑ review
  'stabilization':'estabilización',
  'staff':'personal',
  'stakeholder':'parte interesada',
  'standalone':'independiente',
  'standard':'estándar',
  'startup':'empresa emergente',
  'startup capital':'capital inicial',
  'statement':'estado de cuenta',
  'statistics':'estadística',
  'stimulus':'estímulo',
  'stock split':'división de acciones',
  'stockholder':'accionista',
  'storage':'almacenamiento',
  'store':'tienda',
  'strategy':'estrategia',
  'strike':'huelga',
  'structure':'estructura',
  'subcontractor':'subcontratista',
  'sublease':'subarrendamiento',
  'subordination':'subordinación',
  'subsidiary':'subsidiaria',
  'subsidy':'subsidio',
  'substitution':'sustitución',
  'sunk cost':'costo hundido',
  'supervisor':'supervisor',
  'supplement':'suplemento',
  'supplier':'proveedor',
  'supply':'oferta',
  'supply chain':'cadena de suministro',
  'surplus':'superávit',
  'survey':'encuesta',
  'survive':'sobrevivir',
  'suspension':'suspensión',
  'swap':'permuta financiera',
  'synergy':'sinergia',
  'system':'sistema',
  'takeover':'toma de control', // ⚑ review
  'tangible':'tangible',
  'target':'objetivo',
  'targeting':'segmentación', // ⚑ review
  'tariff':'arancel',
  'tax return':'declaración de impuestos',
  'tax shelter':'refugio fiscal',
  'team':'equipo',
  'technology':'tecnología',
  'temporary':'temporal',
  'tenant':'inquilino',
  'tender':'licitación', // ⚑ review
  'term':'plazo',
  'term policy':'póliza a término',
  'testing':'pruebas',
  'third party':'tercero',
  'through':'a través de', // ⚑ review
  'title insurance':'seguro de título',
  'title loan':'préstamo con garantía del título del vehículo',
  'to exercise rights':'ejercer derechos',
  'trade':'comercio',
  'trademark':'marca registrada',
  'training':'capacitación',
  'transaction':'transacción',
  'treasury':'tesorería',
  'trend':'tendencia',
  'trust organization':'organización fiduciaria', // ⚑ review
  'trustee':'fiduciario',
  'tuition':'matrícula',
  'turnover':'rotación',
  'umbrella policy':'póliza paraguas',
  'underwriting':'suscripción', // ⚑ review
  'unearned income revenue':'ingreso no devengado',
  'unemployment':'desempleo',
  'unilateral contract':'contrato unilateral',
  'unit':'unidad',
  'unlimited liability':'responsabilidad ilimitada',
  'unofficial':'no oficial',
  'unsecured debt':'deuda no garantizada',
  'upfront payment':'pago por adelantado',
  'upgrade':'actualización',
  'us dollar':'dólar estadounidense',
  'useful life':'vida útil',
  'utilities':'servicios públicos',
  'vacancy':'vacante',
  'valid':'válido',
  'valuation':'valoración',
  'value':'valor',
  'variable':'variable',
  'variable expense':'gasto variable',
  'variance':'varianza',
  'variety':'variedad',
  'vendor':'proveedor',
  'venture':'empresa', // ⚑ review
  'vesting':'adquisición de derechos', // ⚑ review
  'void':'nulo',
  'volatility':'volatilidad',
  'volume':'volumen',
  'voluntary':'voluntario',
  'voting right':'derecho de voto',
  'voucher':'comprobante',
  'wage':'salario',
  'waiver':'renuncia', // ⚑ review
  'warehouse':'almacén',
  'wares':'mercancías',
  'warranty':'garantía',
  'wealth':'riqueza',
  'welfare':'bienestar social', // ⚑ review
  'whistle blower':'denunciante',
  'will':'testamento',
  'window dressing':'maquillaje financiero', // ⚑ review
  'wire transfer':'transferencia bancaria',
  'withdrawal':'retiro',
  'withholding':'retención',
  'workers compensation':'compensación laboral',
  'workforce':'fuerza laboral',
  'write off':'cancelación contable', // ⚑ review
  'yield':'rendimiento',
  // ── Added from the chapter terms list (Chapters 2–11). Same caveats as above: AI draft,
  //    needs bilingual review. Duplicates of existing keys were skipped. ──
  'atm':'cajero automático (ATM)',
  'balance':'saldo',
  'bank statement':'estado de cuenta bancario',
  'check register':'registro de cheques',
  'direct deposit':'depósito directo',
  'fdic insurance':'seguro de la FDIC',
  'interest':'interés',
  'low balance alert':'alerta de saldo bajo',
  'maintenance fee':'cuota de mantenimiento',
  'minimum balance':'saldo mínimo',
  'mobile deposit':'depósito móvil',
  'online bill pay':'pago de facturas en línea',
  'active trading':'negociación activa', // ⚑ review
  'asset allocation':'asignación de activos',
  'brokerage account':'cuenta de corretaje',
  'compound return':'rendimiento compuesto',
  'dividend':'dividendo',
  'dollar cost averaging':'promedio de costo en dólares', // ⚑ review
  'index fund':'fondo indexado',
  'individual retirement account':'cuenta individual de jubilación',
  'investing':'invertir', // ⚑ review
  'rate of return':'tasa de rendimiento',
  'risk':'riesgo',
  'robo-advisor':'asesor automatizado', // ⚑ review
  's&p 500':'S&P 500',
  'stock':'acción', // ⚑ review
  'target date fund':'fondo de fecha objetivo',
  'traditional ira':'IRA tradicional',
  'traditional 401 plan':'plan 401(k) tradicional',
  'annual fee':'cuota anual',
  'annual percentage rate':'tasa de porcentaje anual',
  'authorized user':'usuario autorizado',
  'cosigner':'codeudor',
  'credit card agreement':'contrato de tarjeta de crédito',
  'credit limit':'límite de crédito',
  'fixed-rate loan':'préstamo de tasa fija',
  'installment loan':'préstamo a plazos',
  'interest rate':'tasa de interés',
  'late payment fee':'cargo por pago tardío',
  'minimum payment':'pago mínimo',
  'payday loan':'préstamo de día de pago',
  'peer-to-peer lending':'préstamos entre particulares',
  'prepaid debit card':'tarjeta de débito prepagada',
  'principal':'capital', // ⚑ review
  'personal loan':'préstamo personal',
  'point of sale':'punto de venta',
  'revolving credit':'crédito revolvente',
  'schumer box':'cuadro Schumer',
  'secured credit card':'tarjeta de crédito garantizada',
  'secured debt':'deuda garantizada',
  'small business loan':'préstamo para pequeñas empresas',
  'variable-rate loan':'préstamo de tasa variable',
  'chapter 7 bankruptcy':'bancarrota del Capítulo 7',
  'chapter 13 bankruptcy':'bancarrota del Capítulo 13',
  'consumer financial protection bureau':'Oficina para la Protección Financiera del Consumidor',
  'credit':'crédito',
  'credit bureau':'buró de crédito',
  'credit history':'historial crediticio',
  'credit report':'informe crediticio',
  'credit utilization rate':'tasa de utilización del crédito',
  'debt avalanche method':'método de avalancha de deudas',
  'debt snowball method':'método de bola de nieve de deudas',
  'federal trade commission':'Comisión Federal de Comercio',
  'fico score':'puntaje FICO',
  'hard inquiry':'consulta de crédito dura', // ⚑ review
  'new credit':'crédito nuevo',
  'payment history':'historial de pagos',
  'repossession':'recuperación de bienes', // ⚑ review
  'soft inquiry':'consulta de crédito suave', // ⚑ review
  'thin file':'historial crediticio limitado',
  'cost of attendance':'costo de asistencia',
  'deferment':'aplazamiento',
  'delinquency':'morosidad',
  'direct plus loans':'préstamos Direct PLUS',
  'direct subsidized loan':'préstamo directo subsidiado',
  'direct unsubsidized loan':'préstamo directo no subsidiado',
  'entrance counseling':'asesoría de ingreso',
  'exit counseling':'asesoría de salida',
  'fafsa submission summary':'resumen de envío de la FAFSA',
  'federal student loan':'préstamo estudiantil federal',
  'financial aid offer':'oferta de ayuda financiera',
  'forbearance':'prórroga de pago', // ⚑ review
  'free application for federal student aid':'Solicitud Gratuita de Ayuda Federal para Estudiantes',
  'gift aid':'ayuda no reembolsable',
  'loan refinancing':'refinanciamiento de préstamo',
  'loan consolidation':'consolidación de préstamos',
  'loan servicer':'administrador de préstamos',
  'master promissory note':'pagaré maestro',
  'net price':'precio neto',
  'pell grant':'beca Pell',
  'prepayment penalty fee':'penalización por pago anticipado',
  'private student loan':'préstamo estudiantil privado',
  'repayment period':'período de reembolso',
  'repayment plan':'plan de reembolso',
  'room and board':'alojamiento y comida',
  'sticker price':'precio de lista',
  'student aid index':'índice de ayuda estudiantil',
  'work-study':'trabajo y estudio',
  '401 plan':'plan 401(k)',
  'benefits':'beneficios',
  'cover letter':'carta de presentación',
  'hard skills':'habilidades técnicas',
  'i-9 form':'formulario I-9',
  'informational interview':'entrevista informativa',
  'linkedin':'LinkedIn',
  'minimum wage':'salario mínimo',
  'professional organization':'organización profesional',
  'resume':'currículum',
  'self-employed':'trabajador independiente',
  'soft skills':'habilidades blandas',
  'transferable skills':'habilidades transferibles',
  'w-4 form':'formulario W-4',
  'co-insurance':'coseguro',
  'collision coverage':'cobertura por colisión',
  'comprehensive coverage':'cobertura integral',
  'coverage limit':'límite de cobertura',
  'disability insurance':'seguro por discapacidad',
  'hmo':'organización para el mantenimiento de la salud (HMO)',
  'homeowners insurance':'seguro de propietarios de vivienda',
  'liability coverage':'cobertura de responsabilidad civil',
  'life insurance':'seguro de vida',
  'out-of-pocket maximum':'máximo de gastos de bolsillo',
  'ppo':'organización de proveedores preferidos (PPO)',
  'renters insurance':'seguro de inquilinos',
  'risk pooling':'agrupación de riesgos',
  'underwriter':'suscriptor de seguros', // ⚑ review
  'uninsured/underinsured coverage':'cobertura para conductores sin seguro o con seguro insuficiente',
  'actual cash value':'valor real en efectivo',
  'assigned risk pool':'fondo de riesgo asignado',
  'bodily injury liability':'responsabilidad por lesiones corporales',
  'collision':'colisión',
  'financial responsibility law':'ley de responsabilidad financiera',
  'hazard':'factor de riesgo', // ⚑ review
  'homeowner\'s insurance':'seguro de vivienda',
  'household inventory':'inventario del hogar',
  'insurance company':'compañía de seguros',
  'insured':'asegurado',
  'insurer':'asegurador',
  'liability':'responsabilidad civil', // ⚑ review
  'medical payments coverage':'cobertura de pagos médicos',
  'no-fault system':'sistema sin culpa',
  'peril':'peligro', // ⚑ review
  'personal property floater':'cobertura adicional para bienes personales',
  'policyholder':'titular de la póliza',
  'property damage liability':'responsabilidad por daños a la propiedad',
  'replacement value':'valor de reposición',
  'uninsured motorist protection':'protección contra conductores sin seguro',
  'basic health insurance coverage':'cobertura básica de seguro médico',
  'blue cross':'Blue Cross',
  'blue shield':'Blue Shield',
  'coinsurance':'coseguro',
  'copayment':'copago',
  'disability income insurance':'seguro de ingresos por discapacidad',
  'exclusive provider plans':'planes de proveedores exclusivos',
  'health maintenance organization':'organización para el mantenimiento de la salud',
  'hospital expense coverage':'cobertura de gastos hospitalarios',
  'long-term care insurance':'seguro de cuidado a largo plazo',
  'managed care':'atención médica administrada',
  'medigap insurance':'seguro Medigap',
  'physician expense insurance':'seguro de gastos médicos',
  'point-of-service plan':'plan de punto de servicio',
  'preferred provider organization':'organización de proveedores preferidos',
  'stop-loss':'límite de pérdida', // ⚑ review
  'surgical expense insurance':'seguro de gastos quirúrgicos',
  'accelerated benefits':'beneficios acelerados',
  'suicide clause':'cláusula de suicidio',
  'cash value':'valor en efectivo',
  'double indemnity':'doble indemnización',
  'nonforfeiture clause':'cláusula de no caducidad', // ⚑ review
  'nonparticipating policies':'pólizas sin participación',
  'participating policies':'pólizas con participación',
  'policy loan provision':'disposición de préstamo sobre la póliza',
  'rider':'cláusula adicional', // ⚑ review
  'term insurance':'seguro de vida temporal',
  'universal life insurance':'seguro de vida universal',
  'whole life insurance':'seguro de vida entera',
  'incontestability clause':'cláusula de incontestabilidad',
  '1040':'formulario 1040',
  '1099':'formulario 1099',
  '401':'plan 401(k)',
  'discretionary government spending':'gasto público discrecional',
  'earned income':'ingresos del trabajo',
  'employer contributions':'aportaciones del empleador',
  'fica':'FICA',
  'household employee':'empleado doméstico',
  'i-9':'formulario I-9',
  'income taxes':'impuestos sobre la renta',
  'mandatory government spending':'gasto público obligatorio',
  'net pay':'pago neto',
  'pre-tax deductions':'deducciones antes de impuestos',
  'unearned income':'ingresos no derivados del trabajo',
  'w-2':'formulario W-2',
  'w-4':'formulario W-4',
  'adjusted gross income':'ingreso bruto ajustado',
  'average tax rate':'tasa impositiva promedio',
  'estate tax':'impuesto al patrimonio', // ⚑ review
  'inheritance tax':'impuesto sobre herencias',
  'investment income':'ingresos por inversiones',
  'itemized deductions':'deducciones detalladas',
  'marginal tax rate':'tasa impositiva marginal',
  'standard deduction':'deducción estándar',
  'taxable income':'ingreso gravable',
  'tax audit':'auditoría fiscal',
  'tax avoidance':'elusión fiscal',
  'tax credit':'crédito fiscal',
  'tax deduction':'deducción de impuestos',
  'tax-deferred income':'ingreso con impuestos diferidos',
  'tax evasion':'evasión fiscal',
  'tax-exempt income':'ingreso exento de impuestos',
  '50/30/20 budget':'presupuesto 50/30/20',
  'budget':'presupuesto',
  'cash envelope budget':'presupuesto de sobres de efectivo',
  'cost of living':'costo de vida',
  'expenses':'gastos',
  'fixed expense':'gasto fijo',
  'needs':'necesidades',
  'pay yourself first':'págate a ti primero',
  'public transportation':'transporte público',
  'residential lease':'contrato de arrendamiento residencial',
  'unit price':'precio por unidad',
  'wants':'deseos',
  'zero-based budget':'presupuesto base cero',
  'assets':'activos',
  'budget variance':'variación del presupuesto',
  'cash flow statement':'estado de flujo de efectivo',
  'current liabilities':'pasivos corrientes',
  'discretionary income':'ingreso discrecional',
  'insolvency':'insolvencia',
  'liquid assets':'activos líquidos',
  'long-term liabilities':'pasivos a largo plazo',
  'money management':'administración del dinero',
  'safe deposit box':'caja de seguridad',
  'take-home pay':'sueldo neto',
  'authority bias':'sesgo de autoridad',
  'browser extension':'extensión del navegador',
  'comparison shopping':'comparación de precios',
  'dark patterns':'patrones oscuros',
  'ethical consumerism':'consumo ético',
  'influencer':'influencer',
  'internet cookie':'cookie de internet',
  'liking bias':'sesgo de simpatía',
  'multi-level marketing company':'empresa de marketing multinivel',
  'phishing scam':'estafa de phishing',
  'price comparison prevention':'prevención de comparación de precios',
  'price matching':'igualación de precios',
  'pump and dump scam':'estafa de inflar y descargar', // ⚑ review
  'pyramid scheme':'esquema piramidal',
  'roach motel':'motel de cucarachas', // ⚑ review
  'scarcity bias':'sesgo de escasez',
  'social proof bias':'sesgo de prueba social',
  'subscription':'suscripción',
  'surcharge':'recargo',
  'thrifting':'compra de segunda mano', // ⚑ review
  'transaction fee':'comisión por transacción',
  '2-factor authentication':'autenticación de dos factores',
  'ways of influence':'formas de influencia',
  'class-action suit':'demanda colectiva',
  'legal aid society':'sociedad de asistencia legal',
  'service contract':'contrato de servicio',
  'small claims court':'tribunal de reclamos menores',
  'adult life cycle':'ciclo de vida adulta',
  'financial plan':'plan financiero',
  'financial literacy':'educación financiera',
  'future value':'valor futuro',
  'personal financial planning':'planificación financiera personal',
  'liquidity risk':'riesgo de liquidez',
  'present value':'valor presente',
  'time value of money':'valor del dinero en el tiempo',
  'values':'valores',
};
/* ══ BUS250 GLOSSARY (from BUSterm.xlsx) — exact Topic / Category / Spanish / Book auto-fill ══ */
// Source of truth for every BUS250 term: which chapter(s) it belongs to and its Spanish
// translation. Matching is EXACT (case/accent-insensitive, parentheses optional, acronym
// alone also works: "CPI", "consumer price index", "Consumer Price Index (CPI)" all match),
// so "PAYDAY LOAN" no longer gets random topics just because it contains the word "loan".
//   Topic    = chapter title (without the "Chapter N-" prefix, same names as before)
//   Category = CHAPTER_TO_CATEGORY[chapter title]
//   Book     = BUS250 book in your "Book" category, chapter card = the xlsx chapter header
// Spanish translations are a draft — please have a bilingual reviewer check them.
const BUS250_CHAPTER_HEADERS = [
  "Chapter 1-Understanding the Financial Planning Process",
  "Chapter 2-Using Financial Statements and Budgets",
  "Chapter 3-Preparing your taxes",
  "Chapter 4-Managing Your Cash and Savings",
  "Chapter 5-Making Automobile and Housing Decisions",
  "Chapter 6-Using Credit",
  "Chapter 7-Using Consumer Loans",
  "Chapter 8-Insuring Your Life",
  "Chapter 9-Protecting Your Health",
  "Chapter 10-Insuring Your Property",
  "Chapter 11-Investment Planning",
  "Chapter 12-Investing in Stocks and Bonds",
  "Chapter 13-Investing in Mutual Funds, ETFs, and Real Estate",
  "Chapter 14-Planning for Retirement",
  "Chapter 15-Preserving Your Estate"
];
// [term, [chapter numbers 1-15], Spanish]
const BUS250_TERMS = [
  ["average propensity to consume", [1], "propensión media al consumo"],
  ["consumer price index (CPI)", [1], "índice de precios al consumidor (IPC)"],
  ["contraction", [1], "contracción"],
  ["expansion", [1], "expansión"],
  ["financial assets", [1], "activos financieros"],
  ["financial goals", [1], "metas financieras"],
  ["flexible-benefit (cafeteria) plan", [1], "plan de beneficios flexibles (plan cafetería)"],
  ["goal dates", [1], "fechas meta"],
  ["gross domestic product (GDP)", [1], "producto interno bruto (PIB)"],
  ["inflation", [1], "inflación"],
  ["money", [1], "dinero"],
  ["peak", [1], "pico"],
  ["personal financial planning", [1], "planificación financiera personal"],
  ["professional financial planners", [1], "planificadores financieros profesionales"],
  ["standard of living", [1], "nivel de vida"],
  ["tangible assets", [1], "activos tangibles"],
  ["annuity", [2, 14], "anualidad"],
  ["assets", [2], "activos"],
  ["balance sheet", [2], "balance general"],
  ["budgets", [2], "presupuestos"],
  ["budget control schedule", [2], "cronograma de control presupuestario"],
  ["budget variance", [2], "variación del presupuesto"],
  ["cash basis", [2], "base de efectivo"],
  ["cash budget", [2], "presupuesto de efectivo"],
  ["cash deficit", [2], "déficit de efectivo"],
  ["cash surplus", [2], "superávit de efectivo"],
  ["compounding", [2], "capitalización"],
  ["current (short-term) liability", [2], "pasivo corriente (a corto plazo)"],
  ["debt service ratio", [2], "índice de servicio de la deuda"],
  ["discounting", [2], "descuento"],
  ["equity", [2], "patrimonio"],
  ["expenses", [2], "gastos"],
  ["fair market value", [2], "valor justo de mercado"],
  ["financial plans", [2], "planes financieros"],
  ["fixed expenses", [2], "gastos fijos"],
  ["future value", [2], "valor futuro"],
  ["income", [2], "ingresos"],
  ["income and expense statement", [2], "estado de ingresos y gastos"],
  ["insolvency", [2], "insolvencia"],
  ["investments", [2], "inversiones"],
  ["liabilities", [2], "pasivos"],
  ["liquid assets", [2], "activos líquidos"],
  ["liquidity ratio", [2], "índice de liquidez"],
  ["long-term liability", [2], "pasivo a largo plazo"],
  ["net worth", [2], "patrimonio neto"],
  ["open account credit obligations", [2], "obligaciones de crédito en cuenta abierta"],
  ["personal financial statements", [2], "estados financieros personales"],
  ["personal property", [2], "bienes muebles"],
  ["present value", [2], "valor presente"],
  ["real property", [2], "bienes inmuebles"],
  ["real rate of return", [2], "tasa de rendimiento real"],
  ["rule of 72", [2], "regla del 72"],
  ["savings ratio", [2], "índice de ahorro"],
  ["solvency ratio", [2], "índice de solvencia"],
  ["time value of money", [2], "valor del dinero en el tiempo"],
  ["variable expenses", [2], "gastos variables"],
  ["adjusted gross income (AGI)", [3], "ingreso bruto ajustado (AGI)"],
  ["adjustments to gross income", [3], "ajustes al ingreso bruto"],
  ["amended return", [3], "declaración enmendada"],
  ["average tax rate", [3], "tasa impositiva promedio"],
  ["estimated taxes", [3], "impuestos estimados"],
  ["exemptions", [3], "exenciones"],
  ["Federal Insurance Contributions Act (FICA) or social security tax", [3], "Ley de Contribuciones al Seguro Federal (FICA) o impuesto del seguro social"],
  ["federal withholding taxes", [3], "retenciones del impuesto federal"],
  ["gross income", [3], "ingreso bruto"],
  ["income shifting", [3], "traslado de ingresos"],
  ["income taxes", [3], "impuestos sobre la renta"],
  ["itemized deductions", [3], "deducciones detalladas"],
  ["marginal tax rate", [3], "tasa impositiva marginal"],
  ["progressive tax structure", [3], "estructura tributaria progresiva"],
  ["standard deduction", [3], "deducción estándar"],
  ["taxable income", [3], "ingreso gravable"],
  ["taxes", [3], "impuestos"],
  ["tax audit", [3], "auditoría fiscal"],
  ["tax avoidance", [3], "elusión fiscal"],
  ["tax credits", [3], "créditos fiscales"],
  ["tax deferred", [3], "con impuestos diferidos"],
  ["tax evasion", [3], "evasión fiscal"],
  ["account reconciliation", [4], "conciliación de cuentas"],
  ["asset management account (AMA)", [4], "cuenta de administración de activos (AMA)"],
  ["automated teller machines (ATMs)", [4], "cajeros automáticos (ATM)"],
  ["cash management", [4], "administración del efectivo"],
  ["cashier’s check", [4], "cheque de caja"],
  ["certificates of deposit (CDs)", [4], "certificados de depósito (CD)"],
  ["certified check", [4], "cheque certificado"],
  ["checkbook ledger", [4], "registro de chequera"],
  ["compound interest", [4], "interés compuesto"],
  ["debit cards", [4], "tarjetas de débito"],
  ["demand deposit", [4], "depósito a la vista"],
  ["deposit insurance", [4], "seguro de depósitos"],
  ["effective rate of interest", [4], "tasa de interés efectiva"],
  ["electronic funds transfer systems (EFTSs)", [4], "sistemas de transferencia electrónica de fondos (EFTS)"],
  ["I savings bonds", [4], "bonos de ahorro serie I"],
  ["internet or digital banks", [4], "bancos por internet o digitales"],
  ["money market deposit account (MMDA)", [4], "cuenta de depósito del mercado monetario (MMDA)"],
  ["money market mutual fund (MMMF)", [4], "fondo mutuo del mercado monetario (MMMF)"],
  ["negotiable order of withdrawal (NOW) account", [4], "cuenta de orden negociable de retiro (NOW)"],
  ["nominal (stated) rate of interest", [4], "tasa de interés nominal (declarada)"],
  ["overdraft", [4], "sobregiro"],
  ["overdraft protection", [4], "protección contra sobregiros"],
  ["series EE bonds", [4], "bonos serie EE"],
  ["share draft accounts", [4], "cuentas de giro de acciones"],
  ["simple interest", [4], "interés simple"],
  ["stop payment", [4], "orden de suspensión de pago"],
  ["time deposits", [4], "depósitos a plazo"],
  ["traveler’s check", [4], "cheque de viajero"],
  ["U.S. Treasury bill (T-bill)", [4], "letra del Tesoro de EE. UU. (T-bill)"],
  ["adjustable-rate mortgage (ARM)", [5], "hipoteca de tasa ajustable (ARM)"],
  ["adjustment period", [5], "período de ajuste"],
  ["anchoring", [5], "anclaje"],
  ["balloon-payment mortgage", [5], "hipoteca con pago global final"],
  ["biweekly mortgage", [5], "hipoteca quincenal"],
  ["buydown", [5], "reducción de tasa prepagada"],
  ["capitalized cost", [5], "costo capitalizado"],
  ["closed-end lease", [5], "arrendamiento cerrado"],
  ["closing costs", [5], "costos de cierre"],
  ["condominium (condo)", [5], "condominio"],
  ["contingency clause", [5], "cláusula de contingencia"],
  ["conventional mortgage", [5], "hipoteca convencional"],
  ["convertible ARM", [5], "hipoteca de tasa ajustable convertible"],
  ["cooperative apartment (co-op)", [5], "apartamento cooperativo"],
  ["depreciation", [5], "depreciación"],
  ["down payment", [5], "pago inicial"],
  ["earnest money deposit", [5], "depósito de garantía"],
  ["FHA mortgage insurance", [5], "seguro hipotecario de la FHA"],
  ["fixed-rate mortgage", [5], "hipoteca de tasa fija"],
  ["foreclosure", [5], "ejecución hipotecaria"],
  ["graduated-payment mortgage", [5], "hipoteca de pagos graduados"],
  ["growing-equity mortgage", [5], "hipoteca de capital creciente"],
  ["homeowner’s insurance", [5], "seguro de propietario de vivienda"],
  ["index rate", [5], "tasa índice"],
  ["interest-only mortgage", [5], "hipoteca de solo intereses"],
  ["interest rate cap", [5], "límite de tasa de interés"],
  ["lease", [5], "arrendamiento"],
  ["loan-to-value ratio", [5], "relación préstamo-valor"],
  ["margin", [5], "margen"],
  ["money factor", [5], "factor monetario"],
  ["mortgage banker", [5], "banquero hipotecario"],
  ["mortgage broker", [5], "corredor hipotecario"],
  ["mortgage loan", [5], "préstamo hipotecario"],
  ["mortgage points", [5], "puntos hipotecarios"],
  ["Multiple Listing Service (MLS)", [5], "Servicio de Listado Múltiple (MLS)"],
  ["negative amortization", [5], "amortización negativa"],
  ["open-end (finance) lease", [5], "arrendamiento abierto (financiero)"],
  ["payment cap", [5], "límite de pago"],
  ["PITI", [5], "PITI (capital, intereses, impuestos y seguro)"],
  ["prequalification", [5], "precalificación"],
  ["private mortgage insurance (PMI)", [5], "seguro hipotecario privado (PMI)"],
  ["property taxes", [5], "impuestos sobre la propiedad"],
  ["purchase option", [5], "opción de compra"],
  ["Real Estate Settlement Procedures Act (RESPA)", [5], "Ley de Procedimientos de Liquidación de Bienes Raíces (RESPA)"],
  ["real estate short sale", [5], "venta corta de bienes raíces"],
  ["rental contract lease agreement", [5], "contrato de alquiler o arrendamiento"],
  ["residual value", [5], "valor residual"],
  ["sales contract", [5], "contrato de compraventa"],
  ["shared-appreciation mortgage", [5], "hipoteca de plusvalía compartida"],
  ["title check", [5], "verificación de título"],
  ["two-step ARM", [5], "hipoteca de tasa ajustable de dos etapas"],
  ["VA loan guarantees", [5], "garantías de préstamo del VA"],
  ["affinity card", [6], "tarjeta de afinidad"],
  ["annual percentage rate (APR)", [6], "tasa de porcentaje anual (APR)"],
  ["average daily balance (ADB) method", [6], "método del saldo diario promedio (ADB)"],
  ["balance transfer", [6], "transferencia de saldo"],
  ["bank credit card", [6], "tarjeta de crédito bancaria"],
  ["base rate", [6], "tasa base"],
  ["cash advance", [6], "adelanto en efectivo"],
  ["credit bureau", [6], "buró de crédito"],
  ["credit counselor", [6], "asesor de crédito"],
  ["credit investigation", [6], "investigación de crédito"],
  ["credit limit", [6], "límite de crédito"],
  ["credit scoring", [6], "calificación crediticia"],
  ["credit statement", [6], "estado de cuenta de crédito"],
  ["debt safety ratio", [6], "índice de seguridad de la deuda"],
  ["grace period", [6], "período de gracia"],
  ["home equity credit line (HELOC)", [6], "línea de crédito sobre el valor líquido de la vivienda (HELOC)"],
  ["line of credit", [6], "línea de crédito"],
  ["minimum monthly payment", [6], "pago mínimo mensual"],
  ["open account credit", [6], "crédito en cuenta abierta"],
  ["overdraft protection line", [6], "línea de protección contra sobregiros"],
  ["personal bankruptcy", [6], "bancarrota personal"],
  ["prepaid card", [6], "tarjeta prepagada"],
  ["retail charge card", [6], "tarjeta de cargo de tienda"],
  ["revolving lines of credit", [6], "líneas de crédito rotativo"],
  ["reward (co-branded) credit card", [6], "tarjeta de crédito de recompensas (de marca compartida)"],
  ["secured (collateralized) credit cards", [6], "tarjetas de crédito garantizadas"],
  ["straight bankruptcy", [6], "bancarrota por liquidación"],
  ["student credit card", [6], "tarjeta de crédito para estudiantes"],
  ["unsecured personal credit line", [6], "línea de crédito personal sin garantía"],
  ["Wage Earner Plan", [6], "plan para asalariados"],
  ["529 college savings plan", [7], "plan de ahorro universitario 529"],
  ["add-on method", [7], "método de interés agregado"],
  ["captive finance company", [7], "financiera cautiva"],
  ["cash value (of life insurance)", [7], "valor en efectivo (del seguro de vida)"],
  ["chattel mortgage", [7], "hipoteca mobiliaria"],
  ["collateral note", [7], "pagaré con garantía"],
  ["collateral", [7], "garantía"],
  ["consumer finance company", [7], "compañía financiera de consumo"],
  ["consumer loans", [7], "préstamos de consumo"],
  ["credit life (or disability) insurance", [7], "seguro de vida (o de discapacidad) sobre crédito"],
  ["discount method", [7], "método de descuento"],
  ["installment loan", [7], "préstamo a plazos"],
  ["interim financing", [7], "financiamiento provisional"],
  ["lien", [7], "gravamen"],
  ["loan application", [7], "solicitud de préstamo"],
  ["loan disclosure statement", [7], "declaración de divulgación del préstamo"],
  ["loan rollover", [7], "renovación del préstamo"],
  ["prepayment penalty", [7], "penalización por pago anticipado"],
  ["Rule of 78s (sum-of-the-digits method)", [7], "regla del 78 (método de la suma de dígitos)"],
  ["sales finance company", [7], "compañía de financiamiento de ventas"],
  ["simple interest method", [7], "método de interés simple"],
  ["single-payment loan", [7], "préstamo de pago único"],
  ["beneficiary", [8], "beneficiario"],
  ["cash value", [8], "valor en efectivo"],
  ["convertibility", [8], "convertibilidad"],
  ["credit life insurance", [8], "seguro de vida sobre crédito"],
  ["decreasing term policy", [8], "póliza a término decreciente"],
  ["disability clause", [8], "cláusula de discapacidad"],
  ["group life insurance", [8], "seguro de vida grupal"],
  ["guaranteed purchase option", [8], "opción de compra garantizada"],
  ["industrial life insurance (home service life insurance)", [8], "seguro de vida industrial (seguro de vida con servicio a domicilio)"],
  ["insurance policy", [8], "póliza de seguro"],
  ["life insurance policy illustration", [8], "ilustración de póliza de seguro de vida"],
  ["loss control", [8], "control de pérdidas"],
  ["loss prevention", [8], "prevención de pérdidas"],
  ["mortgage life insurance", [8], "seguro de vida hipotecario"],
  ["multiple indemnity clause", [8], "cláusula de indemnización múltiple"],
  ["multiple-of-earnings method", [8], "método de múltiplo de ingresos"],
  ["needs analysis method", [8], "método de análisis de necesidades"],
  ["nonforfeiture right", [8], "derecho de no caducidad"],
  ["participating policy", [8], "póliza con participación"],
  ["policy loan", [8], "préstamo sobre póliza"],
  ["portability", [8], "portabilidad"],
  ["premium offset", [8], "compensación de primas"],
  ["renewability", [8], "renovabilidad"],
  ["risk assumption", [8], "asunción del riesgo"],
  ["risk avoidance", [8], "evitación del riesgo"],
  ["Social Security survivor’s benefits", [8], "beneficios de sobreviviente del Seguro Social"],
  ["straight term policy", [8], "póliza a término nivelado"],
  ["term life insurance", [8], "seguro de vida a término"],
  ["underwriting", [8], "suscripción"],
  ["universal life insurance", [8], "seguro de vida universal"],
  ["variable life insurance", [8], "seguro de vida variable"],
  ["whole life insurance", [8], "seguro de vida entera"],
  ["Blue Cross/Blue Shield plans", [9], "planes Blue Cross/Blue Shield"],
  ["community rating approach to health insurance premium pricing", [9], "tarificación comunitaria de primas de seguro médico"],
  ["comprehensive major medical insurance", [9], "seguro médico mayor integral"],
  ["Consolidated Omnibus Budget Reconciliation Act (COBRA)", [9], "Ley Ómnibus Consolidada de Reconciliación Presupuestaria (COBRA)"],
  ["coordination of benefits provision", [9], "disposición de coordinación de beneficios"],
  ["deductible", [9], "deducible"],
  ["disability income insurance", [9], "seguro de ingresos por discapacidad"],
  ["exclusive provider organization (EPO)", [9], "organización de proveedores exclusivos (EPO)"],
  ["flexible spending account (FSA)", [9], "cuenta de gastos flexibles (FSA)"],
  ["group health insurance", [9], "seguro médico grupal"],
  ["group HMO", [9], "HMO grupal"],
  ["guaranteed renewability", [9], "renovabilidad garantizada"],
  ["health maintenance organization (HMO)", [9], "organización para el mantenimiento de la salud (HMO)"],
  ["health reimbursement account (HRA)", [9], "cuenta de reembolso de salud (HRA)"],
  ["health savings account (HSA)", [9], "cuenta de ahorros para la salud (HSA)"],
  ["indemnity (fee-for-service) plan", [9], "plan de indemnización (pago por servicio)"],
  ["individual practice association (IPA)", [9], "asociación de práctica individual (IPA)"],
  ["internal limits", [9], "límites internos"],
  ["long-term care", [9], "cuidado a largo plazo"],
  ["major medical plan", [9], "plan médico mayor"],
  ["managed care plan", [9], "plan de atención administrada"],
  ["Medicaid", [9], "Medicaid"],
  ["Medicare", [9], "Medicare"],
  ["Medicare Advantage plans", [9], "planes Medicare Advantage"],
  ["optional renewability", [9], "renovabilidad opcional"],
  ["participation (co-insurance) clause", [9], "cláusula de participación (coseguro)"],
  ["Patient Protection and Affordable Care Act and Reconciliation Act of 2010 (ACA)", [9], "Ley de Protección al Paciente y Cuidado de Salud Asequible y Ley de Reconciliación de 2010 (ACA)"],
  ["point-of-service (POS) plan", [9], "plan de punto de servicio (POS)"],
  ["pre-existing condition clause", [9], "cláusula de condiciones preexistentes"],
  ["preferred provider organization (PPO)", [9], "organización de proveedores preferidos (PPO)"],
  ["prescription drug coverage", [9], "cobertura de medicamentos recetados"],
  ["supplementary medical insurance (SMI)", [9], "seguro médico complementario (SMI)"],
  ["waiting period", [9], "período de espera"],
  ["workers’ compensation insurance", [9], "seguro de compensación laboral"],
  ["actual cash value", [10], "valor real en efectivo"],
  ["automobile insurance plan", [10], "plan de seguro de automóvil"],
  ["bodily injury liability losses", [10], "pérdidas por responsabilidad civil por lesiones corporales"],
  ["captive agent", [10], "agente cautivo"],
  ["claims adjustor", [10], "ajustador de reclamos"],
  ["co-insurance", [10], "coseguro"],
  ["collision insurance", [10], "seguro contra colisión"],
  ["comprehensive automobile insurance", [10], "seguro de automóvil a todo riesgo"],
  ["comprehensive policy", [10], "póliza integral"],
  ["financial responsibility laws", [10], "leyes de responsabilidad financiera"],
  ["independent agent", [10], "agente independiente"],
  ["liability insurance", [10], "seguro de responsabilidad civil"],
  ["named peril policy", [10], "póliza de riesgos nombrados"],
  ["negligence", [10], "negligencia"],
  ["no-fault automobile insurance", [10], "seguro de automóvil sin culpa"],
  ["peril", [10], "peligro"],
  ["personal automobile policy (PAP)", [10], "póliza de automóvil personal (PAP)"],
  ["personal liability umbrella policy", [10], "póliza paraguas de responsabilidad civil personal"],
  ["personal property floater (PPF)", [10], "cobertura adicional para bienes personales (PPF)"],
  ["principle of indemnity", [10], "principio de indemnización"],
  ["property damage liability losses", [10], "pérdidas por responsabilidad civil por daños a la propiedad"],
  ["property insurance", [10], "seguro de propiedad"],
  ["replacement cost", [10], "costo de reposición"],
  ["right of subrogation", [10], "derecho de subrogación"],
  ["underinsured motorists coverage", [10], "cobertura contra conductores con seguro insuficiente"],
  ["uninsured motorists coverage", [10], "cobertura contra conductores sin seguro"],
  ["annual stockholders’ report", [11], "informe anual a los accionistas"],
  ["arbitration", [11], "arbitraje"],
  ["ask price", [11], "precio de venta"],
  ["asset allocation", [11], "asignación de activos"],
  ["bear market", [11], "mercado bajista"],
  ["bid price", [11], "precio de compra"],
  ["bull market", [11], "mercado alcista"],
  ["day trader", [11], "operador intradía"],
  ["discount broker", [11], "corredor de descuento"],
  ["diversification", [11], "diversificación"],
  ["Dow Jones Industrial Average (DJIA)", [11], "Promedio Industrial Dow Jones (DJIA)"],
  ["Dow Jones Wilshire 5000 index", [11], "índice Dow Jones Wilshire 5000"],
  ["fractional stock trades", [11], "operaciones con acciones fraccionadas"],
  ["full-service broker", [11], "corredor de servicio completo"],
  ["investing", [11], "invertir"],
  ["investment plan", [11], "plan de inversión"],
  ["limit order", [11], "orden limitada"],
  ["market order", [11], "orden de mercado"],
  ["National Association of Securities Dealers (NASD)", [11], "Asociación Nacional de Agentes de Valores (NASD)"],
  ["NYSE index", [11], "índice NYSE"],
  ["odd lot", [11], "lote irregular"],
  ["online broker", [11], "corredor en línea"],
  ["portfolio", [11], "cartera"],
  ["prospectus", [11], "prospecto"],
  ["rate of return", [11], "tasa de rendimiento"],
  ["risk averse", [11], "adverso al riesgo"],
  ["round lot", [11], "lote redondo"],
  ["Securities and Exchange Commission (SEC)", [11], "Comisión de Bolsa y Valores (SEC)"],
  ["Securities Investor Protection Corporation (SIPC)", [11], "Corporación de Protección al Inversionista en Valores (SIPC)"],
  ["securities markets", [11], "mercados de valores"],
  ["short sale", [11], "venta en corto"],
  ["speculating", [11], "especular"],
  ["Standard & Poor’s (S&P) indexes", [11], "índices Standard & Poor’s (S&P)"],
  ["stockbroker (account executive, financial consultant)", [11], "corredor de bolsa (ejecutivo de cuenta, consultor financiero)"],
  ["stop-loss (stop order)", [11], "orden de límite de pérdidas (orden stop)"],
  ["accrued interest", [12], "interés acumulado"],
  ["agency bond", [12], "bono de agencia"],
  ["beta", [12], "beta"],
  ["blue-chip stock", [12], "acción de primera línea"],
  ["book value", [12], "valor en libros"],
  ["business risk", [12], "riesgo empresarial"],
  ["call feature", [12], "cláusula de rescate anticipado"],
  ["clean price", [12], "precio limpio"],
  ["conversion premium", [12], "prima de conversión"],
  ["conversion privilege", [12], "privilegio de conversión"],
  ["conversion ratio", [12], "tasa de conversión"],
  ["conversion value", [12], "valor de conversión"],
  ["corporate bond", [12], "bono corporativo"],
  ["coupon", [12], "cupón"],
  ["current yield", [12], "rendimiento corriente"],
  ["cyclical stock", [12], "acción cíclica"],
  ["debenture", [12], "obligación sin garantía"],
  ["defensive stock", [12], "acción defensiva"],
  ["dirty (full) price", [12], "precio sucio (completo)"],
  ["discount bond", [12], "bono con descuento"],
  ["dividend reinvestment plan (DRP)", [12], "plan de reinversión de dividendos (DRP)"],
  ["dividend yield", [12], "rendimiento por dividendos"],
  ["dollar cost averaging", [12], "promedio de costo en dólares"],
  ["earnings per share (EPS)", [12], "ganancias por acción (EPS)"],
  ["equipment trust certificate", [12], "certificado de fideicomiso de equipo"],
  ["event risk", [12], "riesgo de evento"],
  ["financial risk", [12], "riesgo financiero"],
  ["fixed-income securities", [12], "valores de renta fija"],
  ["fully taxable equivalent yield", [12], "rendimiento equivalente totalmente gravable"],
  ["general obligation bond", [12], "bono de obligación general"],
  ["growth stock", [12], "acción de crecimiento"],
  ["income stock", [12], "acción de ingresos"],
  ["interest rate risk", [12], "riesgo de tasa de interés"],
  ["junk bond", [12], "bono basura"],
  ["large-cap stock", [12], "acción de gran capitalización"],
  ["liquidity risk", [12], "riesgo de liquidez"],
  ["market risk", [12], "riesgo de mercado"],
  ["mid-cap stock", [12], "acción de mediana capitalización"],
  ["mortgage-backed securities", [12], "valores respaldados por hipotecas"],
  ["mortgage bond", [12], "bono hipotecario"],
  ["municipal bond", [12], "bono municipal"],
  ["net profit margin", [12], "margen de utilidad neta"],
  ["premium bond", [12], "bono con prima"],
  ["price/earnings (P/E) ratio", [12], "relación precio/ganancias (P/E)"],
  ["proxy", [12], "poder de representación"],
  ["purchasing power risk", [12], "riesgo de poder adquisitivo"],
  ["required rate of return", [12], "tasa de rendimiento requerida"],
  ["residual owners", [12], "propietarios residuales"],
  ["return on equity (ROE)", [12], "rendimiento sobre el capital (ROE)"],
  ["revenue bond", [12], "bono de ingresos"],
  ["risk-free rate of return", [12], "tasa de rendimiento libre de riesgo"],
  ["serial obligation", [12], "obligación en serie"],
  ["sinking fund", [12], "fondo de amortización"],
  ["small-cap stock", [12], "acción de pequeña capitalización"],
  ["speculative stock", [12], "acción especulativa"],
  ["stock dividends", [12], "dividendos en acciones"],
  ["tech stock", [12], "acción tecnológica"],
  ["Treasury bond", [12], "bono del Tesoro"],
  ["Treasury inflation-indexed bond", [12], "bono del Tesoro indexado a la inflación"],
  ["yield to maturity", [12], "rendimiento al vencimiento"],
  ["zero coupon bond", [12], "bono cupón cero"],
  ["12b-1 fee", [13], "comisión 12b-1"],
  ["alpha", [13], "alfa"],
  ["automatic investment plan", [13], "plan de inversión automática"],
  ["automatic reinvestment plan", [13], "plan de reinversión automática"],
  ["back-end load", [13], "comisión de salida"],
  ["closed-end investment company", [13], "sociedad de inversión cerrada"],
  ["conversion (exchange) privileges", [13], "privilegios de conversión (intercambio)"],
  ["exchange-traded fund (ETF)", [13], "fondo cotizado en bolsa (ETF)"],
  ["expense ratio", [13], "índice de gastos"],
  ["front-end load", [13], "comisión de entrada"],
  ["general-purpose money fund", [13], "fondo monetario de uso general"],
  ["government securities money fund", [13], "fondo monetario de valores gubernamentales"],
  ["income (income-producing) property", [13], "propiedad generadora de ingresos"],
  ["international fund", [13], "fondo internacional"],
  ["load fund", [13], "fondo con comisión"],
  ["low-load fund", [13], "fondo de comisión baja"],
  ["management fee", [13], "comisión de administración"],
  ["mutual fund", [13], "fondo mutuo"],
  ["net asset value (NAV)", [13], "valor liquidativo (NAV)"],
  ["no-load fund", [13], "fondo sin comisión"],
  ["open-end investment company", [13], "sociedad de inversión abierta"],
  ["pooled diversification", [13], "diversificación mancomunada"],
  ["real estate investment trust (REIT)", [13], "fideicomiso de inversión en bienes raíces (REIT)"],
  ["socially responsible fund (SRF) and environment, social, governance (ESG) fund", [13], "fondo socialmente responsable (SRF) y fondo ambiental, social y de gobernanza (ESG)"],
  ["systematic withdrawal plan", [13], "plan de retiros sistemáticos"],
  ["tax-exempt money fund", [13], "fondo monetario exento de impuestos"],
  ["accumulation period", [14], "período de acumulación"],
  ["annuity certain", [14], "anualidad cierta"],
  ["cash-balance plan", [14], "plan de saldo en efectivo"],
  ["contributory pension plan", [14], "plan de pensiones contributivo"],
  ["deferred annuity", [14], "anualidad diferida"],
  ["defined benefit plan", [14], "plan de beneficios definidos"],
  ["distribution period", [14], "período de distribución"],
  ["Employee Retirement Income Security Act (ERISA) fixed-rate annuity", [14], "Ley de Seguridad de Ingresos de Jubilación de los Empleados (ERISA); anualidad de tasa fija"],
  ["guaranteed-minimum annuity (life annuity with refund)", [14], "anualidad de mínimo garantizado (anualidad vitalicia con reembolso)"],
  ["immediate annuity", [14], "anualidad inmediata"],
  ["individual retirement account (IRA)", [14], "cuenta individual de jubilación (IRA)"],
  ["installment premium annuity contract", [14], "contrato de anualidad con primas a plazos"],
  ["Keogh plan", [14], "plan Keogh"],
  ["life annuity, period certain", [14], "anualidad vitalicia con período cierto"],
  ["life annuity with no refund (pure life)", [14], "anualidad vitalicia sin reembolso (vida pura)"],
  ["noncontributory pension plan", [14], "plan de pensiones no contributivo"],
  ["modified adjusted gross income (MAGI)", [14], "ingreso bruto ajustado modificado (MAGI)"],
  ["nondeductible (after-tax) IRA", [14], "IRA no deducible (después de impuestos)"],
  ["non-qualified annuity", [14], "anualidad no calificada"],
  ["pension protection act", [14], "Ley de Protección de Pensiones"],
  ["profit-sharing plan", [14], "plan de participación en las ganancias"],
  ["qualified annuity", [14], "anualidad calificada"],
  ["qualified pension plan", [14], "plan de pensiones calificado"],
  ["refund annuity", [14], "anualidad con reembolso"],
  ["salary reduction, or 401(k), plan", [14], "plan de reducción salarial o 401(k)"],
  ["single premium annuity contract", [14], "contrato de anualidad de prima única"],
  ["survivorship benefit", [14], "beneficio de sobrevivencia"],
  ["thrift and savings plans", [14], "planes de ahorro"],
  ["traditional (deductible) IRA", [14], "IRA tradicional (deducible)"],
  ["variable annuity", [14], "anualidad variable"],
  ["vested rights", [14], "derechos adquiridos"],
  ["administrator", [15], "administrador"],
  ["annual exclusions", [15], "exclusiones anuales"],
  ["applicable exclusion amount (AEA)", [15], "monto de exclusión aplicable (AEA)"],
  ["beneficiaries", [15], "beneficiarios"],
  ["codicil", [15], "codicilo"],
  ["community property", [15], "bienes gananciales"],
  ["durable power of attorney for financial matters", [15], "poder notarial duradero para asuntos financieros"],
  ["durable power of attorney for health care", [15], "poder notarial duradero para atención médica"],
  ["estate planning", [15], "planificación patrimonial"],
  ["estate tax", [15], "impuesto sobre el patrimonio"],
  ["ethical wills", [15], "testamentos éticos"],
  ["executor", [15], "albacea"],
  ["gift splitting", [15], "división de donaciones"],
  ["gift tax", [15], "impuesto sobre donaciones"],
  ["grantor", [15], "fideicomitente"],
  ["gross estate", [15], "patrimonio bruto"],
  ["intestacy", [15], "sucesión intestada"],
  ["irrevocable life insurance trust", [15], "fideicomiso irrevocable de seguro de vida"],
  ["irrevocable living trust", [15], "fideicomiso en vida irrevocable"],
  ["joint tenancy", [15], "copropiedad conjunta"],
  ["letter of last instructions", [15], "carta de últimas instrucciones"],
  ["living (inter-vivos) trust", [15], "fideicomiso en vida (inter vivos)"],
  ["living will", [15], "testamento vital"],
  ["pour-over will", [15], "testamento de transferencia al fideicomiso"],
  ["probate estate", [15], "patrimonio sujeto a sucesión"],
  ["probate process", [15], "proceso sucesorio"],
  ["revocable living trust", [15], "fideicomiso en vida revocable"],
  ["right of survivorship", [15], "derecho de supervivencia"],
  ["tenancy by the entirety", [15], "tenencia conyugal"],
  ["tenancy in common", [15], "tenencia en común"],
  ["testamentary trust", [15], "fideicomiso testamentario"],
  ["testator", [15], "testador"],
  ["trust", [15], "fideicomiso"],
  ["trustee", [15], "fiduciario"],
  ["unified rate schedule", [15], "tabla de tasas unificada"],
  ["unified tax credit", [15], "crédito fiscal unificado"],
  ["will", [15], "testamento"],
];
// ← The book's name. You can also rename it any time on the Book page (Manage cards → Edit);
//   the rename is kept, because the book is recognised by its internal key, not its title.
const BUS250_BOOK_TITLE = 'BUS 250';
const BUS250_BOOK_KEY   = 'bus250';
const BUS250_CHAPTERS = BUS250_CHAPTER_HEADERS.map(h=>h.replace(/^Chapter\s*\d+\s*[-–—:]\s*/i,'').trim());
const isAcronym = s => /^[A-Z0-9&\-\/.]{2,}s?$/.test(s);
const BUS250_INDEX = new Map();
const BUS250_PHRASES = [];
(function buildBus250Index(){
  const seenPhrase=new Set();
  for(const [term,chapters,es] of BUS250_TERMS){
    const entry={term,chapters,es};
    const keys=new Set([termKey(term), termKey(term.replace(/\s*\([^)]*\)\s*/g,' '))]);
    const acronyms=(term.match(/\(([^)]+)\)/g)||[]).map(p=>p.slice(1,-1).trim()).filter(isAcronym);
    if(isAcronym(term)) acronyms.push(term);
    acronyms.forEach(a=>keys.add(termKey(a)));
    for(const k of keys){
      if(!k) continue;
      const list=BUS250_INDEX.get(k)||[];
      if(!list.includes(entry)) list.push(entry);
      BUS250_INDEX.set(k,list);
      const phraseOk = k.includes(' ') || acronyms.some(a=>termKey(a)===k);
      if(phraseOk && !seenPhrase.has(k)){ seenPhrase.add(k); BUS250_PHRASES.push(k); }
    }
  }
  BUS250_PHRASES.sort((a,b)=>b.length-a.length);
})();
// Returns an array of matching entries, or null.
//  - exact match on the whole text first;
//  - when `fromTitle` (a YouTube video title like "Payday Loan | ASL Business Signs"), also tries
//    each " | " / " - " segment, then the longest multi-word term / acronym found as whole words.
//    Single common words ("will", "trust", "peak") are never guessed from inside a longer title.
function findBus250(text, fromTitle=false){
  const k=termKey(text);
  if(!k) return null;
  if(BUS250_INDEX.has(k)) return BUS250_INDEX.get(k);
  if(!fromTitle) return null;
  for(const seg of String(text).split(/\s[|\-–—:•·]\s|\||\s[–—]\s/)){
    const sk=termKey(seg);
    if(sk && BUS250_INDEX.has(sk)) return BUS250_INDEX.get(sk);
  }
  const reEsc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  for(const p of BUS250_PHRASES){
    if(new RegExp('(^|[^a-z0-9])'+reEsc(p)+'($|[^a-z0-9])').test(k)) return BUS250_INDEX.get(p);
  }
  return null;
}
function bus250Chapters(hit){ return [...new Set(hit.flatMap(e=>e.chapters))].sort((a,b)=>a-b); }
async function fetchYoutubeTitle(videoId){
  videoId=extractYtId(videoId);
  if(!videoId) return '';
  try{
    const res=await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent('https://www.youtube.com/watch?v='+videoId)}&format=json`);
    if(!res.ok) return '';
    const data=await res.json();
    return data.title||'';
  }catch(e){ return ''; }
}
// Select the given values in a built-in chip field (topic / cat). Auto-creates any value that
// isn't an option yet (same as the "+" button). Never touches a field the admin already filled.
// additive=true (used when a pasted video is moved into an EXISTING sign): also adds values
// that are still missing even if the field already has some — never removes anything.
async function fillChipValues(fieldKey, values, additive=false){
  values=[...new Set(values.filter(Boolean))];
  if(!values.length) return false;
  const chipsEl=document.getElementById('chips_'+fieldKey);
  if(!chipsEl || (!additive && chipsEl.querySelector('.ms-chip.on'))) return false;
  const {arr,col}=builtinFieldByKey(fieldKey);
  const missing=values.filter(v=>!arr.some(x=>x.value===v));
  for(const v of missing){
    const newDoc=await addValue(col,v);
    if(newDoc){ arr.push(newDoc); regeneratePublicSnapshot(); }
  }
  if(missing.length) buildModalFields($.WORDS.find(x=>x.id===$.editingId)||{});
  let any=false;
  document.getElementById('chips_'+fieldKey)?.querySelectorAll('.ms-chip').forEach(chip=>{
    if(values.includes(chip.textContent) && !chip.classList.contains('on')){ chip.click(); any=true; }
  });
  return any;
}
function findBus250Book(cf){
  return booksOf(cf).find(b=>b.key===BUS250_BOOK_KEY) ||
         booksOf(cf).find(b=>squash(b.title)===BUS250_BOOK_KEY);
}
// "Chapter 7" / "BUS 250 Chapter 7" → 7
function chapterNumOf(v){ const m=/chapter\s*(\d+)\b/i.exec(String(v||'')); return m?Number(m[1]):null; }
// Only chapter cards that are already inside the BUS 250 book count — chapters of your
// other books are never reused or moved.
function bus250ChapterOpt(cf,book,n){
  return $.CUSTOM_OPTIONS.find(o=>o.fieldId===cf.id && o.bookId===book.id && chapterNumOf(o.value)===n) || null;
}
let _bus250Busy=null, _bus250Warned=false;
async function ensureBus250Book(){
  if(!$.isAdmin) return null;
  if(_bus250Busy) return _bus250Busy;
  _bus250Busy=(async()=>{
    const cf=bus250BookField();
    if(!cf){
      if(!_bus250Warned){ _bus250Warned=true; showToast('⚠ Category "'+BUS250_FIELD_NAME+'" not found — BUS 250 chapters can\'t be auto-filled.'); }
      return null;
    }
    let changed=false;
    let book=findBus250Book(cf);
    if(!book){
      const list=booksOf(cf);
      book={id:'book_'+BUS250_BOOK_KEY, key:BUS250_BOOK_KEY, title:BUS250_BOOK_TITLE, cover:'', order:list.length};
      if(!await saveBooks(cf.id,[...list,book])) return null;
      changed=true;
    }
    for(let n=1;n<=BUS250_CHAPTER_HEADERS.length;n++){
      if(bus250ChapterOpt(cf,book,n)) continue;
      // Option values must be unique inside a category (a sign stores the text), so if another
      // book already has a "Chapter n" card, this one is called "BUS 250 Chapter n" instead.
      let value='Chapter '+n;
      if($.CUSTOM_OPTIONS.some(o=>o.fieldId===cf.id && o.value.toLowerCase()===value.toLowerCase())) value=BUS250_BOOK_TITLE+' Chapter '+n;
      try{
        const data={fieldId:cf.id, value, bookId:book.id, order:n};
        const ref=await addDoc(collection(db,'customFieldOptions'),data);
        $.CUSTOM_OPTIONS.push({id:ref.id,...data}); changed=true;
      }catch(err){ console.error(err); }
    }
    if(changed){
      regeneratePublicSnapshot(); buildFilterPanel();
      if(typeof renderOptionsPanel==='function' && document.getElementById('pageAdmin')?.classList.contains('active')) renderOptionsPanel();
      if(document.getElementById('editModal')?.classList.contains('show')) buildModalFields($.WORDS.find(x=>x.id===$.editingId)||{});
    }
    return {cf,book};
  })();
  try{ return await _bus250Busy; } finally{ _bus250Busy=null; }
}
// Tick "Chapter N" for every chapter the word belongs to (e.g. annuity → Chapter 2 + Chapter 14).
async function fillBus250Book(chapters, additive=false){
  const res=await ensureBus250Book(); if(!res) return false;
  const {cf,book}=res;
  const chipsEl=document.getElementById('chips_cf_'+cf.id);
  const single=cf.type==='singleselect';
  // additive: a chapter that's still missing is ticked even if another chapter is already
  // ticked (multi-select only — a single-select field is only filled when it's empty).
  if(!chipsEl || ((!additive || single) && chipsEl.querySelector('.ms-chip.on'))) return false;
  const wanted=chapters.map(n=>bus250ChapterOpt(cf,book,n)?.value).filter(Boolean);
  let any=false;
  for(const chip of chipsEl.querySelectorAll('.ms-chip')){
    if(wanted.includes(chip.textContent) && !chip.classList.contains('on')){ chip.click(); any=true; if(single) break; }
  }
  return any;
}
// Non-BUS250 words: only an EXACT keyword hit in the older tables (no more substring guessing).
function exactKeywordLookup(text, table){
  const k=termKey(text);
  if(!k) return [];
  return Object.keys(table).filter(name=>table[name].some(kw=>termKey(kw)===k));
}
async function suggestTopicFromInputs(){ await suggestFieldsFromInputs(); }
async function suggestCategoryFromInputs(){ await suggestFieldsFromInputs(); }
let _suggestRunning=false;
// opts.additive — add missing Topic/Category/Chapter values even if some are already ticked
// opts.altName  — second name to try (e.g. the YouTube title) when the English name has no match
async function suggestFieldsFromInputs(opts={}){
  const additive=!!(opts&&opts.additive);
  if(_suggestRunning){
    if(!additive) return;
    while(_suggestRunning) await new Promise(r=>setTimeout(r,100)); // a merge must not be skipped
  }
  _suggestRunning=true;
  try{
    const name=document.getElementById('fEn')?.value.trim()||'';
    const coreName=name.split(/\s[|\-–—:•·]\s|\||\s[–—]\s/)[0].trim();
    if(meaningNum(coreName)>1){
      // Adding a video to an existing numbered sign: it already has its own values — change nothing.
      if(additive) return [];
      const filled=await copyFromOriginalMeaning(coreName);
      if(filled.length && !opts.quiet) showToast(`${filled.join(', ')} copied from “${meaningBase(coreName)}” — please check before saving`, 7000);
      return filled;
    }
    let hit=findBus250(name,true); // also works when the name is a full video title, e.g. "Down Payment | ASL"
    if(!hit && opts && opts.altName) hit=findBus250(opts.altName,true);
    const filled=[];
    if(hit){
      const chapters=bus250Chapters(hit);
      const topics=chapters.map(n=>BUS250_CHAPTERS[n-1]);
      const cats=topics.map(t=>CHAPTER_TO_CATEGORY[t]);
      if(await fillChipValues('topic',topics,additive)) filled.push('Topic');
      if(await fillChipValues('cat',cats,additive)) filled.push('Category');
      if(await fillBus250Book(chapters,additive)) filled.push('Chapter');
    } else if(name){
      if(await fillChipValues('topic',exactKeywordLookup(name,TOPIC_KEYWORDS),additive)) filled.push('Topic');
      if(await fillChipValues('cat',exactKeywordLookup(name,CATEGORY_KEYWORDS),additive)) filled.push('Category');
    }
    if(await suggestSpanishFromInputs()) filled.push('Spanish');
    if(filled.length) showToast(`${filled.join(', ')} auto-filled${hit?' from BUS250 glossary':''} — please check before saving`);
  } finally { _suggestRunning=false; }
}
// "ACCIDENT 4" → copy Topic / Category / Chapter / Spanish from ACCIDENT, the sign without a
// number (never from ACCIDENT 2 / 3, so a meaning can't land in another meaning's chapter). Only fields that
// are still empty are filled; nothing the admin already picked is changed.
async function copyFromOriginalMeaning(coreName){
  const k=termKey(meaningBase(coreName));
  const sibs=$.WORDS.filter(x=>meaningKey(x)===k && String(x.id)!==String($.editingId))
    .sort((a,b)=>meaningNum(a.en)-meaningNum(b.en));
  if(!sibs.length) return [];
  const orig=sibs[0]; // the sign without a number (or the lowest number if that one is gone)
  const pick=field=>{ const v=orig[field]; return Array.isArray(v)?v.filter(Boolean):(v?[v]:[]); };
  const filled=[];
  if(await fillChipValues('topic',pick('topic'))) filled.push('Topic');
  if(await fillChipValues('cat',pick('cat'))) filled.push('Category');
  const cf=bus250BookField();
  if(cf){
    const want=pick('cf_'+cf.id);
    const chipsEl=document.getElementById('chips_cf_'+cf.id);
    if(want.length && chipsEl && !chipsEl.querySelector('.ms-chip.on')){
      let any=false;
      for(const chip of chipsEl.querySelectorAll('.ms-chip')){
        if(want.includes(chip.textContent) && !chip.classList.contains('on')){ chip.click(); any=true; if(cf.type==='singleselect') break; }
      }
      if(any) filled.push('Chapter');
    }
  }
  const esEl=document.getElementById('fEs');
  const es=String(orig.es||'').trim();
  if(esEl && !esEl.value.trim() && es){ esEl.value=es; filled.push('Spanish'); }
  return filled;
}
// Fills fEs only while it's still empty (never overwrites an admin's own text):
//   1) BUS250 glossary  2) older business glossary  3) online machine translation (MyMemory).
async function suggestSpanishFromInputs(){
  const enEl=document.getElementById('fEn');
  const esEl=document.getElementById('fEs');
  if(!enEl || !esEl || esEl.value.trim()) return false;
  const en=enEl.value.trim(); if(!en) return false;
  const hit=findBus250(en,true);
  let es=hit ? hit[0].es : '';
  if(!es){
    const key=en.toLowerCase().replace(/\s*\([^)]*\)\s*/g,' ').replace(/\s+/g,' ').trim();
    es=BUSINESS_ES_GLOSSARY[key]||'';
  }
  if(!es){
    try{
      const q=en.toLowerCase();
      const res=await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(q)}&langpair=en|es`);
      if(res.ok){
        const data=await res.json();
        const t=String(data?.responseData?.translatedText||'').trim();
        if(t && !/MYMEMORY|QUERY LENGTH|INVALID/i.test(t) && t.toLowerCase()!==q) es=t.toLowerCase();
      }
    }catch(e){ /* offline / blocked → admin types it manually */ }
    // The admin may have typed in the meantime — don't clobber it.
    if(!es || esEl.value.trim() || enEl.value.trim()!==en) return false;
  }
  esEl.value=es;
  return true;
}
document.getElementById('fEn')?.addEventListener('blur', suggestFieldsFromInputs);
// Paste a YouTube link → if the English name is still empty, the video's title is put there
// (exactly as it is on YouTube), then Topic / Category / Chapter (under BUS250) / Spanish are matched.
// While ADDING a sign, the same step also checks whether that word (or that exact video) is
// already in the dictionary — if so, the "already in the dictionary" dialog opens first.
async function onHowVideoEntered(input){
  const raw=input.value.trim();
  const videoId=extractYtId(raw);
  let ytTitle='';
  if(raw){
    const fEnEl=document.getElementById('fEn');
    if(fEnEl && !fEnEl.value.trim()){
      ytTitle=await fetchYoutubeTitle(raw);
      if(ytTitle && !fEnEl.value.trim()){ fEnEl.value=ytTitle; window.checkSignDataMatch?.(); }
    }
  }
  if(document.getElementById('dupSignModal')?.classList.contains('show')) return; // already asking
  if(!$.editingId && YT_ID_RE.test(videoId) && await maybeAskDuplicate(input, videoId, ytTitle)) return;
  suggestFieldsFromInputs();
}
document.getElementById('fVidHowList')?.addEventListener('focusout', (e)=>{
  if(e.target.classList.contains('vid-opt-input')) onHowVideoEntered(e.target);
});
document.getElementById('fVidHowList')?.addEventListener('paste', (e)=>{
  if(e.target.classList.contains('vid-opt-input')) setTimeout(()=>onHowVideoEntered(e.target),0);
});
/* ══ ALREADY IN THE DICTIONARY? (add-sign form only) ══
   After a How-to-Sign link is pasted, the English name (usually the YouTube title,
   e.g. "Payday Loan | ASL Business Signs") is compared with every sign's English name
   and "Also called" names, and the video ID with every video already saved.
   Yes → the form switches to editing the existing sign; the pasted video becomes
   Option 1 and the old videos move down. Nothing is written until Save sign. */
let _dupAskedKeys=new Set();
let _dupPending=null;
// Singular ↔ plural of ONE word: expense/expenses, tax/taxes, liability/liabilities,
// half/halves, life/lives. Only real plural endings are tried, so "business"/"busines"
// or "analysis"/"analysi" never count.
function pluralWordEq(a,b){
  if(a===b) return true;
  if(a.length>b.length) [a,b]=[b,a];           // a = shorter (singular), b = longer (plural)
  if(a.length<2) return false;
  if(b===a+'s' && !/(s|ss)$/.test(a)) return true;                       // expense → expenses
  if(b===a+'es' && /(s|x|z|ch|sh|o)$/.test(a)) return true;              // tax → taxes
  if(/[^aeiou]y$/.test(a) && b===a.slice(0,-1)+'ies') return true;      // liability → liabilities
  if(/f$/.test(a) && b===a.slice(0,-1)+'ves') return true;               // half → halves
  if(/fe$/.test(a) && b===a.slice(0,-2)+'ves') return true;              // life → lives
  return false;
}
// Same name except singular/plural, word by word: "fixed expense" ≈ "fixed expenses",
// "account receivable" ≈ "accounts receivable". (Exact matches are handled separately.)
function pluralPhraseEq(x,y){
  const a=String(x||'').split(' '), b=String(y||'').split(' ');
  return a.length===b.length && a.some((w,i)=>w!==b[i]) && a.every((w,i)=>pluralWordEq(w,b[i]));
}
function findExistingSigns(name, videoId){
  const s=String(name||'');
  const full=new Set([termKey(s), termKey(s.replace(/\s*\([^)]*\)\s*/g,' '))].filter(Boolean));
  // A video title like "Payday Loan | ASL Business Signs" → also try just "Payday Loan".
  const first=termKey(s.split(/\s[|\-–—:•·]\s|\||\s[–—]\s/)[0]||'');
  const keysOf=w=>[w.en,...wordAliases(w)].map(termKey).filter(Boolean);
  const others=$.WORDS.filter(w=>String(w.id)!==String($.editingId));
  let tryKeys=[...full];
  let named=others.filter(w=>keysOf(w).some(k=>full.has(k)));
  if(!named.length && first && !full.has(first)){ tryKeys.push(first); named=others.filter(w=>keysOf(w).includes(first)); }
  // Same word with other meanings: typing "ACCIDENT" (or pasting a video titled
  // "Accident | ASL Business Signs") also lists ACCIDENT 2, ACCIDENT 3 …
  const baseKeys=new Set(tryKeys.map(k=>termKey(meaningBase(k))));
  others.forEach(w=>{ if(!named.includes(w) && baseKeys.has(meaningKey(w))) named.push(w); });
  // Nothing exact → singular/plural forms (EXPENSES ↔ EXPENSE).
  let plural=[];
  if(!named.length) plural=others.filter(w=>keysOf(w).some(k=>tryKeys.some(t=>pluralPhraseEq(t,k))));
  const out=[];
  others.forEach(w=>{
    const byPlural=plural.includes(w);
    const byName=named.includes(w)||byPlural;
    const byVideo=!!videoId && ['how','concept','example'].some(t=>vidArr(w,t).some(o=>safeYtId(o.id)===videoId));
    if(byName||byVideo) out.push({w,byName,byPlural,byVideo});
  });
  // Same video first, then same name, then singular/plural.
  return out.sort((a,b)=>(b.byVideo-a.byVideo)||(b.byName-a.byName)||(a.byPlural-b.byPlural));
}
// "same video" / "same name" / "singular/plural of the name you entered"
function dupMatchWhy(m){ return m.byVideo?'same video':(m.byPlural?'singular/plural form':'same name'); }
async function maybeAskDuplicate(input, videoId, ytTitle){
  const name=document.getElementById('fEn')?.value.trim()||'';
  const matches=findExistingSigns(name, videoId);
  if(!matches.length) return false;
  const key=videoId+'|'+matches.map(m=>m.w.id).join(',');
  if(_dupAskedKeys.has(key)) return false;
  _dupAskedKeys.add(key);
  _dupPending={matches, chosenId:matches[0].w.id, row:input.closest('.vid-opt-row-wrap'), videoId, ytTitle:ytTitle||name};
  renderDupSignModal();
  document.getElementById('dupSignModal').classList.add('show');
  return true;
}
function dupVidsHtml(list){
  if(!list.length) return '<div class="dup-field"><span class="empty">No video yet</span></div>';
  return `<div class="dup-vids">${list.map((o,i)=>{
    const id=safeYtId(o.id);
    return `<div class="dup-vid">
      <div class="vid-opt-thumb" onclick="playVidPreview(this,${jsStr(id)})"><img src="https://img.youtube.com/vi/${id}/mqdefault.jpg" alt="" loading="lazy"/><span class="vid-opt-play"><i class="ti ti-player-play-filled"></i></span></div>
      <div class="dup-vid-cap">Option ${i+1}${o.label?' · '+esc(o.label):''}</div>
      ${o.text?`<div class="dup-vid-txt">${esc(o.text)}</div>`:''}
    </div>`;}).join('')}</div>`;
}
function dupSignDetailHtml(w){
  const field=(label,val)=>`<div class="dup-field"><b>${esc(label)}:</b> ${val?esc(val):'<span class="empty">empty — will be filled automatically if possible</span>'}</div>`;
  const join=v=>Array.isArray(v)?v.filter(Boolean).join(', '):(v||'');
  let h=`<div class="dup-name">${esc(w.en||'')}</div>`;
  h+=field('Spanish', w.es);
  const al=wordAliases(w); if(al.length) h+=`<div class="dup-field"><b>Also called:</b> ${esc(al.join(', '))}</div>`;
  allCategoryDefs().forEach(def=>{
    if(def.type==='paragraph') return;
    const v=join(w[def.field]);
    if(v || ['cat','topic'].includes(def.key) || squash(def.name)===squash(BUS250_FIELD_NAME)) h+=field(def.name, v);
  });
  const hand=join(Array.isArray(w.hand)?w.hand:(w.hand?[w.hand]:[]));
  if(hand) h+=`<div class="dup-field"><b>Handshape:</b> ${esc(hand)}</div>`;
  [['how','How to Sign','var(--vhow)'],['concept','Explanation','var(--vconcept)'],['example','Example','var(--vexample)']].forEach(([t,label,color])=>{
    const list=vidArr(w,t);
    const shared=({how:w.desc,concept:w.descConcept,example:w.descExample})[t]||'';
    h+=`<div class="dup-sec"><div class="dup-sec-h" style="color:${color};">● ${label} <span>(${list.length} video${list.length===1?'':'s'})</span></div>
      ${dupVidsHtml(list)}${!list.length&&shared?`<div class="dup-vid-txt" style="margin-top:4px;">${esc(shared)}</div>`:''}</div>`;
  });
  return h;
}
function renderDupSignModal(){
  const p=_dupPending; if(!p) return;
  const cur=p.matches.find(m=>String(m.w.id)===String(p.chosenId))||p.matches[0];
  document.getElementById('dupSignIntro').innerHTML = cur.byVideo
    ? `This exact video is already used in <b>“${esc(cur.w.en)}”</b>. Check below before adding it again.`
    : cur.byPlural
      ? `<b>“${esc(cur.w.en)}”</b> is already in the dictionary — it's the singular/plural form of the name you entered. If it's the same sign, add your video to it instead of making a second entry.`
      : `<b>“${esc(cur.w.en)}”</b> is already in the dictionary. Compare the video you pasted with what's saved now.`;
  const pick=document.getElementById('dupSignPick');
  pick.innerHTML = p.matches.length>1
    ? `<div style="font-size:12px;color:var(--text2);">${p.matches.length} existing signs match — choose which one to compare with:</div>`+
      p.matches.map(m=>`<label><input type="radio" name="dupSignChoice" ${String(m.w.id)===String(p.chosenId)?'checked':''} onchange="dupSignPick(${jsStr(String(m.w.id))})"/>
        <span><b>${esc(m.w.en)}</b>${m.w.es?` · <i>${esc(m.w.es)}</i>`:''} <span style="color:var(--text3);">— ${dupMatchWhy(m)}, ${vidArr(m.w,'how').length} How-to-Sign video(s)</span></span></label>`).join('')
    : '';
  const row=p.row;
  const label=row?.querySelector('.vid-opt-label')?.value.trim()||'';
  const text=row?.querySelector('.vid-opt-text')?.value.trim()||'';
  document.getElementById('dupSignNew').innerHTML=
    `<div class="dup-name">${esc(p.ytTitle||'')}</div>
     <div class="dup-sec"><div class="dup-sec-h" style="color:var(--vhow);">● How to Sign</div>${dupVidsHtml([{id:p.videoId,label,text}])}</div>`;
  document.getElementById('dupSignOld').innerHTML=dupSignDetailHtml(cur.w);
  const nn=nextMeaningName(cur.w);
  ['dupNextName','dupNextName2'].forEach(id=>{ const el=document.getElementById(id); if(el) el.textContent=nn; });
}
// "ACCIDENT" with ACCIDENT 2 and 3 already saved → "ACCIDENT 4".
function nextMeaningName(w){
  const k=meaningKey(w);
  const max=Math.max(1,...$.WORDS.filter(x=>meaningKey(x)===k).map(x=>meaningNum(x.en)));
  return meaningBase(w.en)+' '+(max+1);
}
window.dupSignNewMeaning=async function(){
  const p=_dupPending; _dupPending=null;
  const modal=document.getElementById('dupSignModal');
  modal.classList.remove('show');
  modal.querySelectorAll('.vid-opt-player').forEach(el=>el.remove());
  if(!p) return;
  const w=$.WORDS.find(x=>String(x.id)===String(p.chosenId)); if(!w) return;
  const nn=nextMeaningName(w);
  document.getElementById('fEn').value=nn;
  window.checkSignDataMatch?.();
  const filled=(await suggestFieldsFromInputs({quiet:true}))||[];
  const m=document.getElementById('fMeaning');
  if(m){ m.focus(); m.scrollIntoView({block:'center'}); }
  showToast((filled.length?filled.join(', ')+' copied from “'+meaningBase(nn)+'” — please check. ':'')+'Now type the Meaning for '+nn+' (e.g. Insurance & Risk Management) and add its Explanation and Example.', 9000);
};
window.dupSignPick=function(id){ if(_dupPending){ _dupPending.chosenId=id; renderDupSignModal(); } };
window.dupSignChoose=async function(yes){
  const p=_dupPending; _dupPending=null;
  const modal=document.getElementById('dupSignModal');
  modal.classList.remove('show');
  modal.querySelectorAll('.vid-opt-player').forEach(el=>el.remove()); // stop any playing preview
  if(!p) return;
  if(!yes){ suggestFieldsFromInputs(); return; }
  await mergeAddFormIntoExisting(p.chosenId, p.ytTitle);
};
// Switch the open "Add new sign" form to editing the existing sign, carrying over what was
// typed: videos go FIRST (Option 1…), the existing videos follow; Spanish only if it was empty;
// "Also called", special tags and category picks are added (never removed). Then the empty
// Topic / Category / Chapter / Spanish are auto-filled, and missing chapters are added.
async function mergeAddFormIntoExisting(existingId, ytTitle){
  const w=$.WORDS.find(x=>String(x.id)===String(existingId)); if(!w) return;
  const carry={
    how:getVidOptions('fVidHowList'), concept:getVidOptions('fVidConceptList'), example:getVidOptions('fVidExampleList'),
    es:document.getElementById('fEs').value.trim(),
    aliases:parseAliasInput(document.getElementById('fAliases').value),
    special:[...$.editFormSpecial],
    picks:{}
  };
  // Typed "EXPENSES" but the sign is "EXPENSE" → keep "EXPENSES" as an "Also called" name,
  // so a visitor searching the plural still finds it. (Title "X | ASL …" → just "X".)
  const typed=String(document.getElementById('fEn').value||'').split(/\s[|\-–—:•·]\s|\||\s[–—]\s/)[0].replace(/\s*\([^)]*\)\s*/g,' ').trim();
  if(typed && [w.en,...wordAliases(w)].some(n=>pluralPhraseEq(termKey(typed),termKey(n)))
     && ![w.en,...wordAliases(w)].some(n=>termKey(n)===termKey(typed))) carry.aliases.push(typed);
  allCategoryDefs().forEach(def=>{ const v=$.editFormValues[def.field]; if(def.type!=='paragraph' && v && (!Array.isArray(v)||v.length)) carry.picks[def.field]=Array.isArray(v)?[...v]:v; });

  openEditModal(existingId);   // loads the existing sign exactly as "Edit" would
  { const g=meaningGroup(w); const i=g.findIndex(x=>x.id===w.id);
    document.getElementById('modalTitle').textContent='Edit sign — adding a new video'+(g.length>1&&i>=0?` to ${w.en} (meaning ${i+1} of ${g.length})`:''); }

  const mergeList=(listId, newOnes)=>{
    if(!newOnes.length) return 0;
    const orphanText=textFromRowsWithoutVideo(listId); // tab text that had no video to sit on yet
    const old=getVidOptions(listId);
    const merged=newOnes.map(o=>{
      const prev=old.find(x=>x.id===o.id);  // same video already there → keep its name/text
      const m={...o};
      if(prev){ if(!m.label&&prev.label) m.label=prev.label; if(!m.text&&prev.text) m.text=prev.text; }
      if(!m.text && orphanText) m.text=orphanText;
      return m;
    });
    const ids=new Set(merged.map(o=>o.id));
    setVidOptions(listId, [...merged, ...old.filter(o=>!ids.has(o.id))]);
    return old.filter(o=>!ids.has(o.id)).length;
  };
  const movedDown=mergeList('fVidHowList', carry.how);
  mergeList('fVidConceptList', carry.concept);
  mergeList('fVidExampleList', carry.example);

  const esEl=document.getElementById('fEs'); if(!esEl.value.trim() && carry.es) esEl.value=carry.es;
  if(carry.aliases.length){
    const al=document.getElementById('fAliases');
    al.value=parseAliasInput([al.value,...carry.aliases].join(',')).join(', ');
  }
  $.editFormSpecial=[...new Set([...$.editFormSpecial,...carry.special])];
  allCategoryDefs().forEach(def=>{
    const add=carry.picks[def.field]; if(add===undefined) return;
    if(def.type==='singleselect'){ if(!$.editFormValues[def.field]) $.editFormValues[def.field]=add; }
    else $.editFormValues[def.field]=[...new Set([...($.editFormValues[def.field]||[]), ...add])];
  });
  buildModalFields(w);

  const note=document.getElementById('fVidHowMergeNote');
  if(note){
    note.innerHTML=`✓ The video you pasted is now <b>Option 1</b> of “${esc(w.en)}”`+
      (movedDown?` — the ${movedDown} earlier video${movedDown===1?' moved':'s moved'} down to Option 2${movedDown>1?'–'+(movedDown+1):''}`:'')+
      `. Use the ↑ ↓ buttons to change the order. Nothing is saved until you press <b>Save sign</b>.`;
    note.classList.add('show');
  }
  await suggestFieldsFromInputs({additive:true, altName:ytTitle});
}
/* ══ EDIT MODAL ══ */
// Two independent Handshape auto-suggestions live side by side here:
//   1) Letter rule — first letter of the English name (AGENCY -> "A").
//      Always runs, has nothing to do with SIGN_DATA.
//   2) ELAN data rule — looks up SIGN_DATA (signData collection) for this
//      word. If there's exactly 1 recorded token, its HS_R/HS_L are applied
//      automatically. If there are 2+ tokens (the word was signed more than
//      one way across the Group transcripts), the admin must pick exactly
//      one (single-select) before it's applied. The chosen index is saved
//      on the sign itself (signDataTokenIndex) so re-opening Edit restores
//      the exact same radio selection instead of resetting to "unpicked".
// Each rule tracks only the handshape value(s) IT added, so the two never
// fight over the same chip, and a manual click by the admin always wins —
// re-typing the same word won't force a manually-removed chip back on.
window.checkSignDataMatch=function(){
  applyFirstLetterHandshape();

  const en=document.getElementById('fEn').value.trim();
  const notice=document.getElementById('fEnSignDataNotice');
  const text=document.getElementById('fEnSignDataText');
  const choicesWrap=document.getElementById('fEnSignDataChoices');
  choicesWrap.style.display='none'; choicesWrap.innerHTML='';

  if(!en){ notice.style.display='none'; clearSignDataAutoHands(); selectedSignDataTokenIndex=null; return; }
  const word=en.toUpperCase();
  const tokens=$.SIGN_DATA[word];
  if(!tokens || !tokens.length){ notice.style.display='none'; clearSignDataAutoHands(); selectedSignDataTokenIndex=null; return; }

  notice.style.display='block';
  if(tokens.length===1){
    text.textContent=`✓ Found ELAN data for "${word}" — applied automatically.`;
    selectedSignDataTokenIndex=0;
    applySignDataToken(word, 0);
    return;
  }

  // If we're editing a sign that was already saved with a choice for THIS
  // exact word, restore that selection instead of resetting to "unpicked".
  const preselectIdx = ($.editFormValues._signDataWordAtSave===word && typeof $.editFormValues._signDataIndexAtSave==='number')
    ? $.editFormValues._signDataIndexAtSave : null;

  text.textContent=`⚠ Found ${tokens.length} different recordings for "${word}" — pick the one that matches:`;
  choicesWrap.style.display='flex';
  tokens.forEach((tok,i)=>{
    const hsR=tok.rows.find(r=>r.tag==='HS_R')?.value||'—';
    const hsL=tok.rows.find(r=>r.tag==='HS_L')?.value||'—';
    const mv=tok.rows.find(r=>r.tag==='Movement')?.value||'—';
    const row=document.createElement('label');
    row.style.cssText='display:flex;align-items:center;gap:8px;font-size:12px;background:var(--bg);border:1px solid var(--border2);border-radius:var(--r-sm);padding:8px 10px;cursor:pointer;';
    row.innerHTML=`
      <input type="radio" name="signDataTokenChoice" value="${i}" ${i===preselectIdx?'checked':''} style="width:auto;height:auto;margin:0;flex:0 0 auto;"
        onchange="applySignDataToken(${jsStr(word)}, ${i})"/>
      <span style="display:flex;gap:5px;flex-wrap:wrap;flex:1 1 auto;">
        <span class="vd-tag vd-tag-HS_R">R: ${esc(hsR)}</span>
        <span class="vd-tag vd-tag-HS_L">L: ${esc(hsL)}</span>
        <span class="vd-tag vd-tag-Movement">${esc(mv)}</span>
      </span>`;
    choicesWrap.appendChild(row);
  });

  if(preselectIdx!==null){
    selectedSignDataTokenIndex=preselectIdx;
    applySignDataToken(word, preselectIdx);
  } else {
    selectedSignDataTokenIndex=null;
  }
};
// State tracked by the letter rule: the single value (or null) it currently
// has applied, so switching words swaps it cleanly instead of stacking up.
let lastAutoLetterHand=null;
// State tracked by the ELAN/signData rule: the value(s) (0-2, from HS_R/HS_L)
// it currently has applied, kept separate from the letter rule's tracking.
let signDataAutoHandValues=[];
// Which signData token index is currently selected for this word (null if
// none/not applicable). Saved onto the sign itself so "View data" and the
// radio choice can be restored exactly on the next edit.
let selectedSignDataTokenIndex=null;
// Re-renders the Handshape chip row from the current editFormValues.hand,
// and makes sure a manual click clears whichever auto-rule "owns" that chip
// so re-typing/re-selecting doesn't fight the admin's manual override.
function renderHandChips(){
  const knownHandValues=$.HANDSHAPES.map(h=>h.value);
  buildChips('fHandChips', knownHandValues, $.editFormValues.hand||[], (v,on)=>{
    if(on) $.editFormValues.hand.push(v); else $.editFormValues.hand=$.editFormValues.hand.filter(x=>x!==v);
    if(!on && v===lastAutoLetterHand) lastAutoLetterHand=null;
    if(!on && signDataAutoHandValues.includes(v)) signDataAutoHandValues=signDataAutoHandValues.filter(x=>x!==v);
  });
}
// Pure "initialized sign" auto-apply: AGENCY -> handshape "A", CLAUSE -> "C".
// Looks only at the English name's first letter and the Handshapes list —
// completely independent of any ELAN/signData lookup. If no handshape with
// that exact letter exists in the Handshapes collection, nothing is applied
// (and any previous auto-pick for this same feature is cleared).
function applyFirstLetterHandshape(){
  const en=document.getElementById('fEn').value.trim();
  const firstLetter=en.charAt(0).toUpperCase();
  const knownHandValues=$.HANDSHAPES.map(h=>h.value);
  const matchedHand=firstLetter ? knownHandValues.find(v=>v.toUpperCase()===firstLetter) : null;

  if(lastAutoLetterHand && lastAutoLetterHand!==matchedHand){
    $.editFormValues.hand=($.editFormValues.hand||[]).filter(v=>v!==lastAutoLetterHand);
  }
  if(matchedHand && !($.editFormValues.hand||[]).includes(matchedHand)){
    $.editFormValues.hand=[...($.editFormValues.hand||[]), matchedHand];
  }
  lastAutoLetterHand=matchedHand||null;
  renderHandChips();
}
// Removes whatever the ELAN/signData rule had previously applied (used when
// the typed word no longer has any signData entry at all).
function clearSignDataAutoHands(){
  if(signDataAutoHandValues.length){
    $.editFormValues.hand=($.editFormValues.hand||[]).filter(v=>!signDataAutoHandValues.includes(v));
    signDataAutoHandValues=[];
    renderHandChips();
  }
}
// Applies one specific signData token's HS_R/HS_L values onto the
// Handshape multi-select field. Mirrors any existing handshape value names
// exactly (e.g. "open_b", "1") — values that don't match a known handshape
// in the HANDSHAPES collection are skipped silently (not added as junk).
window.applySignDataToken=function(word, tokenIndex){
  const tok=$.SIGN_DATA[word]?.[tokenIndex]; if(!tok) return;
  const hsR=tok.rows.find(r=>r.tag==='HS_R')?.value;
  const hsL=tok.rows.find(r=>r.tag==='HS_L')?.value;
  const knownHandValues=new Set($.HANDSHAPES.map(h=>h.value));
  const toApply=[hsR,hsL].filter(v=>v && knownHandValues.has(v));

  // Remove whatever THIS rule had previously applied (e.g. switching radio
  // choices), without touching anything the letter rule or the admin added.
  let current=($.editFormValues.hand||[]).filter(v=>!signDataAutoHandValues.includes(v));
  current=[...new Set([...current, ...toApply])];
  $.editFormValues.hand=current;
  signDataAutoHandValues=toApply;
  selectedSignDataTokenIndex=tokenIndex;
  renderHandChips();
};
// Repeatable "video option" rows in the admin form (a word can have more
// than one accepted way to sign it, so How/Concept/Example each hold a list
// of {id,label} pairs — a YouTube ID plus an optional free-text name like
// "Two-handed" or "Regional variant" — instead of just one ID).
// Placeholder for each video's own text box, by section.
const VID_TEXT_PLACEHOLDER={
  fVidHowList:'How to sign — describe the hand movement step by step...',
  fVidConceptList:'English Definition for this video...',
  fVidExampleList:'Example sentence or scenario for this video...',
};
window.addVidOption=function(listId, value={id:'',label:'',text:''}){
  const list=document.getElementById(listId);
  const id = typeof value==='string' ? value : (value.id||'');
  const label = typeof value==='string' ? '' : (value.label||'');
  const text = typeof value==='string' ? '' : (value.text||'');
  const row=document.createElement('div');
  row.className='vid-opt-row-wrap';
  row.innerHTML=`<div class="vid-opt-head">
      <span class="vid-opt-num"></span>
      <span class="vid-opt-move">
        <button type="button" class="vid-opt-up" title="Move up (show earlier)" onclick="moveVidOption(this,-1)"><i class="ti ti-arrow-up"></i></button>
        <button type="button" class="vid-opt-down" title="Move down (show later)" onclick="moveVidOption(this,1)"><i class="ti ti-arrow-down"></i></button>
      </span>
    </div>
    <div class="vid-opt-row">
      <input type="text" class="vid-opt-label" placeholder="Name (optional)" value="${esc(label)}"/>
      <input type="text" class="vid-opt-input" placeholder="e.g. dQw4w9WgXcQ" value="${esc(id)}" oninput="updateVidPreview(this)"/>
      <span class="vid-opt-remove" onclick="removeVidOption(this)" title="Remove option"><i class="ti ti-x"></i></span>
    </div>
    <div class="vid-opt-preview"></div>
    <textarea class="vid-opt-text" placeholder="${esc(VID_TEXT_PLACEHOLDER[listId]||'Text for this video only (optional)')}">${esc(text)}</textarea>`;
  list.appendChild(row);
  updateVidPreview(row.querySelector('.vid-opt-input'));
  renumberVidOptions(list);
};
// Option 1 is the video visitors see first; the order here is the order of the
// switch buttons on the sign page (and the order saved to Firestore).
function renumberVidOptions(list){
  if(!list) return;
  const rows=[...list.querySelectorAll(':scope > .vid-opt-row-wrap')];
  rows.forEach((r,i)=>{
    const n=r.querySelector('.vid-opt-num');
    if(n){ n.textContent = i===0 ? (rows.length>1?'Option 1 · shown first':'Option 1') : 'Option '+(i+1); n.classList.toggle('first', i===0 && rows.length>1); }
    const up=r.querySelector('.vid-opt-up'), down=r.querySelector('.vid-opt-down');
    if(up) up.disabled = i===0;
    if(down) down.disabled = i===rows.length-1;
  });
}
window.moveVidOption=function(btn,dir){
  const row=btn.closest('.vid-opt-row-wrap'); const list=row?.parentElement; if(!list) return;
  if(dir<0 && row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
  else if(dir>0 && row.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
  renumberVidOptions(list);
};
// Shows a click-to-play thumbnail under a Video ID field so admins can
// tell sign variants apart (e.g. "One-handed" vs "Two-handed") without
// leaving the edit form and hunting for the sign in the public Dictionary.
// Starts as a thumbnail (not an auto-loaded iframe) so typing/editing many
// rows in a row doesn't quietly spin up a pile of embedded players.
window.updateVidPreview=function(inputEl){
  const wrap=inputEl.closest('.vid-opt-row-wrap');
  const previewEl=wrap?.querySelector('.vid-opt-preview');
  if(!previewEl) return;
  const id=extractYtId(inputEl.value);
  if(!id){ previewEl.innerHTML=''; previewEl.classList.remove('show'); return; }
  previewEl.classList.add('show');
  previewEl.innerHTML=`<div class="vid-opt-thumb" onclick="playVidPreview(this,${jsStr(id)})">
    <img src="https://img.youtube.com/vi/${id}/mqdefault.jpg" alt="" loading="lazy"/>
    <span class="vid-opt-play"><i class="ti ti-player-play-filled"></i></span>
  </div>`;
};
window.playVidPreview=function(thumbEl,id){
  thumbEl.outerHTML=`<div class="vid-opt-player"><iframe src="https://www.youtube.com/embed/${id}?autoplay=1&rel=0" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture" allowfullscreen></iframe></div>`;
};
window.removeVidOption=function(el){
  const row=el.closest('.vid-opt-row-wrap');
  const list=el.closest('.vid-opt-list');
  // Always leave at least one (possibly empty) row so there's somewhere to type.
  if(list.querySelectorAll('.vid-opt-row-wrap').length>1) row.remove();
  else { row.querySelectorAll('input,textarea').forEach(i=>i.value=''); updateVidPreview(row.querySelector('.vid-opt-input')); }
  renumberVidOptions(list);
};
function setVidOptions(listId, values){
  const list=document.getElementById(listId); list.innerHTML='';
  const arr=(values&&values.length)?values:[{id:'',label:'',text:''}];
  arr.forEach(v=>addVidOption(listId, v));
}
function getVidOptions(listId){
  return [...document.querySelectorAll(`#${listId} .vid-opt-row-wrap`)]
    .map(row=>{
      const o={id:extractYtId(row.querySelector('.vid-opt-input').value), label:row.querySelector('.vid-opt-label').value.trim()};
      const t=(row.querySelector('.vid-opt-text')?.value||'').trim();
      if(t) o.text=t; // only stored when filled in, so docs without per-video text stay as they were
      return o;
    })
    .filter(o=>o.id);
}
// Older entries kept one text per tab even when the tab had several videos,
// numbering the parts inside it ("#1 … #2 …"). When an entry like that is
// opened for editing, and the number of parts matches the number of videos,
// hand part 1 to video 1, part 2 to video 2, and so on — nothing is written
// until the admin checks it and presses Save.
function splitNumberedText(text, n){
  const t=String(text||'').trim();
  if(n<2 || !t) return null;
  const re=/#\s*(\d+)\s*[.:)\-]?\s*/g;
  const marks=[]; let m;
  while((m=re.exec(t))) marks.push({num:+m[1], start:m.index, end:re.lastIndex});
  if(marks.length!==n || marks[0].start!==0) return null;
  if(marks.some((mk,i)=>mk.num!==i+1)) return null;
  const parts=marks.map((mk,i)=>t.slice(mk.end, i+1<marks.length?marks[i+1].start:t.length).trim());
  return parts.every(Boolean) ? parts : null;
}
// The tab-level text (desc / descConcept / descExample) is no longer edited
// in its own box — every video carries its own text instead. When an entry
// is opened, any tab-level text is moved into the video boxes:
//   • "#1 … #2 …" with one part per video → part 1 to video 1, part 2 to video 2…
//   • otherwise → the same text into every video that has none yet
//     (exactly what visitors already saw for each of those videos)
//   • no video yet → into the first, empty row; saved back as the tab text
// Nothing is written until the admin presses Save.
function moveSharedTextIntoVideos(textareaId, listId, noteId){
  const ta=document.getElementById(textareaId), note=document.getElementById(noteId);
  if(note){ note.textContent=''; note.classList.remove('show'); }
  if(!ta) return;
  const shared=ta.value.trim();
  ta.value='';
  if(!shared) return;
  const rows=[...document.querySelectorAll(`#${listId} .vid-opt-row-wrap`)];
  const vidRows=rows.filter(r=>extractYtId(r.querySelector('.vid-opt-input').value));
  const txt=r=>r.querySelector('.vid-opt-text');
  if(!vidRows.length){ if(rows[0] && !txt(rows[0]).value.trim()) txt(rows[0]).value=shared; return; }
  const parts=vidRows.some(r=>txt(r).value.trim()) ? null : splitNumberedText(shared, vidRows.length);
  if(parts){
    vidRows.forEach((r,i)=>{ txt(r).value=parts[i]; });
    if(note){
      note.textContent=`The numbered text (#1–#${parts.length}) was split so each video has its own part. Check it, then press Save sign.`;
      note.classList.add('show');
    }
    return;
  }
  vidRows.forEach(r=>{ if(!txt(r).value.trim()) txt(r).value=shared; });
}
// Text typed in a row that has no video ID can't be stored on a video, so it
// is kept as the tab-level text (shown in that tab until a video is added).
function textFromRowsWithoutVideo(listId){
  return [...document.querySelectorAll(`#${listId} .vid-opt-row-wrap`)]
    .filter(r=>!extractYtId(r.querySelector('.vid-opt-input').value))
    .map(r=>(r.querySelector('.vid-opt-text')?.value||'').trim()).filter(Boolean).join('\n\n');
}
window.openAddModal=function(){
  ensureBus250Book().catch(()=>{});
  $.editingId=null; $.editFormSpecial=[]; $.editFormValues={}; lastAutoLetterHand=null; signDataAutoHandValues=[]; selectedSignDataTokenIndex=null;
  _dupAskedKeys=new Set(); _dupPending=null;
  document.getElementById('fVidHowMergeNote')?.classList.remove('show');
  document.getElementById('modalTitle').textContent='Add new sign';
  ['fEn','fEs','fAliases','fMeaning','fDesc','fDescConcept','fDescExample'].forEach(id=>document.getElementById(id).value='');
  setVidOptions('fVidHowList', []); setVidOptions('fVidConceptList', []); setVidOptions('fVidExampleList', []);
  ['fVidHowSplitNote','fVidConceptSplitNote','fVidExampleSplitNote'].forEach(id=>{ const n=document.getElementById(id); if(n){ n.textContent=''; n.classList.remove('show'); } });
  buildModalFields({});
  document.getElementById('editModal').classList.add('show');
  checkSignDataMatch();
};
window.openEditModal=function(id){
  ensureBus250Book().catch(()=>{});
  const w=$.WORDS.find(x=>x.id===id); if(!w) return;
  $.editingId=id; $.editFormSpecial=[...(w.special||[])]; $.editFormValues={}; lastAutoLetterHand=null; signDataAutoHandValues=[];
  document.getElementById('fVidHowMergeNote')?.classList.remove('show');
  // Restore the previously-saved signData token choice (if any) so
  // checkSignDataMatch() can pre-select the same radio instead of resetting.
  selectedSignDataTokenIndex = typeof w.signDataTokenIndex==='number' ? w.signDataTokenIndex : null;
  $.editFormValues._signDataWordAtSave = (w.en||'').toUpperCase();
  $.editFormValues._signDataIndexAtSave = selectedSignDataTokenIndex;
  { const g=meaningGroup(w); const i=g.findIndex(x=>x.id===w.id);
    document.getElementById('modalTitle').textContent='Edit sign'+(g.length>1&&i>=0?` — ${w.en} (meaning ${i+1} of ${g.length})`:''); }
  document.getElementById('fEn').value=w.en||'';
  document.getElementById('fEs').value=w.es||'';
  document.getElementById('fAliases').value=wordAliases(w).join(', ');
  document.getElementById('fMeaning').value=w.meaningLabel||'';
  document.getElementById('fDesc').value=w.desc||'';
  document.getElementById('fDescConcept').value=w.descConcept||'';
  document.getElementById('fDescExample').value=w.descExample||'';
  setVidOptions('fVidHowList', vidArr(w,'how'));
  setVidOptions('fVidConceptList', vidArr(w,'concept'));
  setVidOptions('fVidExampleList', vidArr(w,'example'));
  moveSharedTextIntoVideos('fDesc','fVidHowList','fVidHowSplitNote');
  moveSharedTextIntoVideos('fDescConcept','fVidConceptList','fVidConceptSplitNote');
  moveSharedTextIntoVideos('fDescExample','fVidExampleList','fVidExampleSplitNote');
  buildModalFields(w);
  document.getElementById('editModal').classList.add('show');
  checkSignDataMatch();
};
function buildModalFields(w){
  // Dynamic category blocks (built-in cat/topic/diff + all custom fields), in one wrap
  const wrap=document.getElementById('fDynamicCategories'); wrap.innerHTML='';
  allCategoryDefs().forEach(def=>{
    // Researcher-only fields: only show to main admin or staff (both isAdmin), and researchers
    if(def.researcherOnly && !$.isAdmin && !$.isResearcher) return;
    const fd=document.createElement('div'); fd.className='form-field';
    const lbl=document.createElement('label');
    const isBuiltin=['cat','topic','diff'].includes(def.key);
    const rBadge=def.researcherOnly?`<span class="researcher-badge"><i class="ti ti-microscope" style="font-size:10px;"></i> Researcher only</span>`:'';
    lbl.innerHTML=`${esc(def.name)} ${rBadge} `;
    // Paragraph type: show a textarea, not chips
    if(def.type==='paragraph'){
      fd.appendChild(lbl);
      const ta=document.createElement('textarea');
      ta.className='fb-textarea'; ta.style.minHeight='80px';
      // Researcher-only paragraph fields: disable for non-researchers/admins (but here we already filtered above)
      // If researcher-only and the current user is researcher, enable; admin always can edit
      if(def.researcherOnly && !$.isAdmin && !$.isResearcher) ta.disabled=true;
      ta.value=w[def.field]||'';
      ta.oninput=()=>{ $.editFormValues[def.field]=ta.value; };
      fd.appendChild(ta);
      $.editFormValues[def.field]=ta.value;
      wrap.appendChild(fd);
      return;
    }
    lbl.innerHTML+=`<button type="button" class="inline-add-btn" style="height:auto;padding:1px 8px;font-size:14px;" onclick="${isBuiltin?`inlineAddBuiltin(${jsStr(def.key)})`:`inlineAddCustom(${jsStr(def.key.replace('cf_',''))})`}">+</button>`;
    fd.appendChild(lbl);
    const ms=document.createElement('div'); ms.className='ms-wrap'; ms.id='chips_'+def.key;
    fd.appendChild(ms);
    wrap.appendChild(fd);

    const values=def.arr.map(x=>x.value);
    const isSingle=def.type==='singleselect';
    let cur;
    if(Object.prototype.hasOwnProperty.call($.editFormValues, def.field)){
      cur = isSingle ? $.editFormValues[def.field] : [...($.editFormValues[def.field]||[])];
    } else {
      cur = isSingle ? (w[def.field]||'') : (Array.isArray(w[def.field])?[...w[def.field]]:(w[def.field]?[w[def.field]]:[]));
    }
    buildChips('chips_'+def.key, values, cur, (v,on)=>{
      if(isSingle){ cur=v; $.editFormValues[def.field]=v; document.querySelectorAll(`#chips_${def.key} .ms-chip`).forEach(c=>c.classList.toggle('on',c.textContent===v)); }
      else { if(on) cur.push(v); else cur=cur.filter(x=>x!==v); $.editFormValues[def.field]=cur; }
    }, isSingle);
    $.editFormValues[def.field]=cur;
  });

  // Handshape (always built-in, multi-select)
  const handValues=$.HANDSHAPES.map(h=>h.value);
  let curHands = Object.prototype.hasOwnProperty.call($.editFormValues,'hand')
    ? [...($.editFormValues.hand||[])]
    : (Array.isArray(w.hand)?[...w.hand]:(w.hand?[w.hand]:[]));
  buildChips('fHandChips', handValues, curHands, (v,on)=>{ if(on) curHands.push(v); else curHands=curHands.filter(x=>x!==v); $.editFormValues.hand=curHands; });
  $.editFormValues.hand=curHands;

  // Special tags (editFormSpecial is already a persistent module-level array, so it survives re-renders)
  const tagValues=$.SPECIAL_TAGS.map(t=>t.value);
  buildChips('formTags', tagValues, $.editFormSpecial, (v,on)=>{ if(on) $.editFormSpecial.push(v); else $.editFormSpecial=$.editFormSpecial.filter(x=>x!==v); });
}
window.saveSign=async function(){
  document.getElementById('fDesc').value=textFromRowsWithoutVideo('fVidHowList');
  document.getElementById('fDescConcept').value=textFromRowsWithoutVideo('fVidConceptList');
  document.getElementById('fDescExample').value=textFromRowsWithoutVideo('fVidExampleList');
  const en=document.getElementById('fEn').value.trim();
  const hand=$.editFormValues.hand||[];
  if(!en||!hand.length){ showToast('Please fill in name and at least one handshape.'); return; }
  const data={
    en, es:document.getElementById('fEs').value.trim(),
    aliases:parseAliasInput(document.getElementById('fAliases').value),
    meaningLabel:document.getElementById('fMeaning').value.trim().slice(0,120),
    desc:document.getElementById('fDesc').value.trim(),
    descConcept:document.getElementById('fDescConcept').value.trim(),
    descExample:document.getElementById('fDescExample').value.trim(),
    vid_how:getVidOptions('fVidHowList'),
    vid_concept:getVidOptions('fVidConceptList'),
    vid_example:getVidOptions('fVidExampleList'),
    special:[...$.editFormSpecial],
    hand,
    signDataTokenIndex: selectedSignDataTokenIndex,
  };
  const badVid=[...data.vid_how,...data.vid_concept,...data.vid_example].find(o=>!YT_ID_RE.test(o.id));
  if(badVid){ showToast('“'+badVid.id+'” is not a valid YouTube link or 11-character video ID.'); return; }
  if(!$.editingId && $.WORDS.some(x=>(x.en||'').trim().toLowerCase()===en.toLowerCase())){
    if(!confirm('A sign named “'+en+'” already exists. Add another entry with the same name?')) return;
  } else if(!$.editingId){
    const near=$.WORDS.find(x=>[x.en,...wordAliases(x)].some(n=>pluralPhraseEq(termKey(en),termKey(n))));
    if(near && !confirm('“'+near.en+'” is already in the dictionary (singular/plural of “'+en+'”). Add “'+en+'” as a separate new sign anyway?\n\nTip: Cancel, then add “'+en+'” to “Also called” on “'+near.en+'” if it is the same sign.')) return;
  }
  allCategoryDefs().forEach(def=>{ data[def.field]=$.editFormValues[def.field] ?? (def.type==='singleselect'?'':[]); });

  // saveWord() already upserts this into WORDS internally (see
  // patchGlobalAfterSave, added when the public-snapshot auto-rebuild was
  // wired in) — don't ALSO push/replace it here too, that was double-adding
  // new signs (one push from inside saveWord, one from this line).
  if($.editingId){ data.id=$.editingId; await saveWord(data); showToast('Sign updated'); }
  else { data.id='sign_'+Date.now(); await saveWord(data); showToast('Sign added'); }
  closeEditModal();
  buildFilterPanel(); buildHsGrid(); doFilter();
  if(document.getElementById('pageAdmin').classList.contains('active')) renderAdminTable();
};
/* ══ DELETE SIGN ══ */
function setDeleteModalNote(){
  const el=document.getElementById('deleteModalNote');
  el.textContent = $.isMainAdmin
    ? 'This cannot be undone.'
    : 'This will be hidden right away and sent to Main Admin for review. It can still be restored until they approve the deletion.';
}
window.openDeleteModal=function(id){
  const w=$.WORDS.find(x=>x.id===id); if(!w) return;
  $.deletingId=id;
  document.getElementById('deleteSignName').textContent=`"${w.en}"`;
  document.querySelector('#deleteModal .modal-title span:first-child').textContent='Delete sign';
  document.getElementById('deleteModal').dataset.mode='sign';
  setDeleteModalNote();
  document.getElementById('deleteModal').classList.add('show');
};
window.confirmDeleteRouter=function(){
  const mode=document.getElementById('deleteModal').dataset.mode;
  if(mode==='handshape') confirmDeleteHandshape();
  else if(mode==='aboutpage') confirmDeleteAboutPage();
  else confirmDelete();
};
window.confirmDelete=async function(){
  const ok = await deleteWordDoc($.deletingId);
  if(!ok){ closeDeleteModal(); return; }
  $.WORDS=$.WORDS.filter(x=>x.id!==$.deletingId);
  closeDeleteModal();
  showToast($.isMainAdmin?'Sign deleted':'Sign removed — sent to Main Admin for review');
  buildFilterPanel(); buildHsGrid(); doFilter(); renderAdminTable();
  if($.activeWord===$.deletingId){ $.activeWord=null; document.getElementById('rightPanel').innerHTML='<div class="empty-state"><i class="ti ti-hand-finger"></i><p>Select a sign from the list.</p></div>'; }
};
/* ══ ADMIN TABS ══ */
window.switchAdminTab=async function(tab){
  const swapTab=document.getElementById('atSwap'); if(swapTab) swapTab.style.display=$.isMainAdmin?'':'none';
  if(tab==='swap' && !$.isMainAdmin) tab='signs';
  ['signs','options','handshapes','feedback','review','contacts','elan','related','swap'].forEach(t=>{
    const k=t.charAt(0).toUpperCase()+t.slice(1);
    const atEl=document.getElementById('at'+k); if(atEl){ atEl.classList.toggle('active',t===tab); atEl.setAttribute('aria-selected',String(t===tab)); }
    document.getElementById('ap'+k)?.classList.toggle('active',t===tab);
  });
  document.getElementById('addSignBtn').style.display=tab==='signs'?'':'none';
  // Data (CATEGORIES/TOPICS/etc.) loads from Firestore asynchronously on page load.
  // If a tab is opened before that finishes, show a loading placeholder instead of
  // rendering against still-empty arrays (which looked like a permanently blank panel).
  if(tab==='options'){
    const wrap=document.getElementById('optionsCardsWrap');
    if(wrap && !wrap.children.length) wrap.innerHTML='<p style="font-size:12px;color:var(--text3);padding:8px 2px;">Loading…</p>';
  }
  if($.dataLoadedPromise) await $.dataLoadedPromise;
  if(tab==='options')    renderOptionsPanel();
  if(tab==='handshapes') renderHsMgGrid();
  if(tab==='feedback')  { renderFeedbackAdmin().then(markFeedbackSeen); }
  if(tab==='review'){
    if($.isMainAdmin && !pendingReviewsUnsub){ await loadPendingReviews(); renderReviewBadgeFromCache(); }
    renderPendingReviewsAdmin();
  }
  if(tab==='contacts')  { renderContactsAdmin().then(markContactsSeen); }
  if(tab==='related')   renderRelatedAdmin();
  if(tab==='swap')      renderSwapTab();
};
/* ══ RELATED SIGNS — admin review (see ALIASES & RELATED SIGNS near the top) ══ */
function refreshRelatedBadge(){
  if(!$.isAdmin) return;
  paintCountBadge('relatedCountBadge', relatedPairsByStatus('pending').length);
}
function relSideHtml(w){
  const v=vidArr(w,'how')[0];
  const yt=v?safeYtId(v.id):'';
  const thumb=yt
    ? `<img class="rel-thumb" src="https://img.youtube.com/vi/${yt}/mqdefault.jpg" alt="" loading="lazy" onclick="openFsModal(${jsStr(yt)})" title="Watch How to Sign"/>`
    : `<div class="rel-thumb none" title="No How-to-Sign video yet"><i class="ti ti-video-off"></i></div>`;
  const def=tabText(w,'concept')||tabText(w,'how');
  return `<div class="rel-side">${thumb}<div style="min-width:0;">
      <div class="rel-name" onclick="openEditModal(${jsStr(w.id)})" title="Open in editor">${esc(w.en)}</div>
      ${w.es?`<div style="font-size:11px;color:var(--text3);font-style:italic;">${esc(w.es)}</div>`:''}
      ${def?`<div class="rel-def">${esc(def)}</div>`:''}
    </div></div>`;
}
function relPairRowHtml(p, mode){
  const wa=findWordById(p.a), wb=findWordById(p.b);
  if(!wa||!wb) return '';
  const A=jsStr(p.a), B=jsStr(p.b);
  const srcLabel={suggested:'Suggested', proposed:'Suggested by an admin'}[p.src]||'';
  let actions='';
  if(mode==='pending') actions=`
      ${srcLabel?`<span class="rel-src">${srcLabel}</span>`:''}
      <button class="btn btn-primary" onclick="approveRelatedPair(${A},${B})"><i class="ti ti-check"></i> Approve</button>
      <button class="btn" onclick="rejectRelatedPair(${A},${B})"><i class="ti ti-x"></i> Reject</button>`;
  else if(mode==='approved') actions=`
      <span class="rel-src" style="background:var(--vhow-light);color:var(--vhow);">Live</span>
      <button class="btn" onclick="rejectRelatedPair(${A},${B})"><i class="ti ti-unlink"></i> Remove link</button>`;
  else actions=`
      <span class="rel-src">Rejected</span>
      <button class="btn" onclick="reopenRelatedPair(${A},${B})"><i class="ti ti-arrow-back-up"></i> Back to waiting list</button>`;
  return `<div class="rel-pair">${relSideHtml(wa)}<div class="rel-mid"><i class="ti ti-arrows-left-right"></i></div>${relSideHtml(wb)}<div class="rel-actions">${actions}</div></div>`;
}
function renderRelatedAdmin(){
  const el=document.getElementById('relatedAdminList'); if(!el) return;
  const dl=document.getElementById('relSignList');
  if(dl && dl.children.length!==$.WORDS.length){
    dl.innerHTML=[...$.WORDS].sort((a,b)=>String(a.en).localeCompare(String(b.en),undefined,{sensitivity:'base'}))
      .map(w=>`<option value="${esc(w.en)}"></option>`).join('');
  }
  const pending=relatedPairsByStatus('pending');
  const approved=relatedPairsByStatus('approved');
  const rejected=relatedPairsByStatus('rejected');
  const section=(title,list,mode,empty,collapsed)=>{
    const body=list.length?list.map(p=>relPairRowHtml(p,mode)).join(''):`<p style="font-size:12px;color:var(--text3);">${empty}</p>`;
    return collapsed
      ? `<details style="margin-top:20px;"><summary class="rel-section-title" style="cursor:pointer;display:list-item;">${title} (${list.length})</summary>${body}</details>`
      : `<p class="rel-section-title">${title} (${list.length})</p>${body}`;
  };
  el.innerHTML=
    section('Waiting for approval',pending,'pending','Nothing waiting — all caught up.',false)+
    section('Approved (shown on the site)',approved,'approved','No approved links yet.',false)+
    section('Rejected (hidden)',rejected,'rejected','None.',true);
  refreshRelatedBadge();
}
// Writes only the given fields to one sign doc. Goes through the same
// submitEditWithReview() path as every other sign edit, so a Staff admin's
// approval is still logged for Main Admin in Pending Review.
async function writeSignFields(id, fields){
  const w=findWordById(id); if(!w) throw new Error('Sign not found: '+id);
  const before={...w};
  await submitEditWithReview('signs', w.id, w.en, before, fields);
  Object.assign(w, fields);
}
const relUniq=arr=>[...new Set(arr.map(String))];
const relWithout=(arr,id)=>arr.filter(x=>x!==String(id));
async function afterRelatedChange(msg){
  regeneratePublicSnapshot();
  renderRelatedAdmin();
  if($.activeWord){ const w=findWordById($.activeWord); if(w) renderDetail(w); }
  showToast(msg);
}
window.approveRelatedPair=async function(a,b){
  const wa=findWordById(a), wb=findWordById(b); if(!wa||!wb) return;
  showSaving(true);
  try{
    await writeSignFields(a,{
      related:relUniq([...relIds(wa,'related'),b]),
      relatedPending:relWithout(relIds(wa,'relatedPending'),b),
      relatedRejected:relWithout(relIds(wa,'relatedRejected'),b),
    });
    await writeSignFields(b,{
      related:relUniq([...relIds(wb,'related'),a]),
      relatedPending:relWithout(relIds(wb,'relatedPending'),a),
      relatedRejected:relWithout(relIds(wb,'relatedRejected'),a),
    });
  }catch(err){ console.error('approveRelatedPair failed:',err); showToast('⚠ Could not approve. Try again.'); showSaving(false); return; }
  showSaving(false);
  afterRelatedChange('Approved — now shown on both signs');
};
// Used both for rejecting a waiting pair and for removing an approved link.
// Either way the pair ends up in "Rejected" so a built-in suggestion doesn't
// pop back into the waiting list on its own.
window.rejectRelatedPair=async function(a,b){
  const wa=findWordById(a), wb=findWordById(b); if(!wa||!wb) return;
  showSaving(true);
  try{
    await writeSignFields(a,{
      related:relWithout(relIds(wa,'related'),b),
      relatedPending:relWithout(relIds(wa,'relatedPending'),b),
      relatedRejected:relUniq([...relIds(wa,'relatedRejected'),b]),
    });
    if(relIds(wb,'related').includes(String(a)) || relIds(wb,'relatedPending').includes(String(a))){
      await writeSignFields(b,{
        related:relWithout(relIds(wb,'related'),a),
        relatedPending:relWithout(relIds(wb,'relatedPending'),a),
      });
    }
  }catch(err){ console.error('rejectRelatedPair failed:',err); showToast('⚠ Could not save. Try again.'); showSaving(false); return; }
  showSaving(false);
  afterRelatedChange('Hidden — not shown on the site');
};
window.reopenRelatedPair=async function(a,b){
  const wa=findWordById(a), wb=findWordById(b); if(!wa||!wb) return;
  showSaving(true);
  try{
    await writeSignFields(a,{
      relatedRejected:relWithout(relIds(wa,'relatedRejected'),b),
      relatedPending:relUniq([...relIds(wa,'relatedPending'),b]),
    });
    if(relIds(wb,'relatedRejected').includes(String(a))){
      await writeSignFields(b,{relatedRejected:relWithout(relIds(wb,'relatedRejected'),a)});
    }
  }catch(err){ console.error('reopenRelatedPair failed:',err); showToast('⚠ Could not save. Try again.'); showSaving(false); return; }
  showSaving(false);
  afterRelatedChange('Moved back to the waiting list');
};
window.proposeRelatedPair=async function(){
  const pick=inputId=>{
    const name=(document.getElementById(inputId).value||'').trim().toLowerCase();
    const hits=$.WORDS.filter(w=>String(w.en).trim().toLowerCase()===name);
    return {name, hits};
  };
  const A=pick('relAddA'), B=pick('relAddB');
  if(!A.name||!B.name){ showToast('Choose two signs.'); return; }
  if(!A.hits.length||!B.hits.length){ showToast('Pick each sign from the list so the name matches exactly.'); return; }
  if(A.hits.length>1||B.hits.length>1){ showToast('More than one sign has that exact name — rename one first so they can be told apart.'); return; }
  const wa=A.hits[0], wb=B.hits[0];
  if(String(wa.id)===String(wb.id)){ showToast('Choose two different signs.'); return; }
  const st=relatedPairStatus(wa.id,wb.id);
  const listed=relatedPairsByStatus('pending').some(p=>[p.a,p.b].sort().join('|')===[String(wa.id),String(wb.id)].sort().join('|'));
  if(st==='approved'){ showToast('These two are already linked.'); return; }
  if(st==='rejected'){ showToast('This pair was rejected before — use “Back to waiting list” in the Rejected section.'); return; }
  if(listed){ showToast('This pair is already waiting for approval.'); return; }
  showSaving(true);
  try{ await writeSignFields(wa.id,{relatedPending:relUniq([...relIds(wa,'relatedPending'),wb.id])}); }
  catch(err){ console.error('proposeRelatedPair failed:',err); showToast('⚠ Could not save. Try again.'); showSaving(false); return; }
  showSaving(false);
  document.getElementById('relAddA').value=''; document.getElementById('relAddB').value='';
  afterRelatedChange('Added to the waiting list');
};
/* ══ CATEGORIES & TAGS PANEL (per-document model) ══ */
// Rename a custom CATEGORY itself (e.g. "MSSD Students"). Its name appears in the card title, the
// sign editor, filters, top nav, Topics card and category page, so all of those are refreshed.
// Signs store values under cf_<id>, not the name, so no sign needs rewriting.
window.renameCustomCategory=async function(fieldId){
  const cf=$.CUSTOM_FIELDS.find(f=>f.id===fieldId); if(!cf) return;
  const nv=prompt('Rename this category:', cf.name);
  if(nv===null) return;
  const name=nv.trim();
  if(!name || name===cf.name) return;
  if(name.length>60){ showToast('Name is too long (max 60 characters).'); return; }
  if($.CUSTOM_FIELDS.some(f=>f.id!==cf.id && f.name.toLowerCase()===name.toLowerCase())){ showToast('A category with that name already exists.'); return; }
  const updates={name};
  if(!cf.heroTitle || cf.heroTitle===cf.name) updates.heroTitle=name; // keep the page heading in step unless it was customised
  showSaving(true);
  try{ await setDoc(doc(db,'customFields',cf.id),updates,{merge:true}); }
  catch(err){ console.error(err); showToast('⚠ Could not rename ('+(err&&err.code?err.code:'error')+').'); showSaving(false); return; }
  showSaving(false);
  Object.assign(cf,updates);
  patchGlobalAfterSave('customFields',cf.id,cf);
  regeneratePublicSnapshot();
  renderOptionsPanel(); buildFilterPanel(); doFilter();
  if(typeof renderHeaderNav==='function') renderHeaderNav();
  if(typeof rerenderActiveLandingSurface==='function') rerenderActiveLandingSurface();
  showToast('Category renamed');
};
function renderOptionsPanel(){
  const wrap=document.getElementById('optionsCardsWrap'); wrap.innerHTML='';
  appendBuiltinCard(wrap,'Categories','categories',$.CATEGORIES,'multiselect','cat','Multi-select on each sign.');
  appendBuiltinCard(wrap,'Topics / Subjects','topics',$.TOPICS,'multiselect','topic','Multi-select on each sign.');
  appendBuiltinCard(wrap,'Difficulty Levels','difficulties',$.DIFFICULTIES,'singleselect','diff','Single-select on each sign.');
  appendBuiltinCard(wrap,'Special Tags','tags',$.SPECIAL_TAGS,'multiselect','tag','Multi-select tags for filtering.',true);
  $.CUSTOM_FIELDS.forEach(cf=>{
    const opts=$.CUSTOM_OPTIONS.filter(o=>o.fieldId===cf.id);
    appendCustomCard(wrap,cf,opts);
  });
}
// Builds the card shell, appends it to the live DOM (wrap is already attached to
// the document), THEN renders its rows. Row rendering depends on document.getElementById,
// which only finds elements that are already attached — calling it before appendChild
// silently fails and leaves the card permanently empty.
function appendBuiltinCard(wrap,title,colName,items,type,key,subtitle,wide=false){
  const card=makeBuiltinCard(title,colName,type,key,subtitle,wide);
  wrap.appendChild(card);
  renderValueRows('blt_'+key,items,wide,(id,val)=>renameBuiltinValue(colName,key,id,val),(id)=>deleteBuiltinValue(colName,key,id),colName);
}
function appendCustomCard(wrap,cf,items){
  const card=makeCustomCard(cf);
  wrap.appendChild(card);
  if(cf.type!=='paragraph'){
    renderValueRows('cst_'+cf.id,items,false,(id,val)=>renameCustomValue(cf.id,id,val),(id)=>deleteCustomValue(cf.id,id),'customFieldOptions');
  }
}
function makeBuiltinCard(title,colName,type,key,subtitle,wide=false){
  const card=document.createElement('div'); card.className='options-card';
  if(wide) card.style.gridColumn='1/-1';
  const listId='blt_'+key;
  card.innerHTML=`
    <div class="options-card-title">${esc(title)} <span style="font-size:10px;color:var(--text3);font-weight:400;">${type==='singleselect'?'(single-select)':'(multi-select)'}</span></div>
    <div class="options-card-sub">${esc(subtitle)}</div>
    <div class="options-list" id="${listId}" ${wide?'style="flex-direction:row;flex-wrap:wrap;max-height:none;"':''}></div>
    <div class="options-add-row"><input type="text" id="new_${key}" placeholder="New value..." onkeydown="if(event.key==='Enter')addBuiltinValue(${jsStr(colName)},${jsStr(key)})"/><button onclick="addBuiltinValue(${jsStr(colName)},${jsStr(key)})">Add</button></div>
  `;
  return card;
}
function makeCustomCard(cf){
  const card=document.createElement('div'); card.className='options-card';
  const listId='cst_'+cf.id;
  const typeLabel=cf.type==='paragraph'?'(paragraph text) · custom':cf.type==='singleselect'?'(single-select) · custom':'(multi-select) · custom';
  const rBadge=cf.researcherOnly?`<span class="researcher-badge"><i class="ti ti-microscope" style="font-size:10px;"></i> Researcher only</span>`:'';
  const optionsSection=cf.type==='paragraph'?`<p style="font-size:12px;color:var(--text3);padding:4px 2px;font-style:italic;">Paragraph fields don't have preset options — admins enter text per sign.</p>`:`<div class="options-list" id="${listId}"></div><div class="options-add-row"><input type="text" id="newc_${cf.id}" placeholder="New value..." onkeydown="if(event.key==='Enter')addCustomValue(${jsStr(cf.id)})"/><button onclick="addCustomValue(${jsStr(cf.id)})">Add</button></div>`;
  card.innerHTML=`
    <div class="options-card-title" style="display:flex;align-items:center;justify-content:space-between;">
      <span>${esc(cf.name)} <button class="row-btn" onclick="renameCustomCategory(${jsStr(cf.id)})" title="Rename this category" style="vertical-align:middle;"><i class="ti ti-pencil"></i></button> <span style="font-size:10px;color:var(--text3);font-weight:400;">${typeLabel}</span>${rBadge}</span>
      <button class="row-btn del" onclick="deleteCustomCategory(${jsStr(cf.id)})" title="Delete this category"><i class="ti ti-trash"></i></button>
    </div>
    <div class="options-card-sub">Custom category — appears in sign editor and filters.</div>
    <label class="cf-landing-toggle"><input type="checkbox" id="cfResearcher_${cf.id}" ${cf.researcherOnly?'checked':''} onchange="toggleResearcherOnly(${jsStr(cf.id)},this.checked)"/> Researcher only (hidden from students and guests)</label>
    <label class="cf-landing-toggle"><input type="checkbox" id="cfLanding_${cf.id}" ${cf.showOnLanding?'checked':''} onchange="toggleCategoryOnLanding('customFields',${jsStr(cf.id)},this.checked)"/> Show as a card on the Topics landing page</label>
    <label class="cf-landing-toggle"><input type="checkbox" id="cfNav_${cf.id}" ${cf.showInNav?'checked':''} onchange="toggleCategoryInNav(${jsStr(cf.id)},this.checked)"/> Show as a top navigation item</label>
    <textarea class="topic-card-desc-input" id="cfDesc_${cf.id}" placeholder="Optional description shown on the card..." onblur="saveCategoryCardDesc('customFields',${jsStr(cf.id)},this.value)">${esc(cf.description||'')}</textarea>
    ${optionsSection}
  `;
  return card;
}
function renderValueRows(listId,items,wide,onRename,onDelete,colName){
  const el=document.getElementById(listId); if(!el) return;
  el.innerHTML='';
  if(!items.length){ el.innerHTML='<p style="font-size:11px;color:var(--text3);padding:4px 2px;">No options yet — add one below.</p>'; return; }
  const isTopics=colName==='topics';
  const isCustomOpt=colName==='customFieldOptions';
  items.forEach(item=>{
    const row=document.createElement('div');
    if(wide){
      row.style.cssText='display:flex;align-items:center;gap:4px;background:var(--bg2);border:0.5px solid var(--border);border-radius:20px;padding:3px 4px 3px 10px;';
      // Tags used to render as a read-only <span>, so a tag could not be renamed at all.
      row.innerHTML=`<input type="text" value="${esc(item.value)}" title="Click to rename — press Enter or click away to save" size="${Math.max(4,String(item.value).length+1)}" style="font-size:12px;border:none;background:transparent;outline:none;color:var(--text);min-width:40px;"/><button class="option-row-del" style="width:20px;height:20px;border-radius:50%;"><i class="ti ti-x" style="font-size:11px;"></i></button>`;
      const tagInp=row.querySelector('input');
      tagInp.oninput=()=>{ tagInp.size=Math.max(4,tagInp.value.length+1); };
      tagInp.onchange=(e)=>onRename(item.id,e.target.value);
      tagInp.onkeydown=(e)=>{ if(e.key==='Enter'){ e.preventDefault(); tagInp.blur(); } };
      row.querySelector('button').onclick=()=>onDelete(item.id);
    } else if(isTopics){
      row.className='option-row'; row.style.flexDirection='column'; row.style.alignItems='stretch'; row.style.gap='6px';
      const showOn=item.showOnLanding!==false; // topics default to shown
      row.innerHTML=`
        <div style="display:flex;align-items:center;gap:8px;">
          <input type="text" value="${esc(item.value)}" title="Click to rename — press Enter or click away to save" style="flex:1;border:none;border-bottom:1px dashed var(--border2);background:transparent;font-size:13px;color:var(--text);outline:none;padding:2px 0;"/>
          <button class="option-row-del"><i class="ti ti-x"></i></button>
        </div>
        <label class="cf-landing-toggle" style="margin:0;"><input type="checkbox" ${showOn?'checked':''}/> Show as a card on the Topics landing page</label>
        <textarea class="topic-card-desc-input" placeholder="Optional description shown on the card..." style="margin:0;">${esc(item.description||'')}</textarea>
      `;
      row.querySelector('input[type="text"]').onchange=(e)=>onRename(item.id,e.target.value);
      row.querySelector('button').onclick=()=>onDelete(item.id);
      row.querySelector('input[type="checkbox"]').onchange=(e)=>toggleCategoryOnLanding('topics',item.id,e.target.checked);
      row.querySelector('textarea').onblur=(e)=>saveCategoryCardDesc('topics',item.id,e.target.value);
    } else if(isCustomOpt){
      row.className='option-row'; row.style.flexDirection='column'; row.style.alignItems='stretch'; row.style.gap='6px';
      const showOn=item.showOnLanding!==false; // options default to shown (the category-level switch is the real opt-in gate)
      row.innerHTML=`
        <div style="display:flex;align-items:center;gap:8px;">
          <input type="text" value="${esc(item.value)}" title="Click to rename — press Enter or click away to save" style="flex:1;border:none;border-bottom:1px dashed var(--border2);background:transparent;font-size:13px;color:var(--text);outline:none;padding:2px 0;"/>
          <button class="option-row-del"><i class="ti ti-x"></i></button>
        </div>
        <label class="cf-landing-toggle" style="margin:0;"><input type="checkbox" ${showOn?'checked':''}/> Show as a card on this category's page</label>
        <textarea class="topic-card-desc-input" placeholder="Optional description shown on the card..." style="margin:0;">${esc(item.description||'')}</textarea>
      `;
      row.querySelector('input[type="text"]').onchange=(e)=>onRename(item.id,e.target.value);
      row.querySelector('button').onclick=()=>onDelete(item.id);
      row.querySelector('input[type="checkbox"]').onchange=(e)=>toggleCategoryOnLanding('customFieldOptions',item.id,e.target.checked);
      row.querySelector('textarea').onblur=(e)=>saveCategoryCardDesc('customFieldOptions',item.id,e.target.value);
    } else {
      row.className='option-row';
      row.innerHTML=`<input type="text" value="${esc(item.value)}"/><button class="option-row-del"><i class="ti ti-x"></i></button>`;
      row.querySelector('input').onchange=(e)=>onRename(item.id,e.target.value);
      row.querySelector('button').onclick=()=>onDelete(item.id);
    }
    el.appendChild(row);
  });
}
// ── Landing-card visibility & description (shared by Topics-landing
// cards, top-nav items, AND second-layer category-option cards) ──
// "showOnLanding" only controls whether a card appears on its landing
// surface — it never touches the underlying topic/customField/option
// value, the signs tagged with it, or any other data. Turning a card OFF
// is the one action here that gets review-gated for staff (Main Admin
// acts immediately either way): the card disappears right away for
// everyone (optimistic), but a staff toggle-off also files a
// pendingReview so Main Admin can restore it. Turning a card ON is never
// review-gated — only "removing" something from public view needs a check.
function arrFor(colName){
  if(colName==='topics') return $.TOPICS;
  if(colName==='customFieldOptions') return $.CUSTOM_OPTIONS;
  return $.CUSTOM_FIELDS;
}
window.toggleResearcherOnly=async function(fieldId,on){
  const cf=$.CUSTOM_FIELDS.find(f=>f.id===fieldId); if(!cf) return;
  cf.researcherOnly=on;
  try{ await setDoc(doc(db,'customFields',fieldId),{researcherOnly:on},{merge:true}); }
  catch(err){ console.error(err); showToast('⚠ Could not save. Try again.'); cf.researcherOnly=!on; return; }
  buildFilterPanel();
  showToast(on?'Field set to Researcher only':'Field visible to all roles');
};
window.toggleCategoryOnLanding=async function(colName,id,showOn){
  const arr = arrFor(colName);
  const item = arr.find(x=>x.id===id); if(!item) return;
  const before = {...item};
  item.showOnLanding = showOn; // optimistic local update — card list re-renders immediately
  rerenderActiveLandingSurface();
  if(showOn || $.isMainAdmin){
    // Turning on, OR Main Admin turning off: write straight through, no
    // review. Also clears any stale _pendingReviewId so a card that was
    // previously flagged for staff removal doesn't keep showing the
    // "pending review" badge once it's back in normal (or main-admin) hands.
    try{ await setDoc(doc(db,colName,id), {showOnLanding:showOn, _pendingReviewId:null}, {merge:true}); }
    catch(err){ console.error(err); showToast('⚠ Could not save. Try again.'); item.showOnLanding=before.showOnLanding; rerenderActiveLandingSurface(); return; }
    item._pendingReviewId=null;
    showToast(showOn?'Card shown':'Card removed');
  } else {
    // Staff turning off: write through now (so the optimistic hide is
    // real, not just local) but leave the prior state in a pendingReview.
    try{
      await setDoc(doc(db,colName,id), {showOnLanding:false}, {merge:true});
      const reviewId = await createPendingReview(colName, id, item.value||item.name, 'edit', before, {...item, showOnLanding:false});
      await setDoc(doc(db,colName,id), {_pendingReviewId:reviewId}, {merge:true});
      item._pendingReviewId=reviewId;
    }catch(err){ console.error(err); showToast('⚠ Could not save. Try again.'); return; }
    showToast('Card removed — sent to Main Admin for review');
  }
};
window.saveCategoryCardDesc=async function(colName,id,desc){
  const arr = arrFor(colName);
  const item = arr.find(x=>x.id===id); if(!item) return;
  desc=desc.trim();
  if(item.description===desc) return; // no change, skip the write
  item.description=desc;
  try{ await setDoc(doc(db,colName,id), {description:desc}, {merge:true}); }
  catch(err){ console.error(err); showToast('⚠ Could not save description.'); return; }
  rerenderActiveLandingSurface();
};
window.addBuiltinValue=async function(colName,key){
  const inp=document.getElementById('new_'+key);
  const val=inp.value.trim(); if(!val) return;
  const arr=builtinFieldByCol(colName).arr;
  if(arr.some(x=>x.value===val)){ showToast('That value already exists.'); return; }
  const newDoc=await addValue(colName,val); if(!newDoc) return;
  arr.push(newDoc);
  regeneratePublicSnapshot();
  inp.value='';
  buildFilterPanel(); buildFilterTags();
  const wide=colName==='tags';
  renderValueRows('blt_'+key, arr, wide, (id,v)=>renameBuiltinValue(colName,key,id,v), (id)=>deleteBuiltinValue(colName,key,id), colName);
  showToast(`"${val}" added`);
};
window.renameBuiltinValue=async function(colName,key,id,newVal){
  newVal=newVal.trim(); if(!newVal) return;
  const arr=builtinFieldByCol(colName).arr;
  const item=arr.find(x=>x.id===id); if(!item) return;
  const oldVal=item.value;
  if(arr.some(x=>x.id!==id && x.value===newVal)){ showToast('That value already exists.'); return; }
  const ok=await updateValueDoc(colName,id,{value:newVal});
  if(!ok) return;
  item.value=newVal;
  await propagateValueToSigns(colName,{},oldVal,newVal);
  const field=builtinFieldByCol(colName).field;
  $.WORDS.forEach(w=>{
    const v=w[field];
    if(Array.isArray(v)) w[field]=v.map(x=>x===oldVal?newVal:x);
    else if(v===oldVal) w[field]=newVal;
  });
  buildFilterPanel(); doFilter();
  showToast('Renamed');
};
window.deleteBuiltinValue=async function(colName,key,id){
  const arr=builtinFieldByCol(colName).arr;
  const idx=arr.findIndex(x=>x.id===id); if(idx===-1) return;
  const removed=arr[idx].value;
  const note = $.isMainAdmin
    ? 'This cannot be undone.'
    : 'This will be hidden right away and sent to Main Admin for review.';
  if(!confirm(`Delete "${removed}"?\n${note}`)) return;
  const ok=await deleteValueDoc(colName,id,removed);
  if(!ok) return;
  // (deleteValueDoc already removed it from the global list; Main Admin's delete is final,
  // so also strip it from the signs in Firestore. Staff deletes wait for approval.)
  if($.isMainAdmin) await propagateValueToSigns(colName,{},removed,null);
  const field=builtinFieldByCol(colName).field;
  $.WORDS.forEach(w=>{
    const v=w[field];
    if(Array.isArray(v)) w[field]=v.filter(x=>x!==removed);
    else if(v===removed) w[field]='';
  });
  if(colName==='tags') buildFilterTags();
  buildFilterPanel(); doFilter();
  const wide=colName==='tags';
  renderValueRows('blt_'+key, builtinFieldByCol(colName).arr, wide, (rid,v)=>renameBuiltinValue(colName,key,rid,v), (rid)=>deleteBuiltinValue(colName,key,rid), colName);
  showToast('Deleted');
};
window.addNewCategoryBlock=async function(){
  const name=document.getElementById('newFieldName').value.trim();
  const type=document.getElementById('newFieldType').value;
  const optsRaw=document.getElementById('newFieldOptions').value.trim();
  const researcherOnly=document.getElementById('newFieldResearcher')?.checked||false;
  if(!name){ showToast('Please enter a category name.'); return; }
  if($.CUSTOM_FIELDS.some(f=>f.name.toLowerCase()===name.toLowerCase())){ showToast('A category with that name already exists.'); return; }
  showSaving(true);
  let fieldRef;
  try{ fieldRef=await addDoc(collection(db,'customFields'),{name,type,researcherOnly}); }
  catch(err){ console.error(err); showToast('⚠ Could not create category.'); showSaving(false); return; }
  const newField={id:fieldRef.id,name,type,researcherOnly};
  $.CUSTOM_FIELDS.push(newField);
  // Paragraph fields don't have options
  const opts=(type==='paragraph'||!optsRaw)?[]:optsRaw.split(',').map(s=>s.trim()).filter(Boolean);
  for(const v of opts){
    try{
      const optRef=await addDoc(collection(db,'customFieldOptions'),{fieldId:newField.id,value:v});
      $.CUSTOM_OPTIONS.push({id:optRef.id,fieldId:newField.id,value:v});
    }catch(err){ console.error(err); }
  }
  showSaving(false);
  document.getElementById('newFieldName').value='';
  document.getElementById('newFieldOptions').value='';
  if(document.getElementById('newFieldResearcher')) document.getElementById('newFieldResearcher').checked=false;
  regeneratePublicSnapshot();
  buildFilterPanel(); renderOptionsPanel();
  showToast(`Category "${name}" created${opts.length?` with ${opts.length} option(s)`:''}`);
};
// Deletes a whole custom category (the field doc + all its options). Routed through
// deleteValueDoc() — same as every other delete in the app — instead of a raw deleteDoc():
// Firestore rules only grant hard delete() to Main Admin, so a staff admin calling
// deleteDoc() directly here would always fail with permission-denied. Going through
// deleteValueDoc()/submitDeleteWithReview() gives staff the same "soft-hide now,
// finalize on Main Admin approval" path that signs/handshapes/builtin values already use.
window.deleteCustomCategory=async function(fieldId){
  const cf=$.CUSTOM_FIELDS.find(f=>f.id===fieldId); if(!cf) return;
  const note = $.isMainAdmin
    ? 'This cannot be undone.'
    : 'This will be hidden right away and sent to Main Admin for review.';
  if(!confirm(`Delete category "${cf.name}"? This removes it from all signs.\n${note}`)) return;
  const opts=$.CUSTOM_OPTIONS.filter(o=>o.fieldId===fieldId);
  const okField=await deleteValueDoc('customFields', fieldId, cf.name);
  if(!okField) return;
  await Promise.all(opts.map(o=>deleteValueDoc('customFieldOptions', o.id, o.value)));
  if($.isMainAdmin) await purgeFieldFromSigns('cf_'+fieldId);
  $.CUSTOM_FIELDS=$.CUSTOM_FIELDS.filter(f=>f.id!==fieldId);
  $.CUSTOM_OPTIONS=$.CUSTOM_OPTIONS.filter(o=>o.fieldId!==fieldId);
  $.WORDS.forEach(w=>{ delete w['cf_'+fieldId]; });
  buildFilterPanel(); renderOptionsPanel();
  showToast($.isMainAdmin?'Category deleted':'Category removed — sent to Main Admin for review');
};
window.addCustomValue=async function(fieldId){
  const inp=document.getElementById('newc_'+fieldId);
  const val=inp.value.trim(); if(!val) return;
  if($.CUSTOM_OPTIONS.some(o=>o.fieldId===fieldId&&o.value===val)){ showToast('That value already exists.'); return; }
  showSaving(true);
  try{
    const ref=await addDoc(collection(db,'customFieldOptions'),{fieldId,value:val});
    $.CUSTOM_OPTIONS.push({id:ref.id,fieldId,value:val});
  }catch(err){ console.error(err); showToast('⚠ Could not save.'); showSaving(false); return; }
  showSaving(false);
  inp.value='';
  regeneratePublicSnapshot();
  buildFilterPanel();
  const opts=$.CUSTOM_OPTIONS.filter(o=>o.fieldId===fieldId);
  renderValueRows('cst_'+fieldId, opts, false, (id,v)=>renameCustomValue(fieldId,id,v), (id)=>deleteCustomValue(fieldId,id), 'customFieldOptions');
  showToast(`"${val}" added`);
};
window.renameCustomValue=async function(fieldId,optId,newVal){
  newVal=newVal.trim(); if(!newVal) return;
  const opt=$.CUSTOM_OPTIONS.find(o=>o.id===optId); if(!opt) return;
  const oldVal=opt.value;
  if($.CUSTOM_OPTIONS.some(o=>o.fieldId===fieldId && o.id!==optId && o.value===newVal)){ showToast('That value already exists.'); return; }
  const ok=await updateValueDoc('customFieldOptions',optId,{value:newVal});
  if(!ok) return;
  opt.value=newVal;
  await propagateValueToSigns('customFieldOptions',{fieldId},oldVal,newVal);
  const field='cf_'+fieldId;
  $.WORDS.forEach(w=>{
    const v=w[field];
    if(Array.isArray(v)) w[field]=v.map(x=>x===oldVal?newVal:x);
    else if(v===oldVal) w[field]=newVal;
  });
  buildFilterPanel(); doFilter();
  showToast('Renamed');
};
window.deleteCustomValue=async function(fieldId,optId){
  const idx=$.CUSTOM_OPTIONS.findIndex(o=>o.id===optId); if(idx===-1) return;
  const removed=$.CUSTOM_OPTIONS[idx].value;
  const note = $.isMainAdmin
    ? 'This cannot be undone.'
    : 'This will be hidden right away and sent to Main Admin for review.';
  if(!confirm(`Delete "${removed}"?\n${note}`)) return;
  // BUG FIX: deleteValueDoc() already reassigned CUSTOM_OPTIONS without this option; the old
  // extra CUSTOM_OPTIONS.splice(idx,1) here then removed the NEXT option from the in-memory
  // list (and from the next rebuilt public snapshot).
  const ok=await deleteValueDoc('customFieldOptions',optId,removed);
  if(!ok) return;
  if($.isMainAdmin) await propagateValueToSigns('customFieldOptions',{fieldId},removed,null);
  const field='cf_'+fieldId;
  $.WORDS.forEach(w=>{
    const v=w[field];
    if(Array.isArray(v)) w[field]=v.filter(x=>x!==removed);
    else if(v===removed) w[field]='';
  });
  buildFilterPanel(); doFilter();
  const opts=$.CUSTOM_OPTIONS.filter(o=>o.fieldId===fieldId);
  renderValueRows('cst_'+fieldId, opts, false, (id,v)=>renameCustomValue(fieldId,id,v), (id)=>deleteCustomValue(fieldId,id), 'customFieldOptions');
  showToast('Deleted');
};
/* ══ INLINE + BUTTONS (from inside Edit modal) ══ */
window.inlineAddBuiltin=async function(key){
  const labels={cat:'category',topic:'topic',diff:'difficulty',tag:'tag',hand:'handshape'};
  const val=prompt(`New ${labels[key]||key}:`); if(!val?.trim()) return;
  const v=val.trim();
  const {col:colName,arr}=builtinFieldByKey(key);
  if(arr.some(x=>x.value===v)){ showToast('That value already exists.'); return; }
  const newDoc=await addValue(colName,v); if(!newDoc) return;
  arr.push(newDoc);
  regeneratePublicSnapshot();
  buildFilterPanel(); buildFilterTags();
  if(key==='hand') buildHsGrid();
  buildModalFields($.WORDS.find(x=>x.id===$.editingId)||{});
  showToast(`"${v}" added`);
};
window.inlineAddCustom=async function(fieldId){
  const val=prompt('New option:'); if(!val?.trim()) return;
  const v=val.trim();
  if($.CUSTOM_OPTIONS.some(o=>o.fieldId===fieldId&&o.value===v)){ showToast('That value already exists.'); return; }
  showSaving(true);
  try{
    const ref=await addDoc(collection(db,'customFieldOptions'),{fieldId,value:v});
    $.CUSTOM_OPTIONS.push({id:ref.id,fieldId,value:v});
  }catch(err){ console.error(err); showToast('⚠ Could not save.'); showSaving(false); return; }
  showSaving(false);
  regeneratePublicSnapshot();
  buildFilterPanel();
  buildModalFields($.WORDS.find(x=>x.id===$.editingId)||{});
  showToast(`"${v}" added`);
};
/* ══ HANDSHAPE IMAGE MANAGEMENT ══ */
// Shows how much space the pictures take in the visitors' snapshot, with a
// one-click fix when some were uploaded before pictures were resized.
const HS_IMG_BIG_BYTES=70000;
function renderHsImgSizeNote(){
  const el=document.getElementById('hsImgSizeNote'); if(!el) return;
  const total=$.HANDSHAPES.reduce((t,h)=>t+dataUrlBytes(h.image),0);
  const big=$.HANDSHAPES.filter(h=>dataUrlBytes(h.image)>HS_IMG_BIG_BYTES);
  if(!total){ el.style.display='none'; return; }
  el.style.display='flex';
  el.innerHTML=`<span><i class="ti ti-photo"></i> Pictures use <strong>${Math.round(total/1024)} KB</strong> of the visitors’ snapshot (whole snapshot doc limit ≈ 976 KB).${big.length?` <strong>${big.length}</strong> picture${big.length===1?' is':'s are'} larger than needed.`:''}</span>`
    +(big.length?`<button class="btn" onclick="shrinkHandshapeImages()"><i class="ti ti-arrows-minimize"></i> Shrink images</button>`:'');
}
window.shrinkHandshapeImages=async function(){
  const big=$.HANDSHAPES.filter(h=>dataUrlBytes(h.image)>HS_IMG_BIG_BYTES);
  if(!big.length) return;
  if(!confirm(`Resize ${big.length} handshape picture(s) to at most ${HS_IMG_MAX_SIDE} px? They are shown small on the site, so they will look the same.`)) return;
  let done=0, saved=0;
  $.snapshotWarnPaused=true; // each save rebuilds the snapshot; don't warn until all are done
  showSaving(true);
  for(const h of big){
    try{
      const small=await shrinkImageSrc(h.image);
      if(small.length>=h.image.length) continue;
      const before=h.image.length;
      if(await updateValueDoc('handshapes',h.id,{image:small})){ h.image=small; done++; saved+=before-small.length; }
    }catch(err){ console.error('shrink failed for',h.value,err); }
  }
  $.snapshotWarnPaused=false;
  const ok=await regeneratePublicSnapshot(); // warns now if it's still too big
  showSaving(false);
  buildHsGrid(); renderHsMgGrid();
  if(ok) showToast(done?`Shrunk ${done} picture(s), saved ${Math.round(saved/1024)} KB. Visitors' copy updated.`:'Nothing could be shrunk further.');
};
function renderHsMgGrid(){
  renderHsImgSizeNote();
  const grid=document.getElementById('hsMgGrid'); grid.innerHTML='';
  let dragSrcId=null;
  $.HANDSHAPES.forEach(h=>{
    const cell=document.createElement('div'); cell.className='hs-manage-cell'; cell.draggable=true; cell.dataset.id=h.id;
    const handle=document.createElement('div'); handle.className='hs-manage-drag-handle'; handle.innerHTML='<i class="ti ti-grip-vertical"></i> drag to reorder'; cell.appendChild(handle);
    const preview=document.createElement('div'); preview.className='hs-manage-preview';
    if(h.image){ const img=document.createElement('img'); img.src=h.image; img.alt=h.value; preview.appendChild(img); }
    else { const sp=document.createElement('span'); sp.className='hs-manage-letter'; sp.textContent=h.value; preview.appendChild(sp); }
    cell.appendChild(preview);
    const lbl=document.createElement('div'); lbl.className='hs-manage-lbl'; lbl.textContent=h.value; cell.appendChild(lbl);
    const ul=document.createElement('label'); ul.className='hs-manage-upload';
    ul.innerHTML=`<i class="ti ti-upload" style="font-size:11px;margin-right:3px;"></i>${h.image?'Replace':'Upload'}`;
    const inp=document.createElement('input'); inp.type='file'; inp.accept='image/*'; inp.style.display='none';
    inp.onchange=async e=>{ const f=e.target.files[0]; if(!f) return; await uploadHandshapeImage(h,f); };
    ul.appendChild(inp); cell.appendChild(ul);
    if(h.image){
      const rmImg=document.createElement('button'); rmImg.className='hs-manage-del'; rmImg.innerHTML='<i class="ti ti-photo-off" style="font-size:11px;margin-right:2px;"></i>Remove image';
      rmImg.onclick=async()=>{ await updateValueDoc('handshapes',h.id,{image:''}); delete h.image; buildHsGrid(); renderHsMgGrid(); showToast('Image removed'); };
      cell.appendChild(rmImg);
    }
    const delHs=document.createElement('button'); delHs.className='hs-manage-del'; delHs.style.color='var(--danger)';
    delHs.innerHTML='<i class="ti ti-trash" style="font-size:11px;margin-right:2px;"></i>Delete';
    delHs.onclick=()=>openDeleteHandshapeConfirm(h.id,h.value);
    cell.appendChild(delHs);

    cell.addEventListener('dragstart', e=>{ dragSrcId=h.id; cell.classList.add('dragging'); e.dataTransfer.effectAllowed='move'; });
    cell.addEventListener('dragend', ()=>{ cell.classList.remove('dragging'); grid.querySelectorAll('.hs-manage-cell').forEach(c=>c.classList.remove('drag-over')); });
    cell.addEventListener('dragover', e=>{ e.preventDefault(); if(h.id!==dragSrcId) cell.classList.add('drag-over'); });
    cell.addEventListener('dragleave', ()=>{ cell.classList.remove('drag-over'); });
    cell.addEventListener('drop', async e=>{
      e.preventDefault(); cell.classList.remove('drag-over');
      if(!dragSrcId || dragSrcId===h.id) return;
      await reorderHandshapes(dragSrcId, h.id);
    });

    grid.appendChild(cell);
  });
}
// Move dragId to just before targetId in HANDSHAPES, persist new order to Firestore.
// Reordering is a display-only change with no content risk, so it bypasses
// the review queue entirely for both Main Admin and staff — it writes straight through.

async function reorderHandshapes(dragId, targetId){
  const srcIdx=$.HANDSHAPES.findIndex(h=>h.id===dragId);
  const tgtIdx=$.HANDSHAPES.findIndex(h=>h.id===targetId);
  if(srcIdx===-1||tgtIdx===-1) return;
  const [moved]=$.HANDSHAPES.splice(srcIdx,1);
  const newTgtIdx=$.HANDSHAPES.findIndex(h=>h.id===targetId);
  $.HANDSHAPES.splice(newTgtIdx,0,moved);
  // Persist sequential order values for all handshapes in one network
  // round-trip instead of one write per item — same result, far fewer
  // requests (and Firestore write-quota usage) as the list grows.
  showSaving(true);
  try{
    const batch=writeBatch(db);
    $.HANDSHAPES.forEach((h,i)=>{ h.order=i; batch.set(doc(db,'handshapes',h.id), {order:i}, {merge:true}); });
    await batch.commit();
  }catch(err){ console.error(err); showToast('⚠ Could not save new order.'); }
  showSaving(false);
  regeneratePublicSnapshot();
  buildHsGrid(); renderHsMgGrid(); buildFilterPanel();
}
let pendingDeleteHsId=null;
window.openDeleteHandshapeConfirm=function(id,value){
  pendingDeleteHsId=id;
  document.getElementById('deleteSignName').textContent=`Handshape "${value}"`;
  document.querySelector('#deleteModal .modal-title span:first-child').textContent='Delete handshape';
  document.getElementById('deleteModal').dataset.mode='handshape';
  setDeleteModalNote();
  document.getElementById('deleteModal').classList.add('show');
};
window.confirmDeleteHandshape=async function(){
  if(!pendingDeleteHsId) return;
  const idx=$.HANDSHAPES.findIndex(h=>h.id===pendingDeleteHsId); if(idx===-1) return;
  const removedVal=$.HANDSHAPES[idx].value;
  // BUG FIX: deleteValueDoc() already reassigned HANDSHAPES without this entry; the old extra
  // HANDSHAPES.splice(idx,1) removed the NEXT handshape from memory (and from later snapshots).
  const ok=await deleteValueDoc('handshapes',pendingDeleteHsId,removedVal);
  if(!ok){ closeDeleteModal(); return; }
  // Remove this handshape from any sign that used it (persisted for Main Admin; staff wait for approval)
  if($.isMainAdmin) await propagateValueToSigns('handshapes',{},removedVal,null);
  $.WORDS.forEach(w=>{ if(Array.isArray(w.hand)) w.hand=w.hand.filter(x=>x!==removedVal); });
  if($.activeAZ===removedVal) $.activeAZ=null;
  pendingDeleteHsId=null;
  closeDeleteModal();
  buildHsGrid(); renderHsMgGrid(); buildFilterPanel(); doFilter();
  showToast($.isMainAdmin?`Handshape "${removedVal}" deleted`:`Handshape "${removedVal}" removed — sent to Main Admin for review`);
};
window.addHandshape=async function(){
  const inp=document.getElementById('newHsInput');
  const v=inp.value.trim().toUpperCase(); if(!v) return;
  if($.HANDSHAPES.some(h=>h.value===v)){ showToast(`"${v}" already exists`); return; }
  const maxOrder=$.HANDSHAPES.reduce((m,h)=>typeof h.order==='number'?Math.max(m,h.order):m,-1);
  const newDoc=await addValue('handshapes',v,{order:maxOrder+1}); if(!newDoc) return;
  $.HANDSHAPES.push(newDoc);
  regeneratePublicSnapshot();
  inp.value='';
  buildHsGrid(); renderHsMgGrid(); buildFilterPanel();
  showToast(`Handshape "${v}" added`);
};
/* ══ FEEDBACK ADMIN ══ */
window.renderFeedbackAdmin=async function(){
  await loadFeedback();
  const typeF=document.getElementById('fbFilterType')?.value||'';
  const starF=document.getElementById('fbFilterStars')?.value||'';
  const list=$.FEEDBACKS.filter(f=>{ if(typeF&&f.type!==typeF) return false; if(starF&&String(f.rating)!==starF) return false; return true; });
  const el=document.getElementById('fbAdminList');
  if(!list.length){ el.innerHTML='<p style="color:var(--text3);font-size:13px;">No feedback yet.</p>'; return; }
  el.innerHTML=list.map(f=>{
    const stars=f.rating?('★'.repeat(f.rating)+'☆'.repeat(5-f.rating)):'';
    const date=f.ts?new Date(f.ts).toLocaleString():'';
    const name=f.displayName||'Anonymous';
    const pubBadge=f.text ? (f.isPublic?`<span class="fb-badge" style="background:var(--success-light);color:var(--success);">Public</span>`:`<span class="fb-badge">Private</span>`) : '';
    const reply=f.teamReply?`<div class="fb-team-reply"><div class="fb-team-reply-header"><i class="ti ti-shield-check" style="margin-right:3px;"></i>Response from the team</div><div class="fb-team-reply-text">${esc(f.teamReply)}</div></div>`:'';
    const isIgnored=$.adminReadState.ignoredFeedbackIds.includes(f.id);
    const isUnread=(f.ts||0)>$.adminReadState.lastSeenFeedbackTs && !isIgnored;
    const unreadDot=isUnread?`<span class="unread-dot" title="New since you last checked"></span>`:'';
    const ignoreBtn=isIgnored
      ? `<button class="row-btn" onclick="toggleIgnoreFeedback('${safeDocId(f.id)}')"><i class="ti ti-rotate"></i> Un-ignore</button>`
      : `<button class="row-btn" onclick="toggleIgnoreFeedback('${safeDocId(f.id)}')"><i class="ti ti-eye-off"></i> Ignore</button>`;
    return `<div class="fb-card" style="${isUnread?'border-left:3px solid var(--vexample);':''}">
      <div class="fb-card-header">
        ${unreadDot}
        <span style="font-size:12px;font-weight:600;">${esc(name)}</span>
        ${stars?`<span class="fb-stars">${stars}</span>`:''}
        <span class="fb-badge">${esc(f.type||'Other')}</span>
        ${pubBadge}
        ${isIgnored?`<span class="fb-badge" style="background:var(--bg2);color:var(--text3);">Ignored</span>`:''}
        ${f.signName?`<span class="fb-sign-ref">Re: ${esc(f.signName)}</span>`:'<span class="fb-sign-ref">General</span>'}
        <button class="fb-del-btn" onclick="deleteFeedback('${safeDocId(f.id)}','${safeDocId(f.signId)}')"><i class="ti ti-trash"></i></button>
      </div>
      ${f.text?`<p class="fb-card-text">${esc(f.text)}</p>`:''}
      ${reply}
      <div class="row-actions" style="margin-top:8px;">
        ${f.text ? (f.isPublic
          ? `<button class="row-btn" onclick="toggleFeedbackPublic('${safeDocId(f.signId)}','${safeDocId(f.id)}',false).then(renderFeedbackAdmin)"><i class="ti ti-eye-off"></i> Hide</button>`
          : `<button class="row-btn" onclick="toggleFeedbackPublic('${safeDocId(f.signId)}','${safeDocId(f.id)}',true).then(renderFeedbackAdmin)"><i class="ti ti-eye"></i> Make public</button>`) : ''}
        ${f.text ? `<button class="row-btn" onclick="openTeamReplyPrompt('${safeDocId(f.signId)}','${safeDocId(f.id)}').then(renderFeedbackAdmin)"><i class="ti ti-message-reply"></i> ${f.teamReply?'Edit reply':'Reply'}</button>` : ''}
        ${ignoreBtn}
      </div>
      <p class="fb-card-meta">${date}</p>
    </div>`;
  }).join('');
};
window.deleteFeedback=async function(id,signId){
  if(!confirm('Delete this feedback permanently? This cannot be undone.')) return;
  try{ await deleteDoc(doc(db,'feedbackComments',id)); }
  catch(err){ console.error(err); showToast('⚠ Could not delete feedback.'); return; }
  showToast('Feedback deleted');
  $.FEEDBACKS=$.FEEDBACKS.filter(f=>f.id!==id);
  if(signId && $.feedbackBySign[signId]) $.feedbackBySign[signId]=$.feedbackBySign[signId].filter(f=>f.id!==id);
  if(document.getElementById('pageAdmin').classList.contains('active')) renderFeedbackAdmin();
  paintCountBadge('feedbackCountBadge', unreadFeedbackCount());
  if($.activeWord){ const w=$.WORDS.find(x=>x.id===$.activeWord); if(w) renderDetail(w); }
};
/* ── Admin Contacts tab ── */
async function loadContacts(){
  try{
    const snap=await getDocs(query(collection(db,'contacts'), orderBy('ts','desc')));
    // Same convention as loadCollection(): a staff-submitted delete soft-hides
    // the doc (_hidden:true) pending Main Admin review — it disappears from
    // this list for everyone and only shows up in the Pending Review tab.
    $.CONTACTS=snap.docs.map(d=>({id:d.id,...d.data()})).filter(d=>!d._hidden);
  }catch(err){ console.error('loadContacts failed:',err); $.CONTACTS=[]; }
}
const CONTACT_TYPE_LABELS={
  general:'💬 General',
  student:'🎓 HS Student',
  teacher:'🏫 Teacher',
  researcher:'🔬 Researcher'
};
window.renderContactsAdmin=async function(){
  const el=document.getElementById('contactAdminList');
  if(el) el.innerHTML='<p style="color:var(--text3);font-size:13px;">Loading…</p>';
  await loadContacts();
  if(!el) return;
  if(!$.CONTACTS.length){ el.innerHTML='<p style="color:var(--text3);font-size:13px;">No messages yet.</p>'; return; }
  el.innerHTML=$.CONTACTS.map(c=>{
    const date=c.ts?new Date(c.ts).toLocaleString():'';
    const typeLabel=CONTACT_TYPE_LABELS[c.type]||c.type||'—';
    const typePill=`<span class="fb-badge" style="background:${c.type==='researcher'?'#ede9fe':c.type==='teacher'?'var(--success-light)':c.type==='student'?'var(--accent-light)':'var(--bg2)'};color:${c.type==='researcher'?'#7c3aed':c.type==='teacher'?'var(--success)':c.type==='student'?'var(--accent)':'var(--text2)'};">${esc(typeLabel)}</span>`;
    const preview=c.message?(c.message.length>80?c.message.slice(0,80)+'…':c.message):'';
    const isIgnored=$.adminReadState.ignoredContactIds.includes(c.id);
    const isUnread=(c.ts||0)>$.adminReadState.lastSeenContactsTs && !isIgnored;
    const unreadDot=isUnread?`<span class="unread-dot" title="New since you last checked"></span>`:'';
    const ignoreBtn=isIgnored
      ? `<button class="row-btn" onclick="toggleIgnoreContact('${safeDocId(c.id)}')"><i class="ti ti-rotate"></i> Un-ignore</button>`
      : `<button class="row-btn" onclick="toggleIgnoreContact('${safeDocId(c.id)}')"><i class="ti ti-eye-off"></i> Ignore</button>`;
    return `<div class="fb-card" style="${isUnread?'border-left:3px solid var(--vexample);':''}">
      <div class="fb-card-header">
        ${unreadDot}
        <span style="font-size:12px;font-weight:600;">${esc(c.name||'—')}</span>
        ${typePill}
        ${isIgnored?`<span class="fb-badge" style="background:var(--bg2);color:var(--text3);">Ignored</span>`:''}
        <span class="fb-sign-ref">${esc(c.email||'')}</span>
        ${c.org?`<span class="fb-sign-ref">${esc(c.org)}</span>`:''}
      </div>
      ${preview?`<p class="fb-card-text" style="color:var(--text2);">${esc(preview)}</p>`:''}
      <div class="row-actions" style="margin-top:8px;">
        <button class="row-btn" onclick="openContactDetail('${safeDocId(c.id)}')"><i class="ti ti-eye"></i> View</button>
        <button class="row-btn del" onclick="deleteContactMsg('${safeDocId(c.id)}')"><i class="ti ti-trash"></i> Delete</button>
        ${ignoreBtn}
      </div>
      <p class="fb-card-meta">${date}</p>
    </div>`;
  }).join('');
};
window.openContactDetail=function(id){
  const c=$.CONTACTS.find(x=>x.id===id); if(!c) return;
  const date=c.ts?new Date(c.ts).toLocaleString():'';
  const typeLabel=CONTACT_TYPE_LABELS[c.type]||c.type||'—';
  document.getElementById('contactDetailTitle').textContent=`${typeLabel} — ${c.name||''}`;
  document.getElementById('contactDetailBody').innerHTML=`
    <div style="display:flex;flex-direction:column;gap:10px;">
      <div><span style="font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--text3);">From</span><p style="font-weight:500;">${esc(c.name||'—')}</p></div>
      <div><span style="font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--text3);">Email</span><p>${esc(c.email||'—')}</p></div>
      ${c.org?`<div><span style="font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--text3);">Organisation</span><p>${esc(c.org)}</p></div>`:''}
      <div><span style="font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--text3);">Message</span><p style="white-space:pre-wrap;line-height:1.7;">${esc(c.message||'—')}</p></div>
      <p style="font-size:11px;color:var(--text3);">${date}</p>
    </div>`;
  const replyBtn=document.getElementById('contactReplyBtn');
  // c.email is free text from a PUBLIC form: a value like "a@b.com?bcc=x@y.com" would have added
  // hidden recipients to the admin's reply, so only well-formed addresses get a mailto link.
  const safeEmail=/^[^\s@?&,;<>"']+@[^\s@?&,;<>"']+\.[^\s@?&,;<>"']+$/.test(c.email||'') ? c.email : '';
  if(replyBtn && safeEmail){
    const subject=encodeURIComponent(`Re: SignBiz enquiry (${typeLabel})`);
    const body=encodeURIComponent(`Hi ${c.name||''},\n\nThank you for reaching out.\n\n`);
    replyBtn.onclick=()=>{ window.location.href=`mailto:${safeEmail}?subject=${subject}&body=${body}`; };
    replyBtn.style.display='flex';
  } else if(replyBtn){ replyBtn.style.display='none'; }
  document.getElementById('contactDetailModal').classList.add('show');
};
window.closeContactDetailModal=function(){
  document.getElementById('contactDetailModal').classList.remove('show');
};
window.deleteContactMsg=async function(id){
  const c=$.CONTACTS.find(x=>x.id===id);
  if(!c){ showToast('⚠ Message not found.'); return; }
  const confirmMsg=$.isMainAdmin
    ? 'Delete this message? This cannot be undone.'
    : 'Submit this message for deletion? It will be hidden and sent to Main Admin for final approval.';
  if(!confirm(confirmMsg)) return;
  showSaving(true);
  try{
    if($.isMainAdmin){
      await deleteDoc(doc(db,'contacts',id));
      showToast('Message deleted');
    } else {
      await submitDeleteWithReview('contacts', id, c.name||c.email||id, c);
      showToast('Submitted for Main Admin review');
    }
    $.CONTACTS=$.CONTACTS.filter(x=>x.id!==id);
    paintCountBadge('contactsCountBadge', unreadContactsCount());
    renderContactsAdmin();
  }catch(err){ console.error(err); showToast('⚠ Could not delete.'); }
  finally{ showSaving(false); }
};

/* ══════════════════════════════════════
   VIDEO SWAP — Main Admin only
   Replaces old videos with new ones from video_swap.csv (made by
   make_video_swap_list.py). Every swap is kept for good in the videoSwaps
   collection (old ID ↔ new ID), so any video can be switched back later.
   - "auto" rows can be applied together; words with more than one sign
     (ACCIDENT, ACCIDENT 2 …) or with several videos in that field must be
     applied one by one after looking at both videos.
   - Before writing, each sign is read again from Firestore and the video on
     the site must still be the old one (or it is skipped).
   - Looks good only changes the record (it leaves the Checking list);
     Switch back puts the old ID back. Records are never deleted (rules).
   - Old YouTube videos must NOT be deleted, or switching back cannot work.
══════════════════════════════════════ */
const SWAP_FIELDS={vid_how:'How to Sign',vid_concept:'Explanation',vid_example:'Example'};
const SWAP_STATUS={checking:'Checking',ok:'Looks good',reverted:'Switched back'};
const SWAP_PAGE_SIZE=20;
let swapRecords=null, swapImport=null, swapFilter='checking', swapPage=1, swapSearch='', swapBusy=false;

function swapParseCsv(text){
  text=String(text||'').replace(/^\uFEFF/,'');
  const rows=[]; let row=[], cur='', q=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(q){ if(ch==='"'){ if(text[i+1]==='"'){ cur+='"'; i++; } else q=false; } else cur+=ch; }
    else if(ch==='"') q=true;
    else if(ch===','){ row.push(cur); cur=''; }
    else if(ch==='\n'||ch==='\r'){ if(ch==='\r'&&text[i+1]==='\n') i++; row.push(cur); rows.push(row); row=[]; cur=''; }
    else cur+=ch;
  }
  if(cur!==''||row.length){ row.push(cur); rows.push(row); }
  return rows.filter(r=>r.some(c=>String(c).trim()!==''));
}
function swapFieldList(w, field){ const v=w&&w[field]; return Array.isArray(v)?v.slice():(v?[v]:[]); }
function swapEntryId(e){ return String(typeof e==='string'?e:((e&&e.id)||'')).trim(); }
function swapWithId(e,id){ return typeof e==='string'?id:{...e,id}; }
// slot = 1-based position among the entries that have a video ID (same as the export / vidArr)
function swapSlotIndex(list, slot){ const idx=list.map((e,i)=>swapEntryId(e)?i:-1).filter(i=>i>=0); return idx[slot-1]??-1; }
function swapRecordId(r){ return `${r.newId}_${r.signId}_${r.field}_${r.slot}`; }
function swapWhen(ts){ return ts?new Date(ts).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}):''; }
function swapMe(){ return $.currentUser?.email||''; }
async function swapPlayable(id){
  try{
    const r=await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent('https://www.youtube.com/watch?v='+id)}&format=json`);
    if(r.ok) return 'ok';
    if(r.status===401||r.status===403) return 'private';
    if(r.status===400||r.status===404) return 'missing';
    return 'unknown';
  }catch(e){ return 'unknown'; }
}
// videoSwaps also holds one "checked" note per sign (kind:'checked', seen:[new IDs looked at]),
// so a checked word stays checked on any computer. Those notes are not swap records.
let swapChecked=new Map();
async function swapLoadRecords(force){
  if(swapRecords && !force) return swapRecords;
  const snap=await getDocs(collection(db,'videoSwaps'));
  const all=snap.docs.map(d=>({id:d.id,...d.data()}));
  swapRecords=all.filter(r=>r.kind!=='checked');
  swapChecked=new Map(all.filter(r=>r.kind==='checked'&&r.signId).map(r=>[r.signId,r]));
  return swapRecords;
}
function swapStatusMsg(html, kind){
  const el=document.getElementById('swapImportStatus'); if(!el) return;
  el.style.display=html?'':'none';
  el.className='swap-status'+(kind?' swap-status-'+kind:'');
  el.innerHTML=html||'';
}
window.handleSwapFileSelected=async function(){
  const input=document.getElementById('swapFileInput');
  const file=input?.files?.[0]; if(!file) return;
  input.value='';
  if(swapBusy) return;
  swapBusy=true;
  try{
    const rows=swapParseCsv(await file.text());
    const head=(rows.shift()||[]).map(h=>String(h).trim());
    const need=['docId','field','slot','old_id','new_id'];
    const miss=need.filter(k=>!head.includes(k));
    if(miss.length){ swapImport=null; renderSwapImport(); swapStatusMsg(`This file is missing column(s): <strong>${esc(miss.join(', '))}</strong>. Use the video_swap.csv made by make_video_swap_list.py.`,'bad'); return; }
    const col=k=>head.indexOf(k);
    const get=(r,k)=>col(k)>=0?String(r[col(k)]??'').trim():'';
    if($.dataLoadedPromise) await $.dataLoadedPromise;
    // Read each sign fresh from the database (the list in memory can be older than the site,
    // and only the database copy shows staff edits still waiting in Pending Review).
    const ids=[...new Set(rows.map(r=>get(r,'docId')).filter(id=>/^[A-Za-z0-9_-]{1,200}$/.test(id)))];
    const fresh=new Map(); let nRead=0;
    const reader=async()=>{ while(ids.length){ const id=ids.shift(); const sn=await getDoc(doc(db,'signs',id));
      fresh.set(id, sn.exists()?{id,...sn.data()}:null); nRead++;
      if(nRead%20===0) swapStatusMsg(`Reading signs from the site… ${nRead}`); } };
    swapStatusMsg('Reading signs from the site…');
    await Promise.all(Array.from({length:8},reader));
    swapStatusMsg('Checking the list against the site…');
    try{ await swapLoadRecords(); }catch(e){ console.warn(e); }
    // a video we swapped earlier (record still in use) for this sign / field / old video
    const prevNew=(it,cur)=>(swapRecords||[]).some(x=>x.signId===it.docId&&x.field===it.field&&x.newId===cur&&x.oldId===it.oldId&&x.status!=='reverted');
    const groups=new Map(); for(const w of $.WORDS){ const k=meaningKey(w); groups.set(k,(groups.get(k)||0)+1); }
    const seen=new Set(), out=[];
    // How many different new videos the file offers for each video slot (several = pick the one that matches)
    const offers=new Map();
    for(const r of rows){ const k=`${get(r,'docId')}|${get(r,'field')||'vid_how'}|${parseInt(get(r,'slot'),10)||1}`;
      if(!offers.has(k)) offers.set(k,[]); const n=get(r,'new_id'); if(n&&!offers.get(k).includes(n)) offers.get(k).push(n); }
    for(const r of rows){
      const it={docId:get(r,'docId'), word:get(r,'word'), field:get(r,'field')||'vid_how', slot:parseInt(get(r,'slot'),10)||1,
        oldId:get(r,'old_id'), newId:get(r,'new_id'), csvCheck:get(r,'check'), csvReason:get(r,'reason'), clip:get(r,'clip'),
        background:get(r,'background'), note:get(r,'clip_note'), state:'ready', why:'', manual:[]};
      const bad=why=>{ it.state='bad'; it.why=why; };
      const w=fresh.get(it.docId)||null;
      if(w) it.word=w.en||it.word;
      it.slotKey=`${it.docId}|${it.field}|${it.slot}`;
      const opts=offers.get(it.slotKey)||[];
      if(opts.length>1){ it.optNo=opts.indexOf(it.newId)+1; it.optOf=opts.length; }
      const key=`${it.slotKey}|${it.newId}`;
      if(!it.docId) bad('No sign ID (docId) in this row');
      else if(!SWAP_FIELDS[it.field]) bad(`Unknown video field “${it.field}”`);
      else if(!YT_ID_RE.test(it.oldId)||!YT_ID_RE.test(it.newId)) bad('A video ID in this row is not a valid YouTube ID');
      else if(it.oldId===it.newId) bad('Old and new video are the same');
      else if(seen.has(key)) bad('This video appears twice in the file');
      else if(!w) bad('Sign not found on the site (deleted?)');
      else if(w._pendingReviewId) bad('This sign has a staff edit waiting in Pending Review — approve or reject it first, then import again');
      else{
        const list=swapFieldList(w,it.field), idx=swapSlotIndex(list,it.slot);
        const cur=idx>=0?swapEntryId(list[idx]):'';
        it.cur=cur;
        if(idx<0) bad(`This sign has no ${SWAP_FIELDS[it.field]} video #${it.slot}`);
        else if(cur===it.newId){ it.state='done'; it.why='Already using the new video'; }
        else if(cur!==it.oldId && !opts.includes(cur) && !prevNew(it,cur)) bad(`The video on the site has changed since the list was made (site has ${cur}, list says ${it.oldId})`);
        else{
          const nMeanings=groups.get(meaningKey(w))||1, nVids=list.filter(e=>swapEntryId(e)).length;
          if(it.optOf>1) it.manual.push(`${it.optOf} new videos are offered for this video — swap only the one that is the same sign`);
          if(nMeanings>1) it.manual.push(`this word has ${nMeanings} signs (meanings)`);
          if(nVids>1) it.manual.push(`this sign has ${nVids} ${SWAP_FIELDS[it.field]} videos`);
          if(it.csvCheck==='manual'){ const rs=String(it.csvReason||'').split(';').map(x=>x.trim()).filter(x=>/^review:/i.test(x));
            if(rs.length) it.manual.push(...rs.map(x=>x.replace(/^review:\s*/i,'')));
            else if(!it.manual.length) it.manual.push('marked for a manual check in the list'); }
          if(it.manual.length) it.state='manual';
        }
      }
      seen.add(key);
      out.push(it);
    }
    // Is each new video playable for visitors? (private / deleted videos would show an error on the site)
    const toCheck=out.filter(it=>it.state==='ready'||it.state==='manual');
    let done=0;
    const queue=toCheck.slice();
    const worker=async()=>{ while(queue.length){ const it=queue.shift(); const p=await swapPlayable(it.newId);
      if(p==='private'){ it.state='bad'; it.why='The new video is Private on YouTube — set it to Unlisted (or Public), then import again'; }
      else if(p==='missing'){ it.state='bad'; it.why='The new video was not found on YouTube'; }
      else if(p==='unknown') it.unchecked=true;
      done++; if(done%10===0||done===toCheck.length) swapStatusMsg(`Checking new videos on YouTube… ${done} / ${toCheck.length}`); } };
    await Promise.all(Array.from({length:6},worker));
    swapImport={fileName:file.name, rows:out, words:swapBuildWords(out)};
    swapWordFilter='todo'; swapWordPage=1;
    swapStatusMsg('');
    renderSwapImport();
  }catch(err){ console.error(err); swapStatusMsg('Could not read this file: '+esc(err?.message||err),'bad'); }
  finally{ swapBusy=false; }
};
function swapThumb(id, cellId, label){
  const yt=safeYtId(id);
  return `<button type="button" class="rv-vid-thumb swap-thumb" id="${cellId}" aria-label="${esc(label)}" onclick="loadReviewVideo(${jsStr(cellId)},${jsStr(yt)})">
    <img src="https://i.ytimg.com/vi/${yt}/hqdefault.jpg" loading="lazy" alt=""/>
    <span class="rv-vid-play" aria-hidden="true"><i class="ti ti-player-play-filled"></i></span></button>
    <div class="swap-vid-id">${esc(yt)}</div>`;
}
function swapPair(it, key){
  const w=esc(it.word||it.signId||it.docId);
  return `<div class="swap-vids">
    <div class="swap-vid"><div class="swap-vid-cap">Old video</div>${swapThumb(it.oldId,'swOld_'+key,'Play old video: '+(it.word||''))}</div>
    <div class="swap-vid"><div class="swap-vid-cap">New video${it.background&&!/^(navy|深藍)$/i.test(it.background)?` <span class="swap-badge">${esc(it.background)} background</span>`:''}</div>${swapThumb(it.newId,'swNew_'+key,'Play new video: '+(it.word||''))}</div>
  </div>`;
}
// ── Words: every row of the file grouped by sign, then by video (slot) ──
// A word is "quick" when each of its videos has exactly one new video that needs no check;
// every other word is checked in a window (one sign, all its videos, pick per video).
const SWAP_FIELD_ORDER=['vid_how','vid_concept','vid_example'];
let swapWordFilter='todo', swapWordPage=1, swapModalReturn=null;
// Which new videos you have already looked at, per sign (this browser): {docId: [newId, …]}.
// A checked word comes back to "To check" only when the file offers a new video you have not seen yet.
function swapSeenStore(){ try{ const v=JSON.parse(localStorage.getItem('swapSeenVideos')||'{}'); return v&&typeof v==='object'?v:{}; }catch(e){ return {}; } }
async function swapRememberSeen(w){
  const prev=swapChecked.get(w.docId);
  const ids=[...new Set([...(prev?.seen||[]), ...(swapSeenStore()[w.docId]||[]), ...w.slots.flatMap(s=>s.opts.map(o=>o.newId))])];
  try{ const st=swapSeenStore(); st[w.docId]=ids; const keys=Object.keys(st); if(keys.length>5000) delete st[keys[0]];
    localStorage.setItem('swapSeenVideos',JSON.stringify(st)); }catch(e){}
  const now=Date.now(), me=swapMe();
  const note={kind:'checked', signId:w.docId, word:w.word||'', seen:ids, checkedAt:now, checkedBy:me,
    log:[...(prev?.log||[]),{a:'checked',at:now,by:me}].slice(-50)};
  try{ await setDoc(doc(db,'videoSwaps','checked_'+w.docId), note); swapChecked.set(w.docId,{id:'checked_'+w.docId,...note}); }
  catch(e){ console.warn('Could not save the checked note (kept in this browser only)', e); }
  w.slots.forEach(s=>s.opts.forEach(o=>{ o.unseen=false; })); w.nUnseen=0;
}
function swapBuildWords(rows){
  const m=new Map(), seenStore=swapSeenStore();
  rows.forEach((r,i)=>{
    r.idx=i;
    if(!['ready','manual','done','applied'].includes(r.state)) return;
    let w=m.get(r.docId); if(!w){ w={docId:r.docId, word:r.word, slots:new Map()}; m.set(r.docId,w); }
    let s=w.slots.get(r.slotKey); if(!s){ s={key:r.slotKey, field:r.field, slot:r.slot, oldId:r.oldId, cur:r.cur||r.oldId, opts:[]}; w.slots.set(r.slotKey,s); }
    if(r.oldId===s.oldId) s.opts.push(r);
  });
  const words=[...m.values()].map(w=>{
    const slots=[...w.slots.values()].sort((a,b)=>SWAP_FIELD_ORDER.indexOf(a.field)-SWAP_FIELD_ORDER.indexOf(b.field)||a.slot-b.slot);
    slots.forEach(s=>s.opts.forEach((o,k)=>{ o.clipNo=k+1; o.suggested=/\(suggested\)/i.test(o.csvReason||''); }));
    const newIds=slots.flatMap(s=>s.opts.map(o=>o.newId));
    const allNew=slots.every(s=>s.cur!==s.oldId);
    // new videos already seen for this sign: checked in this browser, or used in a swap record (any computer)
    const recs=(swapRecords||[]).filter(x=>x.signId===w.docId), note=swapChecked.get(w.docId);
    const checkedBefore=!!seenStore[w.docId]||!!note||recs.length>0;
    const seen=new Set([...(seenStore[w.docId]||[]), ...(note?.seen||[]), ...recs.map(x=>x.newId)]);
    slots.forEach(s=>s.opts.forEach(o=>{ o.unseen=checkedBefore&&!seen.has(o.newId); }));
    const nUnseen=new Set(slots.flatMap(s=>s.opts.filter(o=>o.unseen).map(o=>o.newId))).size;
    // quick = one new video per video, nothing to check (already swapped ones count as done)
    const quick=!seenStore[w.docId] && !note && !nUnseen && new Set(newIds).size===newIds.length &&
      slots.every(s=>s.opts.length===1&&((s.opts[0].state==='ready'&&s.cur===s.oldId)||s.opts[0].state==='done'));
    const state=quick?(allNew?'swapped':'ready'):(nUnseen?'todo':((allNew||checkedBefore)?'reviewed':'todo'));
    // a video still showing the original (not one of our swapped-in videos)
    slots.forEach(s=>{ s.isOrig=s.cur===s.oldId&&!recs.some(x=>x.field===s.field&&x.newId===s.cur&&x.status!=='reverted'); });
    // Only one new video for this word (the word was signed once) → pick it for How to Sign:
    // the first How to Sign video that still has the original; if none, the first Explanation that does.
    let preset=null;
    if(!quick&&state==='todo'){
      const pool=new Set(slots.flatMap(s=>s.opts.filter(o=>nUnseen?o.unseen:true).map(o=>o.newId)));
      const used=new Set(slots.map(s=>s.cur));
      if(pool.size===1){ const clip=[...pool][0];
        const t=!used.has(clip)&&slots.find(s=>s.isOrig&&s.opts.some(o=>o.newId===clip));
        if(t) preset={key:t.key, newId:clip}; }
    }
    return {...w, slots, quick, nUnseen, state, preset};
  });
  return words.sort((a,b)=>String(a.word).localeCompare(String(b.word)));
}
function swapSlotName(s){ return `${SWAP_FIELDS[s.field]||s.field} #${s.slot}`; }
function swapNowText(s){
  if(s.cur===s.oldId) return 'old video';
  const o=s.opts.find(x=>x.newId===s.cur); return o?(s.opts.length>1?`new video ${o.clipNo}`:'new video'):'new video';
}
function swapWordLine(w){ return w.slots.map(s=>`${swapSlotName(s)}: ${swapNowText(s)}${s.opts.length>1?` (${s.opts.length} new to choose from)`:''}`).join(' · '); }
function renderSwapImport(){
  const box=document.getElementById('swapImportResult'); if(!box) return;
  if(!swapImport){ box.innerHTML=''; return; }
  swapEnsureCss();
  const R=swapImport.rows, W=swapImport.words||[];
  const quick=W.filter(w=>w.quick&&w.state==='ready'), quickDone=W.filter(w=>w.quick&&w.state!=='ready');
  const check=W.filter(w=>!w.quick), todo=check.filter(w=>w.state==='todo'), reviewed=check.filter(w=>w.state!=='todo');
  const bad=R.filter(r=>r.state==='bad');
  const nQuickVids=quick.reduce((n,w)=>n+w.slots.length,0);
  const unchecked=R.filter(r=>(r.state==='ready'||r.state==='manual')&&r.unchecked).length;
  let h=`<div class="swap-summary" role="status">
    <div><strong>${esc(swapImport.fileName)}</strong> — ${W.length} word(s)</div>
    <ul>
      <li><strong>${quick.length}</strong> word(s) ready to swap together${quickDone.length?` (${quickDone.length} done)`:''}</li>
      <li><strong>${todo.length}</strong> word(s) to check in a window${reviewed.length?` · ${reviewed.length} checked`:''}</li>
      ${bad.length?`<li class="swap-bad-txt"><strong>${bad.length}</strong> row(s) can’t be used (see the list at the bottom)</li>`:''}
    </ul>
    ${unchecked?`<p class="swap-note">${unchecked} new video(s) could not be checked on YouTube (no connection). Look at them in the Checking list after swapping.</p>`:''}
  </div>`;
  if(quick.length||quickDone.length){
    h+=`<div class="swap-block">${quick.length?`<button class="btn btn-primary" onclick="applySwapReady()"><i class="ti ti-switch-horizontal"></i> Swap ${nQuickVids} video(s) of ${quick.length} word(s)</button>`:'<p class="swap-note">All quick words are swapped — they are in the Checking list below.</p>'}
      <details class="swap-details"><summary>Show the quick words (${quick.length+quickDone.length})</summary><div class="swap-table-wrap" tabindex="0" role="region" aria-label="Quick words (scrolls sideways)"><table class="admin-table swap-table"><thead><tr><th scope="col">Word</th><th scope="col">Videos</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Open</span></th></tr></thead><tbody>
      ${[...quick,...quickDone].map(w=>`<tr><td>${esc(w.word)}</td><td>${esc(w.slots.map(swapSlotName).join(', '))}</td><td>${w.state==='ready'?'Ready':'Swapped'}</td><td><button type="button" class="btn swap-open-btn" data-swap-word="${esc(w.docId)}" onclick="openSwapWord(${jsStr(w.docId)})">Look…</button></td></tr>`).join('')}
      </tbody></table></div></details></div>`;
  }
  if(check.length){
    const list=swapWordFilter==='todo'?todo:swapWordFilter==='reviewed'?reviewed:check;
    const pages=Math.max(1,Math.ceil(list.length/SWAP_PAGE_SIZE)); swapWordPage=Math.min(Math.max(1,swapWordPage),pages);
    const shown=list.slice((swapWordPage-1)*SWAP_PAGE_SIZE, swapWordPage*SWAP_PAGE_SIZE);
    h+=`<h3 class="swap-h" id="swapWordsTop">Check word by word (${check.length})</h3>
      <p class="swap-note">Open a word to see all its videos in one window. For each video, pick the old one or one of the new ones, then press <strong>Save</strong>. Checked words stay in this list, so you can open them again and change your choice.</p>
      <div class="swap-filters" role="group" aria-label="Show words">${[['todo',`To check (${todo.length})`],['reviewed',`Checked (${reviewed.length})`],['all',`All (${check.length})`]].map(([k,l])=>`<button type="button" class="swap-chip${swapWordFilter===k?' active':''}" aria-pressed="${swapWordFilter===k}" onclick="setSwapWordFilter('${k}')">${l}</button>`).join('')}</div>
      <ul class="swap-words">${shown.length?shown.map(w=>`<li class="swap-word">
        <div class="swap-word-main"><strong>${esc(w.word)}</strong> <span class="swap-badge ${w.state==='todo'?'swap-st-checking':'swap-st-ok'}">${w.state==='todo'?'To check':'Checked'}</span>${w.nUnseen?` <span class="swap-badge swap-st-new">${w.nUnseen} new video(s) since you last checked</span>`:''}
          <div class="swap-muted">${esc(swapWordLine(w))}</div></div>
        <button type="button" class="btn${w.state==='todo'?' btn-primary':''} swap-open-btn" data-swap-word="${esc(w.docId)}" onclick="openSwapWord(${jsStr(w.docId)})" aria-label="${esc((w.state==='todo'?'Check ':'Open ')+w.word)}">${w.state==='todo'?'Check…':'Open…'}</button></li>`).join('')
        :`<li class="swap-muted swap-word-empty">${swapWordFilter==='todo'?'Nothing left to check. 🎉':'No words here yet.'}</li>`}</ul>
      ${pages>1?`<nav class="swap-pages" aria-label="Word pages">${Array.from({length:pages},(_,i)=>i+1).map(p=>`<button type="button" class="swap-chip${p===swapWordPage?' active':''}" ${p===swapWordPage?'aria-current="page"':''} onclick="goSwapWordPage(${p})">${p}</button>`).join('')}</nav>`:''}`;
  }
  if(bad.length){
    h+=`<details class="swap-details"><summary class="swap-bad-txt">Can’t be used (${bad.length})</summary><div class="swap-table-wrap" tabindex="0" role="region" aria-label="Rows that can’t be used (scrolls sideways)"><table class="admin-table swap-table"><thead><tr><th scope="col">Word</th><th scope="col">Video</th><th scope="col">Why</th></tr></thead><tbody>
      ${bad.map(r=>`<tr><td>${esc(r.word||r.docId)}</td><td>${SWAP_FIELDS[r.field]?esc(`${SWAP_FIELDS[r.field]} #${r.slot}`):esc(r.field)}</td><td>${esc(r.why)}</td></tr>`).join('')}
      </tbody></table></div></details>`;
  }
  box.innerHTML=h;
}
window.setSwapWordFilter=function(f){ swapWordFilter=f; swapWordPage=1; renderSwapImport(); };
window.goSwapWordPage=function(p){ swapWordPage=p; renderSwapImport(); document.getElementById('swapWordsTop')?.scrollIntoView({block:'start'}); };

// ── The window for one word ──
function swapEnsureCss(){
  if(document.getElementById('swapModalCss')) return;
  const st=document.createElement('style'); st.id='swapModalCss';
  st.textContent=`.swap-words{list-style:none;margin:10px 0;padding:0;}
.swap-word{display:flex;align-items:center;gap:12px;justify-content:space-between;border:0.5px solid var(--border);border-radius:var(--r-md);padding:10px 14px;margin:8px 0;background:var(--bg);}
.swap-word-main{min-width:0;font-size:14px;line-height:1.5;}
.swap-word-empty{padding:10px 0;}
.swap-st-new{background:var(--accent-light);color:var(--accent);border-color:var(--accent);}
.swap-open-btn{flex-shrink:0;}
.swap-modal{width:min(920px,96vw);max-height:92vh;max-height:92dvh;}
.swap-slot{border:0.5px solid var(--border);border-radius:var(--r-md);padding:12px 14px;margin:0 0 14px;}
.swap-slot legend{font-size:14px;font-weight:600;padding:0 6px;}
.swap-choices{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;margin-top:8px;}
.swap-choice{border:2px solid var(--border);border-radius:var(--r-md);padding:8px;background:var(--bg);}
.swap-choice.selected{border-color:var(--accent);background:var(--accent-light);}
.swap-choice label{display:flex;align-items:flex-start;gap:8px;font-size:13px;font-weight:500;cursor:pointer;margin-bottom:6px;line-height:1.4;}
.swap-choice input{margin-top:2px;width:18px;height:18px;flex-shrink:0;accent-color:var(--accent);}
.swap-choice .swap-badge{margin-left:2px;}
.swap-clip{font-size:11px;color:var(--text2);margin-top:4px;word-break:break-all;}
.swap-slot-warn{color:var(--danger);font-size:12px;margin:8px 0 0;}
.swap-modal-sum{font-size:13px;line-height:1.5;}
.swap-modal-err{color:var(--danger);font-size:13px;margin:0;}
.swap-modal-err:empty{display:none;}
.swap-modal-foot{display:flex;gap:10px 16px;align-items:center;justify-content:flex-end;flex-wrap:wrap;margin:14px -22px -22px;position:sticky;bottom:-22px;background:var(--bg);padding:12px 22px;border-top:0.5px solid var(--border);}
.swap-modal-msg{flex:1 1 260px;min-width:0;}
.swap-modal-btns{display:flex;gap:8px;flex-wrap:wrap;}
.swap-modal-x{background:none;border:none;font-size:20px;color:var(--text3);cursor:pointer;padding:6px;min-width:36px;min-height:36px;}
.swap-modal-x:hover{color:var(--text);}
@media (max-width:600px){.swap-word{flex-direction:column;align-items:stretch;}.swap-modal-foot{margin:14px -16px -16px;bottom:-16px;padding:10px 16px;}}`;
  document.head.appendChild(st);
}
function swapFindWord(docId){ return (swapImport?.words||[]).find(w=>w.docId===docId); }
window.openSwapWord=function(docId){
  const w=swapFindWord(docId); if(!w||swapBusy) return;
  swapEnsureCss();
  closeSwapWord(true);
  swapModalReturn=document.activeElement;
  const ov=document.createElement('div');
  ov.className='modal-overlay show'; ov.id='swapWordModal'; ov.style.zIndex='1100';
  const slotHtml=(s,si)=>{
    const why=[...new Set(s.opts.flatMap(o=>o.manual||[]))].filter(x=>!/new videos are offered/.test(x)&&!/^compare old and new video/.test(x));
    const pick=(w.preset&&w.preset.key===s.key)?w.preset.newId:s.cur;
    const choice=(val,label,badges,thumbId,thumbLbl,clip)=>{
      const sel=(val==='old'?pick===s.oldId:pick===val);
      return `<div class="swap-choice${sel?' selected':''}"><label><input type="radio" name="swSlot${si}" value="${esc(val)}" ${sel?'checked':''}/> <span>${label}${badges}</span></label>
        ${swapThumb(val==='old'?s.oldId:val, thumbId, thumbLbl)}${clip?`<div class="swap-clip">${esc(clip)}</div>`:''}</div>`;
    };
    return `<fieldset class="swap-slot" data-slot="${si}"><legend>${esc(swapSlotName(s))}</legend>
      <div class="swap-muted">Now on the site: <strong>${esc(swapNowText(s))}</strong>${why.length?` · ${esc(why.join('; '))}`:''}</div>
      <div class="swap-choices">
        ${choice('old', s.cur===s.oldId?'Keep the old video':'Go back to the old video', '', `swmO${si}`, `Play old video, ${swapSlotName(s)}`, '')}
        ${s.cur!==s.oldId&&!s.opts.some(o=>o.newId===s.cur)?choice(s.cur,'Keep the new video now on the site',' <span class="swap-badge">swapped before</span>',`swmC${si}`,`Play the video now on the site, ${swapSlotName(s)}`,''):''}
        ${s.opts.map(o=>choice(o.newId, s.opts.length>1?`New video ${o.clipNo}`:'New video',
          `${w.preset&&w.preset.key===s.key&&w.preset.newId===o.newId?' <span class="swap-badge swap-st-new">picked for you</span>':''}${o.unseen?' <span class="swap-badge swap-st-new">new since last check</span>':''}${o.suggested?' <span class="swap-badge">suggested</span>':''}${o.background&&!/^(navy|深藍)$/i.test(o.background)?` <span class="swap-badge">${esc(o.background)} background</span>`:''}${o.unchecked?' <span class="swap-badge">not checked on YouTube</span>':''}`,
          `swmN${si}_${o.clipNo}`, `Play new video ${o.clipNo}, ${swapSlotName(s)}`, o.clip)).join('')}
      </div>
      <p class="swap-slot-warn" role="alert"></p></fieldset>`;
  };
  ov.innerHTML=`<div class="modal-box swap-modal" role="dialog" aria-modal="true" aria-labelledby="swapModalTitle">
    <div class="modal-title"><span id="swapModalTitle">Check videos: ${esc(w.word)}</span><button type="button" class="swap-modal-x" data-x aria-label="Close"><i class="ti ti-x"></i></button></div>
    <p class="swap-note">Play the videos, then pick the one that should be on the site for each video below. Nothing changes until you press <strong>Save</strong>. You can open this word again later to change your choice.</p>
    ${w.preset?(()=>{ const t=w.slots.find(s=>s.key===w.preset.key); return `<p class="swap-status swap-status-warn"><i class="ti ti-info-circle" aria-hidden="true"></i> This word has only one new video, so it is <strong>picked for ${esc(swapSlotName(t))}</strong>${t.field==='vid_how'?'':' (no How to Sign video still has the original)'}. If it is the explanation or a different sign, pick another place (or keep the old video), then press Save.</p>`; })():''}
    ${w.slots.map(slotHtml).join('')}
    <div class="swap-modal-foot"><div class="swap-modal-msg"><div class="swap-modal-sum" aria-live="polite"></div><p class="swap-modal-err" role="alert"></p></div>
      <div class="swap-modal-btns"><button type="button" class="btn" data-x>Cancel</button><button type="button" class="btn btn-primary" data-save>Save</button></div></div>
  </div>`;
  ov.addEventListener('click',e=>{
    if(e.target===ov||e.target.closest('[data-x]')){ if(!swapBusy) closeSwapWord(); }
    else if(e.target.closest('[data-save]')) saveSwapWord(docId);
  });
  ov.addEventListener('change',e=>{ if(e.target.matches('input[type=radio]')) swapModalUpdate(docId); });
  ov.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!swapBusy){ e.preventDefault(); closeSwapWord(); return; }
    if(e.key==='Tab'){ // keep the focus inside the window
      const f=[...ov.querySelectorAll('button:not([disabled]),input:not([disabled]),iframe,[tabindex]:not([tabindex="-1"])')].filter(x=>x.offsetParent!==null);
      if(!f.length) return; const first=f[0], last=f[f.length-1];
      if(e.shiftKey&&document.activeElement===first){ e.preventDefault(); last.focus(); }
      else if(!e.shiftKey&&document.activeElement===last){ e.preventDefault(); first.focus(); }
    }
  });
  document.body.appendChild(ov);
  document.body.style.overflow='hidden';
  swapModalUpdate(docId);
  (ov.querySelector('input[type=radio]:checked')||ov.querySelector('input[type=radio]'))?.focus();
  document.addEventListener('keydown', swapModalEsc, true);
};
// Escape closes the window even if the focus is not inside it yet
function swapModalEsc(e){
  if(e.key!=='Escape'||!document.getElementById('swapWordModal')) return;
  if(document.getElementById('swapWordModal').contains(e.target)) return;   // handled by the window itself
  if(!swapBusy){ e.preventDefault(); closeSwapWord(); }
}
function closeSwapWord(quiet){
  const ov=document.getElementById('swapWordModal'); if(!ov) return;
  ov.remove(); document.body.style.overflow='';
  document.removeEventListener('keydown', swapModalEsc, true);
  if(!quiet){ const docId=swapModalReturn?.dataset?.swapWord; const el=(docId&&document.querySelector(`[data-swap-word="${CSS.escape(docId)}"]`))||swapModalReturn; el?.focus?.(); }
}
window.closeSwapWord=()=>closeSwapWord();
// What the window would change: [{s, to}] (to = 'old' or a new video ID)
function swapModalChoices(w){
  const ov=document.getElementById('swapWordModal'); if(!ov) return [];
  return w.slots.map((s,si)=>{ const v=ov.querySelector(`input[name="swSlot${si}"]:checked`)?.value||'old'; return {s, si, to:v==='old'?s.oldId:v}; });
}
function swapModalUpdate(docId){
  const w=swapFindWord(docId), ov=document.getElementById('swapWordModal'); if(!w||!ov) return;
  const ch=swapModalChoices(w);
  ov.querySelectorAll('.swap-choice').forEach(c=>c.classList.toggle('selected', !!c.querySelector('input:checked')));
  // one new video can only be used once
  const count={}; ch.forEach(c=>{ if(c.to!==c.s.oldId) count[c.to]=(count[c.to]||[]).concat(swapSlotName(c.s)); });
  let dup=false;
  ch.forEach(c=>{
    const warn=ov.querySelector(`.swap-slot[data-slot="${c.si}"] .swap-slot-warn`);
    const others=(c.to!==c.s.oldId&&count[c.to]?.length>1)?count[c.to].filter(n=>n!==swapSlotName(c.s)):[];
    if(others.length) dup=true;
    if(warn) warn.textContent=others.length?`This new video is also picked for ${others.join(', ')}. One new video can only be used once — pick a different one for one of them.`:'';
  });
  const changes=ch.filter(c=>c.to!==c.s.cur);
  const sum=ov.querySelector('.swap-modal-sum');
  const nameOf=c=>c.to===c.s.oldId?'the old video':(c.s.opts.length>1?`new video ${c.s.opts.find(o=>o.newId===c.to)?.clipNo}`:'the new video');
  if(sum) sum.innerHTML=changes.length?`<strong>${changes.length} change(s):</strong> ${changes.map(c=>esc(`${swapSlotName(c.s)} → ${nameOf(c)}`)).join(' · ')}`
    :'No changes. Press <strong>Save</strong> to mark this word as checked and keep the videos as they are.';
  const btn=ov.querySelector('[data-save]');
  if(btn){ btn.disabled=dup; btn.innerHTML=changes.length?`<i class="ti ti-device-floppy"></i> Save (${changes.length} change${changes.length>1?'s':''})`:'<i class="ti ti-check"></i> Save — keep as is'; }
}
async function saveSwapWord(docId){
  const w=swapFindWord(docId), ov=document.getElementById('swapWordModal'); if(!w||!ov||swapBusy) return;
  const err=ov.querySelector('.swap-modal-err'); if(err) err.textContent='';
  const ch=swapModalChoices(w), changes=ch.filter(c=>c.to!==c.s.cur);
  const btn=ov.querySelector('[data-save]'); if(btn?.disabled) return;
  swapBusy=true; showSaving(true); if(btn) btn.disabled=true;
  let nSwapped=0, nBack=0;
  try{
    await swapLoadRecords();
    // 1) videos that now have a new video but should change: put the old video back first (the swap record says "switched back")
    for(const c of changes.filter(c=>c.s.cur!==c.s.oldId)){
      const from=c.s.cur;
      const rec=(swapRecords||[]).filter(x=>x.signId===docId&&x.field===c.s.field&&x.newId===from&&x.status!=='reverted').sort((a,b)=>(b.createdAt||0)-(a.createdAt||0))[0];
      await swapSetSignVideo({signId:docId, field:c.s.field}, from, c.s.oldId);
      if(rec) await swapUpdateRecord(rec,{status:'reverted',revertedAt:Date.now(),revertedBy:swapMe()},'switched back');
      c.s.cur=c.s.oldId;
      const o=c.s.opts.find(x=>x.newId===from); if(o) o.state=o.optState||'manual';
      if(c.to===c.s.oldId) nBack++;
    }
    // 2) then the new videos
    const rows=changes.filter(c=>c.to!==c.s.oldId).map(c=>{ const o=c.s.opts.find(x=>x.newId===c.to); o.optState=o.optState||o.state; o.state='ready'; return o; });
    if(rows.length){
      await swapApplyRows(rows,{checked:true});   // you compared the videos in the window → no second check
      for(const r of rows){
        const s=w.slots.find(x=>x.key===r.slotKey);
        if(r.state==='applied'){ s.cur=r.newId; nSwapped++; }
        else{ const why=r.why; r.state=r.optState||'manual'; throw Object.assign(new Error(`${swapSlotName(s)} was not swapped: ${why}`),{expected:true}); }
      }
    }
    // A word checked in the window is decided: it leaves the "swap together" list (so keeping the old video sticks)
    w.quick=false; w.state='reviewed';
    await swapRememberSeen(w);
    closeSwapWord();
    const parts=[nSwapped?`${nSwapped} video(s) swapped`:'', nBack?`${nBack} back to the old video`:''].filter(Boolean);
    swapStatusMsg(`“${esc(w.word)}” saved${parts.length?': '+esc(parts.join(', ')):' — no changes'}.${nSwapped?' Already checked, so they are under <strong>Looks good</strong> in the records below (Switch back is there if needed).':''}`,'ok');
    renderSwapImport(); renderSwapRecords();
  }catch(e){
    (e?.expected?console.warn:console.error)(e);
    if(err) err.textContent='⚠ '+(e?.message||String(e));
    renderSwapImport(); renderSwapRecords();
    swapModalUpdate(docId);
  }finally{ swapBusy=false; showSaving(false); if(btn&&document.body.contains(btn)) swapModalUpdate(docId); }
}

// Writes the swaps: re-reads every sign first, swaps only if the site still has the old video.
async function swapApplyRows(rows, opt={}){
  const now=Date.now(), me=swapMe();
  await swapLoadRecords();
  const bySign=new Map(); rows.forEach(r=>{ if(!bySign.has(r.docId)) bySign.set(r.docId,[]); bySign.get(r.docId).push(r); });
  const writes=[], changed=[], failed=[];
  for(const [signId,list] of bySign){
    const snap=await getDoc(doc(db,'signs',signId));
    if(!snap.exists()){ list.forEach(r=>{ r.state='bad'; r.why='Sign not found on the site (deleted?)'; failed.push(r); }); continue; }
    const data=snap.data();
    if(data._pendingReviewId){ list.forEach(r=>{ r.state='bad'; r.why='This sign has a staff edit waiting in Pending Review'; failed.push(r); }); continue; }
    const arrs={}, ok=[];
    for(const r of list){
      const arr=arrs[r.field]||(arrs[r.field]=swapFieldList(data,r.field)), idx=swapSlotIndex(arr,r.slot);
      if(idx<0||swapEntryId(arr[idx])!==r.oldId){ r.state='bad'; r.why='The video on the site has changed — not swapped'; failed.push(r); continue; }
      arr[idx]=swapWithId(arr[idx],r.newId);
      ok.push(r);
    }
    if(!ok.length) continue;
    // keep the field's shape: arrays stay arrays; an old single value stays a single value
    const patch={}; for(const f of Object.keys(arrs)) patch[f]=Array.isArray(data[f])?arrs[f]:arrs[f][0];
    writes.push(['set',doc(db,'signs',signId),patch,{merge:true}]);
    for(const r of ok){
      const rec={signId, word:data.en||r.word||'', field:r.field, slot:r.slot, oldId:r.oldId, newId:r.newId, status:opt.checked?'ok':'checking',
        clip:r.clip||'', background:r.background||'', note:[...(r.manual||[]),r.note].filter(Boolean).join('; '),
        createdAt:now, createdBy:me};
      if(opt.checked){ rec.checkedAt=now; rec.checkedBy=me; }
      const id=swapRecordId(rec), prev=swapRecords.find(x=>x.id===id);
      rec.log=[...(prev?.log||[]),{a:opt.checked?'swapped (checked in the window)':'swapped',at:now,by:me}];
      writes.push(['set',doc(db,'videoSwaps',id),rec]);
      r.recId=id; r.rec=rec; r.state='applied';
    }
    changed.push({signId, before:data, patch});
  }
  for(let i=0;i<writes.length;i+=400){
    const b=writeBatch(db);
    writes.slice(i,i+400).forEach(([,ref,d,o])=>o?b.set(ref,d,o):b.set(ref,d));
    await b.commit();
  }
  for(const c of changed){
    const cur=$.WORDS.find(x=>String(x.id)===c.signId);
    patchGlobalAfterSave('signs', c.signId, {...(cur||{id:c.signId,...c.before}), ...c.patch});
  }
  rows.filter(r=>r.state==='applied').forEach(r=>{ const i=swapRecords.findIndex(x=>x.id===r.recId); const v={id:r.recId,...r.rec}; if(i>=0) swapRecords[i]=v; else swapRecords.push(v); });
  if(changed.length){ await regeneratePublicSnapshot(); renderAdminTable(); }
  return {ok:rows.filter(r=>r.state==='applied').length, failed:failed.length};
}
window.applySwapReady=async function(){
  if(!swapImport||swapBusy) return;
  const words=(swapImport.words||[]).filter(w=>w.quick&&w.state==='ready');
  const rows=words.flatMap(w=>w.slots.map(s=>s.opts[0]));
  if(!rows.length) return;
  if(!confirm(`Swap ${rows.length} video(s) of ${words.length} word(s) on the live site now?\n\nThe old video IDs are kept in the swap record, so each one can be switched back later.`)) return;
  swapBusy=true; showSaving(true);
  try{
    swapStatusMsg(`Swapping ${rows.length} video(s)…`);
    const res=await swapApplyRows(rows);
    for(const w of words){
      w.slots.forEach(s=>{ if(s.opts[0].state==='applied') s.cur=s.opts[0].newId; });
      if(w.slots.some(s=>s.cur!==s.oldId)) w.state='swapped';
    }
    swapStatusMsg(`<strong>${res.ok}</strong> video(s) swapped.${res.failed?` ${res.failed} skipped (see “Can’t be used”).`:''} They are now in the <strong>Checking</strong> list below.`, res.failed?'warn':'ok');
    swapFilter='checking'; swapPage=1;
    renderSwapImport(); renderSwapRecords();
  }catch(err){ console.error(err); swapStatusMsg('⚠ Could not swap: '+esc(err?.message||err),'bad'); }
  finally{ swapBusy=false; showSaving(false); }
};
// Record actions
async function swapUpdateRecord(rec, patch, action){
  const now=Date.now(), me=swapMe();
  const full={...patch, log:[...(rec.log||[]),{a:action,at:now,by:me}]};
  await setDoc(doc(db,'videoSwaps',rec.id), full, {merge:true});
  Object.assign(rec, full);
}
// Puts `fromId` → `toId` in the sign (found by ID, so it still works if videos were reordered).
async function swapSetSignVideo(rec, fromId, toId){
  const ref=doc(db,'signs',rec.signId), snap=await getDoc(ref);
  if(!snap.exists()){ const e=new Error('This sign no longer exists on the site. Nothing was changed.'); e.expected=true; throw e; }
  const data=snap.data(), list=swapFieldList(data,rec.field);
  const idx=list.findIndex(e=>swapEntryId(e)===fromId);
  if(idx<0){
    if(list.some(e=>swapEntryId(e)===toId)) return false;   // already done
    const e=new Error(`The sign’s ${SWAP_FIELDS[rec.field]||rec.field} video was changed by someone else (it is no longer ${fromId}). Nothing was changed.`);
    e.expected=true; throw e;
  }
  list[idx]=swapWithId(list[idx],toId);
  const val=Array.isArray(data[rec.field])?list:list[0];
  await setDoc(ref,{[rec.field]:val},{merge:true});
  const cur=$.WORDS.find(x=>String(x.id)===rec.signId);
  patchGlobalAfterSave('signs', rec.signId, {...(cur||{id:rec.signId,...data}), [rec.field]:val});
  await regeneratePublicSnapshot();
  return true;
}
function swapRec(id){ return (swapRecords||[]).find(x=>x.id===id); }
// Keep the imported word list in step when a record is switched back / used again
function swapSyncImport(rec, fromId, toId){
  for(const w of (swapImport?.words||[])) if(w.docId===rec.signId)
    for(const s of w.slots) if(s.field===rec.field&&s.cur===fromId){ s.cur=toId; }
  renderSwapImport();
}
window.swapLooksGood=async function(id){
  const rec=swapRec(id); if(!rec||swapBusy) return;
  swapBusy=true; showSaving(true);
  try{ await swapUpdateRecord(rec,{status:'ok',checkedAt:Date.now(),checkedBy:swapMe()},'looks good'); showToast(`“${rec.word}” marked as good`); renderSwapRecords(); }
  catch(err){ console.error(err); showToast('⚠ Could not save. Try again.'); }
  finally{ swapBusy=false; showSaving(false); }
};
window.swapSwitchBack=async function(id){
  const rec=swapRec(id); if(!rec||swapBusy) return;
  if(!confirm(`Switch “${rec.word}” back to the old video (${rec.oldId})?`)) return;
  swapBusy=true; showSaving(true);
  try{
    await swapSetSignVideo(rec, rec.newId, rec.oldId);
    await swapUpdateRecord(rec,{status:'reverted',revertedAt:Date.now(),revertedBy:swapMe()},'switched back');
    swapSyncImport(rec, rec.newId, rec.oldId);
    showToast(`“${rec.word}” is back on the old video`); renderSwapRecords();
  }catch(err){ (err?.expected?console.warn:console.error)(err); alert(err?.message||String(err)); }
  finally{ swapBusy=false; showSaving(false); }
};
window.swapUseNewAgain=async function(id){
  const rec=swapRec(id); if(!rec||swapBusy) return;
  if(!confirm(`Use the new video (${rec.newId}) for “${rec.word}” again?`)) return;
  swapBusy=true; showSaving(true);
  try{
    await swapSetSignVideo(rec, rec.oldId, rec.newId);
    await swapUpdateRecord(rec,{status:'checking'},'new video again');
    swapSyncImport(rec, rec.oldId, rec.newId);
    showToast(`“${rec.word}” uses the new video again`); renderSwapRecords();
  }catch(err){ (err?.expected?console.warn:console.error)(err); alert(err?.message||String(err)); }
  finally{ swapBusy=false; showSaving(false); }
};
window.setSwapFilter=function(f){ swapFilter=f; swapPage=1; renderSwapRecords(); };
window.onSwapSearch=function(v){ swapSearch=String(v||'').trim().toLowerCase(); swapPage=1; renderSwapRecords(); };
window.goSwapPage=function(p){ swapPage=p; renderSwapRecords(); document.getElementById('swapRecordsTop')?.scrollIntoView({block:'start'}); };
function renderSwapRecords(){
  const box=document.getElementById('swapRecordList'); if(!box) return;
  if(!swapRecords){ box.innerHTML='<p class="swap-muted">Loading…</p>'; return; }
  const counts={checking:0,ok:0,reverted:0}; swapRecords.forEach(r=>{ if(counts[r.status]!=null) counts[r.status]++; });
  const fb=document.getElementById('swapFilters');
  if(fb) fb.innerHTML=[['checking',`Checking (${counts.checking})`],['ok',`Looks good (${counts.ok})`],['reverted',`Switched back (${counts.reverted})`],['all',`All (${swapRecords.length})`]]
    .map(([k,l])=>`<button type="button" class="swap-chip${swapFilter===k?' active':''}" aria-pressed="${swapFilter===k}" onclick="setSwapFilter('${k}')">${l}</button>`).join('');
  // a search looks in every group (Checking, Looks good, Switched back)
  let list=swapRecords.filter(r=>swapSearch||swapFilter==='all'||r.status===swapFilter);
  if(swapSearch) list=list.filter(r=>String(r.word||'').toLowerCase().includes(swapSearch)||String(r.newId).toLowerCase()===swapSearch||String(r.oldId).toLowerCase()===swapSearch);
  list.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0)||String(a.word).localeCompare(String(b.word)));
  if(!list.length){
    box.innerHTML=`<p class="swap-muted">${swapRecords.length?(swapFilter==='checking'&&!swapSearch?'Nothing left to check. 🎉':'No records match.'):'No swaps yet. Import a video_swap.csv above.'}</p>`;
    return;
  }
  const pages=Math.ceil(list.length/SWAP_PAGE_SIZE); swapPage=Math.min(Math.max(1,swapPage),pages);
  const shown=list.slice((swapPage-1)*SWAP_PAGE_SIZE, swapPage*SWAP_PAGE_SIZE);
  box.innerHTML=shown.map(r=>{
    const k='r'+safeDocId(r.id);
    const meta=[`Swapped ${swapWhen(r.createdAt)}`, r.status==='ok'&&r.checkedAt?`checked ${swapWhen(r.checkedAt)}`:'', r.status==='reverted'&&r.revertedAt?`switched back ${swapWhen(r.revertedAt)}`:''].filter(Boolean).join(' · ');
    const btns=r.status==='checking'
      ? `<button class="btn btn-primary" onclick="swapLooksGood(${jsStr(r.id)})"><i class="ti ti-check"></i> Looks good</button><button class="btn" onclick="swapSwitchBack(${jsStr(r.id)})"><i class="ti ti-arrow-back-up"></i> Switch back</button>`
      : r.status==='ok'
        ? `<button class="btn" onclick="swapSwitchBack(${jsStr(r.id)})"><i class="ti ti-arrow-back-up"></i> Switch back</button>`
        : `<button class="btn" onclick="swapUseNewAgain(${jsStr(r.id)})"><i class="ti ti-switch-horizontal"></i> Use new video again</button>`;
    return `<div class="swap-item">
      <div class="swap-item-head"><strong>${esc(r.word||r.signId)}</strong> <span class="swap-muted">${SWAP_FIELDS[r.field]||esc(r.field)} #${esc(r.slot)}</span>
        <span class="swap-badge swap-st-${esc(r.status)}">${SWAP_STATUS[r.status]||esc(r.status)}</span></div>
      ${r.note?`<p class="swap-why">${esc(r.note)}</p>`:''}
      ${swapPair(r,k)}
      <div class="swap-meta">${esc(meta)}</div>
      <div class="swap-actions">${btns}</div></div>`;
  }).join('') + (pages>1?`<nav class="swap-pages" aria-label="Swap record pages">${Array.from({length:pages},(_,i)=>i+1).map(p=>`<button type="button" class="swap-chip${p===swapPage?' active':''}" ${p===swapPage?'aria-current="page"':''} onclick="goSwapPage(${p})">${p}</button>`).join('')}</nav>`:'');
}
window.exportSwapRecords=function(){
  if(!swapRecords?.length){ showToast('No swap records yet'); return; }
  const cols=['word','signId','field','slot','oldId','newId','status','createdAt','createdBy','checkedAt','revertedAt','clip','background','note'];
  const cell=v=>{ v=v==null?'':String(v); return /[",\n\r]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v; };
  const iso=v=>v?new Date(v).toISOString():'';
  const lines=[cols.join(',')].concat(swapRecords.slice().sort((a,b)=>(a.createdAt||0)-(b.createdAt||0)).map(r=>cols.map(c=>cell(/At$/.test(c)?iso(r[c]):r[c])).join(',')));
  const blob=new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob);
  a.download=`video_swap_records_${new Date().toISOString().slice(0,10)}.csv`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),2000);
};
async function renderSwapTab(){
  if(!$.isMainAdmin) return;
  renderSwapImport(); renderSwapRecords();
  try{ await swapLoadRecords(true); }catch(err){ console.error(err); const b=document.getElementById('swapRecordList'); if(b) b.innerHTML='<p class="swap-bad-txt">Could not load swap records. Check that the new Firestore rules are published.</p>'; return; }
  try{ const n=await swapUpgradeWindowChecked(); if(n) swapStatusMsg(`${n} swap(s) you already checked in the word window were moved to <strong>Looks good</strong>.`,'ok'); }
  catch(err){ console.warn(err); }
  renderSwapRecords();
}
// Swaps saved from the word window before they were marked as checked: the word's "checked" note
// (saved at the same time, after the swap) shows they were compared already → Looks good.
async function swapUpgradeWindowChecked(){
  const todo=(swapRecords||[]).filter(r=>r.status==='checking'&&(()=>{ const n=swapChecked.get(r.signId);
    return n&&(n.checkedAt||0)>=(r.createdAt||0)&&(n.seen||[]).includes(r.newId); })());
  if(!todo.length) return 0;
  const me=swapMe(), now=Date.now();
  for(let i=0;i<todo.length;i+=400){
    const b=writeBatch(db);
    for(const r of todo.slice(i,i+400)){
      const n=swapChecked.get(r.signId);
      const patch={status:'ok', checkedAt:n.checkedAt||now, checkedBy:n.checkedBy||me, log:[...(r.log||[]),{a:'looks good (checked in the window)',at:now,by:me}]};
      b.set(doc(db,'videoSwaps',r.id),patch,{merge:true}); Object.assign(r,patch);
    }
    await b.commit();
  }
  return todo.length;
}
window.refreshSwapRecords=renderSwapTab;


return { createPendingReview, patchGlobalAfterSave, refreshContactsBadge, refreshFeedbackBadge, refreshRelatedBadge, refreshReviewBadge, renderAdminTable, renderHsMgGrid, seedDefaults, submitEditWithReview, subscribePendingReviews, unsubscribePendingReviews, updateValueDoc };
}
