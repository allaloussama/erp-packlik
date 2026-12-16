// node tests/perf.js — performance des confirmatrices (assets/perf.js) : calculs sur des charges et des résultats différents.
const fs=require('fs'), vm=require('vm'), assert=require('assert');
const MIN=60e3, HOUR=3600e3, DAY=86400e3;
const ctx={console, Date, Math, JSON, Object, Array, Set, Map, String, Number, Infinity, URL:{}, Blob:function(){},
  AR:{}, MIN, HOUR, DAY, CONF_ST:['new','calling','unreach','callback'], DELIVERED_ST:['delivered','paid','closed'],
  FBY:{refused:{fr:'Refus du colis'}, address:{fr:'Adresse incorrecte'}, damaged:{fr:'Colis endommagé'}}, FAIL_REASONS:[],
  AGENTS:[2,3,4,5].map(id=>({id, name:'A'+id, active:true})), UBY:{}, SETTINGS:{}, S:{ui:{}, role:'admin'}, ORDERS:[], STATUS:{},
  MENUS:{admin:[['Commandes',[['confirmer']]]], manager:[['',[['classement']]]], agent:[['',[['perfs']]]]}, MENU_BASE:[['Commandes',[['confirmer']]]], ERP_VIEWS:{admin:{}, manager:{}, agent:{}}, A:{}, CH:{},
  t:s=>s, fmtPct:v=>(Math.round(v*10)/10)+' %', nf:String, esc:String, isoDay:ts=>{ const d=new Date(ts); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }};
ctx.AGENTS.forEach(a=>ctx.UBY[a.id]=a);
vm.createContext(ctx); vm.runInContext(fs.readFileSync(__dirname+'/../assets/perf.js','utf8'), ctx);
const R=c=>vm.runInContext(c, ctx), pfCalc=R('pfCalc'), pfBusy=R('pfBusy'), pfCfg=R('pfCfg'), pfAlerts=R('pfAlerts'), pfLive=R('pfLive'), pfTeam=R('pfTeam'), pfInsights=R('pfInsights');
const near=(a,b,m)=>assert.ok(Math.abs(a-b)<0.01, m+' : '+a+' ≠ '+b);
const ok=m=>console.log('ok  '+m);

const T0=new Date(2026,10,30,9,0).getTime(); // lundi 30 novembre 2026, 9 h
const EV=[], O=[]; let oid=100;
const ev=(at, uid, id, type, data={}, src='manual')=>EV.push({at, uid, oid:id, type, src, data});
const order=(x)=>{ const o={id:++oid, ref:'PK-'+oid, created:x.at, status:x.status||'toprep', agentId:x.agent||null, attempts:(x.att||[]).map(r=>({reason:r})), calls:x.calls??1, cancelReason:x.reason||''}; O.push(o); return o; };
const decide=(o, uid, at, type='confirm')=>{ ev(at, uid, o.id, 'contact', {res:type==='confirm'?'toprep':'cancelled', ph:'conf'}); ev(at, uid, o.id, type, type==='reject'? {reason:o.cancelReason} : {}); };

