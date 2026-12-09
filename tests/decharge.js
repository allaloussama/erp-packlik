// node tests/decharge.js — lecture d'une décharge EcoTrack collée depuis le PDF (dechargeParse / dechargeMatch d'assets/erp-plus.js)
const fs=require('fs'), assert=require('assert'), src=fs.readFileSync(__dirname+'/../assets/erp-plus.js','utf8');
const grab=n=>src.slice(src.indexOf('function '+n+'('), src.indexOf('\n}\n', src.indexOf('function '+n+'('))+2);
const ORDERS=[{id:1, ref:'PK-1013', tracking:'ECVCPA26112810289023'}, {id:2, ref:'PK-1068', tracking:'X', parcels:[{tracking:'ECVCPA26112910321129'},{tracking:'ECVCPA26112910321132'}]}];
eval(grab('dechargeParse')+grab('dechargeMatch')+';globalThis.P=dechargeParse;globalThis.M=dechargeMatch;');
const txt=`Réference Date Nombre de Colis Total Expéditeur
#636762 2026-12-02 20 102 000 DA PACKLIK
Tracking Reference Déstinataire Télephone Wilaya Commune Poids (Kg) Montant Tarif livraison Sur-facturation sms Commission recouvrement Tarif Poids stockage Net
ECVCPA26112110123258 Khadidja 0784208691 Naâma Mecheria 0.00 2400 900.00 0.00 0.00 0.00 0.00 0.00 1500
ECVCPA26112810289023 PK-1013 Khadidja
Djalem 0779108786 Relizane Oued Rhiou 10.00 8800 810.00 0.00 0.00 0.00 100.00 0.00 7890
ECVCPA26112910321129 PK-1068-1 marwen 0541200600 Sidi Bel
Abbès Sidi Bel Abbes 14.00 8760 810.00 0.00 0.00 0.00 300.00 0.00 7650
ECVCPA26112910321132 PK-1068-2 marwen 0541200600 Sidi Bel Abbès Sidi Bel Abbes 12.00 8360 810.00 0.00 0.00 0.00 200.00 0.00 7350
116350 13200 0 0 0 1150 0 102000`;
const d=P(txt), m=M(d);
assert.deepStrictEqual([d.ext,d.day,d.count,d.net], ['636762','2026-12-02',20,102000]);
assert.strictEqual(d.rows.length, 4);
assert.deepStrictEqual(d.rows[3], {track:'ECVCPA26112910321132', montant:8360, net:7350}); // dernière ligne : la ligne des totaux n'est pas prise pour le Net
assert.deepStrictEqual(m.found.map(f=>f.o.ref), ['PK-1013','PK-1068']); // les deux colis d'une commande découpée → une commande
assert.strictEqual(m.net, 7890+7650+7350);
assert.deepStrictEqual([m.unknown.map(r=>r.track), m.unknownNet], [['ECVCPA26112110123258'], 1500]);

// détail (+) de l'historique EcoTrack, avec la ligne du paiement au-dessus
const hist=`636762	2026-12-02 12:10:43	116350	14350	Retenu à la source	102000	Décharge
Tracking	Réference	Net recouvert
ECVCPA26112810289023	PK-1013	X Y	Oued Rhiou	Relizane	Emballage	10.00	2026-11-30 09:41:22	2026-11-30 11:16:13	8800
/	810	100	0	0	0	0	910	7890	Livraison	À domicile
ECVCPA26112910321129	PK-1068-1	Z	SBA	Sidi Bel Abbès	Emballage	14.00	2026-12-01 10:00:00	2026-12-02 09:00:00	8760
/	810	300	0	0	0	0	1110	7650	Livraison	À domicile`;
const h=P(hist);
assert.deepStrictEqual([h.ext,h.day,h.net], ['636762','2026-12-02',102000]);
assert.deepStrictEqual(h.rows.map(r=>[r.montant,r.net]), [[8800,7890],[8760,7650]]);
console.log('decharge: OK');

// versement : montant et net réels de la décharge (o.dhdReal) priment sur le total ERP et les frais estimés
{ const ORDERS=[{id:7, items:[{pid:1,q:2,cost:1000}], dhdReal:{montant:8300, net:7770}}, {id:8, items:[{pid:1,q:1,cost:500}]}];
  const orderTotal=()=>5080, dhdFeeOf=()=>600, supOf=()=>1;
  const c=eval('('+grab('dhdPayCalc').replace('function dhdPayCalc','function')+')')({orderIds:[7,8], gap:0});
  assert.deepStrictEqual([c.brut, c.fee, c.supTotal, c.profit], [8300+5080, 530+600, 2500, (7770+4480)-2500]); }
console.log('dhdPayCalc: OK');

