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