/* Sara (2) : rapide, rappels à l'heure, peu de retours (dont 3 « colis endommagé » = cause externe) */
for(let i=0;i<25;i++){ const t=T0+i*HOUR, o=order({at:t, agent:2, status:i<20?'delivered':'returned', att:i<20?[]:[i<23?'damaged':'refused']});
  ev(t+MIN, 1, o.id, 'assign', {from:null, to:2});
  if(i<10){ ev(t+10*MIN, 2, o.id, 'contact', {res:'unreach', ph:'conf'}); ev(t+10*MIN, 2, o.id, 'fu', {due:t+40*MIN}); ev(t+50*MIN, 2, o.id, 'contact', {res:'toprep', ph:'conf', due:t+40*MIN}); ev(t+50*MIN, 2, o.id, 'confirm'); }
  else decide(o, 2, t+10*MIN);
  if(i===12){ ev(t+11*MIN, 2, o.id, 'contact', {res:'toprep', ph:'conf', dup:1}); ev(t+12*MIN, 2, o.id, 'reject', {reason:'Prix', after:true}); ev(t+13*MIN, 2, o.id, 'confirm'); } // confirmée deux fois
}
/* Lina (3) : lente (2 h), rappels en retard ou déplacés sans appel, 6 retours « adresse incorrecte » */
const L0=T0+2*DAY;
for(let i=0;i<20;i++){ const t=L0+i*HOUR, conf=i<12, o=order({at:t, agent:3, status:conf? (i<6?'delivered':'returned') : 'cancelled', att:conf && i>=6? ['address'] : [], reason:conf?'':'Refus'});
  ev(t, 1, o.id, 'assign', {from:null, to:3});
  if(i<5){ ev(t+2*HOUR, 3, o.id, 'contact', {res:'unreach', ph:'conf'}); ev(t+2*HOUR, 3, o.id, 'fu', {due:t+3*HOUR}); decide(o, 3, t+5*HOUR, conf?'confirm':'reject'); }
  else if(i<10){ ev(t+2*HOUR, 3, o.id, 'contact', {res:'unreach', ph:'conf'}); ev(t+2*HOUR, 3, o.id, 'fu', {due:t+3*HOUR}); ev(t+6*HOUR, 3, o.id, 'fu', {due:t+30*HOUR}); decide(o, 3, t+31*HOUR, conf?'confirm':'reject'); }
  else decide(o, 3, t+2*HOUR, conf?'confirm':'reject');
}
{ const t=L0, o=order({at:t, agent:3, status:'cancelled', reason:'Doublon'}); ev(t, 1, o.id, 'assign', {to:3}); decide(o, 3, t+MIN, 'reject'); } // doublon : exclu
/* rappel programmé par Lina, commande transférée à Nora avant l'heure : le rappel est à la charge de Nora */
const V=order({at:L0, agent:4}); ev(L0, 1, V.id, 'assign', {to:3}); ev(L0+5*MIN, 3, V.id, 'contact', {res:'unreach', ph:'conf'}); ev(L0+5*MIN, 3, V.id, 'fu', {due:L0+60*MIN});
ev(L0+30*MIN, 1, V.id, 'assign', {from:3, to:4}); decide(V, 4, L0+65*MIN);
/* Nora (4) : trop peu de commandes ; une annulée puis confirmée (changement de décision) */
for(let i=0;i<3;i++){ const t=T0+4*DAY+i*HOUR, o=order({at:t, agent:4}); ev(t, 1, o.id, 'assign', {to:4}); if(i===0) decide(o, 4, t+5*MIN, 'reject'); decide(o, 4, t+9*MIN); }
/* Mounia (5) : attribution d'origine gardée malgré la relance de Sara ; transfert avant le délai ; commande jamais appelée ; panne */
const M0=T0+5*DAY, X=order({at:M0, agent:5, status:'delivered', att:['unreach']}); ev(M0, 1, X.id, 'assign', {to:5}); decide(X, 5, M0+5*MIN);
ev(M0+DAY, 2, X.id, 'contact', {res:'outfor', ph:'liv'});
const Y=order({at:M0, agent:4}); ev(M0, 1, Y.id, 'assign', {to:5}); ev(M0+10*MIN, 1, Y.id, 'assign', {from:5, to:4}); decide(Y, 4, M0+15*MIN);
const Z=order({at:M0, agent:5, status:'new', calls:0}); ev(M0, 1, Z.id, 'assign', {to:5});
const W=order({at:M0+HOUR, agent:5}); ev(M0+HOUR, 1, W.id, 'assign', {to:5}); decide(W, 5, M0+HOUR+70*MIN);
ctx.SETTINGS.perf={outages:[{from:M0+HOUR, to:M0+2*HOUR}]};
/* commande regroupée : exclue partout */
const G=order({at:T0, agent:2, status:'merged'}); ev(T0, 1, G.id, 'assign', {to:2}); decide(G, 2, T0+MIN);
ctx.ORDERS=O;

/* délais en temps de travail */
{ const cfg=pfCfg(), F=new Date(2026,11,4,16,0).getTime(); // vendredi 16 h
  assert.strictEqual(pfBusy(cfg, 9, F, F+3*HOUR), 3*HOUR);
  cfg.sched={9:{days:[1,2,3,4,5], start:'08:00', end:'17:00'}};
  assert.strictEqual(pfBusy(cfg, 9, F, F+65*HOUR), 2*HOUR, 'ven. 16 h → lun. 9 h = 1 h + 1 h');
  cfg.outages=[{from:F+30*MIN, to:F+2*HOUR}];
  assert.strictEqual(pfBusy(cfg, 9, F, F+65*HOUR), 90*MIN, 'panne déduite, seulement pendant l\'horaire');
  ok('délais : horaire configuré (week-end non compté) et pannes déduites'); }

