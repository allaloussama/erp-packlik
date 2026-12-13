/* Regroupement des commandes (doublons et commandes multiples d'un même client).
   Un client qui commande plusieurs fois avant l'expédition reçoit un seul colis. La commande principale (la plus avancée,
   sinon la plus ancienne) garde son numéro et reçoit les produits des autres ; les autres passent « Regroupée »
   (status 'merged', mergedInto) et gardent tout leur contenu d'origine. Une commande regroupée n'est jamais expédiée
   ni comptée chez le fournisseur (aucun statut de livraison) : coût et livraison n'existent qu'une fois, dans la principale.
   Audit : m.consol = {parts:[photo de chaque commande d'origine], log:[regroupements, séparations]}. */
STATUS.merged = {fr:'Regroupée', ph:'conf', c:'dark'};
const CS_ELIG = ['new','calling','unreach','callback','toprep','ready'];   // Nouvelle, En attente, Confirmée, À expédier
const CS_RANK = {ready:3, toprep:2};
const CS_MANAGE = ['admin','manager','gerant'];
const CS_WORDS = {r:'rue', bd:'boulevard', bvd:'boulevard', av:'avenue', ave:'avenue', bt:'bloc', bat:'bloc', batiment:'bloc', blc:'bloc', lgts:'logements', logts:'logements', lgt:'logement', cte:'cite', n:'', no:'', num:'', numero:'', 'رقم':''};
const csHours = () => SETTINGS.consolHours==null? 24 : +SETTINGS.consolHours;
const csCopy = x => JSON.parse(JSON.stringify(x||[]));
const csLive = m => !!(m && m.consol && m.consol.parts.length>1);

/* 0555 12 34 56, +213 555 12 34 56, 00213555123456, 555123456 → 0555123456 */
function csPhone(p){ let d=String(p||'').replace(/\D/g,''); if(d.startsWith('00213')) d=d.slice(5); else if(d.startsWith('213') && d.length===12) d=d.slice(3); if(d.length===9) d='0'+d; return d; }
/* casse, accents, voyelles arabes, alef/ta marbuta/ya, chiffres arabes, ponctuation, abréviations courantes */
function csNorm(s){
  return String(s||'').normalize('NFKD').replace(/[̀-ًͯ-ٰٟـ]/g,'').toLowerCase()
    .replace(/[٠-٩]/g, d=>String(d.charCodeAt(0)-0x660)).replace(/ة/g,'ه').replace(/ى/g,'ي')
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(' ').map(w=>Object.hasOwn(CS_WORDS,w)? CS_WORDS[w] : w).filter(Boolean).join(' ');
}
const csName = o => (o.original && o.original.name) || (CBY[o.customerId]||{}).name || '';
function csPhones(o){ const c=CBY[o.customerId]||{}; return [...new Set([c.phone, c.phone2, o.original && o.original.phone].map(csPhone).filter(p=>p.length>=9))]; }
function csF(o){ // ce qui sert à comparer, calculé une fois par commande
  return {o, phones:csPhones(o), place:+o.wilaya+'|'+csNorm(o.commune), addr:o.delivery==='desk'? 'desk' : csNorm(o.address),
    name:csNorm(csName(o)).split(' ').filter(w=>w.length>1), times:o.consol? o.consol.parts.map(p=>p.created) : [o.created]};
}
function csEligible(o){ return !!o && CS_ELIG.includes(o.status) && !o.trashedAt && !o.tracking && !(o.parcels||[]).some(p=>p && p.tracking) && !o.dhdPaymentId && !o.supplierPaymentId; }
const csKept = (a,b) => (a.csKeep||[]).includes(b.id) || (b.csKeep||[]).includes(a.id);

