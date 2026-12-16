// node tests/bundle.js — suivi financier par commande (assets/bundle.js) : scénarios A à G demandés, montants par colis, rattachement
// manuel, décisions tracées, anciennes décharges, et preuve que rien ne change côté commandes, décharges et fournisseur.
const fs=require('fs'), vm=require('vm'), assert=require('assert');
const read=f=>fs.readFileSync(__dirname+'/../assets/'+f,'utf8').replace(/\r\n/g,'\n');
const grab=(src,n)=>{ const i=src.indexOf('function '+n+'('); return src.slice(i, src.indexOf('\n}\n', i)+2); };
const line=(src,start)=>{ const i=src.indexOf(start); assert.ok(i>=0, start); return src.slice(i, src.indexOf('\n', i)); };
const plus=read('erp-plus.js'), app=read('app.js'), J=x=>JSON.parse(JSON.stringify(x)), eq=(a,b,m)=>assert.deepStrictEqual(J(a), b, m);
const T=(day)=>Date.parse(day+'T12:00:00');

function world(){
  const F={}, toasts=[], csv=[], calls=[];
  const ctx={F, toasts, csv, calls, console, URL, TextDecoder, TextEncoder, Response, Blob, queueMicrotask, Date, Math, JSON, Object, Array, Set, Map, String, Number, isFinite, Promise,
    S:{ui:{}, role:'admin'}, ORDERS:[], PBY:{}, CBY:{1:{id:1, name:'Ali <b>', phone:'0555'}}, SUPPLIERS:[{id:1, name:'Fournisseur A'}], SUP_PAYMENTS:[], ANDERSON:[], BUNDLES:[], DHD_PAYMENTS:[], CBX:{reserve:{balance:100000}}, PRODUCTS:[],
    CRB:{eco:{id:'eco', name:'Anderson', extraPerKg:50, baseKg:5, feeFactor:1, chargeOverweight:true}, own:{id:'own', internal:true}}, WBY:{16:{home:600, desk:400, dhdHome:500, dhdDesk:300}}, SETTINGS:{modules:{weight:true}},
    STATUS:new Proxy({}, {get:()=>({c:'blue', fr:'x'})}), MENUS:{admin:[['',[['fournisseurs','factory','Fournisseurs']]]]}, MENU_BASE:[['',[['fournisseurs','factory','Fournisseurs']]]], ERP_VIEWS:{admin:{}}, A:{}, CH:{}, IN:{}, AR:{}, EN:{},
    t:s=>s, esc:s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;'), nf:n=>String(Math.round(n)), dzd:n=>Math.round(n)+' DZD', fDate:()=>'', fDT:()=>'D', ic:()=>'', card:(a,b,c)=>a+b+(c||''), kpi:(l,v)=>l+':'+v+';', erpShell:(p,ti,s,b)=>b, emptyRow:(n,m)=>m,
    openModal:h=>{ ctx.modal=h; }, modalTpl:(a,b,c)=>a+b+c, closeModal:()=>{}, toast:(m,k)=>toasts.push([m,k]), log:()=>{}, hist:(o,a)=>o.history.push(a), val:id=>F[id]??'', render:()=>{}, queueSync:()=>{}, wName:()=>'Alger', carrierHasApi:c=>c.id==='eco',
    route:()=>({parts:ctx.parts||[], q:{}}), cashMove:()=>{}, me:()=>({name:'Admin'}), seesCost:()=>ctx.S.role==='admin', downloadCSV:(n,r)=>csv.push([n,r]), uid:()=>'x', isoDay:ts=>new Date(ts+3600e3).toISOString().slice(0,10),
    stName:s=>s, setStatus:(o,st)=>{ if(st==='sent'){ o.feeFixed=vm.runInContext('feeOf',ctx)(o); } o.status=st; o.times[st]=Date.now(); }, document:{addEventListener(){}, querySelectorAll:()=>[]}, docCo:()=>({}), location:{href:'http://x/', hash:''}, prompt:()=>'erreur de fichier',
    api:async(r,b)=>{ calls.push([r,b]); return ctx.trk[b.tracking] || {step:null, events:[]}; }, trk:{}};
  vm.createContext(ctx);
  vm.runInContext([grab(app,'expand'), line(app,'function linesTotal('), line(app,'function unitWeightKg('), line(app,'function orderWeight('), line(app,'function extraKg('), line(app,'function baseShip('), line(app,'function baseClientFee('), line(app,'function parcelsOf('), line(app,'function feeOf('), line(app,'function parcelFee('), grab(app,'parcelAmounts'), line(app,'function dhdFeeOf('),
    line(app,'function carrierOf('), line(app,'function orderSub('), line(app,'function orderTotal('), line(app,'function discountAmt('),
    'const supOf = pid => (PBY[pid]||{}).supplierId || 1;', 'const supName = id => (SUPPLIERS.find(s=>s.id===id)||{}).name || "—";', line(plus,'const SHIP_ROAD'), line(plus,'const supShareOf'), line(plus,'const supPaidFor'), line(plus,'function supStateOf('), line(plus,'const supOrders'), grab(plus,'supBalanceOf'),
    grab(plus,'dechargeParse'), grab(plus,'dechargeMatch'), grab(plus,'dhdPayCalc'), grab(plus,'dechargeApply'), read('anderson.js'), read('bundle.js')].join('\n'), ctx);
  const R=c=>vm.runInContext(c, ctx);
  R(`[{id:1,name:'Barquette',cost:50,weight:1000},{id:2,name:'Couvercle',cost:20,weight:500}].forEach(p=>{ PBY[p.id]=p; PRODUCTS.push(p); })`);
  // commande découpée : mêmes étapes que l'ERP (montants envoyés à la société, puis statut « Envoyée » qui fige feeFixed)
  const order=(id, ref, tracks, extra)=>{ const n=tracks.length, o={id, ref, customerId:1, created:T('2026-12-01')+id, carrier:'eco', delivery:'home', wilaya:16, status:'ready', times:{}, history:[], items:[{pid:1, q:6*n, price:200, cost:50}], parcels:n>1? tracks.map((tr,i)=>({n:i+1, weight:6+i, items:[{pid:1,q:6}]})) : null, ...extra};
    const sent=R('parcelAmounts')(o); tracks.forEach((tr,i)=>{ if(n>1) o.parcels[i].tracking=tr; }); o.tracking=tracks[0]; ctx.setStatus(o,'sent'); ctx.ORDERS.push(o); o.status='transit'; return {o, sent:J(sent)}; };
  const imp=(ext, day, rows)=>{ const net=rows.reduce((s,r)=>s+r[2]-500,0);
    R('andDraft')({fmt:'csv', head:{ext, day, count:rows.length, net, sender:''}, tot:null, warn:[], rows:rows.map(([track,ref,montant])=>R('andFinish')({track, ref, name:'', montant, liv:500, net:montant-500}))}, ext+'.csv'); R('S.ui.and.draft.ack=true'); R('A.andConfirm()'); };
  const B=id=>{ R('bdMemo=null'); return R('bdAll()').list.find(b=>b.id===id); }, all=()=>{ R('bdMemo=null'); return R('bdAll()'); };
  const sum=b=>[b.st, b.exp, b.coll, b.rest, b.n, b.nOk, b.nWait, b.ext.length];
  return {ctx, R, F, toasts, csv, calls, order, imp, B, all, sum};
}
const tr=(a,n)=>'ECV'+a+String(n).padStart(10,'0');