// colis d'échange « -EXCH » : ligne à part, inconnue de l'ERP (ne se confond pas avec le colis d'origine)
{ const d=P(`ECVCPA26112810289023\tPK-1013\t8800\n/\t810\t0\t0\t0\t0\t0\t810\t7990\nECVCPA26112810289023-EXCH\t\t1100\n/\t620\t0\t0\t0\t0\t0\t620\t480`), m=M(d);
  assert.deepStrictEqual(d.rows.map(r=>[r.track,r.net]), [['ECVCPA26112810289023',7990],['ECVCPA26112810289023-EXCH',480]]);
  assert.deepStrictEqual([m.net, m.unknownNet], [7990, 480]); }
console.log('EXCH: OK');

// enregistrement : commande découpée sur deux décharges, n° de transaction saisi par erreur sur un autre versement
{ const DHD_PAYMENTS=[{id:'VDHD-2260', ext:'644302', orderIds:[3], gap:0}, {id:'VDHD-2261', orderIds:[1,2], gap:0}];
  const ORDERS=[{id:1, ref:'PK-1', status:'paid', tracking:'ECVA11111111', parcels:[{tracking:'ECVA11111111'},{tracking:'ECVA22222222'}], items:[{pid:1,q:1,cost:1000}], times:{}},
                {id:2, ref:'PK-2', status:'transit', tracking:'ECVA33333333', items:[{pid:1,q:1,cost:500}], times:{}},
                {id:3, ref:'PK-3', status:'paid', tracking:'PKL-1', items:[], times:{}}];
  const orderTotal=()=>9999, dhdFeeOf=()=>999, supOf=()=>1, dzd=x=>x, t=x=>x, log=()=>{}, toast=()=>{}, closeModal=()=>{}, render=()=>{};
  const setStatus=(o,st)=>{ o.status=st; }; let F={};
  const val=id=>F[id]; const A={};
  eval(grab('dechargeParse')+grab('dechargeMatch')+grab('dhdPayCalc')+';'+src.slice(src.indexOf('A.dechargeSave = '), src.indexOf('\n};\n', src.indexOf('A.dechargeSave = '))+3));
  const row=(tr,m,n)=>`${tr}\t\t${m}\n/\t0\t0\t0\t0\t0\t0\t${m-n}\t${n}\n`;
  F={dchTxt:'636762\t2026-12-02 12:00:00\t0\t0\tRetenu\t5000\n'+row('ECVA11111111',3000,2500)+row('ECVA99999999',3000,2500), dchExt:'636762', dchDay:'2026-12-02', dchNet:'2500'};
  A.dechargeSave();
  F={dchTxt:'644302\t2026-12-06 12:00:00\t0\t0\tRetenu\t9000\n'+row('ECVA22222222',2000,1800)+row('ECVA33333333',6000,5200), dchExt:'644302', dchDay:'2026-12-06', dchNet:'7000'};
  A.dechargeSave();
  const P=id=>DHD_PAYMENTS.find(x=>x.ext===id);
  assert.strictEqual(DHD_PAYMENTS.find(x=>x.id==='VDHD-2260').ext, '', 'n° erroné retiré');
  assert.deepStrictEqual(ORDERS[0].dhdReal && [ORDERS[0].dhdReal.montant, ORDERS[0].dhdReal.net, ORDERS[0].dhdPaymentId], [5000, 4300, P('636762').id], 'PK-1 reste dans 636762 et cumule ses 2 colis');
  assert.deepStrictEqual([P('636762').orderIds, P('636762').realNet, P('636762').gap], [[1], 4300, 0]);
  assert.deepStrictEqual([P('644302').orderIds, P('644302').realNet, ORDERS[1].status], [[2], 5200, 'paid']);
  assert.ok(!DHD_PAYMENTS.some(x=>x.id==='VDHD-2261'), 'versement vidé supprimé'); }
console.log('dechargeSave: OK');

// PDF : Net du dernier colis décalé au-dessus de sa ligne (positions réelles de la décharge 636762)
{ eval(grab('pdfLines')+';globalThis.PL=pdfLines;');
  const it=(s,x,y)=>({str:s, transform:[1,0,0,1,x,y]});
  const nums=(y,a)=>a.map((v,i)=>it(v, 250+i*30, y));
  const items=[it('#636762',40,700), it('2026-12-02',100,700), it('20',200,700), it('102 000 DA',300,700),
    it('ECVCPA26113010338974',30,244), ...nums(244,['8.00','8380','430.00','0.00','0.00','0.00','0.00','0.00']), it('7950',546,244),
    it('5850',546,227),
    it('ECVCPA26113010347974',30,218), ...nums(218,['11.00','6810','810.00','0.00','0.00','0.00','150.00','0.00']),
    ...nums(193,['116350','13200','0','0','0','1150','0']), it('102000',541,193)];
  const d=P(PL(items));
  assert.deepStrictEqual(d.rows.map(r=>r.net), [7950, 5850]); }
console.log('pdfLines: OK');