/* niveau de correspondance entre deux commandes (fiches csF) : high = regroupement automatique, medium / low = suggestion */
function csMatch(A, B){
  const a=A.o, b=B.o, win=csHours()*3600e3;
  if(a.id===b.id || !(win>0) || csKept(a,b) || !A.times.some(x=>B.times.some(y=>Math.abs(x-y)<=win))) return null;
  const phone=A.phones.some(p=>B.phones.includes(p)), place=A.place===B.place, addr=A.addr===B.addr;
  const common=A.name.filter(w=>B.name.includes(w)).length, named=!A.name.length || !B.name.length || common>0;
  if(phone && place && addr && named) return {level:'high', why:'Même téléphone, même adresse'};
  if(phone) return {level:'medium', why: !named? 'Même téléphone, nom différent' : 'Même téléphone, adresse différente'};
  if(place && addr && A.addr && A.addr!=='desk') return {level:'medium', why:'Même adresse, téléphone différent'};
  if(place && A.name.length && (common>=2 || A.name.join(' ')===B.name.join(' '))) return {level:'low', why:'Nom semblable, même commune'};
  return null;
}
const csOrder = (a,b) => csLive(b)-csLive(a) || (CS_RANK[b.status]||0)-(CS_RANK[a.status]||0) || a.created-b.created || a.id-b.id;
const csCart = items => items.map(i=>i.pid+':'+(i.v||'')+':'+i.q).sort().join(',');
function csSnap(o){
  return {id:o.id, ref:o.ref, created:o.created, source:o.source||'', status:o.status, agentId:o.agentId||null, name:csName(o), phone:(CBY[o.customerId]||{}).phone||'',
    wilaya:o.wilaya, commune:o.commune, address:o.address||'', delivery:o.delivery, note:o.note||'', items:csCopy(o.items), initial:csCopy(o.initial),
    discount:o.discount||0, discountType:o.discountType||'percent', discAmt:discountAmt(o), freeShip:!!o.freeShip, feeFixed:o.feeFixed??null, weightFixed:o.weightFixed??null,
    weight:orderWeight(o), sub:orderSub(o), fee:feeOf(o), total:orderTotal(o)};
}
const csKey = i => [i.pid, i.v||'', i.price, i.cost||0, i.up?1:0].join('|'); // même produit, même prix de vente et d'achat → quantités additionnées
function csAdd(dst, src){ src.forEach(i=>{ const l=dst.find(x=>csKey(x)===csKey(i)); if(l) l.q+=i.q; else dst.push({...i}); }); }
function csSub(dst, src){ for(const i of src){ const l=dst.find(x=>csKey(x)===csKey(i)); if(!l || l.q<i.q) return false; l.q-=i.q; } for(let k=dst.length-1; k>=0; k--) if(dst[k].q<=0) dst.splice(k,1); return true; }

/* m reçoit xs. mode 'auto' (système) ou 'manual'. Panier identique à une commande déjà dans le groupe = doublon : rien n'est ajouté. */
function csMerge(m, xs, mode, why){
  const now=Date.now(), who=mode==='auto'? 'Système' : me().name;
  if(!m.consol) m.consol={parts:[], log:[]};
  if(!csLive(m)) m.consol.parts=[csSnap(m)]; // photo à jour de la principale (après une séparation complète, elle a pu changer)
  const fixW = +m.weightFixed>0 || xs.some(x=>+x.weightFixed>0);
  let disc=discountAmt(m), w=orderWeight(m), anyDisc=disc>0;
  xs.forEach(x=>{
    const s=csSnap(x), dup=m.consol.parts.some(p=>csCart(p.items)===csCart(x.items));
    Object.assign(s, {dup, mode, why, at:now, by:who}); m.consol.parts.push(s);
    if(!dup){ csAdd(m.items, x.items); csAdd(m.initial, x.initial); disc+=s.discAmt; w+=s.weight; anyDisc=anyDisc || s.discAmt>0; if(x.freeShip) m.freeShip=true; }
    x.mergePrev = x.status==='calling'? 'new' : x.status;
    Object.assign(x, {status:'merged', mergedInto:m.id, mergedAt:now, mergedBy:who, lockedBy:null}); x.times.merged=now;
    x.history.push({at:now, who, action:'Regroupée dans '+m.ref, note:(dup? 'Doublon : produits comptés une seule fois. ' : '')+why, color:'blue'});
  });
  if(anyDisc){ m.discountType='amount'; m.discount=disc; } // remises de chaque commande gardées en montant
  if(fixW) m.weightFixed=Math.round(w*100)/100;
  if(m.parcels && m.parcels.length) m.parcels=null; // découpage à refaire avec les nouveaux produits (logique de découpage existante)
  m.consolCheck=true; // la confirmatrice vérifie la liste finale avant l'envoi
  const refs=xs.map(x=>x.ref).join(', ');
  m.consol.log.push({at:now, by:who, mode, act:'merge', refs, why});
  m.history.push({at:now, who, action:'Commandes regroupées : '+refs, note:why+' · Total '+orderTotal(m)+' DA', color:'blue'});
  log('Regroupement '+(mode==='auto'? 'automatique' : 'manuel'), m.ref, refs);
  if(typeof NET!=='undefined') [m, ...xs].forEach(o=>NET.quiet.add('orders/'+o.id)); // un autre poste a pu regrouper en même temps : le serveur garde le premier
}

