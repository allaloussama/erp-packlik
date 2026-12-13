// node tests/consol.js — regroupement des commandes (assets/consol.js) : les 14 scénarios demandés + réglage, statistiques, garde-fous d'envoi.
const fs=require('fs'), vm=require('vm'), assert=require('assert');
const read=f=>fs.readFileSync(__dirname+'/../assets/'+f,'utf8').replace(/\r\n/g,'\n');
const line=(src,start)=>{ const i=src.indexOf(start); return src.slice(i, src.indexOf('\n', i)); };
const plus=read('erp-plus.js');
const H=3600e3, NOW=Date.now();
const eq=(a,b,m)=>assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b, m); // objets créés dans le contexte vm

function world(){
  const ctx={console, Date, Math, JSON, Object, Array, Set, Map, String, Number, toasts:[], synced:0,
    S:{ui:{}, role:'admin', agentId:9}, SETTINGS:{}, STATUS:{}, ORDERS:[], CBY:{}, PBY:{1:{id:1,name:'Sac kraft'},2:{id:2,name:'Boîte hamburger'},3:{id:3,name:'Barquette'}},
    SUPPLIERS:[{id:1,name:'F'}], SUP_PAYMENTS:[], A:{}, CH:{}, AR:{}, EN:{}, ERP_VIEWS:{admin:{}, manager:{}, gerant:{}},
    MENUS:{admin:[['Commandes',[['confirmer']]]], manager:[['',[['confirmer']]]], gerant:[['',[['suivi']]]]}, MENU_BASE:[['Commandes',[['confirmer']]]],
    t:s=>s, esc:s=>String(s??''), ic:()=>'', dzd:n=>n+' DA', nf:String, fDT:()=>'', card:(a,b)=>b, kpi:(l,v)=>l+':'+v, erpShell:(p,t,s,b)=>b, emptyRow:()=>'', route:()=>({parts:[]}),
    render:()=>{}, toast:(m,k)=>ctx.toasts.push([m,k]), stName:s=>s, stBadge:()=>'', cName:s=>s, wName:String, me:()=>({name:'Sara'}), log:()=>{},
    queueSync:()=>{ ctx.synced++; }, autoAssign:()=>{}, setStatus:(o,st)=>{ o.status=st; }, preSendCheck:()=>[], callScreenParts:()=>({left:'L'}), kPane:()=>'<div class="kp-sec">x</div>',
    location:{hash:''}};
  vm.createContext(ctx);
  vm.runInContext(`
    var linesTotal=items=>items.reduce((s,i)=>s+i.price*i.q,0), orderSub=o=>linesTotal(o.items);
    var discountAmt=o=>o.discountType==='amount'? Math.min(orderSub(o), +o.discount||0) : Math.round(orderSub(o)*(o.discount||0)/100);
    var feeOf=o=>o.freeShip? 0 : o.feeFixed!=null? o.feeFixed : 500*((o.parcels&&o.parcels.length)||1), orderTotal=o=>orderSub(o)-discountAmt(o)+feeOf(o);
    var dhdFeeOf=o=>400, orderWeight=o=>+o.weightFixed>0? +o.weightFixed : o.items.reduce((s,i)=>s+i.q*0.01,0);
    var supOf=()=>1, supPaidFor=()=>false;`+[line(plus,'const SHIP_ROAD'), line(plus,'const supShareOf'), line(plus,'function supStateOf(')].join('\n')+'\n'+read('consol.js'), ctx);
  const R=c=>vm.runInContext(c, ctx);
  let id=1200;
  // client = téléphone (le serveur range les clients par numéro)
  const cust=(phone, name)=>{ const c=Object.values(ctx.CBY).find(x=>x.phone===phone) || {id:Object.keys(ctx.CBY).length+1, phone, name, phone2:''}; ctx.CBY[c.id]=c; return c; };
  const order=(o)=>{ const c=cust(o.phone||'0555 12 34 56', o.name||'Karim Benali'); id++; const items=(o.items||[[1,100,20,8]]).map(([pid,q,price,cost])=>({pid,v:null,q,price,cost,up:false}));
    const x={id, ref:'PK-'+id, created:NOW-(o.ago||0)*H, source:'Site', customerId:c.id, agentId:o.agentId??null, wilaya:o.wilaya||16, commune:o.commune||'Bab Ezzouar', address:o.address??'Cité 1200 Logts Bt 5',
      delivery:o.delivery||'home', note:'', initial:JSON.parse(JSON.stringify(items)), items, discount:o.discount||0, discountType:o.discountType||'percent', status:o.status||'new', tracking:o.tracking||'',
      times:{}, history:[], parcels:o.parcels||null, original:{name:o.name||'Karim Benali', phone:c.phone}, ...(o.extra||{})};
    ctx.ORDERS.push(x); return x; };
  return {ctx, R, order};
}
const ok=(n, msg)=>console.log(n+'. '+msg+' : OK');

