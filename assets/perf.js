/* Centre de pilotage — performance des confirmatrices (#/erp/performance : admin, manager ; #/erp/monscore : la confirmatrice).
   Source : le journal « events » tenu par le serveur (api/lib.php, perf_diff) : heure du serveur, compte de la session,
   jamais modifié. Il commence le jour de la mise en service : rien n'est reconstitué pour avant.
   Livraison : résultat actuel des commandes (statut, tentatives Anderson) rattaché à la PREMIÈRE confirmation de la commande.
   Règles : jamais un pourcentage sans « numérateur / dénominateur » ; sous le minimum de commandes, « Données insuffisantes »
   et pas de score ; classement par score, jamais par volume brut. */
const PF_DEF = {w:{conf:25, speed:20, fu:20, deliv:25, compl:10}, sla:30, grace:30, minO:20, minFu:10, minDel:10, fastSec:20,
  blame:['refused','phoneoff','address','unreach'], excl:['Doublon'],
  al:{sla:1, pending:30, overdue:5, drop:10, reject:40, fu:70, gap:25, dups:5, idle:1, load:1.5}, sched:{}, outages:[]};
function pfCfg(){ const s=(typeof SETTINGS!=='undefined' && SETTINGS.perf) || {};
  return {...PF_DEF, ...s, w:{...PF_DEF.w, ...s.w}, al:{...PF_DEF.al, ...s.al}, blame:s.blame||PF_DEF.blame, excl:s.excl||PF_DEF.excl, sched:s.sched||{}, outages:s.outages||[]}; }
const PF_K = ['conf','speed','fu','deliv','compl'];
const PF_KL = {conf:'Taux de confirmation', speed:'Premier appel dans le délai', fu:'Rappels faits à l\'heure', deliv:'Livraison réussie', compl:'Commandes appelées'};
const pfAvg = a => a.length? a.reduce((x,y)=>x+y,0)/a.length : null;
const pfMed = a => { if(!a.length) return null; const s=a.slice().sort((x,y)=>x-y), m=s.length>>1; return s.length%2? s[m] : (s[m-1]+s[m])/2; };
const pfR = (n, d, min) => ({n, d, v: d? n/d*100 : null, ok: d>0 && d>=min});
const pfExcl = (o, cfg) => !o || o.status==='merged' || !!o.trashedAt || !!o.test || (o.status==='cancelled' && (cfg.excl.includes(o.cancelReason) || /test/i.test(o.cancelReason||'')));

/* Heures de travail d'une confirmatrice entre t0 et t1 : [début, fin, fin de service ?]. Sans horaire configuré : tout compte.
   shortcut: un créneau par jour, sans passage de minuit ; à étendre si une équipe de nuit est créée */
function pfShifts(cfg, uid, t0, t1){
  const s=cfg.sched[uid]; if(!s || !(s.days||[]).length) return [[t0, t1, false]];
  const hm=x=>{ const [h,m]=String(x||'0:0').split(':'); return (+h||0)*HOUR+(+m||0)*MIN; }, out=[], d=new Date(t0); d.setHours(0,0,0,0);
  for(let k=0; d.getTime()<t1 && k<400; k++, d.setDate(d.getDate()+1)){ const day=d.getTime(); if(!s.days.includes(d.getDay())) continue;
    const a=Math.max(t0, day+hm(s.start||'08:00')), e=day+hm(s.end||'17:00'), b=Math.min(t1, e); if(b>a) out.push([a, b, b===e]); }
  return out;
}
/* Durée « travaillée » : seulement pendant l'horaire, moins les pannes déclarées (système, API Anderson) */
function pfBusy(cfg, uid, t0, t1){ if(!(t1>t0)) return 0; let ms=0;
  pfShifts(cfg, uid, t0, t1).forEach(([a,b])=>{ ms+=b-a; cfg.outages.forEach(o=>{ const x=Math.max(a,+o.from), y=Math.min(b,+o.to); if(y>x) ms-=y-x; }); });
  return Math.max(0, ms); }

function pfNew(uid){ return {uid, assigned:new Set(), slaN:0, slaD:0, compN:0, compD:0, unatt:0, tAssign:[], tFirst:[], tDecide:[], tProc:[], tConf:[],
  contacts:0, contactO:new Set(), unreach:0, manual:0, tel:0, dups:0, interv:0, intervO:new Set(), conf:0, rej:0, flips:[], fast:[], days:{}, addr:0, opens:0,
  fuDue:0, fuOn:0, fuDone:0, fuDelay:[], cohort:0, deliv:0, ret:0, retBlame:0, retExt:0, cancAfter:0, inProg:0, fails:0, refusedO:0, unreachO:0, rReasons:{}, intervals:[], ats:[]}; }

/* Calcul de la période [from, to]. ev = [{at, uid, oid, type, src, data}] ; orders = commandes actuelles. */
function pfCalc(ev, orders, from, to, now, cfg){
  cfg=cfg||pfCfg(); now=now||Date.now();
  const OB={}, byO={}, U={}, st=uid=>U[uid]||(U[uid]=pfNew(uid)), IN=x=>x>=from && x<=to, sla=cfg.sla*MIN, grace=cfg.grace*MIN;
  orders.forEach(o=>OB[o.id]=o); ev.forEach(e=>(byO[e.oid]=byO[e.oid]||[]).push(e));
  Object.keys(byO).forEach(k=>{
    const o=OB[k]; if(pfExcl(o, cfg)) return;
    const E=byO[k].sort((a,b)=>a.at-b.at), A=E.filter(e=>e.type==='assign');
    const dec=E.filter(e=>e.type==='confirm' || (e.type==='reject' && !e.data.after));
    // tentative d'appel = résultat d'appel enregistré ; une confirmation / annulation sans résultat distinct compte pour une tentative
    const C=E.filter(e=>e.type==='contact' && !e.data.dup && e.data.ph!=='liv')
      .concat(dec.filter(d=>!E.some(c=>c.type==='contact' && c.uid===d.uid && c.at===d.at)).map(d=>({...d, type:'contact', virt:1, data:{res:d.type==='confirm'? 'toprep' : 'cancelled', ph:'conf'}})))
      .sort((a,b)=>a.at-b.at);
    E.forEach(e=>{ if(!IN(e.at)) return; const s=st(e.uid); s.ats.push(e.at);
      if(e.type==='contact' && e.data.dup) s.dups++;
      else if(e.type==='contact' && e.data.ph==='liv'){ s.interv++; s.intervO.add(o.id); }
      else if(e.type==='addr') s.addr++; else if(e.type==='open') s.opens++; });
    C.forEach(c=>{ if(!IN(c.at)) return; const s=st(c.uid); s.contacts++; s.contactO.add(o.id); if(c.data.res==='unreach') s.unreach++; c.src==='tel'? s.tel++ : s.manual++; });
    // attribution : délai du premier appel, commandes laissées sans appel, charge active
    A.forEach((a,i)=>{ const u=a.data.to; if(!u) return;
      const nxt=i+1<A.length? A[i+1].at : Infinity, d=dec.find(x=>x.at>=a.at), s=st(u);
      s.intervals.push([a.at, Math.min(nxt, d? d.at : Infinity, now)]);
      if(!IN(a.at)) return;
      s.assigned.add(o.id); if(i===0 && o.created && a.at>=o.created) s.tAssign.push(a.at-o.created);
      const fc=C.find(c=>c.uid===u && c.at>=a.at && c.at<nxt);
      if(fc){ const b=pfBusy(cfg, u, a.at, fc.at); s.tFirst.push(b); s.slaD++; s.compD++; s.compN++; if(b<=sla) s.slaN++; }
      else if(d && d.at<nxt){ /* décidée par quelqu'un d'autre pendant qu'elle la détenait : non mesurée */ }
      else if(pfBusy(cfg, u, a.at, Math.min(nxt, now))>sla){ s.slaD++; s.compD++; if(nxt===Infinity) s.unatt++; } // sinon : délai pas encore écoulé
    });
    // décisions : la dernière de chaque personne sur la période compte une fois (pas de double confirmation)
    const byU={}; dec.forEach(d=>{ if(IN(d.at)) (byU[d.uid]=byU[d.uid]||[]).push(d); });
    Object.entries(byU).forEach(([uid, D])=>{ const u=+uid, s=st(u), last=D[D.length-1], ok=last.type==='confirm';
      if(D.some(d=>d.type==='confirm') && D.some(d=>d.type==='reject')) s.flips.push(o.id);
      ok? s.conf++ : s.rej++; const dk=isoDay(last.at); (s.days[dk]=s.days[dk]||{c:0, r:0})[ok?'c':'r']++;
      const own=A.filter(a=>a.data.to===u && a.at<=last.at).pop(), f=C.find(c=>c.uid===u && c.at<=last.at), op=E.find(e=>e.type==='open' && e.uid===u && e.at<=last.at);
      if(ok && own) s.tConf.push(pfBusy(cfg, u, own.at, last.at)); // sans attribution au journal (commande d'avant) : non mesuré
      if(f) s.tDecide.push(pfBusy(cfg, u, f.at, last.at));
      if(op){ s.tProc.push(pfBusy(cfg, u, op.at, last.at)); if(last.at-op.at<cfg.fastSec*1000) s.fast.push(o.id); }
    });
    // qualité de livraison : rattachée à la première confirmation, même si quelqu'un d'autre a relancé ensuite
    const fcf=E.find(e=>e.type==='confirm');
    if(fcf && IN(fcf.at)){ const s=st(fcf.uid), att=o.attempts||[], why=(att[att.length-1]||{}).reason;
      s.cohort++; s.fails+=att.length; if(att.some(a=>a.reason==='refused')) s.refusedO++; if(att.some(a=>['unreach','phoneoff'].includes(a.reason))) s.unreachO++;
      if(DELIVERED_ST.includes(o.status)) s.deliv++;
      else if(['returning','returned'].includes(o.status)){ s.ret++; s.rReasons[why||'other']=(s.rReasons[why||'other']||0)+1; cfg.blame.includes(why)? s.retBlame++ : s.retExt++; }
      else if(o.status==='cancelled') s.cancAfter++; else s.inProg++;
    }
    // rappels : à la charge de qui détient la commande à l'heure prévue ; fait = un appel avant le rappel suivant
    const F=E.filter(e=>e.type==='fu');
    F.forEach((f,i)=>{ const due=f.data.due; if(!IN(due) || due>now) return;
      const own=A.filter(a=>a.at<=due).pop(), u=(own && own.data.to) || f.uid, c=C.find(x=>x.at>f.at && (!F[i+1] || x.at<=F[i+1].at)), s=st(u);
      if(!c){ if(now-due>grace) s.fuDue++; return; }
      const late=pfBusy(cfg, u, due, c.at); s.fuDue++; s.fuDone++; s.fuDelay.push(late); if(late<=grace) s.fuOn++;
    });
  });
  Object.values(U).forEach(s=>pfFinish(s, cfg, from, Math.min(to, now)));
  return {U, from, to};
}