/* remet x à part avant l'expédition ; '' si fait, sinon le motif du refus */
function csSplit(m, x){
  if(!csEligible(m)) return 'Commande déjà expédiée : séparation impossible';
  const p=m.consol && m.consol.parts.find(q=>q.id===x.id);
  if(!p || x.mergedInto!==m.id || x.status!=='merged') return 'Commande introuvable dans ce regroupement';
  if(!p.dup){ const items=csCopy(m.items); if(!csSub(items, p.items)) return 'Produits modifiés depuis le regroupement : corrigez les quantités de la commande principale puis réessayez'; m.items=items; const ini=csCopy(m.initial); if(csSub(ini, p.initial)) m.initial=ini; }
  const now=Date.now(), who=me().name; m.consol.parts=m.consol.parts.filter(q=>q.id!==x.id);
  const base=m.consol.parts[0], rest=m.consol.parts.slice(1).filter(q=>!q.dup);
  if(!rest.length){ m.discount=base.discount; m.discountType=base.discountType; }
  else if(!p.dup && m.discountType==='amount') m.discount=Math.max(0, (+m.discount||0)-p.discAmt);
  if(base.freeShip || rest.some(q=>q.freeShip)) m.freeShip=true; else delete m.freeShip;
  if(m.consol.parts.length<2){ if(base.weightFixed!=null) m.weightFixed=base.weightFixed; else delete m.weightFixed; }
  else if(!p.dup && +m.weightFixed>0) m.weightFixed=Math.max(0, Math.round((m.weightFixed-p.weight)*100)/100);
  m.parcels=null; if(csLive(m)) m.consolCheck=true; else delete m.consolCheck;
  x.status=x.mergePrev||'new'; x.times[x.status]=now; ['mergedInto','mergedAt','mergedBy','mergePrev'].forEach(k=>delete x[k]);
  csKeepPair(m, x);
  x.history.push({at:now, who, action:'Séparée de '+m.ref, note:'Expédition séparée', color:'amber'});
  m.consol.log.push({at:now, by:who, mode:'manual', act:'split', refs:x.ref, why:'Séparée avant l\'expédition'});
  m.history.push({at:now, who, action:'Commande séparée : '+x.ref, note:'Total '+orderTotal(m)+' DA', color:'amber'});
  log('Regroupement annulé', m.ref, x.ref);
  return '';
}
function csKeepPair(a, b){ a.csKeep=[...new Set([...(a.csKeep||[]), b.id])]; b.csKeep=[...new Set([...(b.csKeep||[]), a.id])]; }

/* regroupement automatique : tourne sur les postes d'encadrement, avant la répartition des nouvelles commandes.
   Une commande « En appel » attend la fin de l'appel (pas de modification sous les yeux de l'agent). */
function csAuto(){
  if(!CS_MANAGE.includes(S.role) || !(csHours()>0)) return 0;
  const L=ORDERS.filter(o=>csEligible(o) && o.status!=='calling').sort(csOrder), F=new Map(L.map(o=>[o, csF(o)]));
  let n=0;
  for(const m of L){
    if(m.status==='merged') continue;
    const xs=L.filter(x=>x!==m && x.status!=='merged' && !csLive(x) && (csMatch(F.get(m), F.get(x))||{}).level==='high');
    if(xs.length){ csMerge(m, xs, 'auto', 'Même téléphone, même adresse'); F.set(m, csF(m)); n+=xs.length; }
  }
  if(n) queueSync();
  return n;
}
/* suggestions : paires encore séparées (un téléphone ou une adresse en commun) ; o = seulement celles qui le concernent */
function csSuggest(o){
  const L=ORDERS.filter(csEligible), F=L.map(csF), out=[];
  for(let i=0; i<F.length; i++) for(let j=i+1; j<F.length; j++){
    if(o && F[i].o!==o && F[j].o!==o) continue;
    const r=csMatch(F[i], F[j]); if(r) out.push({a:F[i].o, b:F[j].o, ...r});
  }
  return out.sort((x,y)=>({high:0, medium:1, low:2}[x.level]-{high:0, medium:1, low:2}[y.level]) || y.b.created-x.b.created);
}
const csCan = o => CS_MANAGE.includes(S.role) || (S.role==='agent' && o.agentId===S.agentId);
function csStats(since){
  const all=ORDERS.filter(o=>o.created>=since), merged=ORDERS.filter(o=>o.status==='merged' && (o.mergedAt||0)>=since);
  const auto=merged.filter(o=>o.mergedBy==='Système').length, kept=all.reduce((s,o)=>s+(o.csKeep||[]).filter(id=>id>o.id).length,0);
  const avoided=merged.filter(x=>{ const m=ORDERS.find(o=>o.id===x.mergedInto); return m && m.status!=='cancelled'; });
  const open=csSuggest().length;
  return {total:all.length, candidates:merged.length+kept+open, auto, manual:merged.length-auto, kept, open, avoided:avoided.length, saved:avoided.reduce((s,x)=>s+dhdFeeOf(x),0)};
}

