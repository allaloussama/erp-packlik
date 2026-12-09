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
console.log('decharge: OK');