/* normalisation */
{ const {R}=world();
  ['0555 12 34 56','+213 555 12 34 56','00213-555-12-34-56','555123456','0555.12.34.56'].forEach(p=>assert.strictEqual(R('csPhone')(p), '0555123456', p));
  assert.strictEqual(R('csNorm')('  Cité 1200 Logts, Bt. 5 '), R('csNorm')('cite 1200 logements bloc 5'));
  assert.strictEqual(R('csNorm')('N° 12 Rue Didouche'), R('csNorm')('12 r didouche'));
  assert.strictEqual(R('csNorm')('حيّ النصر رقم ١٢'), R('csNorm')('حي النصر 12'));
  assert.strictEqual(R('csNorm')('constructor'), 'constructor'); }
ok(0, 'Téléphones algériens et adresses normalisés');

/* 1 + 5 + 10 — même téléphone et même adresse : regroupées seules ; produits différents additionnés ; remises gardées ; une seule livraison */
{ const {ctx, R, order}=world();
  const a=order({ago:3, items:[[1,100,20,8]], discount:10}), b=order({ago:1, phone:'+213 555 12 34 56', address:'cite 1200 logements bloc 5', items:[[2,50,30,12],[1,20,20,8]], discountType:'amount', discount:50});
  const tA=R('orderTotal')(a), tB=R('orderTotal')(b);
  assert.strictEqual(R('csAuto')(), 1);
  assert.strictEqual(b.status, 'merged'); assert.strictEqual(b.mergedInto, a.id); assert.strictEqual(b.mergedBy, 'Système');
  eq(a.items.map(i=>[i.pid,i.q]), [[1,120],[2,50]], 'quantités d\'un même produit additionnées, produit nouveau ajouté');
  eq(b.items.map(i=>[i.pid,i.q]), [[2,50],[1,20]], 'la commande d\'origine garde son contenu');
  assert.strictEqual(R('discountAmt')(a), 200+50, 'remise 10 % de PK-1201 + 50 DA de PK-1202');
  assert.strictEqual(R('feeOf')(a), 500, 'une seule livraison');
  assert.strictEqual(R('orderTotal')(a), tA+tB-500, 'total = somme des commandes − une livraison en trop');
  eq(a.consol.parts.map(p=>[p.ref,p.total]), [[a.ref,tA],[b.ref,tB]], 'totaux d\'origine gardés pour l\'audit');
  assert.ok(a.consolCheck && a.history.some(h=>/regroupées/.test(h.action)));
  assert.strictEqual(R('csAuto')(), 0, 'rien n\'est regroupé deux fois');
  assert.strictEqual(ctx.synced, 1); }
ok(1, 'Même téléphone + même adresse → regroupement automatique'); ok(5, 'Même client, produits différents'); ok(10, 'Plusieurs produits, remises et une seule livraison');

/* 2 — même téléphone, adresse différente : suggestion, pas de regroupement */
{ const {R, order}=world(); const a=order({ago:2}), b=order({address:'Lot 45 Hai El Badr'});
  assert.strictEqual(R('csAuto')(), 0); assert.strictEqual(b.status, 'new');
  const s=R('csSuggest')(); assert.strictEqual(s.length, 1); eq([s[0].level, s[0].why], ['medium', 'Même téléphone, adresse différente']); }
ok(2, 'Même téléphone + adresse différente → suggestion');

/* 3 + 6 — autre téléphone, même adresse (autre client) : suggestion seulement ; nom semblable seul : faible */
{ const {R, order}=world(); order({ago:2}); const b=order({phone:'0661 00 00 00', name:'Amina Saidi'});
  assert.strictEqual(R('csAuto')(), 0); assert.strictEqual(b.status, 'new');
  const s=R('csSuggest')(); eq([s.length, s[0].level, s[0].why], [1, 'medium', 'Même adresse, téléphone différent']); }
{ const {R, order}=world(); order({ago:2, address:''}); order({phone:'0661 00 00 00', name:'Amina Saidi', address:''});
  assert.strictEqual(R('csSuggest')().length, 0, 'adresses vides, noms différents : aucun rapprochement'); }
{ const {R, order}=world(); order({ago:2, address:'A'}); order({phone:'0661 00 00 00', name:'karim  BENALI', address:'B'});
  const s=R('csSuggest')(); eq([s.length, s[0].level], [1, 'low']); assert.strictEqual(R('csAuto')(), 0); }
{ const {R, order}=world(); order({ago:2}); const b=order({name:'Yacine Haddad'}); // même numéro partagé, autre personne
  assert.strictEqual(R('csAuto')(), 0); assert.strictEqual(R('csSuggest')()[0].why, 'Même téléphone, nom différent'); }