/* ---------- branchements ---------- */
const _csAutoAssign = autoAssign;
autoAssign = function(){ csAuto(); return _csAutoAssign.apply(this, arguments); };
const _csSetStatus = setStatus;
setStatus = function(o, st){ const r=_csSetStatus.apply(this, arguments); if(st==='toprep') delete o.consolCheck; return r; };
const _csPreSend = preSendCheck;
preSendCheck = function(o){ const e=_csPreSend.apply(this, arguments); if(o.status==='merged') e.push('Commande regroupée : envoyez la commande principale'); else if(o.consolCheck) e.push('Regroupement à vérifier : confirmez la liste des produits'); return e; };

/* ---------- écran de la confirmatrice ---------- */
const csItems = items => items.map(i=>`${i.q} × ${esc((PBY[i.pid]||{name:'—'}).name)}`).join('<br>') || '—';
const csWhere = o => esc([o.delivery==='desk'? t('Bureau (stop desk)') : o.address, cName(o.commune||''), wName(o.wilaya)].filter(Boolean).join(', '));
const CS_LV = {high:['green','Élevée'], medium:['amber','Moyenne'], low:['blue','Faible']};
function csGroupBox(m){
  const auto=m.consol.parts.slice(1).every(p=>p.mode==='auto'), can=csCan(m), open=csEligible(m);
  return `<div class="card card-b col" style="gap:8px;border:2px solid var(--blue,#4A90C2)"><b>${ic('layers','sm')} ${t(auto? 'Commandes regroupées automatiquement' : 'Commandes regroupées')} : ${m.consol.parts.map(p=>esc(p.ref)).join(' + ')}</b>
    <div class="xs muted">${t('Un seul colis, un seul appel : vérifiez la liste finale avec le client.')}</div>
    ${m.consol.parts.map((p,i)=>`<div class="row between small" style="gap:8px;align-items:flex-start;border-top:1px solid var(--line);padding-top:6px"><span><b>${esc(p.ref)}</b> · ${fDT(p.created)} · ${esc(t(p.source||''))}${p.dup? ` <span class="badge amber">${t('Doublon : compté une fois')}</span>`:''}<br><span class="muted">${csItems(p.items)}</span></span>${i && open && can? `<button class="btn sm" data-a="csSplit" data-m="${m.id}" data-x="${p.id}">${t('Expédier à part')}</button>`:''}</div>`).join('')}
    <div class="row between" style="border-top:1px solid var(--line);padding-top:6px"><span><b>${t('Liste finale')}</b><br><span class="small">${csItems(m.items)}</span></span><b class="num">${dzd(orderTotal(m))}</b></div>
    ${m.consolCheck && can? `<button class="btn sm primary" data-a="csOk" data-id="${m.id}">${t('Liste et total vérifiés')}</button>`:''}</div>`;
}
function csWarn(o){
  if(!o) return '';
  if(o.status==='merged'){ const m=ORDERS.find(x=>x.id===o.mergedInto); return `<div class="lock-note">${ic('layers','sm')} ${t('Regroupée dans')} ${esc(m? m.ref : '#'+o.mergedInto)} : ${t('ne pas rappeler le client, ne pas expédier cette commande.')}</div>`; }
  let h=csLive(o)? csGroupBox(o) : '';
  const sg=CS_ELIG.includes(o.status)? csSuggest(o) : [];
  if(sg.length) h+=`<div class="card card-b col" style="gap:8px;border:2px solid var(--amber,#FFA447)"><b>${ic('alert','sm')} ${t('Autres commandes de ce client à vérifier')}</b>${sg.map(s=>{ const x=s.a===o? s.b : s.a; return `<div class="small" style="border-top:1px solid var(--line);padding-top:6px"><div class="row between"><b>${esc(x.ref)}</b><span class="badge ${CS_LV[s.level][0]}">${t(s.why)}</span></div>
    <div class="muted">${fDT(x.created)} · ${esc(stName(x.status,x))} · ${esc(csName(x))} · <span dir="ltr">${esc((CBY[x.customerId]||{}).phone||'')}</span></div><div class="muted">${csWhere(x)}</div><div>${csItems(x.items)} · <b class="num">${dzd(orderTotal(x))}</b></div>
    ${csCan(o)||csCan(x)? `<div class="row" style="gap:6px;margin-top:4px"><button class="btn sm primary" data-a="csMerge" data-a1="${o.id}" data-b1="${x.id}">${t('Confirmer le regroupement')}</button><button class="btn sm" data-a="csKeep" data-a1="${o.id}" data-b1="${x.id}">${t('Garder séparées')}</button></div>`:''}</div>`; }).join('')}</div>`;
  return h;
}
const _csCallParts = callScreenParts;
callScreenParts = function(o){ const P=_csCallParts.apply(this, arguments); P.left=csWarn(o)+P.left; return P; };
const _csPane = kPane;
kPane = function(o){ const h=_csPane.apply(this, arguments), w=csWarn(o); return w? h.replace('<div class="kp-sec">', `<div class="kp-sec">${w}</div><div class="kp-sec">`) : h; };