/* Taux, charge active, fins de service, score */
function pfFinish(s, cfg, from, end){
  const step=Math.max(HOUR, Math.ceil((end-from)/500/HOUR)*HOUR); let n=0, sum=0;
  for(let x=from; x<=end; x+=step){ n++; sum+=s.intervals.filter(([a,b])=>a<=x && x<b).length; }
  s.avgLoad=n && s.intervals.length? sum/n : null;
  const sh=pfShifts(cfg, s.uid, from, end), real=!!(cfg.sched[s.uid] && (cfg.sched[s.uid].days||[]).length);
  s.shiftEnds=real? sh.filter(x=>x[2]).map(([,b])=>s.intervals.filter(([a,c])=>a<=b && b<c).length) : [];
  s.hours=real? pfBusy(cfg, s.uid, from, end)/HOUR : null;
  s.idle=real? sh.filter(([a,b,e])=>e && !cfg.outages.some(o=>+o.from<b && +o.to>a) && !s.ats.some(x=>x>=a && x<=b)).length : null;
  s.processed=s.conf+s.rej; s.perHour=s.hours? s.processed/s.hours : null; s.attempts=s.contactO.size? s.contacts/s.contactO.size : null;
  s.R={conf:pfR(s.conf, s.processed, cfg.minO), rej:pfR(s.rej, s.processed, cfg.minO), unreach:pfR(s.unreach, s.contacts, cfg.minO),
    speed:pfR(s.slaN, s.slaD, cfg.minO), compl:pfR(s.compN, s.compD, cfg.minO), fu:pfR(s.fuOn, s.fuDue, cfg.minFu), fuAny:pfR(s.fuDone, s.fuDue, cfg.minFu),
    deliv:pfR(s.deliv, s.deliv+s.retBlame, cfg.minDel), delivRaw:pfR(s.deliv, s.deliv+s.ret, cfg.minDel), ret:pfR(s.ret, s.deliv+s.ret, cfg.minDel)};
  const keys=PF_K.filter(k=>+cfg.w[k]>0), W=keys.reduce((x,k)=>x+ +cfg.w[k], 0);
  s.missing=keys.filter(k=>!s.R[k].ok);
  s.score=keys.length && !s.missing.length? keys.reduce((x,k)=>x+ +cfg.w[k]*s.R[k].v, 0)/W : null;
  return s;
}
/* Équipe = somme des compteurs (pas la moyenne des taux) */
function pfTeam(rows, cfg, from, end){ const T=pfNew(0);
  rows.forEach(s=>Object.keys(T).forEach(k=>{ const v=s[k], x=T[k]; if(k==='uid' || v==null) return;
    if(typeof x==='number') T[k]=x+v; else if(x instanceof Set) v.forEach(y=>x.add(y)); else if(Array.isArray(x)) x.push(...v);
    else if(k==='rReasons') Object.entries(v).forEach(([r,n])=>x[r]=(x[r]||0)+n); }));
  T.intervals=[]; return pfFinish(T, {...cfg, sched:{}}, from, end); }

/* Situation actuelle (pas la période) : en attente, rappels en retard, commandes non appelées dans le délai */
function pfLive(orders, ev, cfg, now){
  const L={}, last={}; ev.forEach(e=>{ if(e.type==='assign') last[e.oid]=e.at; });
  orders.forEach(o=>{ if(!o.agentId || pfExcl(o, cfg) || !CONF_ST.includes(o.status)) return;
    const l=L[o.agentId]||(L[o.agentId]={pending:0, overdue:0, late:[]}); l.pending++;
    if(o.nextCall && now-o.nextCall>cfg.grace*MIN) l.overdue++;
    if(!(o.calls>0) && pfBusy(cfg, o.agentId, last[o.id]||o.created, now)>cfg.sla*MIN) l.late.push(o.ref); });
  return L;
}

/* Alertes : [niveau, uid, texte]. Seuils dans SETTINGS.perf.al */
function pfAlerts(cur, prev, live, ids, cfg){ const al=cfg.al, out=[], pc=r=>fmtPct(r.v)+' ('+r.n+' / '+r.d+')';
  ids.forEach(id=>{ const s=cur.U[id], p=prev.U[id], l=live[id]||{pending:0, overdue:0, late:[]};
    if(l.late.length>=al.sla) out.push(['red', id, l.late.length+' '+t('commande(s) non appelée(s) dans le délai')+' ('+cfg.sla+' '+t('min')+') : '+l.late.slice(0,6).join(', ')]);
    if(l.pending>=al.pending) out.push(['amber', id, l.pending+' '+t('commandes en attente')]);
    if(l.overdue>=al.overdue) out.push(['amber', id, l.overdue+' '+t('rappel(s) en retard')]);
    if(!s) return;
    if(p && s.R.conf.ok && p.R.conf.ok && p.R.conf.v-s.R.conf.v>=al.drop) out.push(['red', id, t('Baisse du taux de confirmation')+' : '+pc(p.R.conf)+' → '+pc(s.R.conf)]);
    if(s.R.rej.ok && s.R.rej.v>=al.reject) out.push(['amber', id, t('Taux d\'annulation élevé')+' : '+pc(s.R.rej)]);
    if(s.R.fu.ok && s.R.fu.v<al.fu) out.push(['amber', id, t('Rappels faits à l\'heure')+' : '+pc(s.R.fu)]);
    if(s.R.conf.ok && s.R.delivRaw.ok && s.R.conf.v-s.R.delivRaw.v>=al.gap) out.push(['amber', id, t('Écart confirmation / livraison')+' : '+pc(s.R.conf)+' · '+pc(s.R.delivRaw)]);
    if(s.dups>=al.dups) out.push(['blue', id, s.dups+' '+t('appels enregistrés en double (moins de 60 s) : à vérifier')]);
    if(s.idle!=null && s.idle>=al.idle) out.push(['blue', id, s.idle+' '+t('journée(s) de travail prévue(s) sans aucune action enregistrée : à vérifier')]);
  });
  return out;
}

/* Analyses : chaque phrase cite ses chiffres */
function pfInsights(cur, team, live, ids, cfg){ const I=[], rows=ids.map(id=>cur.U[id]).filter(Boolean), pc=r=>fmtPct(r.v)+' ('+r.n+' / '+r.d+')';
  [['conf','Meilleur taux de confirmation'],['speed','Premiers appels les plus rapides'],['fu','Meilleur suivi des rappels'],['deliv','Meilleur taux de livraison']].forEach(([k,l])=>{
    const ok=rows.filter(s=>s.R[k].ok); if(ok.length<2) return; const b=ok.reduce((x,y)=>y.R[k].v>x.R[k].v? y : x); I.push(['green', t(l), pfName(b.uid)+' : '+pc(b.R[k])]); });
  rows.forEach(s=>{ const why=[];
    if(s.score!=null && s.score<50) why.push(t('score')+' '+Math.round(s.score)+' / 100');
    PF_K.forEach(k=>{ const r=s.R[k], m=team.R[k]; if(r.ok && m.ok && m.v-r.v>=15) why.push(t(PF_KL[k])+' '+pc(r)+' — '+t('équipe')+' '+fmtPct(m.v)); });
    if(why.length) I.push(['amber', t('Accompagnement conseillé')+' : '+pfName(s.uid), why.join(' · ')]); });
  const P=AGENTS.filter(a=>a.active!==false).map(a=>[a.id, (live[a.id]||{}).pending||0]).sort((a,b)=>b[1]-a[1]);
  if(P.length>1 && P[0][1]-P[P.length-1][1]>=10 && P[0][1]>=2*Math.max(1,P[P.length-1][1])) I.push(['amber', t('Charge déséquilibrée'), pfName(P[0][0])+' : '+P[0][1]+' '+t('en attente')+' · '+pfName(P[P.length-1][0])+' : '+P[P.length-1][1]]);
  const stages=[['tAssign','De la commande à l\'attribution'],['tFirst','De l\'attribution au premier appel'],['tDecide','Du premier appel à la décision']].map(([k,l])=>[l, pfMed(team[k]), team[k].length]).filter(x=>x[1]!=null && x[2]>=cfg.minO);
  if(stages.length){ const b=stages.reduce((x,y)=>y[1]>x[1]? y : x); I.push(['blue', t('Étape la plus lente'), t(b[0])+' : '+t('médiane')+' '+pfDur(b[1])+' (n = '+b[2]+')']); }
  const lateNow=Object.values(live).reduce((x,l)=>x+l.overdue, 0);
  if(team.R.fu.ok && team.R.fu.v<cfg.al.fu) I.push(['amber', t('Rappels'), t('Faits à l\'heure')+' : '+pc(team.R.fu)+' · '+lateNow+' '+t('en retard maintenant')]);
  Object.entries(team.rReasons).filter(([r,n])=>cfg.blame.includes(r) && n>=3).sort((a,b)=>b[1]-a[1]).slice(0,2).forEach(([r,n])=>I.push(['blue', t('Piste d\'amélioration'),
    n+' '+t('retours')+' « '+t((FBY[r]||{fr:r}).fr)+' » '+t('sur')+' '+(team.deliv+team.ret)+' '+t('colis terminés')+' : '+t({address:'vérifier l\'adresse complète et un repère au téléphone', refused:'reconfirmer l\'intention d\'achat et le prix total', phoneoff:'vérifier le numéro et demander un 2e numéro', unreach:'convenir d\'un créneau de livraison avec le client'}[r]||'vérifier ce point à la confirmation')]));
  return I;
}

/* ---------- présentation ---------- */
const PF = {ev:null, since:0, key:'', at:0, busy:false, err:''};
const pfName = id => id && UBY[id]? UBY[id].name : '#'+id;
function pfDur(ms){ if(ms==null) return '—'; const m=Math.round(ms/MIN); if(m<60) return m+' '+t('min'); const h=Math.floor(m/60); if(h<24) return h+' '+t('h')+' '+String(m%60).padStart(2,'0'); return Math.floor(h/24)+' '+t('j')+' '+(h%24)+' '+t('h'); }
function pfCell(r){ if(!r.d) return `<span class="muted">—</span><div class="xs muted">0 / 0</div>`;
  return r.ok? `<b class="num">${fmtPct(r.v)}</b><div class="xs muted num">${nf(r.n)} / ${nf(r.d)}</div>` : `<span class="badge">${t('Données insuffisantes')}</span><div class="xs muted num">${nf(r.n)} / ${nf(r.d)}</div>`; }
const pfRating = v => v==null? '' : v>=80? ['green','Très bon'] : v>=65? ['blue','Bon'] : v>=50? ['amber','À accompagner'] : ['red','Besoin de soutien'];
function pfScore(s, p){ if(s.score==null) return `<span class="badge">${t('Données insuffisantes')}</span><div class="xs muted">${s.missing.map(k=>t(PF_KL[k])).join(', ')}</div>`;
  const [c,l]=pfRating(s.score), d=p && p.score!=null? Math.round(s.score-p.score) : null;
  return `<b class="num" style="font-size:16px">${Math.round(s.score)}</b><span class="xs muted">/100</span> <span class="badge ${c}">${t(l)}</span>${d!=null? `<div class="xs ${d<0?'red':'muted'}">${d>0?'+':''}${d} ${t('vs période précédente')}</div>`:''}`; }
