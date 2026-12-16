"use strict";
/* ============================================================
   SUIVI FINANCIER PAR COMMANDE (« BUNDLE ») : tous les encaissements des colis d'une même commande, toutes décharges confondues.
   - Un bundle n'est PAS un colis ni une commande de plus : il est CALCULÉ à chaque affichage à partir des commandes
     (o.parcels, o.andAlloc, o.tracking) et des paiements Anderson confirmés (ANDERSON). Aucun total n'est enregistré :
     recalculer ou réimporter ne peut donc rien compter deux fois.
   - Empreinte d'une transaction = n° de transaction Anderson (la décharge) + n° de suivi du colis. Jamais le montant.
   - Encaissement ≠ livraison : un colis livré reste « en attente » tant qu'il n'est dans aucune décharge.
   - Seul ce que l'admin saisit est gardé (collection `bundles`) : « L-<suivi> » = rattachement manuel d'un suivi,
     « B-<commande> » = décisions (écart accepté, doublon, colis plus attendu) et statuts lus chez la société. `history` = audit,
     que le serveur ne laisse que s'allonger.
   - Lecture seule sur tout le reste : ni commande, ni décharge, ni coût ou paiement fournisseur n'est modifié ici.
   ============================================================ */
S.ui.bd = S.ui.bd || {tab:'list', f:{}, n:50};
const BD_ST = {PENDING:['En attente d\'encaissement',''], PARTIALLY_COLLECTED:['Partiellement encaissée','amber'], FULLY_COLLECTED:['Entièrement encaissée','green'], NEEDS_REVIEW:['À vérifier','red']};
const BD_PST = {ok:['Encaissé','green'], diff:['Montant différent','red'], wait:['En attente',''], unread:['Montant illisible','red'], zero:['Rien à encaisser','blue'], gone:['Plus attendu','blue']};
const bdI = s => '\u2068'+s+'\u2069'; // n° et montants isolés : lisibles dans une phrase en arabe
const bdRec = oid => BUNDLES.find(x=>x.id==='B-'+oid);
const bdLinkOf = k => BUNDLES.find(x=>x.id==='L-'+k);
function bdDoc(id, base){ let d=BUNDLES.find(x=>x.id===id); if(!d) BUNDLES.push(d={id, ...base, history:[]}); return d; }
const bdNote = (d, action, note) => d.history.push({at:Date.now(), who:me().name, action, note:note||''});

/* ---------- transactions : une par ligne de décharge confirmée ----------
   Les décharges enregistrées avant le module Anderson n'existent que sur la commande (o.dhdReal) : reprises telles quelles (old),
   sauf si la même décharge a été réimportée depuis dans le module. */
function bdTxs(){
  const out=[], seen={}, known=new Set(ANDERSON.filter(d=>d.status!=='cancelled').map(d=>String(d.ext)));
  const add=x=>{ const fp=x.ext+'|'+(x.track||'#'+x.i), n=seen[fp]=(seen[fp]||0)+1; out.push({...x, key:n>1? fp+'#'+n : fp, lk:x.track||fp}); };
  ANDERSON.filter(d=>d.status==='confirmed').forEach(d=>(d.rows||[]).forEach((r,i)=>add({did:d.id, ext:String(d.ext), day:d.day, at:d.importedAt, i, track:andUp(r.track), ref:r.ref||'', name:r.name||'',
    montant:r.montant==null? null : +r.montant, fee:r.fee==null? null : +r.fee, net:r.net==null? null : +r.net, pick:r.pick||null, oid:r.orderId||null, st:r.st})));
  ORDERS.forEach(o=>{ const D=o.dhdReal; if(!D) return;
    (D.rows? Object.entries(D.rows) : [[o.tracking||'', [D.montant, D.net, D.ext]]]).forEach(([k,v],i)=>{ const ext=String(v[2]||D.ext||''); if(known.has(ext)) return;
      const p=DHD_PAYMENTS.find(x=>x.ext===ext) || DHD_PAYMENTS.find(x=>x.id===o.dhdPaymentId), at=(p||{}).at || (o.times||{}).paid || 0;
      add({did:null, ext, day:at? isoDay(at) : '', at, i, track:andUp(k), ref:o.ref, name:'', montant:+v[0], fee:v[0]-v[1], net:+v[1], pick:null, oid:o.id, st:'old', old:true}); }); });
  return out.sort((a,b)=>String(a.day).localeCompare(String(b.day)) || a.ext.localeCompare(b.ext) || a.i-b.i);
}
/* commande d'une transaction : rattachement manuel > choix fait dans Paiements Anderson > n° de suivi > référence Anderson.
   k = n° de suivi du colis (null : colis absent de l'ERP) ; how = origine du rattachement ; clash = la référence désigne une autre commande */
function bdMatch(x, ix, byId){
  const L=bdLinkOf(x.lk), man=L && byId[L.orderId];
  if(man) return {o:man, k:L.k||null, how:'manual'};
  const rf=andUp(x.ref), rO=rf? ix.ref[rf] || ix.ref[rf.replace(/-(\d+|EXCH)$/,'')] : null, own=o=>ix.track[x.track] && ix.track[x.track].has(o)? x.track : null;
  if(x.pick && byId[x.pick]) return {o:byId[x.pick], k:own(byId[x.pick]), how:'manual'};
  const T=x.track? [...(ix.track[x.track]||[])] : [];
  if(T.length>1) return {why:'Suivi présent dans plusieurs commandes', cand:T};
  if(T.length) return {o:T[0], k:x.track, how:'track', clash:rO && rO!==T[0]? rO.ref : ''};
  if(/-EXCH$/.test(x.track)){ const b=[...(ix.track[x.track.slice(0,-5)]||[])]; if(b.length===1) return {o:b[0], k:null, how:'track', exch:true}; }
  const o=byId[x.oid] || rO;
  return o? {o, k:null, how:'ref', n:+(rf.match(/-(\d+)$/)||[])[1]||0} : {why:'Suivi inconnu de l\'ERP'};
}

/* ---------- colis attendus d'une commande ----------
   Après l'envoi, o.feeFixed regroupe la livraison de tous les colis et parcelAmounts() la met entière sur le colis 1 : on refait donc
   la répartition telle qu'elle a été envoyée à la société (livraison de chaque colis). Si le tarif a changé depuis, l'écart est réparti à parts égales. */