ok(3, 'Autre téléphone + même adresse → suggestion'); ok(6, 'Clients différents à la même adresse : jamais regroupés seuls');

/* 4 — même commande envoyée deux fois : un seul colis, quantités comptées une fois */
{ const {R, order}=world(); const a=order({ago:1}), b=order({});
  assert.strictEqual(R('csAuto')(), 1); assert.strictEqual(b.status, 'merged');
  eq(a.items.map(i=>[i.pid,i.q]), [[1,100]], 'pas 200 sacs');
  assert.ok(a.consol.parts[1].dup); assert.match(b.history.at(-1).note, /Doublon/); }
ok(4, 'Même commande deux fois → doublon compté une fois');

/* 7 — plus de 24 h d'écart ; fenêtre réglable */
{ const {ctx, R, order}=world(); order({ago:30}); const b=order({items:[[2,5,30,12]]});
  assert.strictEqual(R('csAuto')(), 0); assert.strictEqual(R('csSuggest')().length, 0);
  ctx.SETTINGS.consolHours=48; assert.strictEqual(R('csAuto')(), 1); assert.strictEqual(b.status, 'merged');
  ctx.SETTINGS.consolHours=0; order({items:[[3,1,10,5]]}); assert.strictEqual(R('csAuto')(), 0, '0 h = désactivé'); }
ok(7, 'Commandes à plus de 24 h → séparées (fenêtre réglable)');

/* 8 + 9 — déjà expédiée, suivi, annulée, payée : jamais regroupée ; « En appel » attend la fin de l'appel */
{ const {R, order}=world();
  order({ago:5, status:'sent', tracking:'ECV1'}); order({ago:4, tracking:'ECV2', status:'ready'}); order({ago:3, status:'cancelled'}); order({ago:3, status:'returned'}); order({ago:2, status:'toprep', extra:{dhdPaymentId:'V1'}});
  order({ago:2, status:'ready', parcels:[{n:1,tracking:'ECV3-1'}]}); const c=order({ago:1, status:'calling'}); const n=order({items:[[2,1,30,12]]});
  assert.strictEqual(R('csAuto')(), 0); assert.strictEqual(n.status, 'new');
  c.status='new'; assert.strictEqual(R('csAuto')(), 1); assert.strictEqual(n.mergedInto, c.id); }
ok(8, 'Commandes expédiées / avec suivi → exclues'); ok(9, 'Annulées, retournées, réglées → exclues');

/* principale = la plus avancée : une commande déjà confirmée ne repart pas en confirmation */
{ const {ctx, R, order}=world(); const a=order({ago:3}), b=order({ago:1, status:'toprep', items:[[2,10,30,12]]});
  R('csAuto')(); assert.strictEqual(a.mergedInto, b.id); assert.strictEqual(b.status, 'toprep');
  eq(R('preSendCheck')(b), ['Regroupement à vérifier : confirmez la liste des produits'], 'envoi bloqué tant que la liste n\'est pas vérifiée');
  eq(R('preSendCheck')(a), ['Commande regroupée : envoyez la commande principale']);
  ctx.A.csOk({dataset:{id:String(b.id)}}); eq(R('preSendCheck')(b), []);
  const x=order({ago:0, items:[[3,1,10,5]]}); R('csAuto')(); assert.ok(b.consolCheck); R('setStatus')(b, 'toprep'); }
ok('+', 'Principale = commande la plus avancée ; envoi bloqué jusqu\'à la vérification');

/* 11 — commande regroupée puis découpée en colis : découpage remis à zéro au regroupement ; une fois le colis créé, plus rien ne bouge */
{ const {R, order}=world(); const a=order({ago:2, status:'toprep', parcels:[{n:1,weight:10,items:[{pid:1,q:60}]},{n:2,weight:6,items:[{pid:1,q:40}]}]}), b=order({items:[[2,50,30,12]]});
  R('csAuto')(); assert.strictEqual(a.parcels, null, 'découpage à refaire avec les produits ajoutés');
  a.parcels=[{n:1,items:[{pid:1,q:100}],tracking:'ECV9-1'},{n:2,items:[{pid:2,q:50}],tracking:'ECV9-2'}]; a.tracking='ECV9'; a.status='sent';
  assert.strictEqual(R('csSplit')(a, b), 'Commande déjà expédiée : séparation impossible');
  assert.strictEqual(R('feeOf')(a), 1000, 'livraison par colis (logique existante)');
  const c=order({items:[[3,2,10,5]]}); assert.strictEqual(R('csAuto')(), 0, 'rien n\'est ajouté à une commande expédiée'); assert.strictEqual(c.status, 'new'); }
ok(11, 'Commande regroupée puis découpée en plusieurs colis');