const from=T0-HOUR, to=T0+10*DAY, now=T0+12*DAY, cfg=pfCfg(), cur=pfCalc(EV, O, from, to, now, cfg), U=cur.U;
const S2=U[2], S3=U[3], S4=U[4], S5=U[5];
// Sara
assert.deepStrictEqual([S2.conf, S2.rej, S2.processed, S2.assigned.size], [25, 0, 25, 25]);
assert.deepStrictEqual([S2.R.speed.n, S2.R.speed.d, S2.R.compl.n, S2.R.compl.d], [25, 25, 25, 25]);
assert.deepStrictEqual([S2.fuOn, S2.fuDue, S2.dups], [10, 10, 1]);
assert.deepStrictEqual([S2.deliv, S2.ret, S2.retBlame, S2.retExt], [20, 5, 2, 3]);
near(S2.R.deliv.v, 20/22*100, 'livraison réussie hors causes externes'); near(S2.R.delivRaw.v, 80, 'livraison brute');
near(S2.score, (25*100+20*100+20*100+25*(20/22*100)+10*100)/100, 'score Sara');
assert.strictEqual(S2.contacts, 25+10+1, 'tentatives : doublon non compté ; la 2e confirmation (sans appel distinct) compte pour une tentative'); assert.strictEqual(S2.interv, 1, 'relance de livraison comptée à part');
assert.strictEqual(pfMed(S2.tFirst), 9*MIN);
ok('Sara : 25/25 confirmées (une confirmée deux fois = une), 25/25 dans le délai, rappels 10/10, livraison 20/22, doublon gardé non compté');
function pfMed(a){ return R('pfMed')(a); }
// Lina
assert.deepStrictEqual([S3.conf, S3.rej, S3.processed], [12, 8, 20], 'doublon exclu');
assert.deepStrictEqual([S3.R.speed.n, S3.R.speed.d], [1, 21], 'seule la commande V est appelée dans le délai');
assert.deepStrictEqual([S3.fuOn, S3.fuDone, S3.fuDue], [0, 10, 15], '5 rappels en retard, 5 déplacés sans appel, 5 faits 1 h après');
assert.deepStrictEqual([S3.deliv, S3.retBlame, S3.rReasons.address], [6, 6, 6]);
assert.ok(!S3.R.fu.ok || S3.R.fu.v===0);
near(S3.score, (25*60+20*(1/21*100)+20*0+25*50+10*100)/100, 'score Lina');
ok('Lina : 12/20 confirmées, 1/21 dans le délai, rappels 0/15 à l\'heure, livraison 6/12 → score '+Math.round(S3.score));
// Nora
assert.deepStrictEqual([S4.conf, S4.rej, S4.flips.length], [5, 0, 1]);
assert.ok(S4.score===null && !S4.R.conf.ok && S4.missing.includes('conf'), 'données insuffisantes : pas de score');
assert.deepStrictEqual([S4.fuOn, S4.fuDue], [1, 1], 'rappel transféré : à la charge de la nouvelle détentrice');
ok('Nora : 5 commandes → « Données insuffisantes », pas de score ; changement de décision repéré ; rappel transféré à sa charge');
// Mounia
assert.deepStrictEqual([S5.cohort, S5.deliv, S5.unreachO], [2, 1, 1], 'livraison de X attribuée à Mounia malgré la relance de Sara');
assert.deepStrictEqual([S5.slaN, S5.slaD, S5.unatt, S5.compN, S5.compD], [2, 3, 1, 2, 3], 'Y transférée avant le délai : non comptée ; Z jamais appelée ; W dans le délai grâce à la panne');
ok('Mounia : attribution d\'origine gardée, transfert avant délai non compté, commande sans appel comptée, panne déduite');

// équipe, période précédente, alertes, analyses
const prevEV=[]; for(let i=0;i<20;i++){ const t=T0-5*DAY+i*HOUR, o=order({at:t, agent:3}); prevEV.push({at:t, uid:1, oid:o.id, type:'assign', src:'manual', data:{to:3}}, {at:t+5*MIN, uid:3, oid:o.id, type:'confirm', src:'manual', data:{}}); }
const all=EV.concat(prevEV), cur2=pfCalc(all, O, from, to, now, cfg), prev=pfCalc(all, O, from-(to-from)-1, from-1, now, cfg);
assert.strictEqual(prev.U[3].R.conf.v, 100);
const live=pfLive(O, all, cfg, now), ids=[2,3,4,5];
assert.deepStrictEqual([live[5].pending, live[5].late.length], [1, 1]);
const al=pfAlerts(cur2, prev, live, ids, cfg).map(a=>a[1]+':'+a[2]);
assert.ok(al.some(a=>a.startsWith('3:Baisse du taux de confirmation')), 'baisse 100 % → 60 %');
assert.ok(al.some(a=>a.startsWith('3:Taux d\'annulation élevé')) && al.some(a=>a.startsWith('5:1 commande(s) non appelée(s)')));
assert.ok(!al.some(a=>a.startsWith('2:')), 'aucune alerte pour Sara');
const team=pfTeam(ids.map(id=>cur2.U[id]), cfg, from, now);
assert.strictEqual(team.conf, 25+12+5+2) ; assert.strictEqual(team.R.conf.d, team.processed);
const ins=pfInsights(cur2, team, live, ids, cfg).map(x=>x[1]+' '+x[2]);
assert.ok(ins.some(x=>x.startsWith('Meilleur taux de confirmation A2 : 100 % (25 / 25)')), ins.join('\n'));
assert.ok(ins.some(x=>x.startsWith('Accompagnement conseillé : A3')));
ok('équipe (somme des compteurs), comparaison avec la période précédente, alertes et analyses chiffrées');
console.log('\nTous les tests de performance passent.');