/* ---------- actions ---------- */
const csById = id => ORDERS.find(o=>o.id===+id);
A.csMerge = el=>{
  const a=csById(el.dataset.a1), b=csById(el.dataset.b1);
  if(!csEligible(a) || !csEligible(b)){ toast(t('Une des commandes n\'est plus regroupable (expédiée, annulée ou déjà regroupée).'),'bad'); return; }
  if(!(csCan(a)||csCan(b))){ toast(t('Droits insuffisants'),'bad'); return; }
  const [m, x]=[a, b].sort(csOrder);
  if(csLive(x)){ toast(t('Les deux commandes ont déjà un regroupement : séparez-en un d\'abord.'),'bad'); return; }
  const r=csMatch(csF(m), csF(x));
  csMerge(m, [x], 'manual', r? r.why : 'Confirmé manuellement'); queueSync(); toast(x.ref+' → '+m.ref,'ok'); render();
};
A.csKeep = el=>{
  const a=csById(el.dataset.a1), b=csById(el.dataset.b1); if(!a || !b) return; csKeepPair(a, b);
  [a, b].forEach((o, i)=>o.history.push({at:Date.now(), who:me().name, action:'Gardée séparée de '+[b, a][i].ref, note:'Suggestion de regroupement refusée', color:''}));
  log('Regroupement refusé', a.ref, b.ref); queueSync(); render();
};
A.csSplit = el=>{
  const m=csById(el.dataset.m), x=csById(el.dataset.x); if(!m || !x) return;
  if(!csCan(m)){ toast(t('Droits insuffisants'),'bad'); return; }
  const e=csSplit(m, x); if(e){ toast(t(e),'bad'); return; } queueSync(); toast(x.ref+' : '+t('expédition séparée'),'ok'); render();
};
A.csOk = el=>{ const m=csById(el.dataset.id); if(!m || !csCan(m)) return; delete m.consolCheck; m.history.push({at:Date.now(), who:me().name, action:'Liste regroupée vérifiée', note:'Total '+orderTotal(m)+' DA', color:'green'}); queueSync(); render(); };
A.csTab = el=>{ csU().tab=el.dataset.v; render(); };
CH.csDays = el=>{ csU().days=+el.value; render(); };
CH.csHours = el=>{ const h=+el.value; if(!(h>=0 && h<=720)){ toast(t('Durée invalide (0 à 720 h)'),'bad'); render(); return; } SETTINGS.consolHours=h; queueSync(); toast(t('Enregistré'),'ok'); render(); };