function bdAmounts(o){
  const a=parcelAmounts({...o, feeFixed:carrierOf(o)? null : 0}), n=a.length, gap=orderTotal(o)-a.reduce((s,x)=>s+x,0), each=Math.trunc(gap/n);
  return a.map((x,i)=>Math.max(0, Math.round(x+each+(i? 0 : gap-each*n))));
}
function bdParcels(o){
  const P=o.parcels||[], multi=P.length>1, own=multi? P.map((p,i)=>({id:o.ref+'-'+(i+1), n:i+1, k:andUp(p.tracking)})) : [{id:o.ref, n:1, k:andUp(o.tracking || (P[0]||{}).tracking)}];
  const more=Object.keys(o.andAlloc||{}).map(andUp).filter(k=>!own.some(p=>p.k===k)).map(k=>({id:o.ref+' · '+k, k})); // créés chez Anderson, contenu saisi
  if(!more.length){ const a=multi? bdAmounts(o) : [orderTotal(o)]; own.forEach((p,i)=>p.exp=a[i]); }
  else own.concat(more).forEach(p=>p.exp=null); // montant par colis inconnu de l'ERP : seul le total de la commande est comparé
  return own.concat(more).map(p=>({...p, txs:[]}));
}
/* statut de livraison d'un colis. La commande n'a qu'un statut (celui du colis 1) et passe « Payée » dès la première décharge :
   pour les autres colis on lit la société, ou la décharge (liste des envois livrés) ; sinon il est inconnu. */
function bdDelivery(o, p, multi, rec){
  if(p.coll>0) return {step:'delivered', src:'décharge'};
  const d=((rec||{}).dlv||{})[p.k]; if(d) return {step:d.step, label:d.label, at:d.at, src:'société de livraison'};
  if(p.extra || (multi && (['paid','closed'].includes(o.status) || (p.n!==1 && ['picked','transit','outfor','failed','delivered','returning'].includes(o.status))))) return {step:null};
  return {step:['paid','closed'].includes(o.status)? 'delivered' : o.status, src:'commande'};
}
function bdBuild(o, M, rec){
  const P=bdParcels(o), ok=(rec||{}).ok||{}, total=orderTotal(o), iss=[], txs=M.map(m=>m.x);
  const acc=(code, sig)=>ok[code] && ok[code].sig===String(sig)? ok[code] : null; // une décision ne vaut que pour la situation acceptée
  const issue=(code, sig, txt, act, p)=>{ const a=acc(code, sig); iss.push({code, sig:String(sig), txt, act, p, acc:a}); return a; };
  M.forEach(({x, k, how, n, exch, clash})=>{
    let p=k && P.find(p=>p.k===k);
    if(!p && n) p=P.find(p=>p.n===n && P.length>1);               // référence « PK-1068-2 » : colis 2
    if(!p){ p={id:x.track||x.key, k:x.track, exp:exch? 0 : null, txs:[], extra:true, exch:!!exch}; P.push(p); }
    p.txs.push(x); Object.assign(x, {how, p, dup:false, counted:false});
    if(how==='ref') issue('ref:'+x.key, o.id, t('Suivi inconnu de l\'ERP, rattaché par la référence')+' : '+bdI(x.track||x.ref), 'ok', p);
    if(clash) issue('conf:'+x.key, clash, t('La référence Anderson désigne une autre commande')+' : '+bdI(x.track+' → '+clash), 'ok', p);
  });
  const multi=P.filter(p=>!p.exch).length>1;
  if(P.some(p=>p.extra && !p.exch)) P.forEach(p=>{ if(!p.exch) p.exp=null; }); // un colis de plus que prévu : montants par colis inconnus
  const known=P.every(p=>p.exp!=null), shipped=P.some(p=>p.k);
  P.forEach(p=>{
    p.key=p.k||p.id; p.txs.sort((a,b)=>(b.track===p.k)-(a.track===p.k)); // tri stable : la ligne qui porte le bon suivi d'abord, puis la plus ancienne
    p.txs.forEach((x,i)=>{
      if(x.montant==null){ issue('unread:'+x.key, 1, t('Montant illisible dans la décharge')+' '+bdI('#'+x.ext)+' : '+bdI(x.track), null, p); return; }
      if(!p.txs.slice(0,i).some(y=>y.montant!=null)){ x.counted=true; return; }
      x.dup=true; const a=issue('dup:'+x.key, x.montant, t('Colis déjà encaissé : seconde ligne non comptée')+' : '+bdI(x.track)+' · '+bdI('#'+x.ext)+' · '+bdI(dzd(x.montant)), 'dup', p); x.counted=!!(a && a.count);
    });
    const got=p.txs.some(x=>x.counted); p.coll=p.txs.reduce((s,x)=>s+(x.counted? x.montant : 0),0); p.dlv=bdDelivery(o, p, multi, rec);
    const bad=got && p.exp!=null && Math.abs(p.coll-p.exp)>0.5;
    const a=bad && issue('diff:'+p.key, p.exp+'>'+p.coll, t('Montant encaissé différent du montant attendu')+' : '+bdI(p.id)+' · '+bdI(dzd(p.coll))+' / '+bdI(dzd(p.exp)), 'ok', p);
    p.st=got? (bad && !a? 'diff' : 'ok') : p.txs.length? 'unread' : p.exp===0? 'zero' : acc('gone:'+p.key, 1)? 'gone' : 'wait';
    if(p.st==='wait' && ['returning','returned','cancelled'].includes(p.dlv.step)) issue('gone:'+p.key, 1, t('Colis en retour ou commande annulée : l\'encaissement n\'arrivera pas')+' : '+bdI(p.id), 'gone', p);
    else if(p.st==='wait' && !p.k && shipped) issue('track:'+p.key, 1, t('N° de suivi manquant')+' : '+bdI(p.id), 'gone', p);
    else if(p.st==='gone') issue('gone:'+p.key, 1, t('Colis plus attendu')+' : '+bdI(p.id), 'gone', p);
  });
  const R=P.filter(p=>!p.exch), done=P.every(p=>!['wait','unread'].includes(p.st)), coll=P.reduce((s,p)=>s+p.coll,0);
  const exp=known? P.reduce((s,p)=>s+(p.st==='gone'? 0 : p.exp),0) : total;
  if(!known && done && Math.abs(coll-total)>0.5) issue('total', total+'>'+coll, t('Total encaissé différent du total de la commande')+' : '+bdI(dzd(coll))+' / '+bdI(dzd(total)), 'ok');
  const open=iss.filter(i=>!i.acc), st=open.length? 'NEEDS_REVIEW' : done? 'FULLY_COLLECTED' : P.some(p=>p.txs.some(x=>x.counted))? 'PARTIALLY_COLLECTED' : 'PENDING';
  return {id:o.id, ref:o.ref, o, rec, P, txs, iss, open, multi, known, exp, coll, gap:done? coll-exp : 0, rest:st==='FULLY_COLLECTED'? 0 : exp-coll, st,
    n:R.length, nOk:R.filter(p=>p.txs.some(x=>x.counted)).length, nWait:R.filter(p=>['wait','unread'].includes(p.st)).length,
    ext:[...new Map(txs.filter(x=>x.counted).map(x=>[x.ext, x])).values()]};
}
let bdMemo=null; // partagé pendant un même rendu
function bdAll(){
  if(bdMemo) return bdMemo;
  const ix=andIndex(), byId=Object.fromEntries(ORDERS.map(o=>[o.id,o])), by={}, orphans=[], list=[];
  bdTxs().forEach(x=>{ const m=bdMatch(x, ix, byId); if(m.o) (by[m.o.id] ||= []).push({x, ...m}); else orphans.push({x, ...m}); });
  ORDERS.forEach(o=>{ const M=by[o.id]||[], split=(o.parcels||[]).length>1 || Object.keys(o.andAlloc||{}).length>0;
    // sans aucun encaissement : ni annulées, ni regroupées, ni retours reçus, ni livreurs internes (pas de décharge)
    if(!M.length && (['cancelled','merged','returned'].includes(o.status) || (carrierOf(o)||{}).internal || !(split || (o.tracking && o.status!=='returning')))) return;
    list.push(bdBuild(o, M, bdRec(o.id))); });
  queueMicrotask(()=>bdMemo=null);
  return bdMemo={list, orphans, todo:orphans.filter(m=>!['manual','nocost'].includes(m.x.st))};
}