/* 12 — règlement fournisseur : coût compté une fois, dans la principale */
{ const {R, order}=world(); const a=order({ago:2, items:[[1,100,20,8]]}), b=order({items:[[2,50,30,12]]}), c=order({ago:1, items:[[1,100,20,8]], phone:'0770 11 22 33', name:'Autre', address:'X'});
  const before=[a,b].reduce((s,o)=>s+R('supShareOf')(o,1),0); R('csAuto')();
  a.status='paid'; b.status; c.status='paid';
  assert.strictEqual(R('supStateOf')(b,1), null, 'commande regroupée : jamais à régler');
  assert.strictEqual(R('supStateOf')(a,1), 'due');
  assert.strictEqual(R('supShareOf')(a,1), before, '800 + 600 = coût d\'origine, une seule fois');
  const due=R('ORDERS').filter(o=>R('supStateOf')(o,1)==='due').reduce((s,o)=>s+R('supShareOf')(o,1),0);
  assert.strictEqual(due, before+800); }
ok(12, 'Règlement fournisseur après regroupement : aucun coût en double');

/* 13 — annulation avant l'expédition, puis plus de regroupement automatique entre ces deux commandes */
{ const {ctx, R, order}=world(); const a=order({ago:3, discount:10}), b=order({ago:1, items:[[2,50,30,12]], extra:{freeShip:true}}), tA=R('orderTotal')(a);
  R('csAuto')(); assert.ok(a.freeShip);
  ctx.A.csSplit({dataset:{m:String(a.id), x:String(b.id)}});
  assert.strictEqual(b.status, 'new'); assert.strictEqual(b.mergedInto, undefined);
  eq(a.items.map(i=>[i.pid,i.q]), [[1,100]]); eq([a.discount, a.discountType, !!a.freeShip, !!a.consolCheck], [10, 'percent', false, false]);
  assert.strictEqual(R('orderTotal')(a), tA, 'commande principale revenue à l\'identique');
  eq(a.consol.log.map(l=>[l.act, l.by]), [['merge','Système'],['split','Sara']], 'historique gardé');
  assert.strictEqual(R('csAuto')(), 0, 'séparation respectée'); assert.strictEqual(R('csSuggest')().length, 0);
  // produits retouchés après le regroupement : séparation refusée plutôt que de compter deux fois
  const c=order({ago:0, items:[[3,4,10,5]]}); R('csAuto')(); a.items.find(i=>i.pid===3).q=1;
  assert.match(R('csSplit')(a, c), /Produits modifiés/); assert.strictEqual(c.status, 'merged'); }
ok(13, 'Annuler un regroupement avant l\'expédition');

/* 14 — suggestion confirmée à la main ou refusée ; droits de l'agent */
{ const {ctx, R, order}=world(); const a=order({ago:2}), b=order({address:'Lot 45 Hai El Badr', items:[[2,5,30,12]]}), c=order({ago:1, phone:'0661 00 00 00', name:'Amina', items:[[3,1,10,5]]});
  ctx.A.csMerge({dataset:{a1:String(b.id), b1:String(a.id)}});
  eq([b.status, b.mergedInto, b.mergedBy, a.consol.parts[1].mode, a.consol.parts[1].why], ['merged', a.id, 'Sara', 'manual', 'Même téléphone, adresse différente']);
  assert.strictEqual(R('csSuggest')().length, 1);
  ctx.A.csKeep({dataset:{a1:String(a.id), b1:String(c.id)}});
  assert.strictEqual(R('csSuggest')().length, 0); eq([a.csKeep, c.csKeep], [[c.id],[a.id]]);
  const st=R('csStats')(0); eq([st.total, st.auto, st.manual, st.kept, st.open, st.avoided, st.saved, st.candidates], [3, 0, 1, 1, 0, 1, 400, 2]);
  ctx.S.role='agent'; const d=order({ago:0, address:'Y', items:[[3,9,10,5]], agentId:5});
  ctx.A.csMerge({dataset:{a1:String(d.id), b1:String(a.id)}}); assert.strictEqual(d.status, 'new', 'agent : seulement ses commandes');
  assert.strictEqual(R('csAuto')(), 0, 'le regroupement automatique tourne sur les postes d\'encadrement'); }
ok(14, 'Suggestion confirmée / refusée, statistiques');

/* écran de la confirmatrice */
{ const {R, order}=world(); const a=order({ago:2}), b=order({address:'Autre adresse', items:[[2,5,30,12]]});
  const h=R('callScreenParts')(a).left; assert.match(h, /Autres commandes de ce client/); assert.match(h, new RegExp(b.ref)); assert.match(h, /Confirmer le regroupement/);
  R('csMerge')(a, [b], 'manual', 'x'); assert.match(R('kPane')(a), /Commandes regroupées/); assert.match(R('kPane')(b), /ne pas rappeler le client/); }
ok('+', 'Avertissement sur l\'écran d\'appel');
console.log('Regroupement des commandes : tous les tests passent');