function pfPeople(cur){ const ids=new Set(AGENTS.map(a=>a.id)); Object.values(cur.U).forEach(s=>{ if(s.uid && (s.processed || s.contacts)) ids.add(s.uid); }); return [...ids]; }

async function pfLoad(force){
  const r=periodRange(), key=S.period+'|'+S.pFrom+'|'+S.pTo;
  if(PF.busy || (!force && PF.key===key && Date.now()-PF.at<60e3)) return;
  PF.busy=true; PF.key=key; PF.at=Date.now(); // posés avant l'appel : pas de boucle de rechargements si le serveur ne répond pas
  try{ const j=await api('perf.events&from='+Math.round(r.from-(r.to-r.from)-31*DAY)+'&to='+Date.now());
    PF.ev=j.events.map(([at,uid,oid,type,src,data])=>({at, uid, oid, type, src, data:data||{}})); PF.since=j.since; PF.err=''; }
  catch(e){ PF.err=e.message; }
  PF.busy=false; render();
}
/* tout ce qu'affiche la page, calculé une fois par rendu */
function pfData(){ const cfg=pfCfg(), r=periodRange(), now=Date.now(), len=r.to-r.from;
  const cur=pfCalc(PF.ev, ORDERS, r.from, r.to, now, cfg), prev=pfCalc(PF.ev, ORDERS, r.from-len-1, r.from-1, now, cfg), ids=pfPeople(cur);
  ids.forEach(id=>{ if(!cur.U[id]) cur.U[id]=pfFinish(pfNew(id), cfg, r.from, Math.min(r.to, now)); });
  const end=Math.min(r.to, now), team=pfTeam(ids.map(id=>cur.U[id]), cfg, r.from, end), live=pfLive(ORDERS, PF.ev, cfg, now);
  return {cfg, r, now, cur, prev, ids, team, live, alerts:pfAlerts(cur, prev, live, ids, cfg), ins:pfInsights(cur, team, live, ids, cfg)};
}
const pfSince = () => PF.since? `<div class="lock-note">${ic('clock','sm')} ${t('Mesuré à partir du journal du serveur, tenu depuis le')} ${fDT(PF.since)}. ${t('Avant cette date, rien n\'est reconstitué.')}</div>` : `<div class="lock-note">${ic('clock','sm')} ${t('Le journal commence maintenant : les chiffres apparaîtront avec les prochaines actions des confirmatrices.')}</div>`;

const PF_COLS = [['name','Confirmatrice'],['assigned','Commandes assignées'],['processed','Commandes traitées'],['conf','Taux de confirmation'],['fAvg','1er appel (moyenne)'],['fMed','1er appel (médiane)'],['cAvg','Délai de confirmation (moyenne)'],['fu','Rappels faits à l\'heure'],['deliv','Livraison réussie'],['ret','Taux de retour'],['score','Score']];
function pfSortVal(s, k){ const r=s.R[k];
  return k==='name'? pfName(s.uid).toLowerCase() : k==='assigned'? s.assigned.size : k==='processed'? s.processed : k==='score'? (s.score==null? -1 : s.score)
    : k==='fAvg'? pfAvg(s.tFirst) ?? Infinity : k==='fMed'? pfMed(s.tFirst) ?? Infinity : k==='cAvg'? pfAvg(s.tConf) ?? Infinity : r && r.ok? r.v : -1; }
function pfCompare(D, u){
  const rows=D.ids.map(id=>D.cur.U[id]).sort((a,b)=>{ const x=pfSortVal(a,u.sort), y=pfSortVal(b,u.sort); return (x<y? -1 : x>y? 1 : 0)*u.dir; });
  const th=([k,l])=>`<th class="${k==='name'?'':'r'} clickable" data-a="pfSort" data-k="${k}">${t(l)}${u.sort===k? (u.dir<0?' ▼':' ▲') : ''}</th>`;
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr>${PF_COLS.map(th).join('')}</tr></thead><tbody>${rows.map(s=>`<tr class="clickable" data-a="pfOpen" data-u="${s.uid}">
    <td>${agentCell(s.uid)}</td><td class="r num">${s.assigned.size}</td><td class="r num">${s.processed}</td><td class="r">${pfCell(s.R.conf)}</td>
    <td class="r num">${pfDur(pfAvg(s.tFirst))}<div class="xs muted">n = ${s.tFirst.length}</div></td><td class="r num">${pfDur(pfMed(s.tFirst))}<div class="xs muted">n = ${s.tFirst.length}</div></td>
    <td class="r num">${pfDur(pfAvg(s.tConf))}<div class="xs muted">n = ${s.tConf.length}</div></td><td class="r">${pfCell(s.R.fu)}</td><td class="r">${pfCell(s.R.deliv)}</td><td class="r">${pfCell(s.R.ret)}</td>
    <td class="r">${pfScore(s, D.prev.U[s.uid])}</td></tr>`).join('') || emptyRow(PF_COLS.length, 'Aucune confirmatrice')}
    <tr style="background:var(--kraft-ll)"><td><b>${t('Équipe')}</b></td><td class="r num">${D.team.assigned.size}</td><td class="r num">${D.team.processed}</td><td class="r">${pfCell(D.team.R.conf)}</td><td class="r num">${pfDur(pfAvg(D.team.tFirst))}</td><td class="r num">${pfDur(pfMed(D.team.tFirst))}</td><td class="r num">${pfDur(pfAvg(D.team.tConf))}</td><td class="r">${pfCell(D.team.R.fu)}</td><td class="r">${pfCell(D.team.R.deliv)}</td><td class="r">${pfCell(D.team.R.ret)}</td><td></td></tr>
    </tbody></table></div><div class="card-b xs muted">${t('Classement par score : les volumes (commandes assignées, traitées) ne servent jamais à classer, la charge n\'étant pas la même pour toutes.')}</div>`;
}
const pfList = (L, empty) => L.length? `<div class="alerts">${L.map(([c,ti,sub])=>`<div class="alert ${c}"><span class="ai">${ic(c==='green'?'award':c==='red'?'alert':'bell','sm')}</span><div><b style="color:var(--ink)">${esc(ti)}</b><div class="small muted">${esc(sub)}</div></div></div>`).join('')}</div>` : `<div class="empty">${ic('check')}<div>${t(empty)}</div></div>`;
const pfAlertList = (D, only) => pfList(D.alerts.filter(a=>!only || a[1]===only).map(([c,id,x])=>[c, pfName(id), x]), 'Aucune alerte');

/* un indicateur : libellé, valeur avec n / d, définition courte */
const pfLine = (l, v, sub) => `<div class="ln" style="display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px dashed var(--line)"><span>${t(l)}${sub?`<div class="xs muted">${t(sub)}</div>`:''}</span><span class="r">${v}</span></div>`;
const pfN = (n, d) => `<b class="num">${nf(n)}</b>${d!=null? ` <span class="xs muted">/ ${nf(d)}</span>` : ''}`;
const pfTimes = (a) => `<span class="num">${t('moy.')} <b>${pfDur(pfAvg(a))}</b> · ${t('méd.')} <b>${pfDur(pfMed(a))}</b></span> <span class="xs muted">n = ${a.length}</span>`;
function pfSeries(s, by){ const g={}; Object.entries(s.days).forEach(([d,x])=>{ const k=by==='w'? pfWeek(d) : d; const y=g[k]||(g[k]={c:0, r:0}); y.c+=x.c; y.r+=x.r; });
  const K=Object.keys(g).sort().slice(-14); if(!K.length) return `<div class="small muted">—</div>`;
  return `<table class="tbl"><thead><tr><th>${t(by==='w'?'Semaine du':'Jour')}</th><th class="r">${t('Confirmées')}</th><th class="r">${t('Décidées')}</th><th class="r">${t('Taux')}</th></tr></thead><tbody>${K.map(k=>`<tr><td class="small">${k}</td><td class="r num">${g[k].c}</td><td class="r num">${g[k].c+g[k].r}</td><td class="r">${pfCell(pfR(g[k].c, g[k].c+g[k].r, 1))}</td></tr>`).join('')}</tbody></table>`; }
function pfWeek(day){ const d=new Date(day+'T12:00'); d.setDate(d.getDate()-((d.getDay()+6)%7)); return isoDay(d.getTime()); }
function pfDetail(D, s, mgmt){ const p=D.prev.U[s.uid], l=D.live[s.uid]||{pending:0, overdue:0, late:[]}, cfg=D.cfg, refs=a=>[...new Set(a)].map(id=>(ORDERS.find(o=>o.id===id)||{}).ref).filter(Boolean).slice(0,10).join(', ');
  const W=PF_K.reduce((x,k)=>x+Math.max(0,+cfg.w[k]),0)||1, comp=PF_K.filter(k=>+cfg.w[k]>0).map(k=>`<tr><td>${t(PF_KL[k])}</td><td class="r num">${+cfg.w[k]} %</td><td class="r">${pfCell(s.R[k])}</td><td class="r num">${s.R[k].ok? (Math.round(+cfg.w[k]*s.R[k].v/W*10)/10).toString().replace('.',',') : '—'}</td></tr>`).join('');
  return `<div class="kpis">${kpi(t('Score'), s.score==null? '—' : Math.round(s.score)+'/100', s.score==null? t('Données insuffisantes') : t(pfRating(s.score)[1]), 'accent')}${kpi(t('Taux de confirmation'), s.R.conf.ok? fmtPct(s.R.conf.v) : '—', s.R.conf.n+' / '+s.R.conf.d)}${kpi(t('Premier appel dans le délai'), s.R.speed.ok? fmtPct(s.R.speed.v) : '—', s.R.speed.n+' / '+s.R.speed.d)}${kpi(t('Livraison réussie'), s.R.deliv.ok? fmtPct(s.R.deliv.v) : '—', s.R.deliv.n+' / '+s.R.deliv.d)}${kpi(t('En attente maintenant'), l.pending, l.overdue+' '+t('rappel(s) en retard'))}</div>
  <div class="g2">
    ${card(t('Productivité'), `<div class="card-b">${pfLine('Commandes assignées', pfN(s.assigned.size))}${pfLine('Commandes traitées', pfN(s.processed), 'Confirmées ou annulées par elle')}${pfLine('Confirmées', pfN(s.conf))}${pfLine('Annulées', pfN(s.rej))}${pfLine('En attente (maintenant)', pfN(l.pending))}${pfLine('Non traitées', pfN(s.compD-s.compN), 'Assignées, aucun appel après le délai')}${pfLine('Rappels faits', pfN(s.fuDone, s.fuDue))}${pfLine('Rappels en retard (maintenant)', pfN(l.overdue))}${pfLine('Adresses corrigées', pfN(s.addr))}</div>`)}
    ${card(t('Confirmation'), `<div class="card-b">${pfLine('Taux de confirmation', pfCell(s.R.conf))}${pfLine('Taux d\'annulation', pfCell(s.R.rej))}${pfLine('Appels sans réponse', pfCell(s.R.unreach), 'Tentatives « injoignable » / tentatives')}${pfLine('Tentatives par commande', s.attempts==null? '—' : `<b class="num">${s.attempts.toFixed(1).replace('.',',')}</b> <span class="xs muted">${s.contacts} / ${s.contactO.size}</span>`)}${pfLine('Délai de confirmation', pfTimes(s.tConf), 'De l\'attribution à la confirmation')}${pfLine('Appels manuels / téléphonie', pfN(s.manual)+' / '+pfN(s.tel))}</div>`)}
    ${card(t('Rapidité'), `<div class="card-b">${pfLine('Commande → attribution', pfTimes(s.tAssign), 'Dépend de la répartition, pas d\'elle : hors score')}${pfLine('Attribution → premier appel', pfTimes(s.tFirst))}${pfLine('Premier appel → décision', pfTimes(s.tDecide))}${pfLine('Rappel prévu → rappel fait', pfTimes(s.fuDelay))}${pfLine('Traitement (ouverture → décision)', pfTimes(s.tProc))}${pfLine('Premier appel dans le délai', pfCell(s.R.speed), cfg.sla+' '+t('min'))}</div>`)}
    ${card(t('Qualité de livraison (ses confirmations)'), `<div class="card-b">${pfLine('Commandes confirmées par elle (1re confirmation)', pfN(s.cohort))}${pfLine('Livrées', pfN(s.deliv))}${pfLine('Retournées', pfN(s.ret), s.retBlame+' '+t('liées à la confirmation')+' · '+s.retExt+' '+t('causes externes'))}${pfLine('Refus à la livraison', pfN(s.refusedO))}${pfLine('Client injoignable à la livraison', pfN(s.unreachO))}${pfLine('Tentatives de livraison échouées', pfN(s.fails))}${pfLine('Encore en route', pfN(s.inProg))}${pfLine('Annulées après confirmation', pfN(s.cancAfter))}${pfLine('Livraison réussie', pfCell(s.R.deliv), 'Hors retours de cause externe')}${pfLine('Livraison réussie (brut)', pfCell(s.R.delivRaw))}${pfLine('Taux de retour', pfCell(s.R.ret))}${pfLine('Relances de livraison faites', pfN(s.interv), [...s.intervO].filter(id=>DELIVERED_ST.includes((ORDERS.find(o=>o.id===id)||{}).status)).length+' '+t('commandes livrées ensuite'))}</div>`)}
  </div>
  <div class="g2">${card(t('Score — détail'), `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Indicateur')}</th><th class="r">${t('Poids')}</th><th class="r">${t('Valeur')}</th><th class="r">${t('Points')}</th></tr></thead><tbody>${comp}<tr><td><b>${t('Score')}</b></td><td></td><td></td><td class="r">${pfScore(s, p)}</td></tr></tbody></table></div>`)}
    ${card(t('Taux de confirmation par jour'), `<div class="card-b">${pfSeries(s,'d')}</div>`)}</div>
  <div class="g2">${card(t('Taux de confirmation par semaine'), `<div class="card-b">${pfSeries(s,'w')}</div>`)}
    ${mgmt? card(t('Points à vérifier'), `<div class="card-b">${pfLine('Appels enregistrés en double (moins de 60 s)', pfN(s.dups), 'Gardés au journal, non comptés')}${pfLine('Décisions très rapides après ouverture', pfN(s.fast.length), '< '+cfg.fastSec+' s · '+refs(s.fast))}${pfLine('Confirmée puis annulée par elle (ou l\'inverse)', pfN(s.flips.length), refs(s.flips))}${pfLine('Journées prévues sans action', s.idle==null? `<span class="xs muted">${t('Horaire non configuré')}</span>` : pfN(s.idle))}<div class="xs muted" style="margin-top:8px">${t('Ce sont des points à vérifier avec elle, pas des fautes : une explication simple existe souvent.')}</div></div>`)+card(t('Alertes'), pfAlertList(D, s.uid)) : ''}</div>`;
}

const PF_EV = {assign:'Commande assignée', open:'Commande ouverte', contact:'Appel enregistré', confirm:'Confirmation', reject:'Annulation', fu:'Rappel programmé', addr:'Adresse corrigée'};
const PF_RES = {unreach:'Injoignable', callback:'Rappel programmé', toprep:'Confirmée', cancelled:'Annulée', new:'En attente', calling:'En appel'};
function pfTimeline(D, uid){ const r=D.r, ref=id=>(ORDERS.find(o=>o.id===id)||{}).ref||'#'+id;
  const L=PF.ev.filter(e=>e.at>=r.from && e.at<=r.to && (e.uid===uid || (e.type==='assign' && (e.data.to===uid || e.data.from===uid)))).slice(-300).reverse();
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Heure (serveur)')}</th><th>${t('Commande')}</th><th>${t('Action')}</th><th>${t('Détail')}</th><th>${t('Par')}</th><th>${t('Source')}</th></tr></thead><tbody>${L.map(e=>{
    const x=e.data, det = e.type==='assign'? (x.from? (x.to? t('Transférée')+' : ' : '')+pfName(x.from)+' → ' : '')+(x.to? pfName(x.to) : t('File commune'))
      : e.type==='contact'? t(PF_RES[x.res]||STATUS[x.res]&&STATUS[x.res].fr||x.res||'')+(x.ph==='liv'? ' · '+t('relance de livraison') : '')+(x.due? ' · '+t('rappel prévu à')+' '+fDT(x.due) : '')+(x.dup? ' · '+t('doublon, non compté') : '')
      : e.type==='reject'? t(x.reason||'')+(x.after? ' · '+t('après confirmation') : '') : e.type==='fu'? fDT(x.due) : e.type==='addr'? t({address:'Adresse', commune:'Commune', wilaya:'Wilaya', delivery:'Type de livraison'}[x.f]||x.f) : '';
    return `<tr class="clickable" data-a="openOrder" data-id="${e.oid}"><td class="small num">${fDT(e.at)}</td><td><b>${esc(ref(e.oid))}</b></td><td>${t(PF_EV[e.type]||e.type)}</td><td class="small">${esc(det)}</td><td class="small">${esc(e.uid? pfName(e.uid) : t('Système'))}</td><td><span class="badge ${e.src==='tel'?'green':''}">${t(e.src==='tel'?'Téléphonie':'Manuel')}</span></td></tr>`; }).join('') || emptyRow(6, 'Aucune action enregistrée sur la période')}</tbody></table></div>`; }