/* ---------- filtres ---------- */
function bdFilter(list, f){
  const ref=String(f.ref||'').trim().toUpperCase(), tr=String(f.track||'').trim().toUpperCase(), inD=d=>d && (!f.from || d>=f.from) && (!f.to || d<=f.to);
  return list.filter(b=>(f.solo || b.multi) && (!ref || andUp(b.ref).includes(ref)) && (!tr || b.P.some(p=>p.k && p.k.includes(tr)) || b.txs.some(x=>x.track.includes(tr)))
    && (!(f.from||f.to) || (f.on==='pay'? b.txs.some(x=>inD(x.day)) : inD(isoDay(b.o.created)))));
}
CH.bdF = el=>{ S.ui.bd.f[el.dataset.k]=el.type==='checkbox'? el.checked : el.value; S.ui.bd.n=50; render(); };
A.bdSt = el=>{ const f=S.ui.bd.f; f.st=f.st===el.dataset.v? '' : el.dataset.v; S.ui.bd.n=50; render(); };
A.bdTab = el=>{ S.ui.bd.tab=el.dataset.v; render(); };
A.bdMore = ()=>{ S.ui.bd.n+=50; render(); };
A.bdReset = ()=>{ S.ui.bd.f={}; render(); };

/* ---------- décisions de l'admin (motif obligatoire, audit) ---------- */
const bdGet = id => bdAll().list.find(b=>b.id===+id);
const BD_ACT = {ok:['Accepter l\'écart','Accepté'], dupNo:['Doublon : ne pas compter','Doublon confirmé, non compté'], dupYes:['Complément : compter aussi','Complément de paiement compté'], gone:['Encaissement plus attendu','Encaissement plus attendu']};
A.bdOk = el=>{ const {o:id, code, sig, act}=el.dataset;
  openModal(modalTpl(t(BD_ACT[act][0]), `<p class="small muted" style="margin-top:0">${t('La décision est enregistrée avec votre nom et la date. Si les montants changent ensuite, la commande repasse « À vérifier ».')}</p>
    <div class="field"><label for="bdR">${t('Motif (obligatoire)')}</label><input class="input" id="bdR"></div>`,
    `<button class="btn" data-a="closeModal">${t('Annuler')}</button><button class="btn primary" data-a="bdOkSave" data-o="${esc(id)}" data-code="${esc(code)}" data-sig="${esc(sig)}" data-act="${esc(act)}">${t('Enregistrer')}</button>`)); };
A.bdOkSave = el=>{ if(!seesCost()) return; const {o:id, code, sig, act}=el.dataset, reason=val('bdR').trim(), b=bdGet(id); if(!b) return;
  if(!reason){ toast(t('Motif obligatoire'),'bad'); return; }
  const d=bdDoc('B-'+b.id, {orderId:b.id, ref:b.ref}); d.ok={...(d.ok||{}), [code]:{sig:String(sig), count:act==='dupYes', by:me().name, at:Date.now(), reason}};
  bdNote(d, BD_ACT[act][1], code.replace(/^\w+:?/,'')+' · '+reason); log('Suivi financier : '+BD_ACT[act][1], b.ref, reason); bdMemo=null; closeModal(); render(); };
A.bdUndo = el=>{ if(!seesCost()) return; const d=bdRec(el.dataset.o), a=d && (d.ok||{})[el.dataset.code]; if(!a) return;
  delete d.ok[el.dataset.code]; if(!Object.keys(d.ok).length) delete d.ok; // un objet vide ne repart pas au serveur
  bdNote(d, 'Décision annulée', el.dataset.code.replace(/^\w+:?/,'')+' · '+a.reason); log('Suivi financier : décision annulée', d.ref, a.reason); bdMemo=null; render(); };

/* ---------- rattachement manuel d'une transaction : le n° de suivi est lié à une commande et à un de ses colis (un seul lien par suivi) ---------- */
A.bdLink = el=>{ const x=bdTxs().find(x=>x.key===el.dataset.key); if(!x) return; const L=bdLinkOf(x.lk)||{}, o=ORDERS.find(o=>o.id===(L.orderId || +el.dataset.o));
  S.ui.bd.lk={key:x.key, oid:o? o.id : null, k:L.k||'', note:''}; bdLinkModal(); };
