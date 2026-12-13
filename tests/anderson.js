// node tests/anderson.js — module Paiements Anderson (assets/anderson.js) : lecture PDF / Excel / CSV, rapprochement,
// colis découpés, coût fournisseur par colis, règlement. Les 17 scénarios demandés + l'intégration avec Fournisseurs.
// tests/fixtures/anderson-636762.json = positions du texte de la vraie décharge 636762 (pdf.js), noms et téléphones remplacés.
const fs=require('fs'), vm=require('vm'), zlib=require('zlib'), assert=require('assert');
const read=f=>fs.readFileSync(__dirname+'/../assets/'+f,'utf8').replace(/\r\n/g,'\n'); // checkout Windows (CRLF)
const grab=(src,n)=>{ const i=src.indexOf('function '+n+'('); return src.slice(i, src.indexOf('\n}\n', i)+2); };
const line=(src,start)=>{ const i=src.indexOf(start); return src.slice(i, src.indexOf('\n', i)); };
const plus=read('erp-plus.js'), app=read('app.js');
const eq=(a,b,m)=>assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b, m); // objets créés dans le contexte vm

function world(){
  const F={}, toasts=[];
  const ctx={F, toasts, console, URL, TextDecoder, TextEncoder, Response, Blob, DecompressionStream, queueMicrotask, Date, Math, JSON, Object, Array, Set, String, Number, isFinite, Promise,
    S:{ui:{}, role:'admin'}, ORDERS:[], PBY:{}, SUPPLIERS:[{id:1, name:'Fournisseur A'}, {id:2, name:'Fournisseur B'}], SUP_PAYMENTS:[], ANDERSON:[], DHD_PAYMENTS:[], CBX:{reserve:{balance:100000}},
    MENUS:{admin:[['',[['fournisseurs','factory','Fournisseurs']]]]}, MENU_BASE:[['',[['fournisseurs','factory','Fournisseurs']]]], ERP_VIEWS:{admin:{}}, A:{}, CH:{}, IN:{}, AR:{}, EN:{},
    t:s=>s, esc:s=>String(s??''), nf:n=>String(Math.round(n)), dzd:n=>Math.round(n)+' DZD', fDate:()=>'', fDT:()=>'', ic:()=>'', card:(a,b)=>b, kpi:(l,v)=>l+':'+v, erpShell:(p,t,s,b)=>b, emptyRow:()=>'',
    openModal:()=>{}, modalTpl:()=>'', closeModal:()=>{}, toast:(m,k)=>toasts.push([m,k]), log:()=>{}, hist:(o,a)=>(o.history||(o.history=[])).push(a), val:id=>F[id]??'', render:()=>{},
    route:()=>({parts:[], q:{}}), cashMove:(b,a)=>{ ctx.CBX[b].balance+=a; }, me:()=>({name:'Admin'}), seesCost:()=>true, downloadCSV:()=>{}, uid:()=>Math.random().toString(36).slice(2), isoDay:()=>'2026-12-11',
    stName:s=>s, orderTotal:o=>o.total||0, dhdFeeOf:()=>500, setStatus:(o,st)=>{ o.status=st; }, document:{addEventListener(){}, querySelectorAll:()=>[]}, PRODUCTS:[], CBY:{}, docCo:()=>({name:'PACKLIK', address:'', phone:'', color:'#FD6400', footer:''}), location:{href:'http://x/', hash:''}, prompt:()=>'erreur de fichier'};
  vm.createContext(ctx);
  vm.runInContext([grab(app,'expand'), 'const supOf = pid => (PBY[pid]||{}).supplierId || 1;', 'const supName = id => (SUPPLIERS.find(s=>s.id===id)||{}).name || "—";',
    line(plus,'const SHIP_ROAD'), line(plus,'const supShareOf'), line(plus,'const supPaidFor'), line(plus,'function supStateOf('), line(plus,'const supOrders'), grab(plus,'supBalanceOf'),
    grab(plus,'dechargeParse'), grab(plus,'dechargeMatch'), grab(plus,'dhdPayCalc'), grab(plus,'dechargeApply'), read('anderson.js')].join('\n'), ctx);
  const R=c=>vm.runInContext(c, ctx);
  R(`[{id:1,name:'Barquette',cost:50},{id:2,name:'Couvercle',cost:20},{id:3,name:'Sac',cost:0},{id:4,name:'Boîte',cost:100,supplierId:2}].forEach(p=>{ PBY[p.id]=p; PRODUCTS.push(p); })`);
  return {ctx, R, F, toasts};
}
const O=(id, ref, tracking, items, extra)=>({id, ref, tracking, items:items.map(([pid,q])=>({pid,q,cost:0})), status:'transit', times:{}, history:[], ...extra});
// tableau → décharge (Excel/CSV) : en-tête du paiement, colonnes dans un autre ordre que le PDF
const sheet=(ext, day, rows)=>[[`#${ext} ${day} ${rows.length} ${rows.reduce((s,r)=>s+r[2]-r[3],0)} DA PACKLIK`], [], ['Net','Tracking','Montant','Tarif livraison','Réference','Commission recouvrement'],
  ...rows.map(([tr,ref,m,fee])=>[m-fee, tr, m, fee, ref, 0])];