function pfWorkload(D){ const ids=D.ids, mean=pfAvg(ids.map(id=>(D.live[id]||{}).pending||0)) || 0;
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Confirmatrice')}</th><th class="r">${t('En attente')}</th><th class="r">${t('Rappels en retard')}</th><th class="r">${t('Non appelées dans le délai')}</th><th class="r">${t('Charge active moyenne')}</th><th class="r">${t('Traitées par heure de travail')}</th><th class="r">${t('Non traitées en fin de service')}</th><th>${t('Capacité')}</th></tr></thead><tbody>${ids.map(id=>{
    const s=D.cur.U[id], l=D.live[id]||{pending:0, overdue:0, late:[]}, a=UBY[id]||{}, sched=!!(D.cfg.sched[id] && (D.cfg.sched[id].days||[]).length);
    const cap = l.pending>=5 && l.pending>D.cfg.al.load*mean? ['red','Surchargée'] : a.online && !a.pause && l.pending<0.5*mean? ['green','Capacité disponible'] : ['','Normale'];
    return `<tr><td>${agentCell(id)}</td><td class="r num">${l.pending}</td><td class="r num">${l.overdue}</td><td class="r num">${l.late.length}</td><td class="r num">${s.avgLoad==null? '—' : s.avgLoad.toFixed(1).replace('.',',')}</td>
      <td class="r num">${sched? (s.perHour==null? '—' : s.perHour.toFixed(1).replace('.',',')+`<div class="xs muted">${s.processed} / ${Math.round(s.hours)} h</div>`) : `<span class="xs muted">${t('Horaire non configuré')}</span>`}</td>
      <td class="r num">${sched? (s.shiftEnds.length? (pfAvg(s.shiftEnds)).toFixed(1).replace('.',',')+`<div class="xs muted">${t('dernier')} : ${s.shiftEnds[s.shiftEnds.length-1]} · ${s.shiftEnds.length} ${t('services')}</div>` : '—') : `<span class="xs muted">${t('Horaire non configuré')}</span>`}</td>
      <td><span class="badge ${cap[0]}">${t(cap[1])}</span></td></tr>`; }).join('')}</tbody></table></div><div class="card-b xs muted">${t('Moyenne de l\'équipe')} : ${mean.toFixed(1).replace('.',',')} ${t('en attente')}. ${t('Surchargée : au moins 5 et plus de')} ${D.cfg.al.load} × ${t('la moyenne')} ; ${t('capacité disponible : en ligne et moins de la moitié de la moyenne. Les heures de travail ne sont jamais devinées : sans horaire configuré, pas de calcul par heure.')}</div>`; }

const PF_DEFS = [
  ['Commandes assignées','Commandes attribuées à la confirmatrice pendant la période (une réattribution compte pour la nouvelle détentrice).'],
  ['Commandes traitées','Commandes dont elle a pris la décision finale (confirmation ou annulation) pendant la période ; sa dernière décision sur une commande compte une seule fois.'],
  ['Taux de confirmation','Confirmées ÷ traitées.'],
  ['Taux d\'annulation','Annulées ÷ traitées.'],
  ['Tentative d\'appel','Un résultat d\'appel enregistré (injoignable, rappel, confirmation, annulation). Ouvrir une commande n\'est pas un appel. Deux appels de la même personne sur la même commande en moins de 60 s : le second est gardé au journal mais pas compté.'],
  ['Appels sans réponse','Tentatives au résultat « injoignable » ÷ tentatives.'],
  ['Premier appel dans le délai','Commandes appelées pour la première fois dans le délai (SLA) ÷ commandes assignées dont le délai est écoulé. Une commande transférée avant la fin du délai, ou décidée par une autre personne, n\'est pas comptée.'],
  ['Commandes appelées','Commandes assignées qui ont reçu au moins un appel ÷ commandes assignées dont le délai est écoulé (repère les commandes laissées sans appel).'],
  ['Rappels faits à l\'heure','Rappels prévus pendant la période et faits dans la tolérance ÷ rappels prévus échus. Un rappel déplacé sans appel n\'est pas fait. Responsable : la détentrice de la commande à l\'heure prévue.'],
  ['Délais','Mesurés en temps de travail : seulement pendant l\'horaire configuré, moins les pannes déclarées (système, API Anderson). Moyenne et médiane, avec le nombre de mesures (n).'],
  ['Livraison réussie','Parmi les commandes dont elle a fait la première confirmation pendant la période et qui sont terminées : livrées ÷ (livrées + retours liés à la confirmation). Les retours de cause externe (colis endommagé, client absent, report…) sont exclus ; la liste est réglable.'],
  ['Taux de retour','Retours (toutes causes) ÷ (livrées + retours), mêmes commandes.'],
  ['Relance de livraison','Appel enregistré sur une commande déjà expédiée. Compté à part : la commande reste attribuée à la confirmatrice d\'origine.'],
  ['Score','Somme pondérée des cinq indicateurs (poids réglables). Calculé seulement si chacun atteint le minimum de commandes ; sinon « Données insuffisantes ».'],
  ['Exclusions','Commandes regroupées, à la corbeille, de test, ou annulées pour un motif exclu (par défaut : Doublon).'],
  ['Source','Toutes les heures viennent du serveur ; personne ne peut modifier une action déjà enregistrée, ni une ligne déjà enregistrée de l\'historique d\'une commande.']];
const pfDefs = () => `<div class="card-b">${PF_DEFS.map(([k,v])=>pfLine(k, '', v)).join('')}</div>`;

/* réglages : poids, délais, minimums, seuils d'alerte, horaires, pannes (admin) */
function pfSettings(D){ const c=D.cfg, ro=S.role!=='admin', dis=ro?'disabled':'';
  const num=(k, v, l, u)=>`<label class="field" style="min-width:150px"><span class="small">${t(l)}${u?' ('+t(u)+')':''}</span><input class="input" type="number" min="0" step="1" value="${v}" data-ch="pfSet" data-k="${k}" ${dis}></label>`;
  const days=['Dim','Lun','Mar','Mer','Jeu','Ven','Sam'];
  return (ro? `<div class="lock-note">${ic('lock','sm')} ${t('Seul l\'administrateur modifie ces réglages.')}</div>` : '')
  + card(t('Poids du score'), `<div class="card-b row wrap">${PF_K.map(k=>num('w.'+k, c.w[k], PF_KL[k], '%')).join('')}<div class="small muted">${t('Total')} : ${PF_K.reduce((x,k)=>x+ +c.w[k],0)} % ${t('(ramené à 100 dans le calcul)')}</div></div>`)
  + card(t('Délais et minimums'), `<div class="card-b row wrap">${num('sla', c.sla, 'Délai du premier appel (SLA)', 'min')}${num('grace', c.grace, 'Tolérance des rappels', 'min')}${num('minO', c.minO, 'Minimum de commandes', '')}${num('minFu', c.minFu, 'Minimum de rappels', '')}${num('minDel', c.minDel, 'Minimum de colis terminés', '')}${num('fastSec', c.fastSec, 'Décision très rapide', 's')}</div>`)
  + card(t('Retours liés à la confirmation'), `<div class="card-b row wrap">${FAIL_REASONS.map(r=>`<label class="row small"><input type="checkbox" data-ch="pfBlame" data-v="${r.id}" ${c.blame.includes(r.id)?'checked':''} ${dis}> ${t(r.fr)}</label>`).join('')}<div class="xs muted" style="width:100%">${t('Les autres motifs comptent comme causes externes et ne pénalisent pas la confirmatrice.')}</div></div>`)
  + card(t('Seuils d\'alerte'), `<div class="card-b row wrap">${num('al.sla', c.al.sla, 'Commandes hors délai', '')}${num('al.pending', c.al.pending, 'Commandes en attente', '')}${num('al.overdue', c.al.overdue, 'Rappels en retard', '')}${num('al.drop', c.al.drop, 'Baisse de confirmation', 'points')}${num('al.reject', c.al.reject, 'Taux d\'annulation', '%')}${num('al.fu', c.al.fu, 'Rappels à l\'heure minimum', '%')}${num('al.gap', c.al.gap, 'Écart confirmation / livraison', 'points')}${num('al.dups', c.al.dups, 'Appels en double', '')}${num('al.idle', c.al.idle, 'Journées sans action', '')}</div>`)
  + card(t('Horaires de travail'), `<div class="card-b">${AGENTS.map(a=>{ const s=c.sched[a.id]||{days:[], start:'08:00', end:'17:00'}; return `<div class="row wrap" style="gap:10px;padding:6px 0;border-bottom:1px dashed var(--line)"><span style="min-width:140px">${agentCell(a.id)}</span>${days.map((d,i)=>`<label class="row xs"><input type="checkbox" data-ch="pfSched" data-u="${a.id}" data-f="d" data-d="${i}" ${(s.days||[]).includes(i)?'checked':''} ${dis}>${t(d)}</label>`).join('')}<input class="input" type="time" style="width:auto;height:32px" value="${s.start||'08:00'}" data-ch="pfSched" data-u="${a.id}" data-f="start" ${dis}> → <input class="input" type="time" style="width:auto;height:32px" value="${s.end||'17:00'}" data-ch="pfSched" data-u="${a.id}" data-f="end" ${dis}></div>`; }).join('')}<div class="xs muted" style="margin-top:6px">${t('Sans jour coché, aucun horaire : les délais comptent en continu et les calculs par heure ne sont pas faits.')}</div></div>`)
  + card(t('Pannes (système ou API Anderson)'), `<div class="card-b">${c.outages.map((o,i)=>`<div class="row between small" style="padding:4px 0">${fDT(o.from)} → ${fDT(o.to)} · ${esc(o.note||'')}${ro?'':`<button class="btn icon sm ghost" data-a="pfOutDel" data-i="${i}" aria-label="${t('Supprimer')}">${ic('trash','sm')}</button>`}</div>`).join('') || `<div class="small muted">${t('Aucune panne déclarée')}</div>`}
    ${ro?'':`<div class="row wrap" style="margin-top:8px"><input class="input" type="datetime-local" id="pfOutF" style="width:auto" aria-label="${t('Début')}"><input class="input" type="datetime-local" id="pfOutT" style="width:auto" aria-label="${t('Fin')}"><input class="input" id="pfOutN" placeholder="${t('Motif')}" style="width:auto"><button class="btn sm" data-a="pfOutAdd">${t('Ajouter')}</button></div>`}<div class="xs muted" style="margin-top:6px">${t('Pendant une panne, les délais sont suspendus : personne n\'est pénalisé.')}</div></div>`);
}

/* rapports : Excel (.xlsx, sans bibliothèque : andZip / andSheetXml) et PDF (impression) */
function pfRows(D){ const pct=r=>r.ok? Math.round(r.v*10)/10 : '', st=r=>!r.d? '' : r.ok? '' : 'Données insuffisantes', H=l=>({v:t(l), s:1});
  const team=[['Confirmatrice','Commandes assignées','Commandes traitées','Confirmées','Annulées','Taux de confirmation %','1er appel moyenne (min)','1er appel médiane (min)','Délai de confirmation moyenne (min)','Rappels à l\'heure','Rappels échus','Rappels %','Livrées','Retours liés','Retours externes','Livraison réussie %','Taux de retour %','Score','Score période précédente'].map(H),
    ...D.ids.map(id=>{ const s=D.cur.U[id], p=D.prev.U[id], m=x=>x==null? '' : Math.round(x/MIN); return [pfName(id), s.assigned.size, s.processed, s.conf, s.rej, pct(s.R.conf), m(pfAvg(s.tFirst)), m(pfMed(s.tFirst)), m(pfAvg(s.tConf)), s.fuOn, s.fuDue, pct(s.R.fu), s.deliv, s.retBlame, s.retExt, pct(s.R.deliv), pct(s.R.ret), s.score==null? t('Données insuffisantes') : Math.round(s.score), p && p.score!=null? Math.round(p.score) : '']; })];
  const det=[['Confirmatrice','Indicateur','Valeur %','Numérateur','Dénominateur','État'].map(H)];
  D.ids.concat([0]).forEach(id=>{ const s=id? D.cur.U[id] : D.team; [['conf','Taux de confirmation'],['rej','Taux d\'annulation'],['unreach','Appels sans réponse'],['speed','Premier appel dans le délai'],['compl','Commandes appelées'],['fu','Rappels faits à l\'heure'],['deliv','Livraison réussie'],['delivRaw','Livraison réussie (brut)'],['ret','Taux de retour']]
    .forEach(([k,l])=>det.push([id? pfName(id) : t('Équipe'), t(l), pct(s.R[k]), s.R[k].n, s.R[k].d, t(st(s.R[k]))])); });
  const prev=[['Confirmatrice','Taux de confirmation %','Période précédente %','Rappels %','Période précédente %','Livraison réussie %','Période précédente %','Score','Période précédente'].map(H),
    ...D.ids.map(id=>{ const s=D.cur.U[id], p=D.prev.U[id]||pfFinish(pfNew(id), D.cfg, D.r.from, D.r.from); return [pfName(id), pct(s.R.conf), pct(p.R.conf), pct(s.R.fu), pct(p.R.fu), pct(s.R.deliv), pct(p.R.deliv), s.score==null? '' : Math.round(s.score), p.score==null? '' : Math.round(p.score)]; })];
  const load=[['Confirmatrice','En attente','Rappels en retard','Non appelées dans le délai','Charge active moyenne','Traitées par heure de travail'].map(H),
    ...D.ids.map(id=>{ const s=D.cur.U[id], l=D.live[id]||{pending:0, overdue:0, late:[]}; return [pfName(id), l.pending, l.overdue, l.late.length, s.avgLoad==null? '' : Math.round(s.avgLoad*10)/10, s.perHour==null? '' : Math.round(s.perHour*10)/10]; })];
  return {team, det, prev, load, defs:[[H('Indicateur'), H('Définition')], ...PF_DEFS.map(([k,v])=>[t(k), t(v)])]}; }
function pfXlsx(sheets){
  const ns='xmlns="http://schemas.openxmlformats.org/', X='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', R='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const f={'[Content_Types].xml':`${X}<Types ${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels':`${X}<Relationships ${ns}package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml':`${X}<workbook ${ns}spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${sheets.map((s,i)=>`<sheet name="${andX(s.name.replace(/[[\]:*?/\\]/g,' ').slice(0,31))}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':`${X}<Relationships ${ns}package/2006/relationships">${sheets.map((s,i)=>`<Relationship Id="rId${i+1}" Type="${R}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml':`${X}<styleSheet ${ns}spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`};
  sheets.forEach((s,i)=>f[`xl/worksheets/sheet${i+1}.xml`]=andSheetXml(s.rows, {cols:s.rows[0].map((_,j)=>j? 16 : 26), freeze:1}));
  return andZip(f);
}
const pfPeriodTxt = D => fDate(D.r.from)+' → '+fDate(Math.min(D.r.to, D.now));
function pfReportHtml(D){ const R=pfRows(D), tbl=rows=>`<table class="tbl" style="font-size:11px"><thead><tr>${rows[0].map(c=>`<th>${esc(c.v)}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  return `<h2>${t('Centre de pilotage — Performance des confirmatrices')}</h2><div class="small">${t('Période')} : ${pfPeriodTxt(D)} · ${t('édité le')} ${fDT(Date.now())}${PF.since? ' · '+t('journal tenu depuis le')+' '+fDT(PF.since) : ''}</div>
    <h3>${t('Équipe')}</h3>${tbl(R.team)}<h3>${t('Comparaison avec la période précédente')}</h3>${tbl(R.prev)}<h3>${t('Charge de travail')}</h3>${tbl(R.load)}<h3>${t('Analyses')}</h3>${pfList(D.ins, 'Rien à signaler')}<h3>${t('Alertes')}</h3>${pfAlertList(D)}<h3>${t('Détail des indicateurs')}</h3>${tbl(R.det)}<h3>${t('Définitions')}</h3>${tbl(R.defs)}`; }

function viewPerf(){
  const u=S.ui.pf||(S.ui.pf={tab:'equipe', uid:0, sort:'score', dir:-1});
  if(!['admin','manager'].includes(S.role)) return erpShell('performance', t('Performance des confirmatrices'), '', card('', `<div class="empty">${ic('lock')}<div>${t('Réservé au propriétaire et aux managers.')}</div></div>`));
  pfLoad();
  const head = `<div class="card card-b row wrap">${periodFilter()}<span class="grow"></span><div class="seg" role="group" aria-label="${t('Rapport')}">${[['0','Rapport du jour'],['7','Rapport de la semaine'],['m','Rapport du mois']].map(([k,l])=>`<button data-a="pfReport" data-v="${k}">${t(l)}</button>`).join('')}</div><button class="btn sm" data-a="pfXls">${ic('download','sm')} Excel</button><button class="btn sm" data-a="pfPdf">${ic('print','sm')} PDF</button><button class="btn icon sm ghost" data-a="pfReload" aria-label="${t('Actualiser')}">${ic('refresh','sm')}</button></div>`;
  if(!PF.ev) return erpShell('performance', t('Centre de pilotage — Performance des confirmatrices'), '', head+card('', `<div class="empty">${ic(PF.err?'alert':'clock')}<div>${PF.err? esc(PF.err) : t('Chargement du journal…')}</div></div>`));
  const D=pfData(), tabs=[['equipe','Comparaison'],['fiche','Fiche individuelle'],['charge','Charge de travail'],['alertes','Alertes et analyses'],['journal','Journal d\'activité'],['reglages','Réglages'],['definitions','Définitions']];
  if(!u.uid || !D.ids.includes(u.uid)) u.uid=D.ids[0]||0;
  const pick = `<select class="select" style="width:auto" data-ch="pfUid" aria-label="${t('Confirmatrice')}">${D.ids.map(id=>`<option value="${id}" ${u.uid===id?'selected':''}>${esc(pfName(id))}</option>`).join('')}</select>`;
  const body = u.tab==='fiche'? (u.uid? card('', `<div class="card-b row">${pick}</div>`)+pfDetail(D, D.cur.U[u.uid], true) : card('', `<div class="empty">${t('Aucune confirmatrice')}</div>`))
    : u.tab==='charge'? card(t('Charge de travail'), pfWorkload(D))
    : u.tab==='alertes'? `<div class="g2">${card(t('Alertes'), pfAlertList(D), `<span class="badge ${D.alerts.length?'red':'green'}">${D.alerts.length}</span>`)}${card(t('Analyses'), pfList(D.ins, 'Rien à signaler'))}</div>`
    : u.tab==='journal'? card(t('Journal d\'activité'), (u.uid? `<div class="card-b row">${pick}<span class="small muted">${t('300 dernières actions de la période, heure du serveur')}</span></div>`+pfTimeline(D, u.uid) : ''))
    : u.tab==='reglages'? pfSettings(D)
    : u.tab==='definitions'? card(t('Définitions des indicateurs'), pfDefs())
    : `<div class="kpis">${kpi(t('Taux de confirmation'), D.team.R.conf.ok? fmtPct(D.team.R.conf.v) : '—', D.team.R.conf.n+' / '+D.team.R.conf.d)}${kpi(t('1er appel (médiane)'), pfDur(pfMed(D.team.tFirst)), 'n = '+D.team.tFirst.length)}${kpi(t('Rappels faits à l\'heure'), D.team.R.fu.ok? fmtPct(D.team.R.fu.v) : '—', D.team.R.fu.n+' / '+D.team.R.fu.d)}${kpi(t('Livraison réussie'), D.team.R.deliv.ok? fmtPct(D.team.R.deliv.v) : '—', D.team.R.deliv.n+' / '+D.team.R.deliv.d)}${kpi(t('Alertes'), D.alerts.length, '', D.alerts.length? 'accent' : '')}</div>`
      + card(t('Comparaison des confirmatrices'), pfCompare(D, u)) + `<div class="g2">${card(t('Analyses'), pfList(D.ins, 'Rien à signaler'))}${card(t('Alertes'), pfAlertList(D))}</div>`;
  return erpShell('performance', t('Centre de pilotage — Performance des confirmatrices'), pfPeriodTxt(D),
    head + `<div class="card card-b"><div class="seg" role="tablist">${tabs.map(([k,l])=>`<button class="${u.tab===k?'on':''}" data-a="pfTab" data-v="${k}">${t(l)}</button>`).join('')}</div></div>` + pfSince() + body);
}
/* la confirmatrice : ses propres chiffres seulement (le serveur ne lui envoie que ses actions) */
function viewMyScore(){
  pfLoad();
  if(!PF.ev) return erpShell('monscore', t('Mes indicateurs'), '', `<div class="card card-b">${periodFilter()}</div>`+card('', `<div class="empty">${ic(PF.err?'alert':'clock')}<div>${PF.err? esc(PF.err) : t('Chargement du journal…')}</div></div>`));
  const D=pfData(), s=D.cur.U[me().id] || pfFinish(pfNew(me().id), D.cfg, D.r.from, Math.min(D.r.to, D.now));
  return erpShell('monscore', t('Mes indicateurs'), pfPeriodTxt(D), `<div class="card card-b">${periodFilter()}</div>`+pfSince()+pfDetail(D, s, false)+card(t('Définitions des indicateurs'), pfDefs()));
}

A.pfTab = el=>{ S.ui.pf.tab=el.dataset.v; render(); };
A.pfSort = el=>{ const u=S.ui.pf, k=el.dataset.k; u.dir = u.sort===k? -u.dir : (k==='name' || /Avg|Med/.test(k)? 1 : -1); u.sort=k; render(); };
A.pfOpen = el=>{ Object.assign(S.ui.pf, {tab:'fiche', uid:+el.dataset.u}); render(); };
CH.pfUid = el=>{ S.ui.pf.uid=+el.value; render(); };
A.pfReload = ()=>{ pfLoad(true); };
A.pfReport = el=>{ S.period=el.dataset.v; pfLoad(true).then(()=>A.pfPdf()); };
A.pfXls = ()=>{ if(!PF.ev) return; const D=pfData(), R=pfRows(D), name='performance-confirmatrices-'+isoDay(D.r.from)+'_'+isoDay(Math.min(D.r.to, D.now))+'.xlsx';
  const u=URL.createObjectURL(new Blob([pfXlsx([{name:t('Équipe'), rows:R.team}, {name:t('Détail'), rows:R.det}, {name:t('Période précédente'), rows:R.prev}, {name:t('Charge'), rows:R.load}, {name:t('Définitions'), rows:R.defs}])], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})), a=document.createElement('a');
  a.href=u; a.download=name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(u), 2000); toast(t('Fichier exporté')+' : '+name, 'ok'); };
A.pfPdf = ()=>{ if(!PF.ev) return; const D=pfData();
  openModal(modalTpl(t('Rapport de performance'), `<div class="doc-wrap"><div id="docArea" class="doc-area">${pfReportHtml(D)}</div></div>`,
    `<span class="small muted grow">${t('Dans la fenêtre d\'impression, choisissez « Enregistrer au format PDF ».')}</span><button class="btn" data-a="closeModal">${t('Fermer')}</button><button class="btn primary" data-a="andStmtPrint" data-v="${esc('performance-confirmatrices-'+isoDay(D.r.from))}">${ic('download','sm')} ${t('Télécharger PDF')}</button>`));
  document.querySelector('.modal').classList.add('doc-modal'); };
/* réglages : SETTINGS.perf, écrit par l'admin seul (refusé par le serveur pour les autres rôles) */
const pfSave = fn => { if(S.role!=='admin') return; SETTINGS.perf=SETTINGS.perf||{}; fn(SETTINGS.perf); queueSync(); render(); };
CH.pfSet = el=>{ const v=+el.value; if(!(v>=0) || v>100000){ toast(t('Valeur invalide'),'bad'); render(); return; }
  pfSave(P=>{ const [a,b]=el.dataset.k.split('.'); if(b){ P[a]={...PF_DEF[a], ...P[a], [b]:v}; } else P[a]=v; }); };
CH.pfBlame = el=>pfSave(P=>{ const B=new Set(pfCfg().blame); el.checked? B.add(el.dataset.v) : B.delete(el.dataset.v); P.blame=[...B]; });
CH.pfSched = el=>pfSave(P=>{ const id=el.dataset.u, s={days:[], start:'08:00', end:'17:00', ...(P.sched||{})[id]};
  if(el.dataset.f==='d'){ const d=+el.dataset.d; s.days=el.checked? [...new Set([...s.days, d])] : s.days.filter(x=>x!==d); } else s[el.dataset.f]=el.value;
  P.sched={...P.sched, [id]:s}; });
A.pfOutAdd = ()=>{ const f=new Date(val('pfOutF')).getTime(), to=new Date(val('pfOutT')).getTime(); if(!(f>0) || !(to>f)){ toast(t('Dates invalides'),'bad'); return; }
  pfSave(P=>{ P.outages=[...(P.outages||[]), {from:f, to, note:val('pfOutN').slice(0,120), by:me().name}]; }); };
A.pfOutDel = el=>{ if(!confirm(t('Supprimer cette panne ?'))) return; pfSave(P=>{ P.outages=(P.outages||[]).filter((_,i)=>i!==+el.dataset.i); }); };

ERP_VIEWS.admin.performance = ()=>viewPerf();
if(ERP_VIEWS.manager) ERP_VIEWS.manager.performance = ()=>viewPerf();
if(ERP_VIEWS.agent) ERP_VIEWS.agent.monscore = ()=>viewMyScore();
[MENUS.admin, MENU_BASE, MENUS.manager].forEach(M=>{ if(!M || M.some(g=>g[1].some(i=>i[0]==='performance'))) return; const g=M.find(g=>g[1].some(i=>['confirmer','classement'].includes(i[0]))) || M[0]; g[1].push(['performance','award','Performance des confirmatrices']); });
if(MENUS.agent && !MENUS.agent[0][1].some(i=>i[0]==='monscore')) MENUS.agent[0][1].push(['monscore','award','Mes indicateurs']);

/* arabe (langue par défaut de l'ERP) : n'écrase pas une traduction déjà présente */
Object.entries({'Taux de confirmation':'نسبة التأكيد', 'Premier appel dans le délai':'أول اتصال في المهلة', 'Rappels faits à l\'heure':'إعادات الاتصال في وقتها', 'Livraison réussie':'التوصيل الناجح', 'Commandes appelées':'الطلبات التي تم الاتصال بها',
  'commande(s) non appelée(s) dans le délai':'طلب(ات) لم يتم الاتصال بها في المهلة', 'commandes en attente':'طلبات في الانتظار', 'rappel(s) en retard':'إعادة اتصال متأخرة', 'Baisse du taux de confirmation':'انخفاض نسبة التأكيد', 'Taux d\'annulation élevé':'نسبة إلغاء مرتفعة',
  'Écart confirmation / livraison':'فارق التأكيد / التوصيل', 'appels enregistrés en double (moins de 60 s) : à vérifier':'مكالمات مسجلة مرتين (أقل من 60 ثانية): للتحقق', 'journée(s) de travail prévue(s) sans aucune action enregistrée : à vérifier':'يوم/أيام عمل مبرمجة بدون أي إجراء مسجل: للتحقق',
  'Meilleur taux de confirmation':'أفضل نسبة تأكيد', 'Premiers appels les plus rapides':'أسرع اتصال أول', 'Meilleur suivi des rappels':'أفضل متابعة لإعادات الاتصال', 'Meilleur taux de livraison':'أفضل نسبة توصيل', 'équipe':'الفريق', 'Accompagnement conseillé':'يُنصح بالمرافقة',
  'Charge déséquilibrée':'توزيع عمل غير متوازن', 'en attente':'في الانتظار', 'De la commande à l\'attribution':'من الطلب إلى الإسناد', 'De l\'attribution au premier appel':'من الإسناد إلى أول اتصال', 'Du premier appel à la décision':'من أول اتصال إلى القرار', 'Étape la plus lente':'أبطأ مرحلة', 'médiane':'الوسيط',
  'Rappels':'إعادات الاتصال', 'Faits à l\'heure':'في وقتها', 'en retard maintenant':'متأخرة الآن', 'Piste d\'amélioration':'فرصة للتحسين', 'retours':'مرتجعات', 'sur':'من', 'colis terminés':'طرود منتهية', 'score':'النتيجة',
  'vérifier l\'adresse complète et un repère au téléphone':'التحقق من العنوان الكامل ومَعلم قريب عبر الهاتف', 'reconfirmer l\'intention d\'achat et le prix total':'إعادة التأكد من نية الشراء والسعر الإجمالي', 'vérifier le numéro et demander un 2e numéro':'التحقق من الرقم وطلب رقم ثانٍ',
  'convenir d\'un créneau de livraison avec le client':'الاتفاق مع الزبون على وقت التوصيل', 'vérifier ce point à la confirmation':'التحقق من هذه النقطة عند التأكيد', 'j':'ي', 'h':'سا', 'Données insuffisantes':'بيانات غير كافية', 'Très bon':'ممتاز', 'Bon':'جيد', 'À accompagner':'تحتاج مرافقة', 'Besoin de soutien':'تحتاج دعماً',
  'vs période précédente':'مقارنة بالفترة السابقة', 'Mesuré à partir du journal du serveur, tenu depuis le':'محسوب من سجل الخادم، المفعّل منذ', 'Avant cette date, rien n\'est reconstitué.':'لا يُعاد بناء أي شيء قبل هذا التاريخ.',
  'Le journal commence maintenant : les chiffres apparaîtront avec les prochaines actions des confirmatrices.':'السجل يبدأ الآن: ستظهر الأرقام مع الإجراءات القادمة للمؤكِّدات.', 'Confirmatrice':'المؤكِّدة', 'Commandes assignées':'الطلبات المسندة', 'Commandes traitées':'الطلبات المعالجة',
  '1er appel (moyenne)':'أول اتصال (المتوسط)', '1er appel (médiane)':'أول اتصال (الوسيط)', 'Délai de confirmation (moyenne)':'مدة التأكيد (المتوسط)', 'Taux de retour':'نسبة الإرجاع', 'Score':'النتيجة', 'Aucune confirmatrice':'لا توجد مؤكِّدة', 'Équipe':'الفريق',
  'Classement par score : les volumes (commandes assignées, traitées) ne servent jamais à classer, la charge n\'étant pas la même pour toutes.':'الترتيب حسب النتيجة: لا تُستعمل الكميات (الطلبات المسندة أو المعالجة) للترتيب لأن حجم العمل ليس نفسه للجميع.',
  'Aucune alerte':'لا توجد تنبيهات', 'moy.':'متوسط', 'méd.':'وسيط', 'Semaine du':'أسبوع', 'Jour':'اليوم', 'Confirmées':'المؤكدة', 'Décidées':'المحسومة', 'Taux':'النسبة', 'En attente maintenant':'في الانتظار الآن', 'Productivité':'الإنتاجية',
  'Confirmées ou annulées par elle':'أكدتها أو ألغتها بنفسها', 'Annulées':'الملغاة', 'En attente (maintenant)':'في الانتظار (الآن)', 'Non traitées':'غير معالجة', 'Assignées, aucun appel après le délai':'مسندة، بدون اتصال بعد المهلة', 'Rappels faits':'إعادات الاتصال المنجزة',
  'Rappels en retard (maintenant)':'إعادات اتصال متأخرة (الآن)', 'Adresses corrigées':'عناوين مصححة', 'Confirmation':'التأكيد', 'Taux d\'annulation':'نسبة الإلغاء', 'Appels sans réponse':'مكالمات بدون رد', 'Tentatives « injoignable » / tentatives':'محاولات «لا يرد» / المحاولات',
  'Tentatives par commande':'المحاولات لكل طلب', 'Délai de confirmation':'مدة التأكيد', 'De l\'attribution à la confirmation':'من الإسناد إلى التأكيد', 'Appels manuels / téléphonie':'مكالمات يدوية / عبر نظام الهاتف', 'Rapidité':'السرعة', 'Commande → attribution':'الطلب ← الإسناد',
  'Dépend de la répartition, pas d\'elle : hors score':'يتعلق بالتوزيع وليس بها: خارج النتيجة', 'Attribution → premier appel':'الإسناد ← أول اتصال', 'Premier appel → décision':'أول اتصال ← القرار', 'Rappel prévu → rappel fait':'إعادة الاتصال المبرمجة ← المنجزة', 'Traitement (ouverture → décision)':'المعالجة (الفتح ← القرار)',
  'Qualité de livraison (ses confirmations)':'جودة التوصيل (تأكيداتها)', 'Commandes confirmées par elle (1re confirmation)':'طلبات أكدتها (التأكيد الأول)', 'Livrées':'المسلّمة', 'Retournées':'المرتجعة', 'liées à la confirmation':'مرتبطة بالتأكيد', 'causes externes':'أسباب خارجية',
  'Refus à la livraison':'رفض عند التوصيل', 'Client injoignable à la livraison':'الزبون لا يرد عند التوصيل', 'Tentatives de livraison échouées':'محاولات توصيل فاشلة', 'Encore en route':'ما زالت في الطريق', 'Annulées après confirmation':'ملغاة بعد التأكيد', 'Hors retours de cause externe':'دون المرتجعات لأسباب خارجية',
  'Livraison réussie (brut)':'التوصيل الناجح (خام)', 'Relances de livraison faites':'متابعات التوصيل المنجزة', 'commandes livrées ensuite':'طلبات سُلّمت بعدها', 'Score — détail':'النتيجة — التفاصيل', 'Indicateur':'المؤشر', 'Poids':'الوزن', 'Valeur':'القيمة', 'Points':'النقاط',
  'Taux de confirmation par jour':'نسبة التأكيد حسب اليوم', 'Taux de confirmation par semaine':'نسبة التأكيد حسب الأسبوع', 'Points à vérifier':'نقاط للتحقق', 'Appels enregistrés en double (moins de 60 s)':'مكالمات مسجلة مرتين (أقل من 60 ثانية)', 'Gardés au journal, non comptés':'محفوظة في السجل، غير محسوبة',
  'Décisions très rapides après ouverture':'قرارات سريعة جداً بعد الفتح', 'Confirmée puis annulée par elle (ou l\'inverse)':'أكدتها ثم ألغتها (أو العكس)', 'Journées prévues sans action':'أيام مبرمجة بدون إجراء', 'Horaire non configuré':'التوقيت غير مضبوط',
  'Ce sont des points à vérifier avec elle, pas des fautes : une explication simple existe souvent.':'هذه نقاط للتحقق معها وليست أخطاء: غالباً ما يوجد تفسير بسيط.', 'Alertes':'التنبيهات', 'Commande assignée':'طلب مسند', 'Commande ouverte':'طلب مفتوح', 'Appel enregistré':'مكالمة مسجلة',
  'Annulation':'إلغاء', 'Rappel programmé':'إعادة اتصال مبرمجة', 'Adresse corrigée':'عنوان مصحح', 'Heure (serveur)':'الوقت (الخادم)', 'Action':'الإجراء', 'Détail':'التفاصيل', 'Par':'بواسطة', 'Source':'المصدر', 'Transférée':'محوّلة', 'File commune':'الطابور المشترك',
  'relance de livraison':'متابعة توصيل', 'rappel prévu à':'إعادة اتصال مبرمجة في', 'doublon, non compté':'مكرر، غير محسوب', 'après confirmation':'بعد التأكيد', 'Type de livraison':'نوع التوصيل', 'Téléphonie':'نظام الهاتف', 'Manuel':'يدوي', 'Aucune action enregistrée sur la période':'لا يوجد إجراء مسجل في هذه الفترة',
  'Rappels en retard':'إعادات اتصال متأخرة', 'Non appelées dans le délai':'لم يُتصل بها في المهلة', 'Charge active moyenne':'متوسط حجم العمل النشط', 'Traitées par heure de travail':'المعالجة لكل ساعة عمل', 'Non traitées en fin de service':'غير معالجة عند نهاية الدوام', 'Capacité':'القدرة',
  'Surchargée':'مثقلة', 'Capacité disponible':'قدرة متاحة', 'Normale':'عادية', 'dernier':'الأخير', 'services':'دوامات', 'Moyenne de l\'équipe':'متوسط الفريق', 'Surchargée : au moins 5 et plus de':'مثقلة: 5 على الأقل وأكثر من', 'la moyenne':'المتوسط',
  'capacité disponible : en ligne et moins de la moitié de la moyenne. Les heures de travail ne sont jamais devinées : sans horaire configuré, pas de calcul par heure.':'قدرة متاحة: متصلة وأقل من نصف المتوسط. ساعات العمل لا تُخمَّن أبداً: بدون توقيت مضبوط لا يوجد حساب بالساعة.',
  'Commandes attribuées à la confirmatrice pendant la période (une réattribution compte pour la nouvelle détentrice).':'الطلبات المسندة إلى المؤكِّدة خلال الفترة (إعادة الإسناد تُحسب للمؤكِّدة الجديدة).',
  'Commandes dont elle a pris la décision finale (confirmation ou annulation) pendant la période ; sa dernière décision sur une commande compte une seule fois.':'الطلبات التي اتخذت فيها القرار النهائي (تأكيد أو إلغاء) خلال الفترة؛ آخر قرار لها على الطلب يُحسب مرة واحدة.',
  'Confirmées ÷ traitées.':'المؤكدة ÷ المعالجة.', 'Annulées ÷ traitées.':'الملغاة ÷ المعالجة.', 'Tentative d\'appel':'محاولة الاتصال',
  'Un résultat d\'appel enregistré (injoignable, rappel, confirmation, annulation). Ouvrir une commande n\'est pas un appel. Deux appels de la même personne sur la même commande en moins de 60 s : le second est gardé au journal mais pas compté.':'نتيجة مكالمة مسجلة (لا يرد، إعادة اتصال، تأكيد، إلغاء). فتح الطلب ليس مكالمة. مكالمتان من نفس الشخص على نفس الطلب في أقل من 60 ثانية: الثانية تبقى في السجل لكن لا تُحسب.',
  'Tentatives au résultat « injoignable » ÷ tentatives.':'المحاولات بنتيجة «لا يرد» ÷ المحاولات.',
  'Commandes appelées pour la première fois dans le délai (SLA) ÷ commandes assignées dont le délai est écoulé. Une commande transférée avant la fin du délai, ou décidée par une autre personne, n\'est pas comptée.':'الطلبات التي تم الاتصال بها أول مرة في المهلة ÷ الطلبات المسندة التي انتهت مهلتها. الطلب المحوَّل قبل نهاية المهلة أو الذي قرر فيه شخص آخر لا يُحسب.',
  'Commandes assignées qui ont reçu au moins un appel ÷ commandes assignées dont le délai est écoulé (repère les commandes laissées sans appel).':'الطلبات المسندة التي تلقت اتصالاً واحداً على الأقل ÷ الطلبات المسندة التي انتهت مهلتها (يكشف الطلبات المتروكة بدون اتصال).',
  'Rappels prévus pendant la période et faits dans la tolérance ÷ rappels prévus échus. Un rappel déplacé sans appel n\'est pas fait. Responsable : la détentrice de la commande à l\'heure prévue.':'إعادات الاتصال المبرمجة في الفترة والمنجزة ضمن هامش التأخير ÷ إعادات الاتصال المستحقة. إعادة الاتصال المؤجلة بدون مكالمة لا تُعتبر منجزة. المسؤولة: صاحبة الطلب في الوقت المبرمج.',
  'Délais':'المدد', 'Mesurés en temps de travail : seulement pendant l\'horaire configuré, moins les pannes déclarées (système, API Anderson). Moyenne et médiane, avec le nombre de mesures (n).':'تُقاس بوقت العمل: فقط خلال التوقيت المضبوط، مع خصم الأعطال المصرّح بها (النظام، API Anderson). المتوسط والوسيط مع عدد القياسات (n).',
  'Parmi les commandes dont elle a fait la première confirmation pendant la période et qui sont terminées : livrées ÷ (livrées + retours liés à la confirmation). Les retours de cause externe (colis endommagé, client absent, report…) sont exclus ; la liste est réglable.':'من الطلبات التي قامت بتأكيدها الأول خلال الفترة والمنتهية: المسلّمة ÷ (المسلّمة + المرتجعات المرتبطة بالتأكيد). المرتجعات لأسباب خارجية (طرد تالف، زبون غائب، تأجيل…) مستثناة؛ القائمة قابلة للضبط.',
  'Retours (toutes causes) ÷ (livrées + retours), mêmes commandes.':'المرتجعات (كل الأسباب) ÷ (المسلّمة + المرتجعات)، لنفس الطلبات.', 'Relance de livraison':'متابعة التوصيل',
  'Appel enregistré sur une commande déjà expédiée. Compté à part : la commande reste attribuée à la confirmatrice d\'origine.':'مكالمة مسجلة على طلب تم شحنه. تُحسب على حدة: يبقى الطلب منسوباً إلى المؤكِّدة الأصلية.',
  'Somme pondérée des cinq indicateurs (poids réglables). Calculé seulement si chacun atteint le minimum de commandes ; sinon « Données insuffisantes ».':'مجموع مرجّح للمؤشرات الخمسة (أوزان قابلة للضبط). يُحسب فقط إذا بلغ كل مؤشر الحد الأدنى من الطلبات؛ وإلا «بيانات غير كافية».',
  'Exclusions':'الاستثناءات', 'Commandes regroupées, à la corbeille, de test, ou annulées pour un motif exclu (par défaut : Doublon).':'الطلبات المدمجة، في سلة المهملات، التجريبية، أو الملغاة بسبب مستثنى (افتراضياً: مكرر).',
  'Toutes les heures viennent du serveur ; personne ne peut modifier une action déjà enregistrée, ni une ligne déjà enregistrée de l\'historique d\'une commande.':'كل الأوقات تأتي من الخادم؛ لا أحد يستطيع تعديل إجراء مسجل ولا سطر مسجل في سجل الطلب.',
  'Seul l\'administrateur modifie ces réglages.':'المدير وحده يعدّل هذه الإعدادات.', 'Poids du score':'أوزان النتيجة', '(ramené à 100 dans le calcul)':'(يُعاد إلى 100 في الحساب)', 'Délais et minimums':'المهل والحدود الدنيا', 'Délai du premier appel (SLA)':'مهلة أول اتصال (SLA)',
  'Tolérance des rappels':'هامش تأخير إعادة الاتصال', 'Minimum de commandes':'الحد الأدنى للطلبات', 'Minimum de rappels':'الحد الأدنى لإعادات الاتصال', 'Minimum de colis terminés':'الحد الأدنى للطرود المنتهية', 'Décision très rapide':'قرار سريع جداً', 'Retours liés à la confirmation':'مرتجعات مرتبطة بالتأكيد',
  'Les autres motifs comptent comme causes externes et ne pénalisent pas la confirmatrice.':'الأسباب الأخرى تُحسب أسباباً خارجية ولا تُحتسب على المؤكِّدة.', 'Seuils d\'alerte':'عتبات التنبيه', 'Commandes hors délai':'طلبات خارج المهلة', 'Commandes en attente':'طلبات في الانتظار', 'Baisse de confirmation':'انخفاض التأكيد',
  'Rappels à l\'heure minimum':'الحد الأدنى لإعادات الاتصال في وقتها', 'Appels en double':'مكالمات مكررة', 'Journées sans action':'أيام بدون إجراء', 'Horaires de travail':'أوقات العمل', 'points':'نقاط', 'min':'دقيقة', 's':'ث',
  'Sans jour coché, aucun horaire : les délais comptent en continu et les calculs par heure ne sont pas faits.':'بدون يوم محدد لا يوجد توقيت: المهل تُحسب بشكل متواصل ولا يتم الحساب بالساعة.', 'Pannes (système ou API Anderson)':'الأعطال (النظام أو API Anderson)', 'Aucune panne déclarée':'لا يوجد عطل مصرّح به',
  'Début':'البداية', 'Fin':'النهاية', 'Pendant une panne, les délais sont suspendus : personne n\'est pénalisé.':'أثناء العطل تتوقف المهل: لا أحد يُعاقَب.', 'Dim':'أحد', 'Lun':'إثنين', 'Mar':'ثلاثاء', 'Mer':'أربعاء', 'Jeu':'خميس', 'Ven':'جمعة', 'Sam':'سبت',
  'Taux de confirmation %':'نسبة التأكيد %', '1er appel moyenne (min)':'أول اتصال المتوسط (د)', '1er appel médiane (min)':'أول اتصال الوسيط (د)', 'Délai de confirmation moyenne (min)':'مدة التأكيد المتوسط (د)', 'Rappels à l\'heure':'إعادات اتصال في وقتها', 'Rappels échus':'إعادات اتصال مستحقة',
  'Rappels %':'إعادات الاتصال %', 'Retours liés':'مرتجعات مرتبطة', 'Retours externes':'مرتجعات خارجية', 'Livraison réussie %':'التوصيل الناجح %', 'Taux de retour %':'نسبة الإرجاع %', 'Score période précédente':'نتيجة الفترة السابقة', 'Valeur %':'القيمة %', 'Numérateur':'البسط', 'Dénominateur':'المقام', 'État':'الحالة',
  'Période précédente %':'الفترة السابقة %', 'Période précédente':'الفترة السابقة', 'Définition':'التعريف', 'Centre de pilotage — Performance des confirmatrices':'مركز التحكم — أداء المؤكِّدات', 'édité le':'صدر في', 'journal tenu depuis le':'السجل مفعّل منذ',
  'Comparaison avec la période précédente':'المقارنة مع الفترة السابقة', 'Charge de travail':'حجم العمل', 'Analyses':'التحليلات', 'Rien à signaler':'لا شيء يُذكر', 'Détail des indicateurs':'تفاصيل المؤشرات', 'Définitions':'التعريفات', 'Performance des confirmatrices':'أداء المؤكِّدات',
  'Réservé au propriétaire et aux managers.':'مخصص للمالك والمسيّرين.', 'Rapport':'تقرير', 'Rapport du jour':'تقرير اليوم', 'Rapport de la semaine':'تقرير الأسبوع', 'Rapport du mois':'تقرير الشهر', 'Chargement du journal…':'جارٍ تحميل السجل…', 'Comparaison':'المقارنة',
  'Fiche individuelle':'الملف الفردي', 'Alertes et analyses':'التنبيهات والتحليلات', 'Journal d\'activité':'سجل النشاط', 'Réglages':'الإعدادات', '300 dernières actions de la période, heure du serveur':'آخر 300 إجراء في الفترة، بتوقيت الخادم', 'Définitions des indicateurs':'تعريفات المؤشرات',
  'Comparaison des confirmatrices':'مقارنة المؤكِّدات', 'Mes indicateurs':'مؤشراتي', 'Charge':'حجم العمل', 'Rapport de performance':'تقرير الأداء', 'Valeur invalide':'قيمة غير صالحة', 'Dates invalides':'تواريخ غير صالحة', 'Supprimer cette panne ?':'حذف هذا العطل؟',
  'Injoignable':'لا يرد', 'Confirmée':'مؤكدة', 'Annulée':'ملغاة', 'En attente':'في الانتظار', 'En appel':'قيد الاتصال', 'Commande':'الطلب', 'Adresse':'العنوان', 'Commune':'البلدية', 'Wilaya':'الولاية', 'Système':'النظام', 'Total':'المجموع', 'Motif':'السبب', 'Ajouter':'إضافة', 'Supprimer':'حذف',
  'Période':'الفترة', 'Actualiser':'تحديث', 'Fermer':'إغلاق', 'Fichier exporté':'تم تصدير الملف', 'Télécharger PDF':'تحميل PDF', 'Dans la fenêtre d\'impression, choisissez « Enregistrer au format PDF ».':'في نافذة الطباعة اختر «حفظ بصيغة PDF».'
}).forEach(([k,v])=>{ if(!(k in AR)) AR[k]=v; });