CH.bdLkO = el=>{ const v=andUp(el.value), o=ORDERS.find(x=>andUp(x.ref)===v); S.ui.bd.lk.oid=o? o.id : null; S.ui.bd.lk.k=''; S.ui.bd.lk.note=val('bdLkN'); bdLinkModal(); };
function bdLinkModal(){
  const u=S.ui.bd.lk, x=bdTxs().find(x=>x.key===u.key), o=ORDERS.find(x=>x.id===u.oid), b=o && bdGet(o.id), P=o? (b? b.P.filter(p=>!p.extra) : bdParcels(o)) : [], c=o && CBY[o.customerId];
  openModal(modalTpl(t('Rattacher la transaction')+' '+esc(x.track||x.key), `<p class="small muted" style="margin-top:0">${t('Suivi financier seulement : la décharge, la commande et le règlement du fournisseur ne changent pas.')}</p>
    <div class="small" style="margin-bottom:10px">${t('Décharge')} <b>#${esc(x.ext)}</b> · ${esc(x.day)} · <b>${x.montant==null? '—' : dzd(x.montant)}</b>${x.ref? ' · '+t('Référence')+' '+esc(x.ref) : ''}${x.name? ' · '+esc(x.name) : ''}</div>
    <div class="grid2"><div class="field"><label for="bdLkO">${t('Commande d\'origine (référence)')}</label><input class="input" id="bdLkO" dir="ltr" list="bdLkL" value="${o? esc(o.ref) : ''}" data-ch="bdLkO"><datalist id="bdLkL">${ORDERS.slice(-400).map(o=>`<option value="${esc(o.ref)}">`).join('')}</datalist></div>
    <div class="field"><label for="bdLkK">${t('Colis')}</label><select class="select" id="bdLkK" ${o?'':'disabled'}>${P.filter(p=>p.k).map(p=>`<option value="${esc(p.k)}" ${p.k===(u.k||x.track)?'selected':''}>${esc(p.id)} · ${esc(p.k)}${p.coll>0? ' — '+t('déjà encaissé') : ''}</option>`).join('')}<option value="" ${P.some(p=>p.k===(u.k||x.track))?'':'selected'}>${t('Colis supplémentaire (absent de l\'ERP)')}</option></select></div></div>
    ${o? `<div class="small muted" style="margin-bottom:8px">${esc((c||{}).name||'')} · ${dzd(orderTotal(o))} · ${stName(o.status,o)}</div>` : `<div class="small down" style="margin-bottom:8px">${t('Choisissez la commande d\'origine')}</div>`}
    <div class="field"><label for="bdLkN">${t('Motif (obligatoire)')}</label><input class="input" id="bdLkN" value="${esc(u.note)}"></div>`,
    `${(bdLinkOf(x.lk)||{}).orderId? `<button class="btn red" data-a="bdLinkDel">${t('Détacher')}</button>` : ''}<button class="btn" data-a="closeModal">${t('Annuler')}</button><button class="btn primary" data-a="bdLinkSave">${ic('check','sm')} ${t('Rattacher')}</button>`, true)); }
function bdLinkSet(o, k){
  const x=bdTxs().find(x=>x.key===S.ui.bd.lk.key), note=val('bdLkN').trim(), id='L-'+x.lk, ref=i=>(ORDERS.find(o=>o.id===i)||{}).ref||'—';
  if(!note){ toast(t('Motif obligatoire'),'bad'); return; }
  if(id.length>48){ toast(t('N° de suivi trop long'),'bad'); return; } // limite de la base
  const was=bdAll().list.find(b=>b.txs.some(y=>y.key===x.key)), d=bdDoc(id, {track:x.track}), what='#'+x.ext+' · '+(x.track||x.key)+' · '+(was? was.ref : '—')+' → '+(o? o.ref+(k? ' ('+k+')' : '') : '—')+' · '+note;
  Object.assign(d, {orderId:o? o.id : null, k:k||null}); bdNote(d, o? 'Transaction rattachée à la main' : 'Rattachement retiré', what);
  log('Suivi financier : '+(o? 'transaction rattachée' : 'rattachement retiré'), o? o.ref : x.track, what); bdMemo=null; closeModal(); toast(t(o? 'Transaction rattachée' : 'Rattachement retiré'),'ok'); render();
}
A.bdLinkSave = ()=>{ if(!seesCost()) return; const o=ORDERS.find(x=>andUp(x.ref)===andUp(val('bdLkO'))); if(!o){ toast(t('Choisissez la commande d\'origine'),'bad'); return; } bdLinkSet(o, val('bdLkK')); };
A.bdLinkDel = ()=>{ if(seesCost()) bdLinkSet(null, null); };

/* statut de livraison de chaque colis lu chez la société : gardé ici, la commande n'est pas modifiée */
A.bdRead = async el=>{ const b=bdGet(el.dataset.o); if(!b || S.ui.bd.busy) return;
  const ks=b.P.filter(p=>p.k && !p.extra && !(p.coll>0)).map(p=>p.k); if(!ks.length){ toast(t('Tous les colis sont encaissés'),'ok'); return; }
  S.ui.bd.busy=true; render(); const got={}; let err='';
  for(const k of ks) try{ const r=await api('carrier.track', {orderId:b.id, tracking:k}); if(r.step) got[k]={step:r.step==='paid'? 'delivered' : r.step, label:(r.events[0]||{}).status||'', at:Date.now()}; }catch(e){ err=e.message; }
  if(Object.keys(got).length){ const d=bdDoc('B-'+b.id, {orderId:b.id, ref:b.ref}); d.dlv={...(d.dlv||{}), ...got}; queueSync(); }
  S.ui.bd.busy=false; bdMemo=null; toast(err? esc(err) : t('Statuts mis à jour')+' : '+Object.keys(got).length, err?'bad':'ok'); render(); };

/* ---------- export ---------- */
const bdTxRow = (b, x) => [b? b.ref : '', b? x.p.id : '', x.track, x.did||'', x.ext, x.day, x.old? '' : fDT(x.at), x.montant, x.fee, x.net, b? t(x.counted? 'Compté' : x.dup? 'Doublon non compté' : 'Montant illisible') : t('Non rapprochée')];
const BD_TXH = ['Commande','Colis','N° de suivi','Décharge','N° de transaction','Date de la décharge','Importée le','Montant encaissé','Frais','Net','État'];
A.bdCsv = el=>{ const one=el.dataset.o && bdGet(el.dataset.o), L=one? [one] : bdShown();
  downloadCSV(one? 'suivi-financier-'+one.ref+'.csv' : 'suivi-financier.csv', [['Commande','Client','Colis','N° de suivi','Livraison','Encaissement','Montant attendu','Montant encaissé','Décharges','Statut de la commande'],
    ...L.flatMap(b=>b.P.map(p=>[b.ref, (CBY[b.o.customerId]||{}).name||'', p.id, p.k, p.dlv.step? stName(p.dlv.step) : '', t(BD_PST[p.st][0]), p.exp, p.coll, [...new Set(p.txs.map(x=>'#'+x.ext))].join(' '), b.st])),
    [], BD_TXH, ...L.flatMap(b=>b.txs.map(x=>bdTxRow(b, x))), ...(one? [] : bdAll().orphans.map(m=>bdTxRow(null, m.x)))]); };