(async()=>{
/* montants attendus par colis = montants réellement envoyés à la société, même après l'envoi (feeFixed) et un changement de tarif */
{ const {ctx, R, order, B}=world(), {o, sent}=order(1,'ORD-1',[tr('A',1),tr('A',2),tr('A',3)]);
  eq(sent, [1200+650, 1200+700, 1200+750]); assert.strictEqual(o.feeFixed, 2100);
  assert.notDeepStrictEqual(J(R('parcelAmounts')(o)), sent, 'après l\'envoi parcelAmounts met toute la livraison sur le colis 1');
  eq(B(1).P.map(p=>p.exp), sent);
  ctx.WBY[16].home=900; eq(B(1).P.map(p=>p.exp), sent, 'tarif de la wilaya changé depuis : montants envoyés retrouvés'); }
console.log('0. Montant attendu par colis : OK');

/* A + B */
{ const {ctx, R, order, imp, B, sum}=world(), K=[tr('A',1),tr('A',2),tr('A',3)], {o, sent}=order(1052,'ORD-1052',K), tot=sent[0]+sent[1]+sent[2];
  eq(sum(B(1052)), ['PENDING',tot,0,tot,3,0,3,0]);
  imp('700001','2026-12-03',[[K[0],'ORD-1052-1',sent[0]]]);
  assert.strictEqual(o.status, 'paid', 'ERP : la commande passe « Payée » dès la première décharge (comportement existant, gardé)');
  eq(sum(B(1052)), ['PARTIALLY_COLLECTED',tot,sent[0],tot-sent[0],3,1,2,1], 'A. le bundle, lui, reste ouvert');
  assert.strictEqual(B(1052).P[1].dlv.step, null, 'livraison du colis 2 non déduite du statut de la commande');
  imp('700002','2026-12-06',[[K[1],'ORD-1052-2',sent[1]]]); eq(sum(B(1052)).slice(0,1).concat(B(1052).nWait), ['PARTIALLY_COLLECTED',1]);
  imp('700003','2026-12-11',[[K[2],'ORD-1052-3',sent[2]]]); const b=B(1052);
  eq(sum(b), ['FULLY_COLLECTED',tot,tot,0,3,3,0,3], 'A. trois décharges, un seul bundle');
  eq(b.txs.map(x=>[x.did, x.ext, x.day, x.track, x.p.id, x.montant]), [['AND-700001','700001','2026-12-03',K[0],'ORD-1052-1',sent[0]],['AND-700002','700002','2026-12-06',K[1],'ORD-1052-2',sent[1]],['AND-700003','700003','2026-12-11',K[2],'ORD-1052-3',sent[2]]]);
  assert.ok(b.txs.every(x=>x.at>0)); ctx.parts=['erp','bundles','1052']; const h=R('viewBundles()'); for(const x of ['ORD-1052-3',K[2],'AND-700002','#700003','Ali &lt;b>']) assert.ok(h.includes(x), 'détail : '+x);
  const w=world(), o2=w.order(1,'ORD-2',K); w.imp('700001','2026-12-03',[[K[0],'ORD-2-1',o2.sent[0]],[K[1],'ORD-2-2',o2.sent[1]]]);
  eq([w.B(1).st, w.B(1).nOk, w.B(1).ext.length], ['PARTIALLY_COLLECTED',2,1], 'B. deux colis dans la même décharge');
  w.imp('700002','2026-12-09',[[K[2],'ORD-2-3',o2.sent[2]]]); eq([w.B(1).st, w.B(1).rest], ['FULLY_COLLECTED',0]); }
console.log('A, B. Plusieurs décharges, un seul bundle : OK');

/* C — même décharge deux fois ; annulée puis réimportée ; réimportée sous un n° erroné ; deux montants identiques légitimes */
{ const {ctx, R, F, toasts, order, imp, B, all}=world(), K=[tr('C',1),tr('C',2)]; order(1,'ORD-3',K,{parcels:K.map((k,i)=>({n:i+1, weight:6, items:[{pid:1,q:6}]}))});
  const E=B(1).P.map(p=>p.exp); assert.strictEqual(E[0], E[1]); const rows=[[K[0],'ORD-3-1',E[0]],[K[1],'ORD-3-2',E[1]]];
  imp('700001','2026-12-03',rows); eq([B(1).st, B(1).coll], ['FULLY_COLLECTED',E[0]+E[1]], 'deux montants identiques, deux colis : les deux comptent');
  imp('700001','2026-12-03',rows); assert.match(toasts.at(-1)[0], /déjà importé/); eq([ctx.ANDERSON.length, B(1).coll], [1,E[0]+E[1]], 'C. total inchangé');
  for(let i=0;i<3;i++) all(); assert.strictEqual(B(1).coll, E[0]+E[1], 'C. recalcul répété sans effet');
  R("A.andVoid({dataset:{d:'AND-700001'}})"); eq([B(1).coll, B(1).st], [0,'PENDING'], 'import annulé : plus compté');
  imp('700001','2026-12-03',rows); eq(B(1).coll, E[0]+E[1]);
  imp('799999','2026-12-03',[rows[0]]); let b=B(1); eq([b.coll, b.st, b.open.map(i=>i.code)], [E[0]+E[1],'NEEDS_REVIEW',['dup:799999|'+K[0]]], 'C. même colis sous un autre n° : non compté, à vérifier');
  const i=b.open[0]; F.bdR=''; R('A.bdOkSave')({dataset:{o:'1', code:i.code, sig:i.sig, act:'dupNo'}}); assert.strictEqual(B(1).st, 'NEEDS_REVIEW', 'motif obligatoire');
  F.bdR='erreur de n°'; R('A.bdOkSave')({dataset:{o:'1', code:i.code, sig:i.sig, act:'dupNo'}}); b=B(1); eq([b.st, b.coll], ['FULLY_COLLECTED',E[0]+E[1]]);
  eq(ctx.BUNDLES[0].history.map(h=>[h.who, h.action]), [['Admin','Doublon confirmé, non compté']]);
  R('A.bdUndo')({dataset:{o:'1', code:i.code}}); eq([B(1).st, ctx.BUNDLES[0].history.length, 'ok' in ctx.BUNDLES[0]], ['NEEDS_REVIEW',2,false], 'décision annulable, audit gardé'); }
// deux lignes du même colis dans un fichier ; complément de paiement accepté
{ const {R, F, order, imp, B}=world(), K=[tr('C',5),tr('C',6)], {sent}=order(1,'ORD-4',K);
  imp('700001','2026-12-03',[[K[0],'',sent[0]-300],[K[0],'',300]]); let b=B(1); eq([b.coll, b.open.map(i=>i.code.split(':')[0]).sort()], [sent[0]-300,['diff','dup']]);
  const i=b.open.find(i=>i.act==='dup'); F.bdR='complément'; R('A.bdOkSave')({dataset:{o:'1', code:i.code, sig:i.sig, act:'dupYes'}}); b=B(1); eq([b.st, b.coll, b.P[0].st], ['PARTIALLY_COLLECTED',sent[0],'ok']); }
console.log('C. Aucun double comptage : OK');

/* D — livré mais dans aucune décharge */
{ const {ctx, R, order, imp, B, calls}=world(), K=[tr('D',1),tr('D',2)], {o, sent}=order(1,'ORD-5',K); o.status='delivered'; o.times.delivered=1;
  let b=B(1); eq([b.st, b.P[0].dlv.step, b.P[0].st, b.coll], ['PENDING','delivered','wait',0], 'D. livré ≠ encaissé');
  ctx.trk={[K[0]]:{step:'paid', events:[{status:'Payé au vendeur'}]}, [K[1]]:{step:'delivered', events:[{status:'Livrée'}]}}; const before=JSON.stringify(ctx.ORDERS);
  await R('A.bdRead')({dataset:{o:'1'}}); b=B(1); eq([calls.map(c=>c[1].tracking), b.P.map(p=>p.dlv.step), b.st, JSON.stringify(ctx.ORDERS)===before], [K,['delivered','delivered'],'PENDING',true], 'D. statut lu par colis, commande intacte');
  ctx.trk={[K[0]]:{step:'delivered', events:[]}, [K[1]]:{step:'returning', events:[]}}; await R('A.bdRead')({dataset:{o:'1'}}); imp('700001','2026-12-03',[[K[0],'',sent[0]]]);
  b=B(1); eq([b.st, b.open.map(i=>i.act)], ['NEEDS_REVIEW',['gone']], 'colis en retour : à décider');
  const single=world(); single.order(9,'ORD-9',[tr('D',9)]); single.ctx.ORDERS[0].status='paid'; eq([single.B(9).st, single.B(9).multi], ['PENDING',false], 'statut « Payée » sans décharge : pas encaissé'); }
// colis perdu : plus attendu → le reste de la commande se clôture ; s'il est payé ensuite, il recompte
{ const {R, F, order, imp, B}=world(), K=[tr('D',5),tr('D',6)], {sent}=order(1,'ORD-6',K); imp('700001','2026-12-03',[[K[0],'',sent[0]]]);
  F.bdR='colis perdu'; R('A.bdOkSave')({dataset:{o:'1', code:'gone:'+K[1], sig:'1', act:'gone'}}); let b=B(1); eq([b.st, b.exp, b.rest], ['FULLY_COLLECTED',sent[0],0]);
  imp('700002','2026-12-09',[[K[1],'',sent[1]]]); b=B(1); eq([b.st, b.exp, b.coll], ['FULLY_COLLECTED',sent[0]+sent[1],sent[0]+sent[1]]); }
console.log('D. Livraison et encaissement séparés : OK');

/* E — suivi inconnu, rattachement manuel, audit, référence seule */
{ const {ctx, R, F, toasts, order, imp, B, all}=world(), K=[tr('E',1),tr('E',2)], X=tr('X',7), {sent}=order(1,'ORD-7',K); order(2,'ORD-8',[tr('E',3),tr('E',4)]);
  imp('700001','2026-12-03',[[K[0],'ORD-7-1',sent[0]],[X,'',sent[1]]]); let a=all();
  eq([a.orphans.map(m=>[m.x.track, m.x.montant, m.x.did]), a.todo.length, B(1).st], [[[X,sent[1],'AND-700001']],1,'PARTIALLY_COLLECTED'], 'E. transaction gardée, non rapprochée');
  ctx.S.ui.bd.tab='orph'; assert.ok(R('viewBundles()').includes(X));
  const row=JSON.stringify(ctx.ANDERSON), key=a.orphans[0].x.key; R('A.bdLink')({dataset:{key}}); Object.assign(F, {bdLkO:'ORD-7', bdLkK:K[1], bdLkN:''}); R('A.bdLinkSave()'); assert.match(toasts.at(-1)[0], /Motif/); assert.strictEqual(ctx.BUNDLES.length, 0);
  F.bdLkN='suivi remplacé'; R('A.bdLinkSave()'); let b=B(1); eq([b.st, b.P[1].txs[0].track, all().orphans.length], ['FULLY_COLLECTED',X,0], 'E. rattachée au colis 2'); assert.strictEqual(JSON.stringify(ctx.ANDERSON), row, 'la décharge n\'est pas modifiée');
  R('A.bdLink')({dataset:{key}}); Object.assign(F, {bdLkO:'ORD-8', bdLkK:'', bdLkN:'erreur'}); R('A.bdLinkSave()'); eq([B(1).st, B(2).txs.length, all().list.flatMap(b=>b.txs).filter(x=>x.track===X).length], ['PARTIALLY_COLLECTED',1,1], 'une transaction = une seule commande');
  const L=ctx.BUNDLES.filter(d=>d.id.startsWith('L-')); eq([L.length, L[0].id, L[0].history.length], [1,'L-'+X,2]); assert.match(L[0].history[1].note, /ORD-7 → ORD-8 · erreur/);
  R('A.bdLink')({dataset:{key}}); F.bdLkN='retiré'; R('A.bdLinkDel()'); eq([all().orphans.length, L[0].history.length, L[0].orderId], [1,3,null]);
  ctx.S.role='agent'; F.bdLkN='x'; R('A.bdLinkSave()'); assert.strictEqual(L[0].history.length, 3, 'réservé à l\'admin'); ctx.S.role='admin';
  imp('700002','2026-12-05',[[tr('Y',1),'ORD-7-2',sent[1]]]); b=B(1); eq([b.st, b.coll, b.open.map(i=>i.code.split(':')[0])], ['NEEDS_REVIEW',sent[0]+sent[1],['ref']], 'suivi inconnu mais référence connue : rattaché au colis 2, à confirmer'); }
console.log('E. Transactions non rapprochées, rattachement et audit : OK');

/* F — montant différent */
{ const {R, F, ctx, order, imp, B}=world(), K=[tr('F',1),tr('F',2)], {sent}=order(1,'ORD-10',K);
  imp('700001','2026-12-03',[[K[0],'',sent[0]-200],[K[1],'',sent[1]]]); let b=B(1), i=b.open[0]; eq([b.st, b.P.map(p=>p.st), b.rest, b.open.length], ['NEEDS_REVIEW',['diff','ok'],200,1], 'F. écart signalé');
  F.bdR='remise du livreur'; R('A.bdOkSave')({dataset:{o:'1', code:i.code, sig:i.sig, act:'ok'}}); b=B(1); eq([b.st, b.gap, b.rest], ['FULLY_COLLECTED',-200,0], 'écart accepté avec motif, toujours affiché');
  ctx.ANDERSON[0].rows[0].montant-=100; assert.strictEqual(B(1).st, 'NEEDS_REVIEW', 'le montant change : la décision ne vaut plus');
  ctx.ANDERSON[0].rows[0].montant=null; b=B(1); eq([b.P[0].st, b.st], ['unread','NEEDS_REVIEW'], 'montant illisible : jamais compté 0 en silence'); }
console.log('F. Écarts : OK');

/* G — plusieurs commandes dans la même décharge ; échange ; colis créé chez Anderson ; filtres ; export */
{ const {ctx, R, csv, order, imp, B, all}=world(), a=order(1,'ORD-11',[tr('G',1),tr('G',2)]), b=order(2,'ORD-12',[tr('G',3),tr('G',4)]), c=order(3,'ORD-13',[tr('G',5)]);
  imp('700001','2026-12-03',[[tr('G',3),'ORD-12-1',b.sent[0]],[tr('G',1),'ORD-11-1',a.sent[0]],[tr('G',5),'ORD-13',c.sent[0]],[tr('G',2),'ORD-11-2',a.sent[1]],[tr('G',1)+'-EXCH','ORD-11-EXCH',0]]);
  eq([1,2,3].map(i=>[B(i).st, B(i).coll]), [['FULLY_COLLECTED',a.sent[0]+a.sent[1]],['PARTIALLY_COLLECTED',b.sent[0]],['FULLY_COLLECTED',c.sent[0]]], 'G. chaque transaction dans sa commande'); eq([B(1).n, B(1).P.length], [2,3], 'échange visible, pas compté comme colis');
  const f=x=>J(R('bdFilter')(all().list, x).map(b=>b.ref)); eq([f({}), f({solo:true}).length, f({track:'g0000000003'}), f({ref:'ord-11'}), f({on:'pay', from:'2026-12-04'}), f({on:'pay', to:'2026-12-03'}).length, f({from:'2026-12-02'})], [['ORD-11','ORD-12'],3,['ORD-12'],['ORD-11'],[],2,[]]);
  ctx.S.ui.bd.f={st:'PARTIALLY_COLLECTED'}; ctx.S.ui.bd.tab='list'; const h=R('viewBundles()'); assert.ok(h.includes('#/erp/bundles/2') && !h.includes('#/erp/bundles/1"')); R('A.bdCsv')({dataset:{o:'1'}}); assert.strictEqual(csv[0][1].filter(r=>r[4]==='700001').length, 3);
  const d=order(4,'ORD-14',[tr('G',6)]); d.o.andAlloc={[tr('G',7)]:[{pid:1,q:2}]}; let e=B(4); eq([e.n, e.known, e.exp], [2,false,d.sent[0]]);
  imp('700002','2026-12-05',[[tr('G',6),'',d.sent[0]-700]]); assert.strictEqual(B(4).st, 'PARTIALLY_COLLECTED'); imp('700003','2026-12-07',[[tr('G',7),'',600]]); eq([B(4).st, B(4).rest], ['NEEDS_REVIEW',100], 'montants par colis inconnus : le total est vérifié à la fin'); }
// décharge enregistrée avant le module Anderson (o.dhdReal), puis réimportée : comptée une fois
{ const {order, imp, B}=world(), K=[tr('H',1),tr('H',2)], {o, sent}=order(1,'ORD-15',K); o.dhdReal={montant:sent[0], net:sent[0]-500, ext:'600001', rows:{[K[0]]:[sent[0],sent[0]-500,'600001']}};
  let b=B(1); eq([b.st, b.coll, b.txs[0].old], ['PARTIALLY_COLLECTED',sent[0],true]); imp('600001','2026-12-01',[[K[0],'',sent[0]]]); b=B(1); eq([b.st, b.coll, b.txs.length], ['PARTIALLY_COLLECTED',sent[0],1]); }
console.log('G. Bonne commande, échanges, colis Anderson, filtres, anciennes décharges : OK');

/* 11 — fournisseur : consulter, décider, rattacher ne change ni coût, ni solde, ni commande, ni décharge, ni caisse */
{ const {ctx, R, F, order, imp, B, all}=world(), K=[tr('S',1),tr('S',2)], {sent}=order(1,'ORD-16',K);
  imp('700001','2026-12-03',[[K[0],'',sent[0]-50],[tr('Z',1),'',900]]);
  const snap=()=>JSON.stringify([ctx.ORDERS, ctx.ANDERSON, ctx.SUP_PAYMENTS, ctx.DHD_PAYMENTS, ctx.CBX, R('supBalanceOf')(1), R('andCalc')(ctx.ANDERSON[0])]), s0=snap();
  const i=B(1).open[0]; F.bdR='ok'; R('A.bdOkSave')({dataset:{o:'1', code:i.code, sig:i.sig, act:'ok'}}); R('A.bdLink')({dataset:{key:all().orphans[0].x.key}}); Object.assign(F, {bdLkO:'ORD-16', bdLkK:K[1], bdLkN:'n'}); R('A.bdLinkSave()');
  ctx.parts=['erp','bundles','1']; R('viewBundles()'); ctx.parts=[]; R('viewBundles()'); await R('A.bdRead')({dataset:{o:'1'}}); assert.strictEqual(snap(), s0);
  assert.strictEqual(R('andCalc')(ctx.ANDERSON[0]).cost, 300, 'coût fournisseur : colis 1 seulement (6 × 50)'); imp('700002','2026-12-09',[[K[1],'',sent[1]]]); eq(ctx.ANDERSON.map(d=>R('andCalc')(d).cost), [300,300], 'chaque colis compté une fois'); }
console.log('11. Règlement fournisseur inchangé : OK');
})().catch(e=>{ console.error(e); process.exit(1); });