/* ---------- page « Regroupement des commandes » ---------- */
const csU = () => S.ui.cs || (S.ui.cs={tab:'auto', days:30});
function csDetail(m){
  const P=m.consol.parts, L=m.consol.log;
  return card(t('Commande principale')+' '+esc(m.ref), `<div class="card-b col" style="gap:10px">${csGroupBox(m)}
      <div class="small">${t('Statut')} : <b>${esc(stName(m.status,m))}</b>${m.tracking? ` · ${t('Suivi')} <b dir="ltr">${esc(m.tracking)}</b>`:''} · ${t('Livraison')} ${dzd(feeOf(m))} · ${t('Total')} <b>${dzd(orderTotal(m))}</b></div></div>`)
    + card(t('Commandes d\'origine'), `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('N°')}</th><th>${t('Date')}</th><th>${t('Source')}</th><th>${t('Client')}</th><th>${t('Adresse')}</th><th>${t('Produits')}</th><th class="r">${t('Remise')}</th><th class="r">${t('Livraison')}</th><th class="r">${t('Total d\'origine')}</th><th>${t('Regroupée')}</th></tr></thead><tbody>
      ${P.map((p,i)=>`<tr><td><b>${esc(p.ref)}</b>${i? '':` <span class="badge">${t('principale')}</span>`}</td><td class="small">${fDT(p.created)}</td><td class="small">${esc(t(p.source))}</td><td class="small">${esc(p.name)}<br><span dir="ltr">${esc(p.phone)}</span></td><td class="small">${csWhere(p)}</td><td class="small">${csItems(p.items)}</td><td class="r num">${dzd(p.discAmt)}</td><td class="r num">${dzd(p.fee)}</td><td class="r num">${dzd(p.total)}</td><td class="small">${i? `${fDT(p.at)} · ${esc(p.by)}${p.dup? ' · '+t('doublon'):''}<br><span class="muted">${esc(t(p.why))}</span>` : '—'}</td></tr>`).join('')}</tbody></table></div>`)
    + card(t('Historique du regroupement'), `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Date')}</th><th>${t('Action')}</th><th>${t('Commandes')}</th><th>${t('Critères')}</th><th>${t('Par')}</th></tr></thead><tbody>
      ${L.slice().reverse().map(l=>`<tr><td class="small">${fDT(l.at)}</td><td>${t(l.act==='merge'? (l.mode==='auto'? 'Regroupement automatique' : 'Regroupement manuel') : 'Séparée avant l\'expédition')}</td><td>${esc(l.refs)}</td><td class="small">${esc(t(l.why))}</td><td class="small">${esc(l.by)}</td></tr>`).join('')}</tbody></table></div>`);
}
function csAutoHtml(){
  const L=ORDERS.filter(csLive).sort((a,b)=>b.consol.log.at(-1).at-a.consol.log.at(-1).at);
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Commande principale')}</th><th>${t('Commandes d\'origine')}</th><th>${t('Client')}</th><th>${t('Téléphone')}</th><th>${t('Adresse')}</th><th class="r">${t('Nb commandes')}</th><th class="r">${t('Produits')}</th><th>${t('Regroupée le')}</th><th>${t('Mode')}</th><th>${t('Statut')}</th></tr></thead><tbody>
    ${L.map(m=>{ const P=m.consol.parts, auto=P.slice(1).every(p=>p.mode==='auto'); return `<tr class="clickable" data-a="csOpen" data-id="${m.id}"><td><b>${esc(m.ref)}</b>${m.consolCheck? ` <span class="badge amber">${t('à vérifier')}</span>`:''}</td><td>${P.map(p=>esc(p.ref)).join(', ')}</td><td>${esc(csName(m))}</td><td dir="ltr" class="small">${esc((CBY[m.customerId]||{}).phone||'')}</td><td class="small">${csWhere(m)}</td><td class="r num">${P.length}</td><td class="r num">${m.items.reduce((s,i)=>s+i.q,0)}</td><td class="small">${fDT(P[1].at)}</td><td><span class="badge ${auto?'green':'blue'}">${t(auto? 'Automatique' : 'Manuel')}</span></td><td>${stBadge(m)}</td></tr>`; }).join('') || emptyRow(10, 'Aucun regroupement')}</tbody></table></div>`;
}
function csSuggHtml(){
  const L=csSuggest();
  return L.map(s=>`<div class="card card-b col" style="gap:8px;margin-bottom:10px"><div class="row between"><b>${esc(s.a.ref)} + ${esc(s.b.ref)}</b><span class="row" style="gap:6px"><span class="badge ${CS_LV[s.level][0]}">${t('Confiance')} : ${t(CS_LV[s.level][1])}</span><span class="badge">${t(s.why)}</span></span></div>
    <div class="grid2" style="gap:10px">${[s.a, s.b].map(o=>`<div class="small"><b>${esc(o.ref)}</b> · ${fDT(o.created)} · ${esc(stName(o.status,o))}<br>${esc(csName(o))} · <span dir="ltr">${esc((CBY[o.customerId]||{}).phone||'')}</span><br><span class="muted">${csWhere(o)}</span><br>${csItems(o.items)}<br><b class="num">${dzd(orderTotal(o))}</b></div>`).join('')}</div>
    <div class="row" style="gap:6px"><button class="btn sm primary" data-a="csMerge" data-a1="${s.a.id}" data-b1="${s.b.id}">${t('Confirmer le regroupement')}</button><button class="btn sm" data-a="csKeep" data-a1="${s.a.id}" data-b1="${s.b.id}">${t('Garder séparées')}</button></div></div>`).join('')
    || `<p class="muted small">${t('Aucune suggestion pour le moment')}</p>`;
}
function csStatsHtml(){
  const u=csU(), s=csStats(u.days? Date.now()-u.days*86400e3 : 0);
  return `<div class="row wrap" style="gap:10px;margin-bottom:12px"><label class="small">${t('Période')} <select class="select" data-ch="csDays">${[[7,'7 jours'],[30,'30 jours'],[90,'90 jours'],[0,'Tout']].map(([v,l])=>`<option value="${v}" ${u.days===v?'selected':''}>${t(l)}</option>`).join('')}</select></label>
      ${S.role==='admin'? `<label class="small">${t('Fenêtre de regroupement (heures, 0 = désactivé)')} <input class="input" type="number" min="0" max="720" style="width:90px" value="${csHours()}" data-ch="csHours"></label>` : `<span class="small muted">${t('Fenêtre de regroupement')} : ${csHours()} h</span>`}</div>
    <div class="kpis">${kpi(t('Commandes reçues'), nf(s.total))}${kpi(t('Doublons et regroupements détectés'), nf(s.candidates), t('dont')+' '+s.open+' '+t('en attente'))}${kpi(t('Regroupées automatiquement'), nf(s.auto))}${kpi(t('Regroupements confirmés à la main'), nf(s.manual))}${kpi(t('Gardées séparées'), nf(s.kept))}${kpi(t('Colis évités'), nf(s.avoided))}${kpi(t('Frais de livraison économisés (estimation)'), dzd(s.saved))}</div>
    <p class="xs muted">${t('Estimation d\'après les tarifs de la société de livraison de chaque commande regroupée ; ce n\'est pas un bénéfice encaissé.')}</p>`;
}
function viewConsol(){
  const m=csById(route().parts[2]), u=csU();
  if(m && m.consol) return erpShell('regroupement', t('Regroupement des commandes'), esc(m.ref), csDetail(m), `<a class="btn" href="#/erp/regroupement">${ic('chevL','sm')} ${t('Tous les regroupements')}</a>`);
  const tabs=[['auto','Regroupements'],['sugg','Suggestions à confirmer'],['stats','Statistiques']], n=csSuggest().length;
  const inner={auto:csAutoHtml, sugg:csSuggHtml, stats:csStatsHtml}[u.tab] || csAutoHtml;
  return erpShell('regroupement', t('Regroupement des commandes'), t('Un seul colis pour les commandes d\'un même client'), card('', `<div class="tabs">${tabs.map(([k,l])=>`<button class="${u.tab===k?'on':''}" data-a="csTab" data-v="${k}">${t(l)}${k==='sugg' && n? ` <span class="c">${n}</span>`:''}</button>`).join('')}</div><div class="card-b">${inner()}</div>`));
}
A.csOpen = el=>{ location.hash='#/erp/regroupement/'+el.dataset.id; };
['admin','manager','gerant'].forEach(r=>{ ERP_VIEWS[r] && (ERP_VIEWS[r].regroupement = ()=>viewConsol()); });
[MENUS.admin, MENU_BASE, MENUS.manager, MENUS.gerant].forEach(M=>{ if(!M || M.some(g=>g[1].some(i=>i[0]==='regroupement'))) return; const g=M.find(g=>g[1].some(i=>['confirmer','suivi'].includes(i[0]))) || M[0]; g[1].push(['regroupement','layers','Regroupement des commandes']); });

Object.assign(AR, {'Regroupée':'مدمجة', 'Regroupement des commandes':'تجميع الطلبات', 'Un seul colis pour les commandes d\'un même client':'طرد واحد لطلبات نفس الزبون', 'Regroupements':'التجميعات', 'Suggestions à confirmer':'اقتراحات للتأكيد', 'Statistiques':'الإحصائيات',
  'Commande principale':'الطلب الرئيسي', 'Commandes d\'origine':'الطلبات الأصلية', 'Nb commandes':'عدد الطلبات', 'Regroupée le':'تاريخ التجميع', 'Mode':'الطريقة', 'Automatique':'تلقائي', 'Manuel':'يدوي', 'à vérifier':'للتحقق', 'Aucun regroupement':'لا يوجد تجميع',
  'Confiance':'الثقة', 'Élevée':'عالية', 'Moyenne':'متوسطة', 'Faible':'ضعيفة', 'Confirmer le regroupement':'تأكيد التجميع', 'Garder séparées':'إبقاؤها منفصلة', 'Aucune suggestion pour le moment':'لا توجد اقتراحات حالياً',
  'Même téléphone, même adresse':'نفس الهاتف ونفس العنوان', 'Même téléphone, adresse différente':'نفس الهاتف وعنوان مختلف', 'Même téléphone, nom différent':'نفس الهاتف واسم مختلف', 'Même adresse, téléphone différent':'نفس العنوان وهاتف مختلف', 'Nom semblable, même commune':'اسم مشابه ونفس البلدية', 'Confirmé manuellement':'تأكيد يدوي',
  'Commandes regroupées automatiquement':'طلبات مجمّعة تلقائياً', 'Commandes regroupées':'طلبات مجمّعة', 'Un seul colis, un seul appel : vérifiez la liste finale avec le client.':'طرد واحد ومكالمة واحدة: تحقق من القائمة النهائية مع الزبون.', 'Doublon : compté une fois':'مكرر: يُحسب مرة واحدة',
  'Expédier à part':'شحن منفصل', 'Liste finale':'القائمة النهائية', 'Liste et total vérifiés':'تم التحقق من القائمة والمجموع', 'Regroupée dans':'مدمجة في', 'ne pas rappeler le client, ne pas expédier cette commande.':'لا تتصل بالزبون مرة أخرى ولا تشحن هذا الطلب.',
  'Autres commandes de ce client à vérifier':'طلبات أخرى لهذا الزبون للتحقق', 'Bureau (stop desk)':'المكتب (Stop desk)', 'Historique du regroupement':'سجل التجميع', 'Critères':'المعايير', 'Par':'بواسطة', 'Total d\'origine':'المجموع الأصلي', 'principale':'رئيسي', 'doublon':'مكرر',
  'Regroupement automatique':'تجميع تلقائي', 'Regroupement manuel':'تجميع يدوي', 'Séparée avant l\'expédition':'فُصلت قبل الشحن', 'Tous les regroupements':'كل التجميعات', 'Période':'الفترة', '7 jours':'7 أيام', '30 jours':'30 يوماً', '90 jours':'90 يوماً', 'Tout':'الكل',
  'Fenêtre de regroupement (heures, 0 = désactivé)':'مدة التجميع (ساعات، 0 = معطل)', 'Fenêtre de regroupement':'مدة التجميع', 'Commandes reçues':'الطلبات المستلمة', 'Doublons et regroupements détectés':'المكررات والتجميعات المكتشفة', 'dont':'منها', 'en attente':'في الانتظار',
  'Regroupées automatiquement':'مجمّعة تلقائياً', 'Regroupements confirmés à la main':'تجميعات مؤكدة يدوياً', 'Gardées séparées':'أُبقيت منفصلة', 'Colis évités':'طرود تم تفاديها', 'Frais de livraison économisés (estimation)':'رسوم التوصيل الموفّرة (تقدير)',
  'Estimation d\'après les tarifs de la société de livraison de chaque commande regroupée ; ce n\'est pas un bénéfice encaissé.':'تقدير حسب أسعار شركة التوصيل لكل طلب مدمج؛ ليس ربحاً محصّلاً.', 'expédition séparée':'شحن منفصل',
  'Commande déjà expédiée : séparation impossible':'الطلب شُحن مسبقاً: لا يمكن الفصل', 'Produits modifiés depuis le regroupement : corrigez les quantités de la commande principale puis réessayez':'تم تعديل المنتجات بعد التجميع: صحّح كميات الطلب الرئيسي ثم أعد المحاولة',
  'Regroupement à vérifier : confirmez la liste des produits':'تجميع للتحقق: أكّد قائمة المنتجات', 'Commande regroupée : envoyez la commande principale':'طلب مدمج: أرسل الطلب الرئيسي', 'Une des commandes n\'est plus regroupable (expédiée, annulée ou déjà regroupée).':'أحد الطلبات لم يعد قابلاً للتجميع (مشحون أو ملغى أو مدمج).',
  'Les deux commandes ont déjà un regroupement : séparez-en un d\'abord.':'لكلا الطلبين تجميع مسبق: افصل أحدهما أولاً.', 'Durée invalide (0 à 720 h)':'مدة غير صالحة (0 إلى 720 ساعة)'});
Object.assign(EN, {'Regroupée':'Consolidated', 'Regroupement des commandes':'Order consolidation', 'Un seul colis pour les commandes d\'un même client':'One parcel for orders of the same customer', 'Regroupements':'Automatic consolidation', 'Suggestions à confirmer':'Suggested consolidations',
  'Commande principale':'Master order', 'Commandes d\'origine':'Original orders', 'Confirmer le regroupement':'Confirm consolidation', 'Garder séparées':'Keep orders separate', 'Expédier à part':'Ship separately', 'Liste finale':'Final list', 'Liste et total vérifiés':'List and total verified',
  'Colis évités':'Shipments avoided', 'Frais de livraison économisés (estimation)':'Estimated delivery fees saved', 'Regroupées automatiquement':'Automatically consolidated', 'Regroupements confirmés à la main':'Manually confirmed', 'Commandes reçues':'Orders received', 'Doublons et regroupements détectés':'Duplicate candidates detected'});