const csv=rows=>rows.map(r=>r.join(';')).join('\n');

(async()=>{
/* 1, 3, 16 — PDF réel : 20 colis, références vides, noms arabes et cellules sur deux lignes, Net décalé du dernier colis */
{ const {R}=world(), items=require('./fixtures/anderson-636762.json'), p=R('andParsePdf')(items);
  eq([p.head.ext, p.head.day, p.head.count, p.head.net, p.head.sender], ['636762','2026-12-02',20,102000,'PACKLIK']);
  assert.strictEqual(p.rows.length, 20);
  eq(p.tot, {montant:116350, liv:13200, surf:0, sms:0, com:0, tpoids:1150, stock:0, net:102000});
  const r=k=>p.rows.find(x=>x.track===k);
  eq([r('ECVCPA26112810289023').ref, r('ECVCPA26112810289023').montant, r('ECVCPA26112810289023').liv, r('ECVCPA26112810289023').tpoids, r('ECVCPA26112810289023').net, r('ECVCPA26112810289023').fee], ['PK-1013',8800,810,100,7890,910]);
  assert.strictEqual(p.rows.filter(x=>!x.ref).length, 4, '4 références vides');
  assert.strictEqual(r('ECVCPA26112610255342').wilaya+' / '+r('ECVCPA26112610255342').commune, 'Tizi Ouzou / Draa Ben Khedda', 'cellules sur deux lignes');
  assert.strictEqual(r('ECVCPA26112910321129').ref, 'PK-1068-1');
  assert.strictEqual(r('ECVCPA26113010347974').net, 5850, 'Net du dernier colis décalé au-dessus de sa ligne');
  assert.ok(p.rows.every(x=>!x.bad.length) && R('andChecks')({head:p.head, tot:p.tot, rows:p.rows, warn:[]}).every(c=>c[0]), 'tous les totaux se recoupent');
  // lettres arabes de présentation (pdf.js) → texte arabe normal
  const it=(s,x,y,w)=>({p:1,s,x,y,w:w||20}), hd=[it('Tracking',54,644,32),it('Reference',105,644,30),it('Déstinataire',142,644,42),it('Montant',322,644,28),it('Net',548,644,12)];
  const q=R('andParsePdf')([...hd, it('ECVCPA26112910312442',30,427,70), it('PK-1032',107,427,22), it('ﻟﻮﻧﻴﺲ',150,431,20), it('أﺣﻼم',150,424,18), it('4830',325,427,16), it('4350',545,427,16)]);
  assert.strictEqual(q.rows[0].name, 'لونيس أحلام'); }
console.log('1, 3, 16. PDF (positions réelles) : OK');

/* 2 — Excel .xlsx (zip), CSV et .xls HTML : colonnes dans un autre ordre */
{ const {R}=world(), rows=[['ECVA11111111','PK-1',3000,500],['ECVA22222222','',2000,400]];
  const tab=sheet('636999','2026-12-05',rows), strs=[], si=v=>{ let i=strs.indexOf(v); if(i<0){ strs.push(v); i=strs.length-1; } return i; };
  const col=j=>String.fromCharCode(65+j), xml=`<worksheet><sheetData>${tab.map((r,i)=>`<row r="${i+1}">${r.map((v,j)=>typeof v==='number'? `<c r="${col(j)}${i+1}"><v>${v}</v></c>` : `<c r="${col(j)}${i+1}" t="s"><v>${si(v)}</v></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const zip=files=>{ const parts=[], cd=[]; let off=0;
    Object.entries(files).forEach(([name,txt],k)=>{ const data=Buffer.from(txt), store=k%2===1, comp=store? data : zlib.deflateRawSync(data), nb=Buffer.from(name), lh=Buffer.alloc(30), ch=Buffer.alloc(46);
      lh.writeUInt32LE(0x04034b50,0); lh.writeUInt16LE(store?0:8,8); lh.writeUInt32LE(comp.length,18); lh.writeUInt32LE(data.length,22); lh.writeUInt16LE(nb.length,26);
      ch.writeUInt32LE(0x02014b50,0); ch.writeUInt16LE(store?0:8,10); ch.writeUInt32LE(comp.length,20); ch.writeUInt32LE(data.length,24); ch.writeUInt16LE(nb.length,28); ch.writeUInt32LE(off,42);
      parts.push(lh,nb,comp); cd.push(ch,nb); off+=30+nb.length+comp.length; });
    const c=Buffer.concat(cd), end=Buffer.alloc(22); end.writeUInt32LE(0x06054b50,0); end.writeUInt16LE(cd.length/2,8); end.writeUInt16LE(cd.length/2,10); end.writeUInt32LE(c.length,12); end.writeUInt32LE(off,16);
    return Buffer.concat([...parts,c,end]); };
  const sheetXml=xml; const ssXml=`<sst>${strs.map(s=>`<si><t>${s.replace(/&/g,'&amp;')}</t></si>`).join('')}</sst>`;
  const b=zip({'xl/worksheets/sheet1.xml':sheetXml, 'xl/sharedStrings.xml':ssXml});
  const f=buf=>({arrayBuffer:async()=>buf.buffer.slice(buf.byteOffset, buf.byteOffset+buf.length)});
  const x=await R('andReadFile')(f(b));
  eq([x.fmt, x.head.ext, x.head.count, x.head.net, x.rows.length], ['xlsx','636999',2,4100,2]);
  eq([x.rows[0].track, x.rows[0].ref, x.rows[0].montant, x.rows[0].liv, x.rows[0].net, x.rows[0].fee], ['ECVA11111111','PK-1',3000,500,2500,500]);
  const c=await R('andReadFile')(f(Buffer.from('﻿'+csv(tab).replace('3000','"3 000,00"'))));
  eq([c.fmt, c.rows[0].montant, c.rows[1].ref, c.rows[1].net], ['csv',3000,'',1600]);
  const h=await R('andReadFile')(f(Buffer.from('<table>'+tab.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</table>')));
  eq([h.fmt, h.rows.length, h.rows[1].track], ['xls',2,'ECVA22222222']);
  await assert.rejects(R('andReadFile')(f(Buffer.from([0xd0,0xcf,0x11,0xe0]))), /Excel 97-2003/); }
console.log('2. Excel / CSV / .xls HTML : OK');

/* 4–6, 10, 11, 15, 17 — import du PDF réel avec des commandes de l'ERP */
{ const {ctx, R, F, toasts}=world();
  ctx.ORDERS.push(
    O(1,'PK-1013','ECVCPA26112810289023',[[1,10],[2,10]]),                                  // 4. un colis
    O(2,'PK-1068','ECVCPA26112910321129',[[1,30],[2,6]], {parcels:[                         // 5. découpée dans l'ERP
      {n:1, tracking:'ECVCPA26112910321129', items:[{pid:1,q:10},{pid:2,q:2}]}, {n:2, tracking:'ECVCPA26112910321132', items:[{pid:1,q:10},{pid:2,q:2}]}, {n:3, tracking:'ECVCPA26112910321135', items:[{pid:1,q:10},{pid:2,q:2}]}]}),
    O(3,'PK-9001','ECVCPA26112110123258',[[1,4]]),                                           // 3. référence vide : retrouvée par le suivi
    O(4,'PK-1106','ECVCPA26113010347974',[[1,4],[2,4]]),                                     // 6. découpée chez Anderson
    O(5,'PK-1024','ECVCPA99999999999999',[[1,1]]),                                           // 11. réf. PK-1024 ≠ commande du suivi
    O(6,'PK-1052','ECVCPA26112810293613',[[1,2]]));                                          // 11. le suivi de PK-1024 appartient à PK-1052
  // 6. le second colis créé chez Anderson est déclaré dans « Colis découpés » : la commande n'est plus « un seul colis »
  R('S.ui.and.al={d:null, i:null, oid:4, track:"", ref:"", cand:[]}'); Object.assign(F, {alTrk:'ECVA-ANDERSON-2', alq_0:'5', alq_1:'0'}); R('A.andAlSave()');
  assert.ok(!ctx.ORDERS[3].andAlloc, '6. plus que la commande : refusé'); assert.match(toasts.pop()[0], /supérieures à la commande/);
  F.alq_0='2'; F.alq_1='2'; R('A.andAlSave()');
  eq(JSON.parse(JSON.stringify(ctx.ORDERS[3].andAlloc)), {'ECVA-ANDERSON-2':[{pid:1,q:2},{pid:2,q:2}]});
  const p=R('andParsePdf')(require('./fixtures/anderson-636762.json'));
  R('andDraft')(p, 'payment-10-millions.pdf');
  const ev=()=>R('andEval(S.ui.and.draft.rows, "AND-636762")'), st=k=>{ const e=ev(), i=p.rows.findIndex(r=>r.track===k); return e[i]; };
  eq([st('ECVCPA26112810289023').st, st('ECVCPA26112810289023').cost], ['ok', 10*50+10*20], '4. un colis = la commande');
  eq(['ECVCPA26112910321129','ECVCPA26112910321132','ECVCPA26112910321135'].map(k=>st(k).cost), [540,540,540], '5. chaque colis ERP a son coût, pas celui de la commande');
  eq([st('ECVCPA26112110123258').st, st('ECVCPA26112110123258').o.ref], ['ok','PK-9001'], '3. référence vide : rapproché par le suivi');
  assert.strictEqual(st('ECVCPA26112510222441').st, 'unmatched', '10. suivi inconnu, référence vide');
  assert.strictEqual(st('ECVCPA26113010347974').st, 'alloc', '6. colis d\'une commande découpée chez Anderson : contenu à saisir');
  assert.strictEqual(st('ECVCPA26112810293613').st, 'conflict', '11. référence et suivi sur deux commandes');
  // 17. totaux qui ne se recoupent pas : confirmation bloquée sans « J'ai vérifié les écarts »
  const net0=R('S.ui.and.draft.rows[0].net'); R('S.ui.and.draft.rows[0].net=999');
  R('A.andConfirm()'); assert.strictEqual(ctx.ANDERSON.length, 0); assert.match(toasts.pop()[0], /vérifié les écarts/);
  R(`S.ui.and.draft.rows[0].net=${net0}`); R('A.andConfirm()');
  const d=ctx.ANDERSON[0], c=R('andCalc')(d);
  eq([d.id, d.status, c.montant, c.fee, c.net, c.delivered], ['AND-636762','confirmed',116350,14350,102000,20]);
  assert.strictEqual(c.cost, 700+540*3+200, 'coût = colis rapprochés seulement');
  eq([c.margin, c.cash], [116350-c.cost, 102000-c.cost], 'marge brute et trésorerie restante');
  assert.ok(c.recon && c.open>0, 'lignes à résoudre → rapprochement requis');
  assert.ok(ctx.DHD_PAYMENTS.length===1 && ctx.DHD_PAYMENTS[0].ext==='636762' && ctx.ORDERS[0].status==='paid', 'versement comptable et commandes payées');
  // 11. conflit résolu par un choix explicite ; 6. contenu du colis Anderson saisi (le reste de la commande)
  const iC=d.rows.findIndex(r=>r.track==='ECVCPA26112810293613'); R(`A.andAlloc({dataset:{d:'AND-636762', i:'${iC}'}})`); R('S.ui.and.al.oid=6'); Object.assign(F, {alq_0:'2'}); R('A.andAlSave()');
  eq([d.rows[iC].st, d.rows[iC].cost], ['ok',100]);
  const iA=d.rows.findIndex(r=>r.track==='ECVCPA26113010347974'); R(`A.andAlloc({dataset:{d:'AND-636762', i:'${iA}'}})`);
  eq(R('andPrefill')(ctx.ORDERS[3], 'ECVCPA26113010347974', 'PK-1106'), [2,2], 'proposition = reste de la commande');
  Object.assign(F, {alq_0:'2', alq_1:'2'}); R('A.andAlSave()');
  eq([d.rows[iA].st, d.rows[iA].cost], ['ok',140]);
  // 15. même paiement importé deux fois
  R('andDraft')(R('andParsePdf')(require('./fixtures/anderson-636762.json')), 'copie.pdf'); R('A.andConfirm()');
  assert.strictEqual(ctx.ANDERSON.filter(x=>x.status==='confirmed').length, 1); assert.match(toasts.pop()[0], /déjà importé/);
  R('A.andCancel()'); eq(ctx.ANDERSON.map(x=>x.status), ['confirmed','cancelled'], 'import abandonné tracé, sans écriture financière');
  // annulation de l'import (correction) puis réimport : historique gardé
  R(`A.andVoid({dataset:{d:'AND-636762'}})`); assert.strictEqual(d.status, 'void');
  R('andDraft')(R('andParsePdf')(require('./fixtures/anderson-636762.json')), 'payment-10-millions.pdf'); R('A.andConfirm()');
  eq([d.status, d.prev.length, d.prev[0].reason], ['confirmed',1,'erreur de fichier']);
  // intégration Fournisseurs : la commande réglée ici n'est plus « à régler » commande par commande
  ctx.ORDERS[0].status='paid';
  assert.strictEqual(R('supStateOf')(ctx.ORDERS[0], 1), 'anderson');
  assert.strictEqual(R('supBalanceOf')(1).anderson, R('andCalc')(d).cost); }
console.log('4, 5, 6, 10, 11, 15, 17. Rapprochement, découpage, doublon de paiement, écarts : OK');

/* 7–9, 12–14 — colis livrés sur plusieurs paiements, doublon de suivi, paiements fournisseur, prix figés */
{ const {ctx, R, F, toasts}=world();
  ctx.ORDERS.push(O(1,'PK-2000','TA0000000001',[[1,4],[4,2]], {parcels:[{n:1, tracking:'TA0000000001', items:[{pid:1,q:4}]}, {n:2, tracking:'TB0000000002', items:[{pid:4,q:2}]}]}),
    O(2,'PK-2001','TC0000000003',[[3,1]]), O(3,'PK-2002','TD0000000004',[[1,1]], {supPaid:{1:'PF-101'}}));
  const imp=async(ext, day, rows)=>{ R('andDraft')(await R('andReadFile')({arrayBuffer:async()=>new TextEncoder().encode(csv(sheet(ext, day, rows))).buffer}), ext+'.csv'); };
  // 7. un seul colis livré ; 9. même suivi deux fois dans le fichier ; prix manquant ; fournisseur déjà payé par l'ancien règlement
  await imp('700001','2026-12-03',[['TA0000000001','PK-2000-1',3000,400],['TA0000000001','PK-2000-1',3000,400],['TC0000000003','PK-2001',1500,400],['TD0000000004','PK-2002',900,400]]);
  const e=R('andEval(S.ui.and.draft.rows, "AND-700001")').map(x=>x.st);
  eq(e, ['ok','dup','noprice','paidOld']);
  F.x=1; R('S.ui.and.draft.ack=true'); R('A.andConfirm()');
  const d1=ctx.ANDERSON[0]; let c=R('andCalc')(d1);
  eq(c.sup, {1:200}, '7. seul le colis 1 (4 × 50) est dû');
  // prix renseigné ensuite → recalcul
  ctx.PBY[3].cost=30; R(`A.andRefresh({dataset:{d:'AND-700001'}})`); c=R('andCalc')(d1);
  eq([d1.rows[2].st, c.cost], ['ok',230]);
  // 12. paiement partiel ; dépassement refusé
  Object.assign(F, {apS:'1', apA:'100', apD:'2026-12-04', apM:'Espèces', apR:'R-1', apN:''}); R(`A.andPaySave({dataset:{d:'AND-700001'}})`);
  c=R('andCalc')(d1); eq([c.paid, c.due, c.pay], [100,130,'partial']);
  F.apA='500'; R(`A.andPaySave({dataset:{d:'AND-700001'}})`); assert.match(toasts.pop()[0], /dépasse le reste/); assert.strictEqual(ctx.SUP_PAYMENTS.length, 1);
  // 13. paiement complet ; puis plus rien à payer
  F.apA='130'; R(`A.andPaySave({dataset:{d:'AND-700001'}})`); c=R('andCalc')(d1); eq([c.paid, c.due, c.pay], [230,0,'paid']);
  F.apA='1'; R(`A.andPaySave({dataset:{d:'AND-700001'}})`); assert.strictEqual(ctx.SUP_PAYMENTS.length, 2, 'pas de double paiement');
  eq([ctx.SUP_PAYMENTS[0].andId, ctx.SUP_PAYMENTS[0].ref, ctx.CBX.reserve.balance], ['AND-700001','R-1',100000-230]);
  // 14. prix d'achat modifié après le règlement : l'historique ne bouge pas
  ctx.PBY[1].cost=999; assert.strictEqual(R('andCalc')(d1).cost, 230);
  // 8. le colis 2 arrive dans un paiement suivant ; 9. le colis 1 déjà réglé est signalé, pas recompté
  await imp('700002','2026-12-08',[['TB0000000002','PK-2000-2',5000,600],['TA0000000001','PK-2000-1',3000,400]]);
  eq(R('andEval(S.ui.and.draft.rows, "AND-700002")').map(x=>[x.st, x.cost||0]), [['ok',200],['dupPrev',0]]);
  R('S.ui.and.draft.ack=true'); R('A.andConfirm()');
  const d2=ctx.ANDERSON.find(x=>x.id==='AND-700002');
  eq([R('andCalc')(d2).sup, R('andAll')().sup], [{2:200}, {1:0, 2:200}], 'fournisseur B : colis 2 seulement ; solde global par fournisseur');
  // ajustement tracé
  Object.assign(F, {ajS:'2', ajA:'-50', ajR:'casse'}); R(`A.andAdj({dataset:{d:'AND-700002'}})`); R(`A.andAdjSave({dataset:{d:'AND-700002'}})`);
  eq([R('andCalc')(d2).cost, d2.audit.pop().note], [150, 'Fournisseur B · casse']);
  // annulation impossible une fois le fournisseur payé
  R(`A.andVoid({dataset:{d:'AND-700001'}})`); assert.strictEqual(d1.status, 'confirmed'); }
console.log('7, 8, 9, 12, 13, 14. Plusieurs paiements, doublons, règlement fournisseur, prix figés : OK');

/* Colis hors ERP ajoutés à la main + relevé fournisseur PDF / Excel (scénarios M1–M12) */
{ const {ctx, R, F, toasts}=world();
  ctx.ORDERS.push(O(1,'PK-3000','TA0000000001',[[1,2]]), O(2,'PK-3001','TR0000000009',[[1,1]], {status:'returned'}));
  R('andDraft')(await R('andReadFile')({arrayBuffer:async()=>new TextEncoder().encode(csv(sheet('800001','2026-12-12',[
    ['TA0000000001','PK-3000',3000,400], ['TX0000000002','',4000,500], ['TX0000000003','',2000,300], ['TX0000000004','',300,300], ['TR0000000009','PK-3001',1000,300]]))).buffer}), 'm.csv');
  R('S.ui.and.draft.ack=true'); R('A.andConfirm()');
  const d=ctx.ANDERSON[0], at=()=>d.rows.map(r=>r.st), nOrders=ctx.ORDERS.length, last=()=>toasts.pop()[0];
  d.rows[3].montant=0; // colis retourné : rien encaissé
  eq(at(), ['ok','unmatched','unmatched','unmatched','review']);
  // M1–M4 : un colis, plusieurs produits, un du catalogue (prix repris), un hors catalogue (prix saisi)
  R("A.andMan({dataset:{d:'AND-800001', i:'1'}})"); const M=()=>ctx.S.ui.and.man;
  eq([M().ref, M().L.length], ['',1]);
  M().L=[{name:'Barquette', q:3, cost:0}, {name:'Carton spécial', q:2, cost:75}];
  assert.ok(R('andManMatch')(M()), 'M3. produit du catalogue reconnu'); eq([M().L[0].pid, M().L[0].cost, M().L[1].pid], [1,50,null], 'M3–M4. prix d\'achat repris, produit libre gardé');
  M().ref='EXT-77'; M().name='Client hors ERP'; R('A.andManSave()');
  const r=d.rows[1];
  eq([r.st, r.cost, r.orderId||null, r.track, r.manual.ref, r.manual.by, r.lines.map(l=>[l.name,l.q,l.cost,l.sid])], ['manual',300,null,'TX0000000002','EXT-77','Admin',[['Barquette',3,50,1],['Carton spécial',2,75,1]]]);
  assert.strictEqual(ctx.ORDERS.length, nOrders, 'M1. aucune commande créée');
  let c=R('andCalc')(d); eq([c.erp, c.man, c.cost, c.manN, c.cash], [100,300,400,1,c.net-400], 'M1. coût ERP + manuel');
  // M5 : modification avant règlement — ancienne version gardée
  R("A.andMan({dataset:{d:'AND-800001', i:'1'}})"); M().L[1].cost=80; R('A.andManSave()');
  eq([r.cost, r.manual.hist.length, r.manual.hist[0].cost, r.manual.updBy], [310,1,300,'Admin']);
  assert.match(d.audit.at(-1).note, /300 DZD → 310 DZD/);
  // M6 : n° de suivi connu de l'ERP → « Rattacher », pas de saisie manuelle ; doublon dans un autre paiement
  ctx.ORDERS.push(O(3,'PK-3002','TX0000000003',[[2,1]])); R("A.andMan({dataset:{d:'AND-800001', i:'2'}})"); assert.match(last(), /existe dans la commande PK-3002/);
  R('andDraft')(await R('andReadFile')({arrayBuffer:async()=>new TextEncoder().encode(csv(sheet('800002','2026-12-13',[['TX0000000002','',4000,500]]))).buffer}), 'n.csv');
  assert.strictEqual(R('andEval(S.ui.and.draft.rows, "AND-800002")')[0].st, 'dupPrev', 'M6. même suivi dans un autre paiement : signalé');
  R('S.ui.and.draft.ack=true'); R('A.andConfirm()');
  R("A.andMan({dataset:{d:'AND-800002', i:'0'}})"); assert.match(last(), /Non rapproché/);
  // M10 : une commande ERP qui reçoit ensuite ce suivi ne le recompte pas
  ctx.ORDERS.push(O(4,'PK-3003','TX0000000002',[[1,9]])); R("A.andRefresh({dataset:{d:'AND-800001'}})");
  eq([r.st, d.rows[2].st, R('andCalc')(d).cost], ['manual','ok',100+310+20], 'M10. compté une seule fois (TX…03 rattaché à PK-3002 au recalcul)');
  R('S.ui.and.al={d:null, i:null, oid:4, track:"TX0000000002", ref:"", cand:[]}'); Object.assign(F, {alTrk:'TX0000000002', alq_0:'1'}); R('A.andAlSave()'); assert.match(last(), /ajustement/);
  // M11 : colis non livré (retour, statut ERP retourné) : aucun coût payable
  R("A.andMan({dataset:{d:'AND-800001', i:'3'}})"); assert.match(last(), /sans encaissement/);
  R("A.andMan({dataset:{d:'AND-800001', i:'4'}})"); assert.match(last(), /Non rapproché/);
  c=R('andCalc')(d); assert.strictEqual(c.cost, 430, 'M11. retour et commande retournée exclus');
  // M7 : relevé PDF (HTML imprimé) — colis ERP et manuels, reste à payer
  const html=R('andStmtHtml')(d, 1);
  for(const x of ['TA0000000001','TX0000000002','PK-3000','EXT-77','Client hors ERP','Carton spécial','>ERP<','>MANUAL<','430 DZD']) assert.ok(html.includes(x), 'M7. PDF : '+x);
  assert.ok(!html.includes('TR0000000009') && !html.includes('TX0000000004'), 'M7. colis non payables absents');
  // M8–M9 : classeur Excel (2 feuilles, formules, filtre) ; totaux = tableau de bord
  const xb=R('andXlsxBuild')(d), z=await R('andUnzip')(xb.buffer);
  eq(Object.keys(z).sort(), ['[Content_Types].xml','_rels/.rels','xl/_rels/workbook.xml.rels','xl/styles.xml','xl/workbook.xml','xl/worksheets/sheet1.xml','xl/worksheets/sheet2.xml']);
  for(let p=0, n=0; n<7; n++){ const v=new DataView(xb.buffer), nl=v.getUint16(p+26,true), sz=v.getUint32(p+18,true), data=xb.subarray(p+30+nl, p+30+nl+sz);
    assert.strictEqual(v.getUint32(p+14,true), zlib.crc32(data), 'CRC du zip'); p+=30+nl+sz; }
  const s1=await z['xl/worksheets/sheet1.xml'](), s2=await z['xl/worksheets/sheet2.xml'](), cell=(x,ref)=>(x.match(new RegExp('<c r="'+ref+'"[^>]*>(?:<f>([^<]*)</f>)?<v>([^<]*)</v>'))||[]).slice(1);
  eq([cell(s1,'B11'), cell(s1,'B12'), cell(s1,'B14'), cell(s1,'B15'), cell(s1,'B16'), cell(s1,'B17')],
     [["SUMIFS('Détail produits'!J2:J5,'Détail produits'!E2:E5,&quot;ERP&quot;)",'120'], ["SUMIFS('Détail produits'!J2:J5,'Détail produits'!E2:E5,&quot;MANUAL&quot;)",'310'], ['B11+B12+B13','430'], [null,'0'], ['B14-B15','430'], ['B10-B14', String(c.net-430)]]);
  assert.ok(s2.includes('<autoFilter ref="A1:K5"/>') && s2.includes('state="frozen"') && s2.includes('<f>H3*I3</f><v>150</v>') && s2.includes('<f>SUBTOTAL(109,J2:J5)</f><v>430</v>') && s2.includes('Carton spécial') && s2.includes('>MANUAL<'), 'M8. détail : formules, total, filtre');
  assert.strictEqual(R('andAll')().sup[1], 430, 'M9. le solde fournisseur global reprend les colis manuels');
  // M12 : règlement commencé → la saisie manuelle ne se modifie plus (ajustement) ; le paiement reprend le colis manuel
  Object.assign(F, {apS:'1', apA:'200', apD:'2026-12-13', apM:'Espèces', apR:'', apN:''}); R("A.andPaySave({dataset:{d:'AND-800001'}})");
  const pf=ctx.SUP_PAYMENTS[0], ml=pf.lines.find(l=>l.track==='TX0000000002');
  eq([pf.orderIds, ml.orderId, ml.ref, ml.items.map(i=>i.name), pf.lines.reduce((s,l)=>s+l.amount,0)], [[1,3],null,'EXT-77',['Barquette','Carton spécial'],430]);
  R("A.andMan({dataset:{d:'AND-800001', i:'1'}})"); assert.match(last(), /ajustement/);
  assert.ok(!R('andLocked')(d, {track:'TZ0000000099'}), 'M12. un colis absent des paiements enregistrés reste modifiable');
  ctx.S.ui.and.man={d:'AND-800001', i:1, ref:'', name:'', note:'', sid:1, L:[{name:'X', q:1, cost:1}]}; R('A.andManSave()'); assert.match(last(), /ajustement/);
  eq([r.cost, R('andCalc')(d).due], [310,230], 'M12. rien modifié en silence'); }
console.log('M1–M12. Colis ajoutés manuellement, relevé PDF et Excel : OK');
})().catch(e=>{ console.error(e); process.exit(1); });