/* ---------- vues ---------- */
const bdBadge = (m, k) => `<span class="badge ${m[k][1]}">${t(m[k][0])}</span>`;
const bdExt = x => x.did? `<a href="#/erp/anderson/${esc(x.did)}"><b>#${esc(x.ext)}</b></a>` : `<b>#${esc(x.ext)}</b>`;
const bdDlv = p => p.dlv.step? `<span class="badge ${STATUS[p.dlv.step].c}" title="${esc(t('Source')+' : '+t(p.dlv.src))}">${esc(stName(p.dlv.step))}</span>` : `<span class="badge" title="${t('La commande n\'a qu\'un statut pour tous ses colis : lisez-le chez la société.')}">${t('Non connu')}</span>`;
const bdMoney = v => v==null? '<span class="muted">—</span>' : dzd(v);
function bdShown(){ const f=S.ui.bd.f; return bdFilter(bdAll().list, f).filter(b=>!f.st || b.st===f.st).sort((a,b)=>b.o.created-a.o.created); }
function viewBundles(){
  if(!seesCost()) return erpShell('bundles', t('Suivi financier par commande'), '', `<div class="lock-note">${ic('lock','sm')} ${t('Montants visibles par l\'Admin uniquement.')}</div>`);
  const id=route().parts[2], b=id && bdGet(id);
  if(b) return erpShell('bundles', t('Bundle')+' '+esc(b.ref), esc((CBY[b.o.customerId]||{}).name||''), bdDetail(b), `<a class="btn" href="#/erp/bundles">${ic('chevL','sm')} ${t('Toutes les commandes')}</a>`);
  const u=S.ui.bd, n=bdAll().todo.length;
  return erpShell('bundles', t('Suivi financier par commande'), t('Encaissements de tous les colis d\'une même commande, toutes décharges Anderson confondues'),
    card('', `<div class="tabs"><button class="${u.tab==='list'?'on':''}" data-a="bdTab" data-v="list">${t('Commandes à plusieurs colis')}</button><button class="${u.tab==='orph'?'on':''}" data-a="bdTab" data-v="orph">${t('Transactions non rapprochées')}${n? ` <span class="c">${n}</span>` : ''}</button></div>${u.tab==='orph'? bdOrphHtml() : bdListHtml()}`));
}
ERP_VIEWS.admin.bundles = ()=>viewBundles();
function bdListHtml(){
  const u=S.ui.bd, f=u.f, all=bdFilter(bdAll().list, f), L=bdShown(), sum=k=>L.reduce((s,b)=>s+b[k],0);
  const inp=(k,l,type,a)=>`<div class="field"><label>${t(l)}<input class="input" type="${type}" value="${esc(f[k]||'')}" data-ch="bdF" data-k="${k}" ${a||''}></label></div>`;
  return `<div class="card-b row wrap" style="gap:8px;align-items:flex-end">${inp('ref','Référence de la commande','search','dir="ltr"')}${inp('track','N° de suivi','search','dir="ltr"')}${inp('from','Du','date')}${inp('to','Au','date')}
      <div class="field"><label>${t('Date utilisée')}<select class="select" data-ch="bdF" data-k="on"><option value="">${t('Date de la commande')}</option><option value="pay" ${f.on==='pay'?'selected':''}>${t('Date de la décharge')}</option></select></label></div>
      <label class="small row" style="gap:6px;padding-bottom:10px"><input type="checkbox" ${f.solo?'checked':''} data-ch="bdF" data-k="solo"> ${t('Inclure les commandes à un seul colis')}</label>
      <button class="btn sm ghost" data-a="bdReset">${t('Effacer les filtres')}</button><span class="grow"></span><button class="btn sm" data-a="bdCsv">${ic('download','sm')} CSV</button></div>
    <div class="card-b row wrap" style="gap:8px;padding-top:0">${Object.keys(BD_ST).map(k=>`<button class="btn sm ${f.st===k?'primary':''}" data-a="bdSt" data-v="${k}" aria-pressed="${f.st===k}">${t(BD_ST[k][0])} <b class="num">${all.filter(b=>b.st===k).length}</b></button>`).join('')}</div>
    <div class="card-b" style="padding-top:0"><div class="kpis">${kpi(t('Commandes'), L.length)}${kpi(t('Montant attendu'), dzd(sum('exp')))}${kpi(t('Montant encaissé'), dzd(sum('coll')))}${kpi(t('Reste à encaisser'), dzd(sum('rest')), '', 'accent')}${kpi(t('Colis encaissés'), sum('nOk')+' / '+sum('n'), sum('nWait')+' '+t('en attente'))}</div></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Commande')}</th><th>${t('Client')}</th><th>${t('Colis, livraison et encaissement')}</th><th class="r">${t('Attendu')}</th><th class="r">${t('Encaissé')}</th><th class="r">${t('Reste')}</th><th>${t('Décharges')}</th><th>${t('Statut')}</th></tr></thead><tbody>
    ${L.slice(0,u.n).map(b=>{ const c=CBY[b.o.customerId]||{}; return `<tr><td><a href="#/erp/bundles/${b.id}"><b>${esc(b.ref)}</b></a><div class="xs muted">${fDate(b.o.created)}</div></td><td class="small">${esc(c.name||'')}<div class="xs muted" dir="ltr">${esc(c.phone||'')}</div></td>
      <td>${b.P.map(p=>`<div class="row wrap" style="gap:6px;padding:2px 0"><span class="small" dir="ltr">${esc(p.k||p.id)}</span>${bdDlv(p)}${bdBadge(BD_PST,p.st)}${[...new Map(p.txs.map(x=>[x.ext,x])).values()].map(bdExt).join(' ')}</div>`).join('')}</td>
      <td class="r num">${dzd(b.exp)}</td><td class="r num">${dzd(b.coll)}</td><td class="r num"><b>${dzd(b.rest)}</b></td><td class="small num">${b.ext.length}</td><td>${bdBadge(BD_ST,b.st)}<div class="xs muted">${b.nOk}/${b.n} ${t('colis')}</div>${b.open.slice(0,2).map(i=>`<div class="xs down" style="white-space:normal;min-width:180px">${esc(i.txt)}</div>`).join('')}</td></tr>`; }).join('') || emptyRow(8,'Aucune commande pour ces filtres')}</tbody></table></div>
    ${L.length>u.n? `<div class="card-b"><button class="btn" data-a="bdMore">${t('Afficher plus')} (${L.length-u.n})</button></div>` : ''}`;
}
function bdOrphHtml(){
  const L=bdAll().orphans;
  return `<div class="card-b small muted">${t('Lignes de décharge dont le n° de suivi ne correspond à aucune commande. Rien n\'est supprimé : rattachez-les à leur commande. Le rattachement vaut aussi pour les décharges suivantes.')}</div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Décharge')}</th><th>${t('N° de suivi')}</th><th>${t('Référence')}</th><th>${t('Destinataire')}</th><th class="r">${t('Montant encaissé')}</th><th class="r">${t('Net')}</th><th>${t('Raison')}</th><th></th></tr></thead><tbody>
    ${L.map(({x, why, cand})=>`<tr><td>${bdExt(x)}<div class="xs muted">${esc(x.day)}</div></td><td dir="ltr" class="small"><b>${esc(x.track||'—')}</b></td><td class="small">${esc(x.ref||'—')}</td><td class="small">${esc(x.name)}</td><td class="r num">${bdMoney(x.montant)}</td><td class="r num">${bdMoney(x.net)}</td>
      <td class="small">${t(why)}${cand? ' : '+cand.map(o=>esc(o.ref)).join(', ') : ''}${['manual','nocost'].includes(x.st)? `<div><span class="badge blue">${t('Déjà traité hors ERP')}</span></div>` : ''}</td><td><button class="btn sm" data-a="bdLink" data-key="${esc(x.key)}">${t('Rattacher')}</button></td></tr>`).join('') || emptyRow(8,'Toutes les transactions sont rapprochées')}</tbody></table></div>`;
}
function bdIssueHtml(b, i){
  const at=`data-o="${b.id}" data-code="${esc(i.act==='gone' && !i.acc? 'gone:'+i.p.key : i.code)}" data-sig="${esc(i.act==='gone'? 1 : i.sig)}"`, btn=a=>`<button class="btn sm" data-a="bdOk" ${at} data-act="${a}">${t(BD_ACT[a][0])}</button>`;
  return `<div class="row wrap" style="gap:8px;padding:6px 0;border-top:1px solid var(--line)"><div class="grow small">${i.acc? '<span class="up">✓</span>' : '<span class="down">✗</span>'} ${esc(i.txt)}${i.acc? `<div class="xs muted">${t(i.acc.count? 'Compté' : 'Accepté')} · ${esc(i.acc.by)} · ${fDT(i.acc.at)} · ${esc(i.acc.reason)}</div>` : ''}</div>
    ${i.acc? `<button class="btn sm ghost" data-a="bdUndo" ${at}>${t('Annuler la décision')}</button>` : i.act==='dup'? btn('dupNo')+btn('dupYes') : i.act? btn(i.act) : `<span class="xs muted">${t('Corrigez la décharge (annulez l\'import puis réimportez-la)')}</span>`}</div>`;
}
function bdTimeline(b){
  const E=[{at:b.o.created, c:'#9AA4AE', t:t('Commande créée'), s:dzd(orderTotal(b.o))}]; const T=b.o.times||{};
  if(T.sent) E.push({at:T.sent, c:'#2F6FB5', t:t('Commande expédiée'), s:b.P.filter(p=>!p.extra).length+' '+t('colis')});
  b.txs.forEach(x=>E.push({at:Date.parse(x.day+'T12:00:00')||x.at, d:esc(x.day), c:x.counted? '#2F7D4F' : '#C0392B', h:`${t(x.counted? 'Encaissement' : x.dup? 'Doublon non compté' : 'Montant illisible')} · ${bdMoney(x.montant)}`, s:`${bdExt(x)} · <span dir="ltr">${esc(x.track||'—')}</span> · ${esc(x.p.id)}`, m:x.old? t('Décharge enregistrée avant le module Anderson') : t('importée le')+' '+fDT(x.at)}));
  BUNDLES.filter(d=>d.id==='B-'+b.id || (d.id.startsWith('L-') && (d.orderId===b.id || b.txs.some(x=>'L-'+x.lk===d.id)))).forEach(d=>(d.history||[]).forEach(h=>E.push({at:h.at, c:'#E08A00', t:t(h.action), s:esc(h.note), m:esc(h.who)})));
  return `<ol class="ktl">${E.sort((a,b)=>a.at-b.at).map(e=>`<li style="border-color:${e.c}"><b class="small">${e.h||e.t}</b><p class="small">${e.s}</p><p class="xs muted">${e.d||fDT(e.at)}${e.m? ' · '+e.m : ''}</p></li>`).join('')}</ol>`;
}
function bdDetail(b){
  const o=b.o, c=CBY[o.customerId]||{}, api_=carrierOf(o) && carrierHasApi(carrierOf(o));
  const kp=`<div class="kpis">${kpi(t('Montant attendu'), dzd(b.exp), b.known? '' : t('total de la commande (montant par colis inconnu)'))}${kpi(t('Montant encaissé'), dzd(b.coll))}${kpi(t('Reste à encaisser'), dzd(b.rest), b.st==='FULLY_COLLECTED' && Math.abs(b.gap)>0.5? t('écart accepté')+' : '+dzd(b.gap) : '', 'accent')}${kpi(t('Colis'), b.n)}${kpi(t('Colis encaissés'), b.nOk)}${kpi(t('Colis en attente'), b.nWait)}${kpi(t('Décharges'), b.ext.length, b.ext.map(bdExt).join(' '))}</div>`;
  const parcels=`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Colis')}</th><th>${t('N° de suivi')}</th><th>${t('Livraison')}</th><th>${t('Encaissement')}</th><th>${t('Décharge')}</th><th class="r">${t('Attendu')}</th><th class="r">${t('Encaissé')}</th><th></th></tr></thead><tbody>
    ${b.P.map(p=>`<tr><td><b>${esc(p.id)}</b>${p.exch? `<div class="xs muted">${t('Échange')}</div>` : p.extra? `<div class="xs muted">${t('absent de l\'ERP')}</div>` : ''}</td><td dir="ltr" class="small">${esc(p.k||'—')}</td><td>${bdDlv(p)}${p.dlv.label? `<div class="xs muted">${esc(p.dlv.label)}${p.dlv.at? ' · '+fDT(p.dlv.at) : ''}</div>` : ''}</td><td>${bdBadge(BD_PST,p.st)}</td><td class="small">${p.txs.map(x=>`<div>${bdExt(x)} <span class="xs muted">${esc(x.day)}</span></div>`).join('') || '—'}</td><td class="r num">${bdMoney(p.exp)}</td><td class="r num"><b>${dzd(p.coll)}</b></td>
      <td>${p.st==='wait' && !b.iss.some(i=>i.p===p && i.act==='gone')? `<button class="btn sm ghost" data-a="bdOk" data-o="${b.id}" data-code="${esc('gone:'+p.key)}" data-sig="1" data-act="gone">${t('Plus attendu')}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  const txs=`<div class="tbl-wrap"><table class="tbl"><thead><tr>${BD_TXH.slice(1).map((h,i)=>`<th class="${i>5 && i<9?'r':''}">${t(h)}</th>`).join('')}<th></th></tr></thead><tbody>
    ${b.txs.map(x=>`<tr><td class="small">${esc(x.p.id)}</td><td dir="ltr" class="small">${esc(x.track||'—')}</td><td>${bdExt(x)}<div class="xs muted" dir="ltr">${esc(x.did||'')}</div></td><td class="small">${esc(x.ext)}</td><td class="small">${esc(x.day)}</td><td class="small">${x.old? '—' : fDT(x.at)}</td><td class="r num"><b>${bdMoney(x.montant)}</b></td><td class="r num">${bdMoney(x.fee)}</td><td class="r num">${bdMoney(x.net)}</td>
      <td><span class="badge ${x.counted?'green':'red'}">${t(x.counted? 'Compté' : x.dup? 'Doublon non compté' : 'Montant illisible')}</span>${x.how==='manual'? `<div class="xs muted">${t('rattachée à la main')}</div>` : ''}</td><td><button class="btn sm ghost" data-a="bdLink" data-key="${esc(x.key)}" data-o="${b.id}">${t('Corriger le rattachement')}</button></td></tr>`).join('') || emptyRow(11,'Aucun encaissement reçu')}</tbody></table></div>`;
  return `${card(t('Commande d\'origine')+' '+esc(b.ref), `<div class="card-b row wrap" style="gap:10px">${bdBadge(BD_ST,b.st)}<span class="small"><b>${esc(c.name||'')}</b> · <span dir="ltr">${esc(c.phone||'')}</span> · ${esc(wName(o.wilaya))}${o.commune? ' · '+esc(o.commune) : ''}</span><a class="small" href="#/erp/suivi?open=${o.id}">${t('Ouvrir la commande')}</a></div><div class="card-b" style="padding-top:0">${kp}</div>`,
      `${api_? `<button class="btn sm" data-a="bdRead" data-o="${b.id}" ${S.ui.bd.busy?'disabled':''}>${ic('refresh','sm')} ${t(S.ui.bd.busy? 'Lecture…' : 'Lire le statut de chaque colis')}</button>` : ''}<button class="btn sm" data-a="bdCsv" data-o="${b.id}">${ic('download','sm')} CSV</button>`)}
    ${b.iss.length? card(t('Points à vérifier'), `<div class="card-b">${b.iss.map(i=>bdIssueHtml(b,i)).join('')}</div>`) : ''}
    ${card(t('Colis de la commande'), parcels)}${card(t('Encaissements'), txs)}${card(t('Chronologie'), `<div class="card-b">${bdTimeline(b)}</div>`)}`;
}

[MENUS.admin, MENU_BASE].forEach(M=>{ const g=M.find(g=>g[1].some(i=>i[0]==='anderson')) || M[0]; if(g[1].some(i=>i[0]==='bundles')) return; const j=g[1].findIndex(i=>i[0]==='anderson'); g[1].splice(j<0? g[1].length : j+1, 0, ['bundles','layers','Suivi financier par commande']); });

Object.entries({'Suivi financier par commande':['التسوية المالية للطلبات','Bundle reconciliation'], 'Encaissements de tous les colis d\'une même commande, toutes décharges Anderson confondues':['تحصيلات كل طرود الطلب الواحد من جميع كشوف أندرسون','Collections for every parcel of an order, across all Anderson statements'],
  'En attente d\'encaissement':['في انتظار التحصيل','Pending'], 'Partiellement encaissée':['محصّل جزئياً','Partially collected'], 'Entièrement encaissée':['محصّل بالكامل','Fully collected'], 'À vérifier':['للتحقق','Needs review'],
  'Encaissé':['محصّل','Collected'], 'Montant différent':['مبلغ مختلف','Amount mismatch'], 'En attente':['في الانتظار','Pending'], 'Montant illisible':['مبلغ غير مقروء','Unreadable amount'], 'Rien à encaisser':['لا شيء للتحصيل','Nothing to collect'], 'Plus attendu':['لم يعد منتظراً','No longer expected'],
  'Commandes à plusieurs colis':['طلبات متعددة الطرود','Multi-parcel orders'], 'Transactions non rapprochées':['معاملات غير مطابقة','Unmatched transactions'], 'Référence de la commande':['مرجع الطلب','Order reference'], 'N° de suivi':['رقم التتبع','Tracking number'], 'Du':['من','From'], 'Au':['إلى','To'],
  'Date utilisée':['التاريخ المعتمد','Date used'], 'Date de la commande':['تاريخ الطلب','Order date'], 'Date de la décharge':['تاريخ الكشف','Statement date'], 'Inclure les commandes à un seul colis':['إظهار الطلبات ذات الطرد الواحد','Include single-parcel orders'], 'Effacer les filtres':['مسح الفلاتر','Clear filters'],
  'Commandes':['الطلبات','Orders'], 'Montant attendu':['المبلغ المنتظر','Expected amount'], 'Montant encaissé':['المبلغ المحصّل','Collected amount'], 'Reste à encaisser':['المتبقي للتحصيل','Remaining'], 'Colis encaissés':['الطرود المحصّلة','Collected parcels'], 'Colis en attente':['الطرود المنتظرة','Pending parcels'], 'en attente':['في الانتظار','pending'],
  'Colis, livraison et encaissement':['الطرود والتوصيل والتحصيل','Parcels, delivery and collection'], 'Attendu':['المنتظر','Expected'], 'Reste':['المتبقي','Remaining'], 'Décharges':['الكشوف','Statements'], 'Décharge':['الكشف','Statement'], 'Aucune commande pour ces filtres':['لا توجد طلبات لهذه الفلاتر','No orders match these filters'], 'Afficher plus':['عرض المزيد','Show more'],
  'Lignes de décharge dont le n° de suivi ne correspond à aucune commande. Rien n\'est supprimé : rattachez-les à leur commande. Le rattachement vaut aussi pour les décharges suivantes.':['أسطر من الكشوف لا يطابق رقم تتبعها أي طلب. لا يُحذف شيء: اربطها بطلبها. يبقى الربط صالحاً للكشوف التالية.','Statement rows whose tracking number matches no order. Nothing is discarded: link them to their order. The link also applies to later statements.'],
  'Raison':['السبب','Reason'], 'Destinataire':['المستلم','Recipient'], 'Référence':['المرجع','Reference'], 'Suivi inconnu de l\'ERP':['رقم تتبع غير معروف في النظام','Tracking number unknown to the ERP'], 'Suivi présent dans plusieurs commandes':['رقم التتبع موجود في عدة طلبات','Tracking number found in several orders'], 'Déjà traité hors ERP':['عولج خارج النظام','Already handled outside the ERP'], 'Toutes les transactions sont rapprochées':['كل المعاملات مطابقة','All transactions are matched'],
  'Rattacher':['ربط','Link'], 'Rattacher la transaction':['ربط المعاملة','Link transaction'], 'Suivi financier seulement : la décharge, la commande et le règlement du fournisseur ne changent pas.':['للمتابعة المالية فقط: الكشف والطلب وتسوية المورّد لا تتغير.','Financial tracking only: the statement, the order and the supplier settlement do not change.'],
  'Commande d\'origine (référence)':['الطلب الأصلي (المرجع)','Original order (reference)'], 'Colis supplémentaire (absent de l\'ERP)':['طرد إضافي (غير موجود في النظام)','Extra parcel (not in the ERP)'], 'déjà encaissé':['محصّل مسبقاً','already collected'], 'Choisissez la commande d\'origine':['اختر الطلب الأصلي','Choose the original order'], 'Motif (obligatoire)':['السبب (إلزامي)','Reason (required)'], 'Motif obligatoire':['السبب إلزامي','Reason required'], 'N° de suivi trop long':['رقم التتبع طويل جداً','Tracking number too long'],
  'Détacher':['فك الربط','Unlink'], 'Transaction rattachée':['تم ربط المعاملة','Transaction linked'], 'Rattachement retiré':['أزيل الربط','Link removed'], 'Transaction rattachée à la main':['معاملة رُبطت يدوياً','Transaction linked manually'], 'Corriger le rattachement':['تصحيح الربط','Correct link'], 'rattachée à la main':['رُبطت يدوياً','linked manually'],
  'Accepter l\'écart':['قبول الفرق','Accept difference'], 'Accepté':['مقبول','Accepted'], 'Doublon : ne pas compter':['مكرر: لا يُحسب','Duplicate: do not count'], 'Doublon confirmé, non compté':['تكرار مؤكد، غير محسوب','Duplicate confirmed, not counted'], 'Complément : compter aussi':['تكملة: يُحسب أيضاً','Top-up: count it too'], 'Complément de paiement compté':['حُسبت تكملة الدفع','Payment top-up counted'], 'Encaissement plus attendu':['التحصيل لم يعد منتظراً','Collection no longer expected'],
  'La décision est enregistrée avec votre nom et la date. Si les montants changent ensuite, la commande repasse « À vérifier ».':['يُحفظ القرار باسمك وتاريخه. إذا تغيرت المبالغ لاحقاً يعود الطلب إلى «للتحقق».','The decision is saved with your name and the date. If the amounts change later, the order goes back to “Needs review”.'], 'Annuler la décision':['إلغاء القرار','Undo decision'], 'Décision annulée':['أُلغي القرار','Decision undone'],
  'Corrigez la décharge (annulez l\'import puis réimportez-la)':['صحّح الكشف (ألغِ الاستيراد ثم أعد استيراده)','Fix the statement (cancel the import, then import it again)'], 'Suivi inconnu de l\'ERP, rattaché par la référence':['رقم تتبع غير معروف، رُبط بالمرجع','Unknown tracking number, matched by reference'], 'La référence Anderson désigne une autre commande':['مرجع أندرسون يخص طلباً آخر','The Anderson reference points to another order'],
  'Montant illisible dans la décharge':['مبلغ غير مقروء في الكشف','Unreadable amount in statement'], 'Colis déjà encaissé : seconde ligne non comptée':['طرد محصّل مسبقاً: السطر الثاني غير محسوب','Parcel already collected: second row not counted'], 'Montant encaissé différent du montant attendu':['المبلغ المحصّل يختلف عن المنتظر','Collected amount differs from expected'], 'Total encaissé différent du total de la commande':['مجموع التحصيل يختلف عن مجموع الطلب','Total collected differs from order total'],
  'Colis en retour ou commande annulée : l\'encaissement n\'arrivera pas':['طرد راجع أو طلب ملغى: لن يصل التحصيل','Parcel returning or order cancelled: no collection will arrive'], 'N° de suivi manquant':['رقم التتبع ناقص','Missing tracking number'], 'Colis plus attendu':['طرد لم يعد منتظراً','Parcel no longer expected'],
  'Non connu':['غير معروف','Unknown'], 'La commande n\'a qu\'un statut pour tous ses colis : lisez-le chez la société.':['للطلب حالة واحدة لكل طروده: اقرأها من شركة التوصيل.','The order has one status for all its parcels: read it from the carrier.'], 'décharge':['الكشف','statement'], 'société de livraison':['شركة التوصيل','carrier'], 'commande':['الطلب','order'], 'Source':['المصدر','Source'],
  'Lire le statut de chaque colis':['قراءة حالة كل طرد','Read each parcel\'s status'], 'Lecture…':['جارٍ القراءة…','Reading…'], 'Tous les colis sont encaissés':['كل الطرود محصّلة','All parcels are collected'], 'Bundle':['حزمة','Bundle'], 'Toutes les commandes':['كل الطلبات','All orders'], 'Commande d\'origine':['الطلب الأصلي','Original order'], 'Ouvrir la commande':['فتح الطلب','Open order'],
  'Points à vérifier':['نقاط للتحقق','Points to review'], 'Colis de la commande':['طرود الطلب','Order parcels'], 'Encaissements':['التحصيلات','Collections'], 'Encaissement':['التحصيل','Collection'], 'Chronologie':['التسلسل الزمني','Timeline'], 'Aucun encaissement reçu':['لم يُستلم أي تحصيل','No collection received'], 'Livraison':['التوصيل','Delivery'], 'Colis':['الطرد','Parcel'], 'colis':['طرود','parcels'],
  'total de la commande (montant par colis inconnu)':['مجموع الطلب (مبلغ كل طرد غير معروف)','order total (per-parcel amount unknown)'], 'écart accepté':['فرق مقبول','accepted difference'], 'absent de l\'ERP':['غير موجود في النظام','not in the ERP'], 'Échange':['استبدال','Exchange'], 'N° de transaction':['رقم المعاملة','Transaction no.'], 'Importée le':['تاريخ الاستيراد','Imported on'], 'importée le':['استُورد في','imported on'], 'Frais':['الرسوم','Fees'], 'Net':['الصافي','Net'], 'État':['الحالة','State'],
  'Compté':['محسوب','Counted'], 'Doublon non compté':['مكرر غير محسوب','Duplicate, not counted'], 'Non rapprochée':['غير مطابقة','Unmatched'], 'Commande créée':['أُنشئ الطلب','Order created'], 'Commande expédiée':['شُحن الطلب','Order shipped'], 'Décharge enregistrée avant le module Anderson':['كشف سُجّل قبل وحدة أندرسون','Statement recorded before the Anderson module'],
  'Statuts mis à jour':['تم تحديث الحالات','Statuses updated'], 'Statut':['الحالة','Status'], 'Client':['الزبون','Customer'], 'Commande':['الطلب','Order'], 'Montants visibles par l\'Admin uniquement.':['المبالغ مرئية للمدير فقط.','Amounts are visible to the Admin only.']
}).forEach(([k,[ar,en]])=>{ if(!(k in AR)) AR[k]=ar; if(!(k in EN)) EN[k]=en; });
