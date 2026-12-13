"use strict";
/* ============================================================
   PAIEMENTS ANDERSON (EcoTrack) ET RÈGLEMENT DU FOURNISSEUR
   - Import de la décharge « Liste des envois livrés » : PDF (positions du texte, pdf.js), Excel .xlsx,
     .xls exporté en HTML, CSV ou texte collé. Aperçu et contrôles avant toute écriture.
   - Paiement confirmé = document ANDERSON d'id « AND-<n° de transaction> » : la clé primaire du serveur
     refuse un second import du même paiement (voir tests/smoke.php).
   - Coût fournisseur COLIS PAR COLIS (n° de suivi) : contenu du colis = découpage de l'ERP (o.parcels), ou
     contenu saisi pour un colis créé chez Anderson (o.andAlloc). Prix d'achat figés à la confirmation (r.lines).
   - Paiements au fournisseur dans SUP_PAYMENTS (andId) : Réserve fournisseur, journal, portail fournisseur.
   - La confirmation passe aussi par dechargeApply (erp-plus.js) : versement comptable et commandes « Payées ».
   ============================================================ */
S.ui.and = S.ui.and || {tab:'dash', f:{}, draft:null};
const AND_TRACK = /^[A-Z]{3,}\d{8,}(?:-[A-Z]+)?$/;
const AND_FEES = ['liv','surf','sms','com','stock','tpoids'];
const AND_NUMS = ['kg','montant', ...AND_FEES, 'net'];
// en-tête du document → champ ; « Tarif poids » avant « Poids », un champ par colonne
const AND_COLS = [['track',/track|suivi/i], ['ref',/^r[ée]f/i], ['name',/stinataire|client|^nom/i], ['phone',/l[ée]phone|mobile/i], ['wilaya',/wilaya/i], ['commune',/commune/i],
  ['tpoids',/tarif\s*poids/i], ['liv',/livraison/i], ['stock',/stockage/i], ['kg',/poids/i], ['montant',/montant|encaiss/i], ['surf',/sur.?factur/i], ['sms',/^sms/i], ['com',/commission|recouvrement/i], ['net',/^net/i]];
const AND_LABEL = {montant:'Montant', liv:'Tarif livraison', surf:'Sur-facturation', sms:'SMS', com:'Commission recouvrement', stock:'Tarif stockage', tpoids:'Tarif poids', net:'Net', kg:'Poids'};
const AND_ST = {ok:['Rapproché','green'], unmatched:['Non rapproché','red'], conflict:['Conflit référence / suivi','red'], alloc:['Contenu du colis à saisir','amber'],
  noprice:['Prix d\'achat manquant','amber'], review:['À vérifier','amber'], dup:['Doublon dans le fichier','red'], dupPrev:['Déjà dans un autre paiement','red'],
  paidOld:['Fournisseur déjà payé (ancien règlement)','blue'], nocost:['Sans coût fournisseur','blue'], manual:['Ajouté manuellement','green']};
const AND_PAYABLE = ['ok','manual']; // colis dont le coût fournisseur est dû : rapprochés ERP + saisis à la main (r.manual)
const AND_OPEN = ['unmatched','conflict','alloc','noprice','review']; // à résoudre : pas de coût fournisseur tant qu'elles restent ouvertes
const AND_PAY = {void:['Import annulé','red'], none:['Rien à payer',''], settled:['Réglé — à payer','blue'], partial:['Partiellement payé','amber'], paid:['Payé','green']};
const andBadge = (m, k) => { const [l,c]=m[k]||[k,'']; return `<span class="badge ${c}">${t(l)}</span>`; };
const andProd = pid => (PBY[pid]||{}).name || '#'+pid;
const andUp = s => String(s||'').trim().toUpperCase();

/* ---------- lecture des fichiers ---------- */
function andNum(v){
  if(typeof v==='number') return isFinite(v)? v : null;
  const s=String(v??'').replace(/[\s  ]/g,'').replace(/(DA|DZD|دج)$/i,'');
  if(!/\d/.test(s)) return null;
  const n=+s.replace(/,(?=\d{1,2}$)/,'.').replace(/,/g,''); // « 8 800,00 » comme « 8800.00 »
  return isFinite(n)? n : null;
}
// « #636762 2026-12-02 20 102 000 DA PACKLIK » : n° de transaction, date, nombre de colis, total (= net payé), expéditeur
function andHead(s){
  const m=String(s||'').replace(/[  ]/g,' ').match(/#\s*(\d{4,})\s+(\d{4}-\d{2}-\d{2})\s+(\d+)\s+([\d\s.,]+?)\s*DA\b[ \t]*([^\n]*)/i);
  return m? {ext:m[1], day:m[2], count:+m[3], net:andNum(m[4]), sender:m[5].trim()} : {ext:'', day:'', count:null, net:null, sender:''};
}
function andFinish(r){
  r.bad=r.bad||[];
  if(r.fee==null){ const f=AND_FEES.filter(k=>r[k]!=null); r.fee = f.length? f.reduce((s,k)=>s+r[k],0) : r.montant!=null && r.net!=null? r.montant-r.net : null; }
  return r;
}
function andRowBad(r){
  const b=[...(r.bad||[])];
  if(!r.track) b.push(t('n° de suivi absent'));
  if(r.montant==null) b.push(t('Montant illisible'));
  if(r.net==null) b.push(t('Net illisible'));
  if(r.montant!=null && r.net!=null && r.fee!=null && Math.abs(r.montant-r.fee-r.net)>0.5) b.push(t('Montant − frais ≠ Net'));
  return b;
}
/* PDF : chaque morceau de texte va dans la colonne dont l'en-tête est le plus proche (x) et dans la ligne de colis
   la plus proche (y) : noms et communes sur deux lignes, Net décalé du dernier colis, cellules vides (référence)
   restent à leur place. items = [{p, s, x, y, w}] (pdf.js, y vers le haut). */
function andParsePdf(items){
  const all=items.filter(i=>String(i.s).trim()).map(i=>({...i, s:String(i.s).normalize('NFKC').trim()})); // NFKC : lettres arabes de présentation → lettres normales
  const L=[]; all.filter(i=>i.p===all[0]?.p).forEach(i=>{ let l=L.find(l=>Math.abs(l.y-i.y)<2.5); if(!l) L.push(l={y:i.y, it:[]}); l.it.push(i); });
  const out={head:andHead(L.map(l=>l.it.sort((a,b)=>a.x-b.x).map(i=>i.s).join(' ')).join('\n')), rows:[], tot:null, warn:[]};
  if(!all.length){ out.warn.push(t('PDF sans texte (document scanné ?) : lecture automatique impossible. Importez l\'Excel d\'Anderson ou collez le texte.')); return out; }
  [...new Set(all.map(i=>i.p))].forEach(pg=>{
    const it=all.filter(i=>i.p===pg), th=it.find(i=>/^tracking$/i.test(i.s));
    if(!th) return;
    const cols=[], used=new Set();
    it.filter(i=>Math.abs(i.y-th.y)<=8).sort((a,b)=>b.y-a.y).forEach(i=>{ const c=i.x+i.w/2; let k=cols.find(k=>Math.abs(k.c-c)<10); if(!k) cols.push(k={c, s:[]}); k.s.push(i.s); });
    cols.forEach(k=>{ const f=AND_COLS.find(([f,re])=>!used.has(f) && re.test(k.s.join(' '))); if(f){ k.f=f[0]; used.add(f[0]); } });
    const fc=cols.filter(k=>k.f);
    if(!['track','montant','net'].every(f=>used.has(f))){ out.warn.push(t('Page')+' '+pg+' : '+t('en-têtes de colonnes illisibles')); return; }
    const col=i=>{ const c=i.x+i.w/2; return fc.reduce((b,k)=>!b || Math.abs(k.c-c)<Math.abs(b.c-c)? k : b, null).f; };
    const body=it.filter(i=>i.y<th.y-8), rows=body.filter(i=>AND_TRACK.test(i.s) && col(i)==='track').map(i=>({y:i.y, cells:{}})), rest=[];
    body.forEach(i=>{ const r=rows.reduce((b,r)=>!b || Math.abs(r.y-i.y)<Math.abs(b.y-i.y)? r : b, null);
      if(r && Math.abs(r.y-i.y)<=12) (r.cells[col(i)] ||= []).push(i); else rest.push(i); });
    rows.sort((a,b)=>b.y-a.y).forEach(r=>out.rows.push(andCells(r.cells)));
    // ligne des totaux : la première ligne de chiffres sous le dernier colis
    const low=Math.min(...rows.map(r=>r.y)), num=rest.filter(i=>i.y<low && /^[\d\s.,]+$/.test(i.s)), y=Math.max(...num.map(i=>i.y)), line=num.filter(i=>Math.abs(i.y-y)<2.5);
    if(rows.length && line.length>=2){ out.tot={}; line.forEach(i=>out.tot[col(i)]=andNum(i.s)); }
  });
  return out;
}
function andCells(c){
  const r={bad:[]}, txt=f=>(c[f]||[]).sort((a,b)=>b.y-a.y || a.x-b.x).map(i=>i.s).join(' ').trim();
  ['ref','name','phone','wilaya','commune'].forEach(f=>r[f]=txt(f));
  r.track=(c.track||[]).map(i=>i.s).find(s=>AND_TRACK.test(s)) || txt('track');
  AND_NUMS.forEach(f=>{ const l=c[f]||[];
    if(l.some(i=>Math.abs(i.y-l[0].y)>2.5)){ r[f]=null; r.bad.push(t('plusieurs valeurs')+' : '+t(AND_LABEL[f])); }
    else r[f]=andNum(l.sort((a,b)=>a.x-b.x).map(i=>i.s).join('')); });
  return andFinish(r);
}
/* Excel / CSV : la ligne d'en-tête est la première qui contient Tracking, Montant et Net (l'ordre des colonnes peut changer) */
function andParseTable(tab){
  const out={head:andHead(''), rows:[], tot:null, warn:[]};
  let hi=-1, map={};
  for(let i=0; i<tab.length && hi<0; i++){ const used=new Set(), m={};
    (tab[i]||[]).forEach((c,j)=>{ const lab=String(c??'').trim(), f=lab && AND_COLS.find(([f,re])=>!used.has(f) && re.test(lab)); if(f){ m[j]=f[0]; used.add(f[0]); } });
    if(['track','montant','net'].every(f=>used.has(f))){ hi=i; map=m; } }
  if(hi<0){ out.warn.push(t('En-tête introuvable : colonnes Tracking, Montant et Net attendues')); return out; }
  out.head=andHead(tab.slice(0,hi).map(r=>(r||[]).join(' ')).join('\n'));
  tab.slice(hi+1).forEach(row=>{ const r={};
    Object.entries(map).forEach(([j,f])=>r[f]=AND_NUMS.includes(f)? andNum((row||[])[j]) : String((row||[])[j]??'').normalize('NFKC').trim());
    if(/\d/.test(r.track) && /^[\w-]{6,}$/.test(r.track)) out.rows.push(andFinish(r));
    else if(!out.tot && r.montant!=null && r.net!=null) out.tot=r; });
  return out;
}
const andXml = s => String(s).replace(/<[^>]+>/g,'').replace(/&#(\d+);/g,(m,n)=>String.fromCharCode(+n)).replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&nbsp;/g,' ').replace(/&amp;/g,'&');
// .xlsx = zip de fichiers XML : lu avec DecompressionStream (navigateur), sans bibliothèque
async function andUnzip(buf){
  const dv=new DataView(buf), u8=new Uint8Array(buf), out={}; let e=u8.length-22;
  while(e>=0 && dv.getUint32(e,true)!==0x06054b50) e--;
  if(e<0) throw new Error(t('fichier Excel abîmé'));
  for(let i=0, p=dv.getUint32(e+16,true); i<dv.getUint16(e+10,true); i++){
    const method=dv.getUint16(p+10,true), size=dv.getUint32(p+20,true), nl=dv.getUint16(p+28,true), off=dv.getUint32(p+42,true);
    const name=new TextDecoder().decode(u8.subarray(p+46,p+46+nl)); p+=46+nl+dv.getUint16(p+30,true)+dv.getUint16(p+32,true);
    out[name]=async()=>{ const s=off+30+dv.getUint16(off+26,true)+dv.getUint16(off+28,true), data=u8.subarray(s,s+size);
      return method===0? new TextDecoder().decode(data) : new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text(); };
  }
  return out;
}
async function andXlsx(buf){
  const z=await andUnzip(buf), ss=z['xl/sharedStrings.xml']? await z['xl/sharedStrings.xml']() : '';
  const strs=[...ss.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m=>[...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x=>andXml(x[1])).join(''));
  const sheet=Object.keys(z).filter(n=>/^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a,b)=>a.length-b.length || a.localeCompare(b))[0];
  if(!sheet) throw new Error(t('aucune feuille dans le fichier Excel'));
  return [...(await z[sheet]()).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map(m=>{ const row=[];
    [...m[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].forEach(c=>{ const a=c[1], ref=(a.match(/\br="([A-Z]+)/)||[])[1], ty=(a.match(/\bt="(\w+)"/)||[])[1], v=((c[2]||'').match(/<v>([\s\S]*?)<\/v>/)||[])[1];
      const j=ref? ref.split('').reduce((n,ch)=>n*26+ch.charCodeAt(0)-64,0)-1 : row.length;
      row[j]= ty==='s'? strs[+v] : ty==='inlineStr'? andXml((c[2]||'').replace(/<\/?is>/g,'')) : v==null? '' : ty==='str'||ty==='e'? andXml(v) : +v; });
    return Array.from(row, x=>x??''); });
}
const andHtmlTable = s => [...s.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m=>[...m[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c=>andXml(c[1]).trim()));
function andCsv(s){
  s=s.replace(/^﻿/,''); const head=s.split(/\r?\n/).slice(0,10).join('\n'), d=[';','\t',','].reduce((b,c)=>head.split(c).length>head.split(b).length? c : b, ';');
  const rows=[]; let row=[], cell='', q=false;
  for(let i=0; i<s.length; i++){ const ch=s[i];
    if(q){ if(ch!=='"') cell+=ch; else if(s[i+1]==='"'){ cell+='"'; i++; } else q=false; }
    else if(ch==='"') q=true; else if(ch===d){ row.push(cell); cell=''; } else if(ch==='\n'){ row.push(cell.replace(/\r$/,'')); rows.push(row); row=[]; cell=''; } else cell+=ch; }
  if(cell || row.length){ row.push(cell); rows.push(row); }
  return rows;
}
async function andPdfItems(buf){
  const base=new URL('assets/vendor/', location.href).href, pdfjs=await import(base+'pdf-6.5.438.min.js'); // la CSP n'autorise que 'self'
  pdfjs.GlobalWorkerOptions.workerSrc = base+'pdf-6.5.438.worker.min.js';
  const doc=await pdfjs.getDocument({data:buf, isEvalSupported:false}).promise, out=[];
  for(let n=1; n<=doc.numPages; n++) (await (await doc.getPage(n)).getTextContent()).items.forEach(x=>out.push({p:n, s:x.str, x:x.transform[4], y:x.transform[5], w:x.width||0}));
  return out;
}
// format reconnu au contenu, pas à l'extension
async function andReadFile(f){
  const buf=await f.arrayBuffer(), u8=new Uint8Array(buf);
  if(u8[0]===0x25 && u8[1]===0x50 && u8[2]===0x44) return {fmt:'pdf', ...andParsePdf(await andPdfItems(buf))};
  if(u8[0]===0x50 && u8[1]===0x4b) return {fmt:'xlsx', ...andParseTable(await andXlsx(buf))};
  if(u8[0]===0xd0 && u8[1]===0xcf) throw new Error(t('ancien format Excel 97-2003 : ouvrez-le dans Excel et enregistrez-le en .xlsx ou CSV'));
  const s=new TextDecoder().decode(u8);
  return /<table/i.test(s)? {fmt:'xls', ...andParseTable(andHtmlTable(s))} : {fmt:'csv', ...andParseTable(andCsv(s))};
}

/* ---------- rapprochement : n° de suivi (colis) + référence (commande) ---------- */
function andIndex(){
  const track={}, ref={};
  ORDERS.forEach(o=>{ ref[andUp(o.ref)]=o;
    [o.tracking, ...(o.parcels||[]).map(p=>p.tracking), ...Object.keys(o.andAlloc||{})].filter(Boolean).forEach(k=>(track[andUp(k)] ||= new Set()).add(o)); });
  return {track, ref};
}
// n° de suivi déjà présents dans un autre paiement confirmé
function andDone(selfId){ const m={}; ANDERSON.forEach(d=>{ if(d.status==='confirmed' && d.id!==selfId) d.rows.forEach(r=>{ if(r.st!=='dup' && r.track) m[andUp(r.track)] ||= d; }); }); return m; }
function andLinks(){ const m={}; ANDERSON.forEach(d=>{ if(d.status==='confirmed') d.rows.forEach(r=>{ if(r.orderId && r.st!=='dup' && !/-EXCH$/i.test(r.track)) (m[r.orderId] ||= new Set()).add(andUp(r.track)); }); }); return m; }
const andFrozen = k => ANDERSON.some(d=>d.status==='confirmed' && d.rows.some(r=>AND_PAYABLE.includes(r.st) && andUp(r.track)===k));
/* contenu d'un colis : saisi (colis créé chez Anderson) > colis du découpage ERP > commande entière si c'est son seul colis connu */
function andContents(o, k, others){
  const a=(o.andAlloc||{})[k]; if(a) return {items:a, src:'manual'};
  const p=(o.parcels||[]).find(p=>andUp(p.tracking)===k); if(p) return {items:p.items, src:'parcel', n:p.n};
  const solo=!(o.parcels||[]).some(p=>p.tracking && andUp(p.tracking)!==k) && [...(others||[]), ...Object.keys(o.andAlloc||{})].every(x=>x===k);
  return andUp(o.tracking)===k && solo? {items:o.items, src:'order'} : null;
}
// prix d'achat actuel du produit (sinon celui de la ligne de commande), figé dans r.lines à la confirmation
const andLines = items => items.map(i=>{ const c=+((PBY[i.pid]||{}).cost||0) || +(i.cost||0); return {pid:i.pid, name:andProd(i.pid), q:i.q, cost:c, total:c*i.q, sid:supOf(i.pid)}; });
function andEval(rows, selfId){
  const ix=andIndex(), done=andDone(selfId), links=andLinks(), seen=new Set(), by={};
  const R=rows.map(r=>{
    const k=andUp(r.track), rf=andUp(r.ref);
    if(r.st && !AND_OPEN.includes(r.st)){ seen.add(k); return {st:r.st, o:ORDERS.find(o=>o.id===r.orderId), lines:r.lines, cost:r.cost, note:r.note, frozen:true}; }
    if(!k) return {st:'unmatched', note:t('n° de suivi absent')};
    if(seen.has(k)) return {st:'dup'};
    seen.add(k);
    if(done[k]) return {st:'dupPrev', note:'#'+done[k].ext};
    if(r.nocost) return {st:'nocost', note:r.nocost};
    const tO=[...(ix.track[k]||[])], rO=rf? ix.ref[rf] || ix.ref[rf.replace(/-(\d+|EXCH)$/,'')] : null;
    let o=r.pick? ORDERS.find(x=>x.id===r.pick) : null;
    if(!o && (tO.length>1 || (tO.length && rO && tO[0]!==rO))) return {st:'conflict', cand:[...new Set([...tO, rO].filter(Boolean))], note:t('la référence et le n° de suivi désignent des commandes différentes')};
    o = o || tO[0] || rO;
    return o? {o, k} : {st:'unmatched'};
  });
  R.forEach(x=>{ if(x.o && x.k && !/-EXCH$/.test(x.k)) (by[x.o.id] ||= new Set(links[x.o.id]||[])).add(x.k); }); // colis d'échange : pas un colis de la commande
  return R.map((x,i)=>{
    if(!x.k) return x;
    const o=x.o, r=rows[i];
    if(['cancelled','returned','returning','merged'].includes(o.status)) return {st:'review', o, note:t('Statut ERP')+' : '+stName(o.status,o)+' — '+t('corrigez le statut puis recalculez')};
    const c=andContents(o, x.k, by[o.id]);
    if(!c) return {st:'alloc', o, note:t('commande découpée : indiquez les produits de ce colis')};
    const lines=andLines(c.items), sids=[...new Set(lines.map(l=>l.sid))];
    if(lines.some(l=>!l.cost)) return {st:'noprice', o, lines, note:lines.filter(l=>!l.cost).map(l=>l.name).join(', ')};
    if(sids.some(s=>supPaidFor(o,s))) return {st:'paidOld', o, lines, note:sids.map(s=>supPaidFor(o,s)).filter(Boolean).join(', ')};
    return {st:'ok', o, lines, cost:lines.reduce((s,l)=>s+l.total,0), src:c.src};
  });
}
function andFreeze(r, e, at){
  r.st=e.st; r.orderId=e.o? e.o.id : null; r.note=e.note||'';
  if(e.cand) r.cand=e.cand.map(o=>o.id); else delete r.cand;
  if(e.st==='ok' || e.st==='paidOld'){ r.lines=e.lines; r.cost=e.st==='ok'? e.cost : 0; r.at=at; } else { delete r.lines; r.cost=0; }
  return r;
}
// versement comptable et statut des commandes (même effet que l'ancienne importation de décharge)
function andApply(d){
  const found=[];
  d.rows.forEach(r=>{ const o=r.orderId && !['dup','dupPrev','review','conflict','unmatched'].includes(r.st) && ORDERS.find(x=>x.id===r.orderId); if(!o) return;
    let f=found.find(x=>x.o===o); if(!f) found.push(f={o, rows:[]}); f.rows.push({track:andUp(r.track), montant:+r.montant||0, net:+r.net||0}); });
  if(found.length) dechargeApply({found, unknown:[], net:found.flatMap(f=>f.rows).reduce((s,r)=>s+r.net,0)}, d.ext, d.day, d.head.net);
}
function andRefresh(d, action){
  const ev=andEval(d.rows, d.id), now=Date.now(); let n=0;
  d.rows.forEach((r,i)=>{ if(!AND_OPEN.includes(r.st)) return; andFreeze(r, ev[i], now); if(!AND_OPEN.includes(r.st)) n++; });
  d.audit.push({at:now, by:me().name, action:action||'Recalcul des lignes à résoudre', note:n+' '+t('ligne(s) résolue(s)')});
  andApply(d);
}

/* ---------- calculs ---------- */
function andCalc(d){
  const R=d.rows||[], sum=f=>R.reduce((s,r)=>s+(+r[f]||0),0), sup={}, paidBy={};
  R.forEach(r=>{ if(AND_PAYABLE.includes(r.st)) (r.lines||[]).forEach(l=>sup[l.sid]=(sup[l.sid]||0)+l.total); });
  (d.adj||[]).forEach(a=>sup[a.sid]=(sup[a.sid]||0)+a.amount); // corrections tracées
  const part=st=>R.filter(r=>r.st===st).reduce((s,r)=>s+andRowCost(r),0), adj=(d.adj||[]).reduce((s,a)=>s+a.amount,0);
  const pays=SUP_PAYMENTS.filter(p=>p.andId===d.id); pays.forEach(p=>paidBy[p.supplierId]=(paidBy[p.supplierId]||0)+p.amount);
  const cost=Object.values(sup).reduce((a,b)=>a+b,0), paid=pays.reduce((s,p)=>s+p.amount,0), montant=sum('montant'), fee=sum('fee'), net=sum('net'), liv=sum('liv');
  const open=R.filter(r=>AND_OPEN.includes(r.st)).length;
  return {montant, fee, liv, extra:fee-liv, net, sup, paidBy, cost, paid, due:cost-paid, margin:montant-cost, cash:net-cost, open, pays,
    erp:part('ok'), man:part('manual'), adj, manN:R.filter(r=>r.st==='manual').length,
    linked:R.filter(r=>r.orderId).length, delivered:R.filter(r=>r.st!=='dup').length, settledN:R.filter(r=>AND_PAYABLE.includes(r.st)).length,
    pay: d.status==='void'? 'void' : cost<=0? 'none' : paid<=0? 'settled' : paid+0.5<cost? 'partial' : 'paid', recon: d.status!=='void' && (open>0 || (d.warn||[]).length>0)};
}
let andMemo=null; // calculs partagés pendant un même rendu (remis à zéro à chaque rendu)
const _andRender = render; render = function(){ andMemo=null; return _andRender.apply(this, arguments); };
function andAll(){
  if(!andMemo){ const sup={}, orders=new Set();
    ANDERSON.forEach(d=>{ if(d.status!=='confirmed') return; const c=andCalc(d);
      Object.keys({...c.sup, ...c.paidBy}).forEach(s=>sup[s]=(sup[s]||0)+(c.sup[s]||0)-(c.paidBy[s]||0));
      d.rows.forEach(r=>{ if(r.st==='ok' && r.orderId) orders.add(r.orderId); }); });
    andMemo={sup, orders}; queueMicrotask(()=>andMemo=null); }
  return andMemo;
}
/* Une commande dont un colis est réglé ici quitte le règlement « commande par commande » de Fournisseurs
   (sinon sa part serait due deux fois) ; le reste à payer du module s'ajoute au solde du fournisseur. */
const _andSupStateOf = supStateOf;
supStateOf = function(o, sid){ const st=_andSupStateOf(o, sid); return st && st!=='settled' && andAll().orders.has(o.id)? 'anderson' : st; };
const _andSupBalanceOf = supBalanceOf;
supBalanceOf = function(sid){ const b=_andSupBalanceOf(sid), a=andAll().sup[sid]||0; return {...b, due:b.due+a, rest:b.rest+a, anderson:a}; };

function andChecks(dr){
  const R=dr.rows, sum=f=>R.reduce((s,r)=>s+(+r[f]||0),0), eq=(a,b)=>Math.abs(a-b)<0.5, c=[];
  if(dr.head.count) c.push([R.length===dr.head.count, t('Colis lus')+' : '+R.length+' / '+dr.head.count+' '+t('annoncés')]);
  if(dr.head.net!=null) c.push([eq(sum('net'), dr.head.net), t('Somme des Net')+' : '+nf(sum('net'))+' / '+t('Total du document')+' '+nf(dr.head.net)]);
  if(dr.tot) ['montant', ...AND_FEES, 'net'].forEach(f=>{ if(dr.tot[f]!=null) c.push([eq(sum(f), dr.tot[f]), t('Total')+' '+t(AND_LABEL[f])+' : '+nf(sum(f))+' / '+nf(dr.tot[f])]); });
  c.push([eq(sum('montant')-sum('fee'), sum('net')), t('Encaissements − frais = Net')+' : '+nf(sum('montant'))+' − '+nf(sum('fee'))+' = '+nf(sum('montant')-sum('fee'))+' / '+nf(sum('net'))]);
  const bad=R.map((r,i)=>[i,andRowBad(r)]).filter(x=>x[1].length);
  c.push([!bad.length && R.length>0, bad.length? bad.length+' '+t('ligne(s) mal lue(s)')+' : '+bad.slice(0,5).map(([i,b])=>'#'+(i+1)+' '+b.join(', ')).join(' · ') : R.length? t('Toutes les lignes sont lisibles') : t('Aucune ligne lue')]);
  (dr.warn||[]).forEach(w=>c.push([false, w]));
  return c;
}

/* ---------- import ---------- */
function andDraft(p, name){
  S.ui.and.draft={file:{name, fmt:p.fmt}, ext:p.head.ext||'', day:p.head.day||'', head:p.head, tot:p.tot, rows:p.rows, warn:p.warn||[], ack:false};
  S.ui.and.tab='import';
}
async function andLoad(f){
  if(!f) return;
  S.ui.and.busy=true; render();
  try{ andDraft(await andReadFile(f), f.name); }
  catch(e){ toast(t('Fichier illisible')+' : '+esc(e.message||String(e)),'bad'); }
  S.ui.and.busy=false; render();
}
CH.andFile = el=>andLoad(el.files && el.files[0]);
document.addEventListener('dragover', e=>{ if(e.target.closest && e.target.closest('.and-drop')) e.preventDefault(); });
document.addEventListener('drop', e=>{ if(!(e.target.closest && e.target.closest('.and-drop'))) return; const f=e.dataTransfer && e.dataTransfer.files[0]; if(f){ e.preventDefault(); andLoad(f); } });
A.andPaste = ()=>{ const d=dechargeParse(val('andTxt'));
  if(!d.rows.length){ toast(t('Aucun numéro de suivi trouvé dans le texte collé.'),'bad'); return; }
  andDraft({fmt:'texte', head:{ext:d.ext, day:d.day, count:d.count||null, net:d.net, sender:''}, tot:null, rows:d.rows.map(r=>andFinish({track:r.track, ref:'', montant:r.montant, net:r.net}))}, t('Texte collé'));
  render(); };
CH.andHead = el=>{ S.ui.and.draft[el.dataset.k]=el.value.trim(); render(); };
CH.andCell = el=>{ const r=S.ui.and.draft.rows[+el.dataset.i], k=el.dataset.k; r[k]=['montant','fee','net'].includes(k)? andNum(el.value) : el.value.trim(); r.bad=[]; render(); };
CH.andAck = el=>{ S.ui.and.draft.ack=el.checked; };
A.andDelRow = el=>{ S.ui.and.draft.rows.splice(+el.dataset.i,1); render(); };
A.andAddRow = ()=>{ S.ui.and.draft.rows.push(andFinish({track:'', ref:'', montant:null, fee:0, net:null})); render(); };
A.andCancel = ()=>{ const dr=S.ui.and.draft; if(!dr) return;
  const ev=andEval(dr.rows, 'AND-'+dr.ext); // trace de l'import abandonné (aucune écriture financière)
  ANDERSON.push({id:'ANDC-'+uid(), status:'cancelled', ext:dr.ext, day:dr.day, file:dr.file, importedAt:Date.now(), by:me().name, rows:[], head:dr.head,
    counts:{rows:dr.rows.length, matched:ev.filter(e=>e.st==='ok').length, unmatched:ev.filter(e=>e.st==='unmatched').length, dup:ev.filter(e=>['dup','dupPrev'].includes(e.st)).length},
    warn:andChecks(dr).filter(c=>!c[0]).map(c=>c[1])});
  log('Import Anderson annulé', dr.ext||dr.file.name, ''); S.ui.and.draft=null; toast(t('Import annulé : rien n\'a été enregistré'),'ok'); render(); };
A.andConfirm = ()=>{
  const dr=S.ui.and.draft, ext=String(dr.ext||'').replace(/^#/,'').trim(), id='AND-'+ext, ex=ANDERSON.find(x=>x.id===id);
  if(!/^\d{3,}$/.test(ext)){ toast(t('N° de transaction obligatoire (chiffres)'),'bad'); return; }
  if(!/^\d{4}-\d{2}-\d{2}$/.test(dr.day||'')){ toast(t('Date du paiement obligatoire'),'bad'); return; }
  if(ex && ex.status==='confirmed'){ toast(t('Ce paiement est déjà importé')+' ('+fDate(ex.importedAt)+')','bad'); return; }
  const fails=andChecks(dr).filter(c=>!c[0]);
  if(fails.length && !dr.ack){ toast(t('Cochez « J\'ai vérifié les écarts » pour confirmer malgré les écarts'),'bad'); return; }
  const now=Date.now(), ev=andEval(dr.rows, id);
  const doc={id, ext, day:dr.day, status:'confirmed', file:dr.file, importedAt:now, by:me().name, head:dr.head, tot:dr.tot, warn:fails.map(c=>c[1]),
    rows:dr.rows.map((r,i)=>andFreeze({...r, bad:andRowBad(r)}, ev[i], now)), adj:[], audit:[{at:now, by:me().name, action:'Import confirmé', note:dr.file.name+(fails.length? ' · '+fails.length+' '+t('écart(s) acceptés') : '')}],
    prev: ex? [...(ex.prev||[]), {importedAt:ex.importedAt, voidedAt:ex.voidedAt, by:ex.voidBy, reason:ex.voidReason}] : []};
  if(ex){ Object.keys(ex).forEach(k=>delete ex[k]); Object.assign(ex, doc); } else ANDERSON.push(doc);
  const d=ex||doc; andApply(d);
  const c=andCalc(d); log('Paiement Anderson importé', id, d.rows.length+' colis · '+t('coût fournisseur')+' '+dzd(c.cost)+(c.open? ' · '+c.open+' '+t('à résoudre') : ''));
  S.ui.and.draft=null; toast('#'+ext+' : '+t('import confirmé'), c.open?'bad':'ok'); location.hash='#/erp/anderson/'+id; render();
};

/* ---------- résolution des lignes (aperçu ou paiement confirmé) ---------- */
function andRowRef(el){ const id=el.dataset.d, d=id? ANDERSON.find(x=>x.id===id) : S.ui.and.draft, i=+el.dataset.i; return {d, i, r:d && d.rows[i], id}; }
// quantités (en articles, packs dépliés) déjà placées dans les autres colis connus de la commande
function andAllocated(o, k){
  const m={}, ks=new Set([...Object.keys(o.andAlloc||{}), ...(o.parcels||[]).map(p=>andUp(p.tracking)).filter(Boolean)]);
  ks.forEach(x=>{ if(x===k) return; const c=(o.andAlloc||{})[x] || ((o.parcels||[]).find(p=>andUp(p.tracking)===x)||{}).items; if(c) expand(c).forEach(i=>m[i.pid]=(m[i.pid]||0)+i.q); });
  return m;
}
const andQty = items => { const m={}; expand(items).forEach(i=>m[i.pid]=(m[i.pid]||0)+i.q); return m; };
function andPrefill(o, k, ref){
  const own=(o.andAlloc||{})[k] || ((o.parcels||[]).find(p=>andUp(p.tracking)===k)||{}).items;
  const n=(String(ref||'').match(/-(\d+)$/)||[])[1], byN=n && ((o.parcels||[]).find(p=>+p.n===+n)||{}).items;
  const src=own || byN, used=andAllocated(o, k);
  return o.items.map(i=>src? ((src.find(x=>x.pid===i.pid)||{}).q||0) : Math.max(0, i.q-(used[i.pid]||0)));
}
A.andAlloc = el=>{ const {d, i, r, id}=andRowRef(el); if(!r) return;
  const e=andEval(d.rows, id||'AND-'+d.ext)[i], o=r.pick? ORDERS.find(x=>x.id===r.pick) : e.o || (r.cand? ORDERS.find(x=>x.id===r.cand[0]) : null);
  S.ui.and.al={d:id||'', i, oid:o? o.id : null, track:andUp(r.track), ref:r.ref, cand:(e.cand||[]).map(x=>x.id).concat(r.cand||[])}; andAllocModal(); };
A.andAllocNew = el=>{ S.ui.and.al={d:null, i:null, oid:+el.dataset.o, track:andUp(el.dataset.k||''), ref:'', cand:[]}; andAllocModal(); };
CH.andAlOrder = el=>{ const v=andUp(el.value), o=ORDERS.find(x=>andUp(x.ref)===v || x.id===+el.value); S.ui.and.al.oid=o? o.id : null; S.ui.and.al.track=S.ui.and.al.track || andUp(val('alTrk')); andAllocModal(); };
function andAllocModal(){
  const al=S.ui.and.al, o=ORDERS.find(x=>x.id===al.oid), k=al.track, used=o? andAllocated(o, k) : {}, pre=o? andPrefill(o, k, al.ref) : [];
  const cands=[...new Set(al.cand)].map(id=>ORDERS.find(x=>x.id===id)).filter(Boolean);
  openModal(modalTpl(t('Contenu du colis')+(k? ' '+k : ''), `<p class="small muted" style="margin-top:0">${t('Indiquez les produits réellement présents dans ce colis. Le coût fournisseur est calculé sur ces quantités ; la somme des colis ne peut pas dépasser la commande.')}</p>
    <div class="grid2"><div class="field"><label for="alTrk">${t('N° de suivi')}</label><input class="input" id="alTrk" dir="ltr" value="${esc(k)}" ${al.i!=null?'readonly':''}></div>
    <div class="field"><label for="alO">${t('Commande d\'origine (référence)')}</label><input class="input" id="alO" dir="ltr" list="alOL" value="${o? esc(o.ref) : ''}" data-ch="andAlOrder"><datalist id="alOL">${ORDERS.slice(-400).map(x=>`<option value="${esc(x.ref)}">`).join('')}</datalist></div></div>
    ${cands.length>1? `<div class="row wrap" style="gap:6px;margin-bottom:8px"><span class="small">${t('Conflit : choisir')}</span>${cands.map(c=>`<button class="btn sm ${o===c?'primary':''}" data-a="andAlPick" data-o="${c.id}">${esc(c.ref)}</button>`).join('')}</div>` : ''}
    ${o? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Produit')}</th><th class="r">${t('Commandé')}</th><th class="r">${t('Déjà dans d\'autres colis')}</th><th class="r">${t('Prix d\'achat')}</th><th class="r">${t('Dans ce colis')}</th></tr></thead><tbody>${o.items.map((it,j)=>`<tr><td class="small">${esc(andProd(it.pid))}</td><td class="r num">${it.q}</td><td class="r num">${used[it.pid]||0}</td><td class="r num">${dzd(+((PBY[it.pid]||{}).cost||0)||+(it.cost||0))}</td><td class="r"><input class="input num" id="alq_${j}" type="number" min="0" max="${it.q}" value="${pre[j]||0}" style="width:80px" aria-label="${esc(andProd(it.pid))}"></td></tr>`).join('')}</tbody></table></div>`
      : `<div class="small down">${t('Choisissez la commande d\'origine')}</div>`}`,
    `<button class="btn" data-a="closeModal">${t('Annuler')}</button>${al.i!=null? `<button class="btn" data-a="andNoCost" data-d="${esc(al.d)}" data-i="${al.i}">${t('Sans coût fournisseur')}</button>` : ''}<button class="btn primary" data-a="andAlSave">${ic('check','sm')} ${t('Enregistrer')}</button>`, true));
}
A.andAlPick = el=>{ S.ui.and.al.oid=+el.dataset.o; andAllocModal(); };
A.andAlSave = ()=>{
  const al=S.ui.and.al, o=ORDERS.find(x=>x.id===al.oid), k=andUp(al.i!=null? al.track : val('alTrk'));
  if(!o){ toast(t('Choisissez la commande d\'origine'),'bad'); return; }
  if(!k){ toast(t('N° de suivi obligatoire'),'bad'); return; }
  if(andFrozen(k)){ toast(t('Colis déjà réglé : la correction passe par un ajustement'),'bad'); return; }
  const owner=[...(andIndex().track[k]||[])].find(x=>x!==o && (x.andAlloc||{})[k]);
  if(owner){ toast(t('Ce n° de suivi est déjà attribué à')+' '+owner.ref,'bad'); return; }
  const items=o.items.map((it,j)=>({pid:it.pid, q:Math.max(0, Math.floor(+val('alq_'+j)||0))})).filter(x=>x.q>0);
  if(!items.length){ toast(t('Indiquez au moins un produit (ou « Sans coût fournisseur »)'),'bad'); return; }
  const used=andAllocated(o, k), need=andQty(items), have=andQty(o.items), over=Object.keys(need).filter(p=>(used[p]||0)+need[p]>(have[p]||0));
  if(over.length){ toast(t('Quantités supérieures à la commande')+' : '+over.map(p=>andProd(+p)).join(', '),'bad'); return; }
  o.andAlloc={...(o.andAlloc||{}), [k]:items};
  hist(o, 'Colis '+k+' : contenu saisi', items.map(x=>x.q+'× '+andProd(x.pid)).join(', '), 'blue');
  log('Contenu de colis saisi', o.ref, k);
  if(al.i!=null){ const d=al.d? ANDERSON.find(x=>x.id===al.d) : S.ui.and.draft, r=d.rows[al.i]; r.pick=o.id; delete r.nocost; if(al.d) andRefresh(d, 'Colis '+k+' rattaché à '+o.ref); }
  closeModal(); toast(t('Contenu du colis enregistré'),'ok'); render();
};
A.andNoCost = el=>{ const {d, i, id}=andRowRef(el); if(!d) return;
  openModal(modalTpl(t('Sans coût fournisseur'), `<p class="small muted" style="margin-top:0">${t('Pour une ligne qui ne correspond à aucun produit du fournisseur (échange, frais, colis hors ERP). Elle reste visible et tracée.')}</p>
    <div class="field"><label for="ncR">${t('Motif')}</label><select class="select" id="ncR">${['Échange','Frais / retour','Colis hors ERP','Autre'].map(m=>`<option>${t(m)}</option>`).join('')}</select></div>
    <div class="field"><label for="ncN">${t('Précision')}</label><input class="input" id="ncN"></div>`,
    `<button class="btn" data-a="closeModal">${t('Annuler')}</button><button class="btn primary" data-a="andNoCostSave" data-d="${esc(id||'')}" data-i="${i}">${t('Enregistrer')}</button>`)); };
A.andNoCostSave = el=>{ const {d, r}=andRowRef(el); if(!r) return;
  r.nocost=[val('ncR'), val('ncN').trim()].filter(Boolean).join(' — '); delete r.pick;
  if(el.dataset.d) andRefresh(d, 'Sans coût fournisseur : '+r.track+' ('+r.nocost+')');
  closeModal(); render(); };
A.andRefresh = el=>{ const d=ANDERSON.find(x=>x.id===el.dataset.d); if(!d) return; andRefresh(d); toast(t('Lignes recalculées'),'ok'); render(); };
A.andAdj = el=>{ const d=ANDERSON.find(x=>x.id===el.dataset.d); if(!d) return;
  openModal(modalTpl(t('Ajustement du coût fournisseur')+' — #'+esc(d.ext), `<p class="small muted" style="margin-top:0">${t('Un paiement confirmé ne se modifie pas : la correction est ajoutée en ajustement daté et signé (positif = à payer en plus, négatif = à déduire).')}</p>
    <div class="grid2"><div class="field"><label for="ajS">${t('Fournisseur')}</label><select class="select" id="ajS">${SUPPLIERS.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="ajA">${t('Montant (DZD)')}</label><input class="input num" id="ajA" type="number"></div></div>
    <div class="field"><label for="ajR">${t('Motif (obligatoire)')}</label><input class="input" id="ajR"></div>`,
    `<button class="btn" data-a="closeModal">${t('Annuler')}</button><button class="btn primary" data-a="andAdjSave" data-d="${d.id}">${t('Enregistrer')}</button>`)); };
A.andAdjSave = el=>{ const d=ANDERSON.find(x=>x.id===el.dataset.d), amount=Math.round(+val('ajA')||0), reason=val('ajR').trim(), sid=+val('ajS')||1;
  if(!amount || !reason){ toast(t('Montant et motif obligatoires'),'bad'); return; }
  d.adj.push({at:Date.now(), by:me().name, sid, amount, reason});
  d.audit.push({at:Date.now(), by:me().name, action:'Ajustement '+(amount>0?'+':'')+nf(amount)+' DZD', note:supName(sid)+' · '+reason});
  log('Ajustement paiement Anderson', d.id, dzd(amount)+' · '+reason); closeModal(); render(); };
A.andVoid = el=>{ const d=ANDERSON.find(x=>x.id===el.dataset.d); if(!d) return;
  if(SUP_PAYMENTS.some(p=>p.andId===d.id)){ toast(t('Des paiements fournisseur sont enregistrés sur cet import : corrigez par un ajustement'),'bad'); return; }
  const why=prompt(t('Motif de l\'annulation de l\'import (il pourra être réimporté) :')); if(!why || !why.trim()) return;
  Object.assign(d, {status:'void', voidedAt:Date.now(), voidBy:me().name, voidReason:why.trim()});
  d.audit.push({at:Date.now(), by:me().name, action:'Import annulé', note:why.trim()});
  log('Import Anderson annulé', d.id, why.trim()); render(); };
A.andCsv = el=>{ const d=ANDERSON.find(x=>x.id===el.dataset.d);
  downloadCSV('anderson-'+d.ext+'.csv', [['Tracking','Référence','Destinataire','Wilaya','Commune','Montant','Frais','Net','Commande ERP','Produits','Coût fournisseur','Statut'],
    ...d.rows.map(r=>[r.track, r.ref, r.name, r.wilaya, r.commune, r.montant, r.fee, r.net, (ORDERS.find(o=>o.id===r.orderId)||{}).ref||'', (r.lines||[]).map(l=>l.q+'× '+l.name+' @'+l.cost).join(' | '), andRowCost(r), t((AND_ST[r.st]||[r.st])[0])])]); };

/* ---------- paiement du fournisseur ---------- */
A.andPay = el=>{ const d=ANDERSON.find(x=>x.id===el.dataset.d); if(!d || d.status!=='confirmed') return;
  const c=andCalc(d), left=s=>(c.sup[s]||0)-(c.paidBy[s]||0), sids=Object.keys(c.sup).map(Number).filter(s=>left(s)>0.5);
  if(!sids.length){ toast(t('Rien à payer pour ce paiement'),'bad'); return; }
  const sid=sids.includes(+el.dataset.s)? +el.dataset.s : sids[0], due=Math.round(left(sid));
  openModal(modalTpl(t('Payer le fournisseur')+' — #'+esc(d.ext), `<div class="grid2">
    <div class="field"><label for="apS">${t('Fournisseur')}</label><select class="select" id="apS" data-ch="andPayS" data-d="${d.id}">${sids.map(s=>`<option value="${s}" ${s===sid?'selected':''}>${esc(supName(s))} — ${t('reste')} ${dzd(left(s))}</option>`).join('')}</select></div>
    <div class="field"><label for="apA">${t('Montant payé')}</label><input class="input num" id="apA" type="number" min="1" max="${due}" value="${due}"></div>
    <div class="field"><label for="apD">${t('Date du paiement')}</label><input class="input" id="apD" type="date" value="${isoDay(Date.now())}"></div>
    <div class="field"><label for="apM">${t('Mode de paiement')}</label><select class="select" id="apM">${['Espèces','Virement','CCP','Chèque'].map(m=>`<option value="${m}">${t(m)}</option>`).join('')}</select></div>
    <div class="field"><label for="apR">${t('Référence (facultatif)')}</label><input class="input" id="apR"></div>
    <div class="field"><label for="apN">${t('Notes (facultatif)')}</label><input class="input" id="apN"></div></div>
    <p class="xs muted">${t('Paiement partiel accepté ; le montant ne peut pas dépasser le reste à payer.')} ${CBX.reserve? t('Le montant sort de la Réserve fournisseur')+' ('+dzd(CBX.reserve.balance)+').' : ''}</p>`,
    `<button class="btn" data-a="closeModal">${t('Annuler')}</button><button class="btn green" data-a="andPaySave" data-d="${d.id}">${ic('check','sm')} ${t('Enregistrer le paiement')}</button>`)); };
CH.andPayS = el=>A.andPay({dataset:{d:el.dataset.d, s:el.value}});
A.andPaySave = el=>{ const d=ANDERSON.find(x=>x.id===el.dataset.d); if(!d || d.status!=='confirmed') return;
  const c=andCalc(d), sid=+val('apS'), due=(c.sup[sid]||0)-(c.paidBy[sid]||0), amount=Math.round(+val('apA')||0);
  if(!(amount>0)){ toast(t('Montant invalide'),'bad'); return; }
  if(amount>due+0.5){ toast(t('Le montant dépasse le reste à payer')+' ('+dzd(due)+')','bad'); return; } // pas de double paiement
  const rows=d.rows.filter(r=>AND_PAYABLE.includes(r.st) && (r.lines||[]).some(l=>l.sid===sid)), id='PF-'+(Math.max(100, ...SUP_PAYMENTS.map(p=>+String(p.id).split('-')[1]||0))+1);
  SUP_PAYMENTS.push({id, supplierId:sid, at:Date.parse(val('apD')+'T12:00:00')||Date.now(), andId:d.id, amount, mode:val('apM'), ref:val('apR').trim(), note:val('apN').trim(),
    orderIds:[...new Set(rows.map(r=>r.orderId).filter(Boolean))], proof:'', by:me().name, confirmedAt:null,
    lines:rows.map(r=>{ const o=ORDERS.find(x=>x.id===r.orderId), L=r.lines.filter(l=>l.sid===sid), day=Date.parse(d.day+'T12:00:00'); // colis manuel : pas de commande, date du paiement Anderson
      return {orderId:r.orderId||null, ref:andRefOf(r,o)||r.track, track:r.track, deliveredAt:o? o.times.delivered : day, dhdPaidAt:o? o.times.paid : day, items:L.map(l=>({pid:l.pid, name:l.name, q:l.q, cost:l.cost})), amount:L.reduce((s,l)=>s+l.total,0)}; })});
  if(CBX.reserve) cashMove('reserve', -amount, 'Paiement fournisseur', id, supName(sid)+' · Anderson #'+d.ext);
  d.audit.push({at:Date.now(), by:me().name, action:'Paiement fournisseur '+id, note:supName(sid)+' · '+dzd(amount)+' · '+val('apM')});
  log('Paiement fournisseur', id, supName(sid)+' · '+dzd(amount)+' · Anderson #'+d.ext);
  closeModal(); toast(t('Paiement enregistré')+' : '+dzd(amount),'ok'); render(); };

/* ---------- colis hors ERP saisis à la main : produits et prix d'achat gardés sur la ligne du paiement (r.manual, r.lines),
   jamais de commande créée ; le n° de suivi d'Anderson reste celui de la ligne ---------- */
// colis déjà inclus dans un paiement fournisseur enregistré : il ne change plus que par ajustement
const andLocked = (d, r) => SUP_PAYMENTS.some(p=>p.andId===d.id && (p.lines||[]).some(l=>andUp(l.track)===andUp(r.track)));
const andSrc = r => r.st==='manual'? 'MANUAL' : 'ERP';
const andRefOf = (r, o) => o? o.ref : (r.manual||{}).ref || r.ref || '';
const andCliOf = (r, o) => (r.manual||{}).name || r.name || (o? (CBY[o.customerId]||{}).name || '' : '');
// raison pour laquelle cette ligne ne peut pas être saisie à la main (null = possible)
function andManBlock(d, i){
  const r=d.rows[i], k=andUp(r && r.track);
  if(!r || d.status!=='confirmed') return t('Paiement non confirmé');
  if(!k) return t('n° de suivi absent');
  if(r.st==='manual' && andLocked(d, r)) return t('Règlement fournisseur déjà commencé : la correction passe par un ajustement');
  if(!['unmatched','manual'].includes(r.st)) return t('Seul un colis « Non rapproché » peut être ajouté manuellement');
  if(!(+r.montant>0)) return t('Colis sans encaissement (retour ?) : pas de coût fournisseur');
  const o=[...(andIndex().track[k]||[])][0]; if(o) return t('Ce n° de suivi existe dans la commande')+' '+o.ref+' : '+t('utilisez « Rattacher »');
  const other=andDone(d.id)[k]; if(other) return t('Ce n° de suivi est déjà dans le paiement')+' #'+other.ext;
  if(d.rows.some((x,j)=>j!==i && andUp(x.track)===k && x.st!=='dup')) return t('Ce n° de suivi est déjà saisi dans ce paiement');
  return null;
}
const andManTot = M => M.L.reduce((s,l)=>s+(+l.q||0)*(+l.cost||0),0);
// nom tapé = produit du catalogue → son prix d'achat actuel (modifiable ensuite) ; true si un produit vient d'être reconnu
function andManMatch(M){ let hit=false;
  M.L.forEach(l=>{ const p=PRODUCTS.find(x=>x.status!=='corbeille' && x.name===String(l.name||'').trim());
    if(!p) l.pid=null; else if(p.id!==l.pid){ l.pid=p.id; l.cost=+p.cost||0; hit=true; } });
  return hit; }
function andManRead(){ const M=S.ui.and.man, all=[...document.querySelectorAll('.modal [data-in^="andMan"]')];
  all.forEach(el=>{ const k=el.dataset.k; if(el.dataset.in==='andManF') M[k]=el.value; else if(k!=='name' && M.L[+el.dataset.j]) M.L[+el.dataset.j][k]=+el.value; });
  all.forEach(el=>{ if(el.dataset.in==='andManL' && el.dataset.k==='name' && M.L[+el.dataset.j]) M.L[+el.dataset.j].name=el.value; }); // noms en dernier : un produit reconnu remplace le prix
  return andManMatch(M); }
A.andMan = el=>{ const d=ANDERSON.find(x=>x.id===el.dataset.d), i=+el.dataset.i, r=d && d.rows[i]; if(!r) return;
  const why=andManBlock(d, i); if(why){ toast(why,'bad'); return; }
  const m=r.manual||{}, L=r.st==='manual'? r.lines.map(l=>({pid:l.pid||null, name:l.name, q:l.q, cost:l.cost})) : [];
  S.ui.and.man={d:d.id, i, ref:m.ref ?? r.ref ?? '', name:m.name ?? r.name ?? '', note:m.note||'', sid:m.sid || (SUPPLIERS[0]||{}).id || 1, L:L.length? L : [{pid:null, name:'', q:1, cost:0}]};
  andManModal(); };
function andManModal(){
  const M=S.ui.and.man, d=ANDERSON.find(x=>x.id===M.d), r=d.rows[M.i], inp=(k,l,a)=>`<div class="field"><label>${t(l)}<input class="input" value="${esc(M[k])}" data-in="andManF" data-k="${k}" ${a||''}></label></div>`;
  openModal(modalTpl(t(r.manual? 'Modifier la saisie manuelle' : 'Ajouter manuellement')+' — '+esc(r.track), `<p class="small muted" style="margin-top:0">${t('Colis traité hors ERP : ses produits et prix d\'achat restent dans ce paiement Anderson. Aucune commande n\'est créée.')}</p>
    <div class="grid2"><div class="field"><label>${t('N° de suivi')}<input class="input" dir="ltr" value="${esc(r.track)}" readonly></label></div>
      <div class="field"><label>${t('Paiement Anderson')}<input class="input" dir="ltr" value="#${esc(d.ext)}" readonly></label></div>
      ${inp('ref','Référence ERP (facultatif)','dir="ltr"')}${inp('name','Client (facultatif)')}
      <div class="field"><label>${t('Fournisseur (produits hors catalogue)')}<select class="select" data-ch="andManS">${SUPPLIERS.map(s=>`<option value="${s.id}" ${s.id===M.sid?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label></div>
      ${inp('note','Notes (facultatif)')}</div>
    <datalist id="andManP">${PRODUCTS.filter(p=>p.status!=='corbeille').map(p=>`<option value="${esc(p.name)}">`).join('')}</datalist>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Produit')}</th><th class="r">${t('Quantité')}</th><th class="r">${t('Prix d\'achat')}</th><th class="r">${t('Coût')}</th><th></th></tr></thead><tbody>
    ${M.L.map((l,j)=>`<tr><td><input class="input" list="andManP" value="${esc(l.name)}" data-in="andManL" data-j="${j}" data-k="name" placeholder="${t('Produit du catalogue ou nom libre')}" aria-label="${t('Produit')}"><div class="xs muted">${l.pid? t('catalogue ERP')+' · '+esc(supName(supOf(l.pid))) : t('hors catalogue')}</div></td>
      <td class="r"><input class="input num" type="number" min="1" step="1" value="${l.q}" data-in="andManL" data-j="${j}" data-k="q" style="width:80px" aria-label="${t('Quantité')}"></td>
      <td class="r"><input class="input num" type="number" min="0" step="any" value="${l.cost}" data-in="andManL" data-j="${j}" data-k="cost" style="width:110px" aria-label="${t('Prix d\'achat')}"></td>
      <td class="r num" id="andManT${j}">${dzd((+l.q||0)*(+l.cost||0))}</td><td>${M.L.length>1? `<button class="btn sm ghost" data-a="andManDel" data-j="${j}" aria-label="${t('Retirer')}">✕</button>` : ''}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="3"><button class="btn sm" data-a="andManAdd">+ ${t('Ajouter un produit')}</button></td><td class="r num"><b id="andManTot">${dzd(andManTot(M))}</b></td><td></td></tr></tfoot></table></div>
    ${r.manual? `<p class="xs muted">${t('Créé par')} ${esc(r.manual.by)} · ${fDT(r.manual.at)}${r.manual.upd? ' · '+t('modifié par')+' '+esc(r.manual.updBy)+' · '+fDT(r.manual.upd) : ''}</p>` : ''}`,
    `<button class="btn" data-a="closeModal">${t('Annuler')}</button><button class="btn primary" data-a="andManSave">${ic('check','sm')} ${t('Enregistrer')}</button>`, true));
}
IN.andManF = IN.andManL = ()=>{ const M=S.ui.and.man; if(andManRead()) return andManModal();
  M.L.forEach((l,j)=>{ const e=document.getElementById('andManT'+j); if(e) e.textContent=dzd((+l.q||0)*(+l.cost||0)); });
  const e=document.getElementById('andManTot'); if(e) e.textContent=dzd(andManTot(M)); };
CH.andManS = el=>{ S.ui.and.man.sid=+el.value; };
A.andManAdd = ()=>{ andManRead(); S.ui.and.man.L.push({pid:null, name:'', q:1, cost:0}); andManModal(); };
A.andManDel = el=>{ andManRead(); S.ui.and.man.L.splice(+el.dataset.j,1); andManModal(); };
A.andManSave = ()=>{ const M=S.ui.and.man, d=M && ANDERSON.find(x=>x.id===M.d), r=d && d.rows[M.i]; if(!r) return; andManRead();
  const why=andManBlock(d, M.i); if(why){ toast(why,'bad'); return; }
  const L=M.L.map(l=>({pid:l.pid||null, name:String(l.name||'').trim(), q:Math.floor(+l.q||0), cost:Math.round((+l.cost||0)*100)/100})).filter(l=>l.name || l.q>1 || l.cost);
  if(!L.length){ toast(t('Indiquez au moins un produit'),'bad'); return; }
  if(L.some(l=>!l.name || !(l.q>0) || !(l.cost>0))){ toast(t('Chaque produit : nom, quantité (1 ou plus) et prix d\'achat'),'bad'); return; }
  const lines=L.map(l=>({pid:l.pid, name:l.pid? andProd(l.pid) : l.name, q:l.q, cost:l.cost, total:l.q*l.cost, sid:l.pid? supOf(l.pid) : M.sid}));
  const now=Date.now(), old=r.st==='manual'? {at:r.manual.upd||r.manual.at, by:r.manual.updBy||r.manual.by, ref:r.manual.ref, name:r.manual.name, note:r.manual.note, sid:r.manual.sid, lines:r.lines, cost:r.cost} : null;
  r.manual={at:old? r.manual.at : now, by:old? r.manual.by : me().name, ref:String(M.ref||'').trim(), name:String(M.name||'').trim(), note:String(M.note||'').trim(), sid:M.sid,
    ...(old? {upd:now, updBy:me().name} : {}), hist:old? [...(r.manual.hist||[]), old] : []}; // versions précédentes gardées
  Object.assign(r, {st:'manual', lines, cost:lines.reduce((s,l)=>s+l.total,0), at:now, note:r.manual.note}); delete r.pick; delete r.nocost; delete r.cand;
  const what=lines.map(l=>l.q+'× '+l.name+' @'+l.cost).join(', ');
  d.audit.push({at:now, by:me().name, action:old? 'Saisie manuelle modifiée' : 'Colis ajouté manuellement', note:r.track+' · '+(old? dzd(old.cost)+' → ' : '')+dzd(r.cost)+' · '+what});
  log(old? 'Saisie manuelle modifiée' : 'Colis ajouté manuellement', d.id, r.track+' · '+dzd(r.cost));
  S.ui.and.man=null; closeModal(); toast(t('Colis enregistré')+' : '+dzd(r.cost),'ok'); render(); };

/* ---------- relevé de règlement fournisseur : PDF (impression A4 du navigateur) et classeur Excel ---------- */
// colis payables du paiement (ERP + manuels), lignes du fournisseur sid (tous si sid absent)
const andStmtRows = (d, sid) => d.rows.filter(r=>AND_PAYABLE.includes(r.st)).map(r=>({r, o:ORDERS.find(x=>x.id===r.orderId), L:(r.lines||[]).filter(l=>sid==null || l.sid===sid)})).filter(x=>x.L.length);
const andSupState = (c, sid) => (c.paidBy[sid]||0)+0.5>=(c.sup[sid]||0)? 'Payé' : c.paidBy[sid]>0? 'Partiellement payé' : 'À payer';
function andStmtHtml(d, sid){
  const c=andCalc(d), co=docCo(), P=andStmtRows(d, sid), mono=s=>`<span style="font-variant-numeric:tabular-nums">${s}</span>`, sum=f=>P.reduce((s,x)=>s+x.L.reduce((a,l)=>a+f(l),0),0);
  const adj=(d.adj||[]).filter(a=>a.sid===sid).reduce((s,a)=>s+a.amount,0), total=c.sup[sid]||0, paid=c.paidBy[sid]||0, due=total-paid, nErp=P.filter(x=>andSrc(x.r)==='ERP').length;
  const head=`<div class="doc-head"><div><img src="assets/brand/logo.png" alt="${esc(co.name)}" class="doc-logo"><div class="doc-co"><b>${esc(co.name)}</b><br>${esc(co.address)}<br>${esc(co.phone)}</div></div>
    <div class="doc-title"><h1 style="color:${esc(co.color)};font-size:19px">RELEVÉ DE RÈGLEMENT FOURNISSEUR</h1><table><tr><td>Paiement Anderson</td><td><b>#${esc(d.ext)}</b></td></tr><tr><td>Date du paiement</td><td>${esc(d.day)}</td></tr><tr><td>Fournisseur</td><td><b>${esc(supName(sid))}</b></td></tr><tr><td>Édité le</td><td>${new Date().toLocaleDateString('fr-DZ')}</td></tr></table></div></div>`;
  const table=`<table class="doc-tbl and-st"><thead style="background:${esc(co.color)}"><tr><th>N° de suivi</th><th>Réf. ERP</th><th>Client</th><th>Source</th><th>Produit</th><th class="r">Qté</th><th class="r">Prix d'achat</th><th class="r">Coût</th></tr></thead><tbody>
    ${P.map(({r,o,L})=>L.map((l,k)=>`<tr class="${k?'':'and-p'}">${k?'':`<td rowspan="${L.length}" dir="ltr"><b>${esc(r.track)}</b></td><td rowspan="${L.length}">${esc(andRefOf(r,o)||'—')}</td><td rowspan="${L.length}">${esc(andCliOf(r,o)||'—')}</td><td rowspan="${L.length}">${andSrc(r)}</td>`}<td>${esc(l.name)}</td><td class="r">${mono(l.q)}</td><td class="r">${mono(dzd(l.cost))}</td><td class="r">${mono(dzd(l.total))}</td></tr>`).join('')).join('') || '<tr><td colspan="8">Aucun colis payable pour ce fournisseur.</td></tr>'}</tbody></table>`;
  const tot=`<div class="doc-parties"><div class="doc-box"><small>Colis</small>Colis réglés dans ce relevé : <b>${P.length}</b><br>dont rapprochés ERP : <b>${nErp}</b> · ajoutés manuellement : <b>${P.length-nErp}</b><br>Produits (quantité totale) : <b>${sum(l=>l.q)}</b></div>
    <div class="doc-tot" style="margin:0"><table style="width:100%"><tr><td>Coût des produits</td><td class="r">${mono(dzd(sum(l=>l.total)))}</td></tr>${adj? `<tr><td>Ajustements</td><td class="r">${mono(dzd(adj))}</td></tr>` : ''}<tr><td><b>Total coût fournisseur</b></td><td class="r"><b>${mono(dzd(total))}</b></td></tr><tr><td>Déjà payé au fournisseur</td><td class="r">${mono('− '+dzd(paid))}</td></tr>
    <tr class="grand" style="background:${esc(co.color)}"><td>RESTE À PAYER AU FOURNISSEUR</td><td class="r">${mono(dzd(due))}</td></tr></table></div></div>`;
  return `<div class="doc-sheet">${head}${table}${tot}<div class="doc-box" contenteditable="true" style="min-height:60px"><small>Notes</small></div><div class="doc-sign"><div><small>${esc(co.name)} — cachet et signature</small></div><div><small>Fournisseur — reçu et approuvé</small></div></div><div class="doc-foot">${esc(co.footer)}</div></div>`;
}
A.andStmt = el=>{ const d=ANDERSON.find(x=>x.id===el.dataset.d); if(!d) return; const c=andCalc(d), sids=Object.keys(c.sup).map(Number);
  if(!sids.length){ toast(t('Aucun colis payable dans ce paiement'),'bad'); return; }
  const sid=sids.includes(+el.dataset.s)? +el.dataset.s : sids[0];
  openModal(modalTpl(t('Relevé de règlement fournisseur')+' — #'+esc(d.ext), `<div class="doc-wrap"><div id="docArea" class="doc-area">${andStmtHtml(d, sid)}</div></div>`,
    `${sids.length>1? `<select class="select" data-ch="andStmtS" data-d="${d.id}" aria-label="${t('Fournisseur')}" style="width:auto">${sids.map(s=>`<option value="${s}" ${s===sid?'selected':''}>${esc(supName(s))}</option>`).join('')}</select>` : ''}<span class="small muted grow">${t('Dans la fenêtre d\'impression, choisissez « Enregistrer au format PDF ».')}</span><button class="btn" data-a="closeModal">${t('Fermer')}</button><button class="btn primary" data-a="andStmtPrint" data-v="${esc('releve-fournisseur-'+d.ext+'-'+supName(sid))}">${ic('download','sm')} ${t('Télécharger PDF')}</button>`));
  document.querySelector('.modal').classList.add('doc-modal'); };
CH.andStmtS = el=>A.andStmt({dataset:{d:el.dataset.d, s:el.value}});
A.andStmtPrint = el=>{ const title=document.title; document.title=el.dataset.v; document.body.classList.add('printing-doc'); window.print(); document.body.classList.remove('printing-doc'); document.title=title; };

// .xlsx écrit sans bibliothèque : zip sans compression (méthode 0) de quelques fichiers XML
function andZip(files){
  const enc=new TextEncoder(), T=[...Array(256)].map((_,n)=>{ for(let k=0;k<8;k++) n=n&1? 0xEDB88320^(n>>>1) : n>>>1; return n>>>0; });
  const crc=b=>{ let c=~0; for(const x of b) c=T[(c^x)&255]^(c>>>8); return ~c>>>0; }, parts=[], cen=[]; let off=0;
  Object.entries(files).forEach(([name, txt])=>{ const nm=enc.encode(name), data=enc.encode(txt), c=crc(data), h=new DataView(new ArrayBuffer(30)), e=new DataView(new ArrayBuffer(46));
    h.setUint32(0,0x04034b50,true); h.setUint16(4,20,true); h.setUint16(6,0x800,true); h.setUint16(12,33,true); h.setUint32(14,c,true); h.setUint32(18,data.length,true); h.setUint32(22,data.length,true); h.setUint16(26,nm.length,true);
    e.setUint32(0,0x02014b50,true); e.setUint16(4,20,true); e.setUint16(6,20,true); e.setUint16(8,0x800,true); e.setUint16(14,33,true); e.setUint32(16,c,true); e.setUint32(20,data.length,true); e.setUint32(24,data.length,true); e.setUint16(28,nm.length,true); e.setUint32(42,off,true);
    parts.push(new Uint8Array(h.buffer), nm, data); cen.push(new Uint8Array(e.buffer), nm); off+=30+nm.length+data.length; });
  const size=cen.reduce((s,b)=>s+b.length,0), end=new DataView(new ArrayBuffer(22)), n=Object.keys(files).length;
  end.setUint32(0,0x06054b50,true); end.setUint16(8,n,true); end.setUint16(10,n,true); end.setUint32(12,size,true); end.setUint32(16,off,true);
  const all=[...parts, ...cen, new Uint8Array(end.buffer)], out=new Uint8Array(all.reduce((s,b)=>s+b.length,0)); let p=0; all.forEach(b=>{ out.set(b,p); p+=b.length; });
  return out;
}
const andX = s => String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'');
const andCol = n => n<26? String.fromCharCode(65+n) : andCol(Math.floor(n/26)-1)+String.fromCharCode(65+n%26);
// cellule = nombre, texte ou {v, f (formule), s (style)} ; styles : 1 en-tête, 2 montant, 3 total montant, 4 total texte, 5 total quantité, 6 titre
function andSheetXml(rows, o){
  const cell=(x,r,c)=>{ if(x==null || x==='') return ''; const v=typeof x==='object'? x : {v:x}, ref=andCol(c)+(r+1), s=v.s? ` s="${v.s}"` : '';
    return v.f!=null? `<c r="${ref}"${s}><f>${andX(v.f)}</f><v>${+v.v||0}</v></c>` : typeof v.v==='number'? `<c r="${ref}"${s}><v>${v.v}</v></c>` : `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${andX(v.v)}</t></is></c>`; };
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${o.freeze? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${o.freeze}" topLeftCell="A${o.freeze+1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : ''}<cols>${o.cols.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((R,r)=>`<row r="${r+1}">${R.map((x,c)=>cell(x,r,c)).join('')}</row>`).join('')}</sheetData>${o.filter? `<autoFilter ref="${o.filter}"/>` : ''}</worksheet>`;
}
function andXlsxBuild(d){
  const c=andCalc(d), P=andStmtRows(d), L=P.flatMap(({r,o,L})=>L.map(l=>({r,o,l}))), last=Math.max(2, L.length+1), DT="'Détail produits'!";
  const det=[['Paiement','N° de suivi','Référence ERP','Client','Source','Fournisseur','Produit','Quantité','Prix d\'achat','Coût total','Statut règlement'].map(v=>({v, s:1})),
    ...L.map(({r,o,l},i)=>['#'+d.ext, r.track, andRefOf(r,o), andCliOf(r,o), andSrc(r), supName(l.sid), l.name, l.q, {v:l.cost, s:2}, {f:`H${i+2}*I${i+2}`, v:l.total, s:2}, andSupState(c, l.sid)]),
    [], ['','','','','','',{v:'TOTAL', s:4}, {f:`SUBTOTAL(109,H2:H${last})`, v:L.reduce((s,x)=>s+x.l.q,0), s:5}, '', {f:`SUBTOTAL(109,J2:J${last})`, v:c.erp+c.man, s:3}]];
  const sf=src=>`SUMIFS(${DT}J2:J${last},${DT}E2:E${last},"${src}")`, m=(v,s)=>({v, s:s||2});
  const sum=[[{v:'Relevé de règlement fournisseur — '+docCo().name, s:6}], [], ['Paiement Anderson','#'+d.ext], ['Date du paiement', d.day], ['Fichier importé', (d.file||{}).name||''], ['Édité le', new Date().toISOString().slice(0,10)], [],
    ['Total encaissements', m(c.montant)], ['Frais Anderson', m(c.fee)], ['Net recouvert', m(c.net)],                                  // lignes 8–10
    ['Coût fournisseur — colis ERP', {f:sf('ERP'), v:c.erp, s:2}], ['Coût fournisseur — colis ajoutés manuellement', {f:sf('MANUAL'), v:c.man, s:2}], ['Ajustements', m(c.adj)], // 11–13
    [{v:'Total coût fournisseur', s:4}, {f:'B11+B12+B13', v:c.cost, s:3}], ['Déjà payé au fournisseur', m(c.paid)], [{v:'Reste à payer au fournisseur', s:4}, {f:'B14-B15', v:c.due, s:3}], // 14–16
    [{v:'Trésorerie restante (Net − coût fournisseur)', s:4}, {f:'B10-B14', v:c.cash, s:3}], [],                                          // 17
    ['Colis dans le paiement', d.rows.length], ['Colis payables rapprochés ERP', P.filter(x=>andSrc(x.r)==='ERP').length], ['Colis ajoutés manuellement', P.filter(x=>andSrc(x.r)==='MANUAL').length],
    ...Object.keys(c.sup).map(Number).map(s=>['Reste à payer — '+supName(s), m((c.sup[s]||0)-(c.paidBy[s]||0))])];
  const ns='xmlns="http://schemas.openxmlformats.org/', X='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return andZip({
    '[Content_Types].xml':`${X}<Types ${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels':`${X}<Relationships ${ns}package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml':`${X}<workbook ${ns}spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Résumé" sheetId="1" r:id="rId1"/><sheet name="Détail produits" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="1" hidden="1">${andX(DT)}$A$1:$K$${last}</definedName></definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    'xl/_rels/workbook.xml.rels':`${X}<Relationships ${ns}package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml':`${X}<styleSheet ${ns}spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0 &quot;DA&quot;"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFD6400"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF1E6"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="3" fontId="1" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    'xl/worksheets/sheet1.xml':andSheetXml(sum, {cols:[46,20]}),
    'xl/worksheets/sheet2.xml':andSheetXml(det, {cols:[11,24,14,22,10,20,34,10,14,14,18], freeze:1, filter:'A1:K'+last})});
}
A.andXls = el=>{ const d=ANDERSON.find(x=>x.id===el.dataset.d); if(!d) return;
  const name='releve-fournisseur-anderson-'+d.ext+'.xlsx', u=URL.createObjectURL(new Blob([andXlsxBuild(d)], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})), a=document.createElement('a');
  a.href=u; a.download=name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(u),2000); toast(t('Fichier exporté')+' : '+name,'ok'); };

/* ---------- vues ---------- */
const andSt = d => d.status==='cancelled'? `<span class="badge">${t('Import abandonné')}</span>` : d.status==='void'? andBadge(AND_PAY,'void') : (c=>
  `<span class="badge green">${t('Importé')}</span> ${c.linked===0? `<span class="badge red">${t('Non rapproché')}</span>` : c.open? `<span class="badge amber">${t('Partiellement rapproché')}</span>` : `<span class="badge green">${t('Rapproché')}</span>`}${c.recon? ` <span class="badge red">${t('Rapprochement requis')}</span>` : ''} ${andBadge(AND_PAY, c.pay)}`)(andCalc(d));
const andLink = d => `<a href="#/erp/anderson/${esc(d.id)}"><b>#${esc(d.ext)}</b></a>`;
const andRowCost = r => (r.lines||[]).reduce((s,l)=>s+l.total,0); // prix d'achat des produits du colis (même déjà réglés)
const andLinesHtml = L => (L||[]).map(l=>`<div class="xs">${l.q}× ${esc(l.name)} <span class="muted">@ ${nf(l.cost)}</span></div>`).join('') || '<span class="muted">—</span>';
function andActs(d, i, st){
  const a=`data-d="${esc(d||'')}" data-i="${i}"`;
  if(st==='review') return (d? `<button class="btn sm" data-a="andRefresh" data-d="${esc(d)}">${t('Recalculer')}</button> ` : '')+`<button class="btn sm ghost" data-a="andNoCost" ${a}>${t('Sans coût')}</button>`;
  if(st==='unmatched' || st==='conflict' || st==='alloc') return (st==='unmatched' && d? `<button class="btn sm primary" data-a="andMan" ${a}>${t('Ajouter manuellement')}</button> ` : '')+`<button class="btn sm" data-a="andAlloc" ${a}>${t(st==='alloc'?'Saisir le contenu':'Rattacher')}</button> <button class="btn sm ghost" data-a="andNoCost" ${a}>${t('Sans coût')}</button>`;
  if(st==='manual' && d) return (D=>andLocked(D, D.rows[i]))(ANDERSON.find(x=>x.id===d))? `<span class="xs muted">${t('Règlement commencé : correction par ajustement')}</span>` : `<button class="btn sm" data-a="andMan" ${a}>${ic('edit','sm')} ${t('Modifier')}</button>`;
  if(st==='noprice') return d? `<button class="btn sm" data-a="andRefresh" data-d="${esc(d)}">${t('Recalculer')}</button>` : `<span class="xs muted">${t('Renseignez le prix d\'achat du produit')}</span>`;
  return '';
}
function viewAnderson(){
  if(!seesCost()) return erpShell('anderson', t('Paiements Anderson'), '', `<div class="lock-note">${ic('lock','sm')} ${t('Montants visibles par l\'Admin uniquement.')}</div>`);
  const id=route().parts[2], d=id && ANDERSON.find(x=>x.id===id);
  if(d) return erpShell('anderson', t('Paiement Anderson')+' #'+esc(d.ext), t('Décharge du')+' '+esc(d.day)+' · '+esc(d.file? d.file.name : ''), andDetail(d), `<a class="btn" href="#/erp/anderson">${ic('chevL','sm')} ${t('Tous les paiements')}</a>`);
  const u=S.ui.and, tabs=[['dash','Tableau de bord financier'],['import','Importer un paiement'],['history','Historique des imports'],['recon','Rapprochement des suivis'],['split','Colis découpés'],['settle','Règlement fournisseur'],['pays','Paiements fournisseur']];
  const inner={dash:andDashHtml, import:andImportHtml, history:andHistHtml, recon:andReconHtml, split:andSplitHtml, settle:andSettleHtml, pays:andPaysHtml}[u.tab] || andDashHtml;
  return erpShell('anderson', t('Paiements Anderson'), t('Décharges de paiement, coût fournisseur colis par colis, règlement'), card('', `<div class="tabs">${tabs.map(([k,l])=>`<button class="${u.tab===k?'on':''}" data-a="andTab" data-v="${k}">${t(l)}${k==='recon'? (n=>n? ` <span class="c">${n}</span>` : '')(andOpenRows().length) : ''}</button>`).join('')}</div>${inner()}`));
}
ERP_VIEWS.admin.anderson = ()=>viewAnderson();
A.andTab = el=>{ S.ui.and.tab=el.dataset.v; render(); };
CH.andF = el=>{ S.ui.and.f[el.dataset.k]=el.dataset.k==='sid'? +el.value||'' : el.value; render(); };
const andOpenRows = () => ANDERSON.filter(d=>d.status==='confirmed').flatMap(d=>d.rows.map((r,i)=>({d, r, i})).filter(x=>AND_OPEN.includes(x.r.st)));

function andDashHtml(){
  const f=S.ui.and.f, sid=f.sid||0, conf=ANDERSON.filter(d=>d.status==='confirmed').sort((a,b)=>String(b.day).localeCompare(a.day));
  const L=conf.filter(d=>(!f.from || d.day>=f.from) && (!f.to || d.day<=f.to) && (!f.pay || d.id===f.pay)).map(d=>[d, andCalc(d)])
    .filter(([d,c])=>(!sid || c.sup[sid]!=null) && (!f.st || (f.st==='recon'? c.recon : c.pay===f.st)));
  const T=L.reduce((a,[d,c])=>({enc:a.enc+c.montant, fee:a.fee+c.fee, net:a.net+c.net, cost:a.cost+(sid? c.sup[sid]||0 : c.cost), paid:a.paid+(sid? c.paidBy[sid]||0 : c.paid), n:a.n+c.delivered, open:a.open+c.open}), {enc:0,fee:0,net:0,cost:0,paid:0,n:0,open:0});
  const sel=(k,opts)=>`<select class="select" data-ch="andF" data-k="${k}" aria-label="${k}">${opts.map(([v,l])=>`<option value="${esc(v)}" ${String(f[k]||'')===String(v)?'selected':''}>${esc(l)}</option>`).join('')}</select>`;
  return `<div class="card-b row wrap" style="gap:8px;align-items:flex-end">
      <div class="field"><label>${t('Du')}<input class="input" type="date" value="${esc(f.from||'')}" data-ch="andF" data-k="from"></label></div>
      <div class="field"><label>${t('Au')}<input class="input" type="date" value="${esc(f.to||'')}" data-ch="andF" data-k="to"></label></div>
      <div class="field"><label>${t('Paiement Anderson')}${sel('pay', [['',t('Tous')], ...conf.map(d=>[d.id, '#'+d.ext+' · '+d.day])])}</label></div>
      <div class="field"><label>${t('Fournisseur')}${sel('sid', [['',t('Tous')], ...SUPPLIERS.map(s=>[s.id, s.name])])}</label></div>
      <div class="field"><label>${t('Statut de paiement')}${sel('st', [['',t('Tous')], ['recon',t('Rapprochement requis')], ['settled',t('Réglé — à payer')], ['partial',t('Partiellement payé')], ['paid',t('Payé')]])}</label></div></div>
    <div class="card-b" style="padding-top:0"><div class="kpis">${kpi(t('Total encaissements'), dzd(T.enc))}${kpi(t('Total frais Anderson'), dzd(T.fee))}${kpi(t('Coût fournisseur'), dzd(T.cost))}${kpi(t('Payé au fournisseur'), dzd(T.paid))}${kpi(t('Reste à payer au fournisseur'), dzd(T.cost-T.paid), '', 'accent')}
      ${kpi(t('Marge brute'), dzd(T.enc-T.cost), t('encaissements − coût fournisseur'))}${kpi(t('Trésorerie restante'), dzd(T.net-T.cost), t('net recouvert − coût fournisseur'))}${kpi(t('Paiements Anderson'), L.length, dzd(T.net)+' '+t('net recouvert'))}${kpi(t('Colis livrés'), T.n)}${kpi(t('Suivis non rapprochés'), T.open, T.open? t('à résoudre dans Rapprochement') : '', T.open?'red':'')}</div>
      <p class="xs muted">${t('La trésorerie restante n\'est pas le bénéfice net : la publicité Facebook et les autres charges ne sont pas déduites.')}</p></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Paiement')}</th><th>${t('Date')}</th><th class="r">${t('Colis')}</th><th class="r">${t('Encaissements')}</th><th class="r">${t('Frais')}</th><th class="r">${t('Net recouvert')}</th><th class="r">${t('Coût fournisseur')}</th><th class="r">${t('Payé')}</th><th class="r">${t('Reste')}</th><th class="r">${t('Trésorerie restante')}</th><th>${t('Statut')}</th></tr></thead><tbody>
    ${L.map(([d,c])=>`<tr><td>${andLink(d)}</td><td class="small">${esc(d.day)}</td><td class="r num">${c.delivered}</td><td class="r num">${dzd(c.montant)}</td><td class="r num down">${dzd(c.fee)}</td><td class="r num">${dzd(c.net)}</td><td class="r num">${dzd(c.cost)}</td><td class="r num">${dzd(c.paid)}</td><td class="r num"><b>${dzd(c.due)}</b></td><td class="r num ${c.cash<0?'down':'up'}">${dzd(c.cash)}</td><td>${andSt(d)}</td></tr>`).join('') || emptyRow(11,'Aucun paiement importé')}</tbody></table></div>`;
}
function andImportHtml(){
  const dr=S.ui.and.draft;
  if(S.ui.and.busy) return `<div class="card-b"><span class="muted">${t('Lecture du fichier…')}</span></div>`;
  if(!dr) return `<div class="card-b"><label class="and-drop" style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:34px;border:2px dashed var(--line);border-radius:12px;cursor:pointer;text-align:center">
      ${ic('upload')}<b>${t('Choisir ou glisser la décharge d\'Anderson')}</b><span class="small muted">${t('PDF « Décharge de paiement expéditeur », Excel (.xlsx, .xls) ou CSV — le format est reconnu automatiquement')}</span>
      <input type="file" accept=".pdf,.xlsx,.xls,.csv,application/pdf" data-ch="andFile" hidden></label>
    <details style="margin-top:12px"><summary class="small">${t('Ou coller le texte de la décharge')}</summary><textarea class="input" id="andTxt" rows="6" dir="ltr" style="width:100%;font-size:12px;margin-top:6px" aria-label="${t('Texte de la décharge')}"></textarea><button class="btn sm" data-a="andPaste">${t('Lire le texte')}</button></details>
    <p class="xs muted">${t('Rien n\'est enregistré avant « Confirmer l\'import ».')}</p></div>`;
  const ev=andEval(dr.rows, 'AND-'+dr.ext), R=dr.rows, sum=f=>R.reduce((s,r)=>s+(+r[f]||0),0), cnt=st=>ev.filter(e=>[].concat(st).includes(e.st)).length;
  const checks=andChecks(dr), ex=ANDERSON.find(x=>x.id==='AND-'+String(dr.ext).replace(/^#/,'') && x.status==='confirmed'), costT=ev.reduce((s,e)=>s+(e.st==='ok'? e.cost : 0),0);
  return `<div class="card-b">
    <div class="row wrap" style="gap:10px;align-items:flex-end"><div class="field"><label>${t('N° de transaction')}<input class="input" dir="ltr" value="${esc(dr.ext)}" data-ch="andHead" data-k="ext"></label></div>
      <div class="field"><label>${t('Date du paiement')}<input class="input" type="date" value="${esc(dr.day)}" data-ch="andHead" data-k="day"></label></div>
      <div class="small muted">${ic('file','sm')} ${esc(dr.file.name)} · ${esc(dr.file.fmt.toUpperCase())}${dr.head.sender? ' · '+t('Expéditeur')+' : '+esc(dr.head.sender) : ''}</div></div>
    ${ex? `<div class="lock-note" style="margin-top:10px">${ic('alert','sm')} ${t('Ce paiement est déjà importé')} (${fDate(ex.importedAt)}) : ${andLink(ex)}. ${t('Annulez l\'import existant pour le réimporter.')}</div>` : ''}
    <div class="kpis" style="margin-top:12px">${kpi(t('Paiement'), '#'+esc(dr.ext||'?'), esc(dr.day||''))}${kpi(t('Colis'), R.length, dr.head.count? t('annoncés')+' : '+dr.head.count : '')}${kpi(t('Total encaissements'), dzd(sum('montant')))}${kpi(t('Frais de livraison'), dzd(sum('liv')))}${kpi(t('Autres frais'), dzd(sum('fee')-sum('liv')))}${kpi(t('Net recouvert'), dzd(sum('net')), dr.head.net!=null? t('document')+' : '+dzd(dr.head.net) : '')}
      ${kpi(t('N° de suivi lus'), R.filter(r=>r.track).length)}${kpi(t('Références lues'), R.filter(r=>r.ref).length)}${kpi(t('Colis rapprochés'), cnt('ok'), dzd(costT)+' '+t('coût fournisseur'))}${kpi(t('Non rapprochés / à résoudre'), cnt(AND_OPEN), '', cnt(AND_OPEN)?'red':'')}${kpi(t('Doublons'), cnt(['dup','dupPrev']), '', cnt(['dup','dupPrev'])?'red':'')}</div>
    <div class="col" style="gap:4px;margin:10px 0">${checks.map(([ok,m])=>`<div class="small ${ok?'up':'down'}">${ok?'✓':'✗'} ${esc(m)}</div>`).join('')}</div></div>
    <div class="tbl-wrap" style="max-height:560px"><table class="tbl"><thead><tr><th>#</th><th>${t('Tracking')}</th><th>${t('Référence')}</th><th>${t('Destinataire')}</th><th>${t('Wilaya / commune')}</th><th class="r">${t('Montant')}</th><th class="r">${t('Frais')}</th><th class="r">${t('Net')}</th><th>${t('Commande ERP')}</th><th>${t('Produits du colis')}</th><th class="r">${t('Coût fournisseur')}</th><th>${t('Statut')}</th><th></th></tr></thead><tbody>
    ${R.map((r,i)=>{ const e=ev[i], bad=andRowBad(r), inp=(k,v,w,num)=>`<input class="input ${num?'num':''} xs" style="width:${w}px" dir="ltr" value="${esc(v??'')}" data-ch="andCell" data-i="${i}" data-k="${k}" aria-label="${k} ${i+1}">`;
      return `<tr ${bad.length?'style="background:var(--red-l)"':''}><td class="xs muted">${i+1}</td><td>${inp('track',r.track,170)}</td><td>${inp('ref',r.ref,90)}</td><td class="small">${esc(r.name||'')}</td><td class="xs">${esc(r.wilaya||'')}<div class="muted">${esc(r.commune||'')}</div></td>
        <td class="r">${inp('montant',r.montant,80,1)}</td><td class="r">${inp('fee',r.fee,70,1)}</td><td class="r">${inp('net',r.net,80,1)}</td><td class="small">${e.o? `<b>${esc(e.o.ref)}</b>` : '—'}</td><td>${andLinesHtml(e.lines)}</td><td class="r num">${e.st==='ok'? dzd(e.cost) : '—'}</td>
        <td>${andBadge(AND_ST, e.st)}${e.note? `<div class="xs muted">${esc(e.note)}</div>` : ''}${bad.length? `<div class="xs down">${esc(bad.join(', '))}</div>` : ''}</td><td class="row" style="gap:4px">${andActs('', i, e.st)}<button class="btn sm icon ghost" data-a="andDelRow" data-i="${i}" aria-label="${t('Retirer la ligne')}">${ic('x','sm')}</button></td></tr>`; }).join('') || emptyRow(13,'Aucune ligne lue')}</tbody></table></div>
    <div class="card-b row wrap" style="gap:10px;justify-content:space-between"><button class="btn sm" data-a="andAddRow">${ic('plus','sm')} ${t('Ajouter une ligne manquante')}</button>
      <div class="row wrap" style="gap:10px">${checks.some(c=>!c[0])? `<label class="small row" style="gap:6px"><input type="checkbox" ${dr.ack?'checked':''} data-ch="andAck"> ${t('J\'ai vérifié les écarts')}</label>` : ''}
      <button class="btn" data-a="andCancel">${t('Annuler l\'import')}</button><button class="btn primary" data-a="andConfirm" ${ex?'disabled':''}>${ic('check','sm')} ${t('Confirmer l\'import')}</button></div></div>`;
}
function andDetail(d){
  const c=andCalc(d), sids=[...new Set([...Object.keys(c.sup), ...Object.keys(c.paidBy)].map(Number))];
  const kp=`<div class="kpis">${kpi(t('Date'), esc(d.day), t('importé le')+' '+fDate(d.importedAt)+' · '+esc(d.by||''))}${kpi(t('Total encaissements'), dzd(c.montant))}${kpi(t('Frais Anderson'), dzd(c.fee), t('livraison')+' '+dzd(c.liv)+' · '+t('autres')+' '+dzd(c.extra))}${kpi(t('Net recouvert'), dzd(c.net), d.head.net!=null? t('document')+' : '+dzd(d.head.net) : '')}${kpi(t('Colis livrés'), c.delivered, c.settledN+' '+t('réglés'))}
    ${kpi(t('Coût fournisseur'), dzd(c.cost), 'ERP '+dzd(c.erp)+' · '+t('manuel')+' '+dzd(c.man)+(c.adj? ' · '+t('ajust.')+' '+dzd(c.adj) : ''))}${kpi(t('Payé au fournisseur'), dzd(c.paid))}${kpi(t('Reste à payer'), dzd(c.due), '', 'accent')}${kpi(t('Marge brute'), dzd(c.margin))}${kpi(t('Trésorerie restante'), dzd(c.cash), t('hors publicité et charges'))}</div>`;
  const settle=`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Fournisseur')}</th><th class="r">${t('Coût fournisseur')}</th><th class="r">${t('Payé')}</th><th class="r">${t('Reste')}</th><th></th></tr></thead><tbody>${sids.map(s=>{ const due=(c.sup[s]||0)-(c.paidBy[s]||0); return `<tr><td><b>${esc(supName(s))}</b></td><td class="r num">${dzd(c.sup[s]||0)}</td><td class="r num">${dzd(c.paidBy[s]||0)}</td><td class="r num"><b>${dzd(due)}</b></td><td>${d.status==='confirmed' && due>0.5? `<button class="btn sm green" data-a="andPay" data-d="${d.id}" data-s="${s}">${t('Enregistrer un paiement')}</button>` : due<-0.5? `<span class="badge amber">${t('Trop payé')}</span>` : ''}</td></tr>`; }).join('') || emptyRow(5,'Aucun coût fournisseur')}</tbody></table></div>
    ${c.pays.length? `<div class="card-b"><b class="small">${t('Paiements enregistrés')}</b>${c.pays.map(p=>`<div class="small">${esc(p.id)} · ${fDate(p.at)} · ${esc(supName(p.supplierId))} · <b>${dzd(p.amount)}</b> · ${t(p.mode)}${p.ref? ' · '+esc(p.ref) : ''}${p.note? ' · '+esc(p.note) : ''}${p.confirmedAt? ` <span class="badge green">${t('Reçu confirmé')}</span>` : ''}</div>`).join('')}</div>` : ''}
    ${(d.adj||[]).length? `<div class="card-b"><b class="small">${t('Ajustements')}</b>${d.adj.map(a=>`<div class="small">${fDT(a.at)} · ${esc(a.by)} · ${esc(supName(a.sid))} · <b>${dzd(a.amount)}</b> · ${esc(a.reason)}</div>`).join('')}</div>` : ''}`;
  const rows=`<div class="tbl-wrap" style="max-height:620px"><table class="tbl"><thead><tr><th>${t('Tracking')}</th><th>${t('Référence Anderson')}</th><th>${t('Commande d\'origine')}</th><th class="r">${t('Montant')}</th><th class="r">${t('Net')}</th><th>${t('Produits du colis')}</th><th class="r">${t('Coût fournisseur')}</th><th>${t('Statut')}</th><th></th></tr></thead><tbody>
    ${d.rows.map((r,i)=>{ const o=ORDERS.find(x=>x.id===r.orderId); return `<tr><td dir="ltr" class="small"><b>${esc(r.track)}</b></td><td class="small">${esc(r.ref||'—')}</td><td class="small">${o? `<a href="#/erp/suivi?open=${o.id}">${esc(o.ref)}</a>` : '—'}</td><td class="r num">${nf(r.montant||0)}</td><td class="r num">${nf(r.net||0)}</td><td>${andLinesHtml(r.lines)}</td><td class="r num">${r.lines? `<b class="${AND_PAYABLE.includes(r.st)? '' : 'muted'}">${dzd(andRowCost(r))}</b>` : '—'}</td>
      <td>${andBadge(AND_ST, r.st)}${r.note? `<div class="xs muted">${esc(r.note)}</div>` : ''}${r.manual? `<div class="xs muted">${esc(r.manual.by)} · ${fDT(r.manual.at)}${r.manual.upd? ' · '+t('modifié le')+' '+fDT(r.manual.upd) : ''}</div>` : r.lines && r.at? `<div class="xs muted">${t('prix figés le')} ${fDate(r.at)}</div>` : ''}</td><td>${d.status==='confirmed'? andActs(d.id, i, r.st) : ''}</td></tr>`; }).join('')}</tbody>
    <tfoot class="and-foot"><tr><td colspan="3"><b>${t('Total')}</b> <span class="xs muted">${d.rows.filter(r=>r.lines).length}/${d.rows.length} ${t('colis avec produits')}</span></td><td class="r num"><b>${nf(c.montant)}</b></td><td class="r num"><b>${nf(c.net)}</b></td><td></td><td class="r num"><b>${dzd(d.rows.reduce((s,r)=>s+andRowCost(r),0))}</b></td>
      <td colspan="2" class="xs">ERP <b>${dzd(c.erp)}</b> · ${t('manuel')} <b>${dzd(c.man)}</b> (${c.manN})${d.rows.some(r=>r.st==='paidOld')? ` · ${t('déjà réglé (ancien règlement)')} <b>${dzd(d.rows.filter(r=>r.st==='paidOld').reduce((s,r)=>s+andRowCost(r),0))}</b>` : ''}</td></tr></tfoot></table></div>`;
  const acts=d.status==='confirmed'? `<button class="btn sm" data-a="andRefresh" data-d="${d.id}">${ic('refresh','sm')} ${t('Recalculer les lignes à résoudre')}</button><button class="btn sm" data-a="andAdj" data-d="${d.id}">${t('Ajustement')}</button><button class="btn sm primary" data-a="andStmt" data-d="${d.id}">${ic('download','sm')} ${t('Télécharger PDF')}</button><button class="btn sm green" data-a="andXls" data-d="${d.id}">${ic('download','sm')} ${t('Exporter Excel')}</button><button class="btn sm" data-a="andCsv" data-d="${d.id}">${ic('download','sm')} CSV</button><button class="btn sm ghost" data-a="andVoid" data-d="${d.id}">${t('Annuler l\'import')}</button>`
    : `<button class="btn sm" data-a="andCsv" data-d="${d.id}">${ic('download','sm')} CSV</button>`;
  return `${card(t('Paiement')+' #'+esc(d.ext), `<div class="card-b">${andSt(d)}${d.status==='void'? ` <span class="small muted">${fDT(d.voidedAt)} · ${esc(d.voidBy||'')} · ${esc(d.voidReason||'')}</span>` : ''}${(d.warn||[]).map(w=>`<div class="small down">✗ ${esc(w)}</div>`).join('')}</div><div class="card-b" style="padding-top:0">${kp}</div>`, acts)}
    ${card(t('Règlement fournisseur'), settle)}
    ${card(t('Colis du paiement')+' ('+d.rows.length+')', rows)}
    ${card(t('Historique'), `<div class="card-b">${[...(d.prev||[]).map(p=>({at:p.voidedAt||p.importedAt, by:p.by, action:'Import précédent annulé', note:p.reason})), ...(d.audit||[])].map(a=>`<div class="small">${fDT(a.at)} · ${esc(a.by||'')} · <b>${t(a.action)}</b>${a.note? ' · '+esc(a.note) : ''}</div>`).join('')}</div>`)}`;
}
function andHistHtml(){
  const L=ANDERSON.slice().sort((a,b)=>b.importedAt-a.importedAt);
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Fichier')}</th><th>${t('Format')}</th><th>${t('Importé le')}</th><th>${t('Paiement')}</th><th>${t('Statut')}</th><th class="r">${t('Lignes')}</th><th class="r">${t('Rapprochées')}</th><th class="r">${t('Non rapprochées')}</th><th>${t('Avertissements')}</th></tr></thead><tbody>
    ${L.map(d=>{ const n=d.counts || {rows:d.rows.length, matched:d.rows.filter(r=>r.st==='ok').length, unmatched:d.rows.filter(r=>AND_OPEN.includes(r.st)).length};
      return `<tr><td class="small">${esc(d.file? d.file.name : '')}</td><td class="small">${esc(d.file? d.file.fmt.toUpperCase() : '')}</td><td class="small">${fDT(d.importedAt)} · ${esc(d.by||'')}</td><td>${d.status==='cancelled'? '#'+esc(d.ext||'?') : andLink(d)}</td><td>${andSt(d)}</td><td class="r num">${n.rows}</td><td class="r num">${n.matched}</td><td class="r num">${n.unmatched}</td><td class="xs">${(d.warn||[]).map(esc).join('<br>') || '—'}</td></tr>`; }).join('') || emptyRow(9,'Aucun import')}</tbody></table></div>`;
}
function andReconHtml(){
  const L=andOpenRows();
  return `<div class="card-b small muted">${t('Lignes de paiements confirmés sans coût fournisseur calculé : rattachez-les à leur commande, saisissez le contenu du colis ou marquez-les « sans coût ».')}</div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Paiement')}</th><th>${t('Tracking')}</th><th>${t('Référence')}</th><th>${t('Destinataire')}</th><th class="r">${t('Montant')}</th><th>${t('Statut')}</th><th></th></tr></thead><tbody>
    ${L.map(({d,r,i})=>`<tr><td>${andLink(d)}</td><td dir="ltr" class="small"><b>${esc(r.track)}</b></td><td class="small">${esc(r.ref||'—')}</td><td class="small">${esc(r.name||'')}</td><td class="r num">${nf(r.montant||0)}</td><td>${andBadge(AND_ST, r.st)}${r.note? `<div class="xs muted">${esc(r.note)}</div>` : ''}</td><td>${andActs(d.id, i, r.st)}</td></tr>`).join('') || emptyRow(7,'Tous les suivis sont rapprochés')}</tbody></table></div>`;
}
function andSplitHtml(){
  const links=andLinks(), settled={};
  ANDERSON.forEach(d=>{ if(d.status==='confirmed') d.rows.forEach(r=>{ if(r.st!=='dup') settled[andUp(r.track)]={d, r}; }); });
  const list=ORDERS.map(o=>[o, [...new Set([o.tracking, ...(o.parcels||[]).map(p=>p.tracking), ...Object.keys(o.andAlloc||{}), ...(links[o.id]||[])].filter(Boolean).map(andUp))]]).filter(([o,ks])=>ks.length>1 || Object.keys(o.andAlloc||{}).length);
  return `<div class="card-b small muted">${t('Commandes à plusieurs colis (découpées dans l\'ERP ou chez Anderson). Chaque colis a son propre contenu ; le coût fournisseur n\'est compté que pour les colis livrés et payés.')}</div>
    ${list.map(([o,ks])=>{ const used=andAllocated(o, ''), have=andQty(o.items), miss=Object.keys(have).filter(p=>(used[p]||0)<have[p]), over=Object.keys(have).filter(p=>(used[p]||0)>have[p]);
      return `<div class="card-b" style="border-top:1px solid var(--line)"><div class="row wrap" style="justify-content:space-between"><div><b>${esc(o.ref)}</b> · ${stName(o.status,o)} · <span class="small">${esc(o.items.map(i=>i.q+'× '+andProd(i.pid)).join(', '))}</span></div>
        <div class="row" style="gap:6px">${over.length? `<span class="badge red">${t('Dépassement')}</span>` : miss.length? `<span class="badge amber">${t('Articles non répartis')}</span>` : `<span class="badge green">${t('Répartition complète')}</span>`}<button class="btn sm" data-a="andAllocNew" data-o="${o.id}">${ic('plus','sm')} ${t('Ajouter un colis')}</button></div></div>
        <div class="tbl-wrap"><table class="tbl"><tbody>${ks.map(k=>{ const c=andContents(o, k, new Set(ks)), s=settled[k];
          return `<tr><td dir="ltr" class="small"><b>${esc(k)}</b></td><td>${c? andLinesHtml(andLines(c.items)) : `<span class="badge amber">${t('Contenu à saisir')}</span>`}<div class="xs muted">${c? t({manual:'saisi à la main', parcel:'découpage ERP', order:'commande entière'}[c.src]) : ''}</div></td>
            <td>${s? `${andLink(s.d)} ${andBadge(AND_ST, s.r.st)}${s.r.st==='ok'? ' '+dzd(s.r.cost) : ''}` : `<span class="badge">${t('Pas encore payé par Anderson')}</span>`}</td>
            <td>${andFrozen(k)? '' : `<button class="btn sm ghost" data-a="andAllocNew" data-o="${o.id}" data-k="${esc(k)}">${t('Modifier le contenu')}</button>`}</td></tr>`; }).join('')}</tbody></table></div></div>`; }).join('') || `<div class="card-b">${emptyRow(1,'Aucune commande découpée').replace(/<\/?t[rd][^>]*>/g,'')}</div>`}`;
}
function andSettleHtml(){
  const conf=ANDERSON.filter(d=>d.status==='confirmed').map(d=>[d, andCalc(d)]);
  const sum=SUPPLIERS.map(s=>({s, cost:conf.reduce((a,[,c])=>a+(c.sup[s.id]||0),0), paid:conf.reduce((a,[,c])=>a+(c.paidBy[s.id]||0),0)})).filter(x=>x.cost||x.paid);
  return `<div class="card-b"><div class="kpis">${sum.map(x=>kpi(esc(x.s.name)+' — '+t('reste à payer'), dzd(x.cost-x.paid), t('coût')+' '+dzd(x.cost)+' · '+t('payé')+' '+dzd(x.paid), 'accent')).join('') || kpi(t('Reste à payer au fournisseur'), dzd(0))}</div>
    <p class="xs muted">${t('Un paiement n\'est marqué « Payé » que lorsque vous enregistrez le paiement du fournisseur. Les commandes réglées ici sortent de la liste « À régler » de Fournisseurs.')}</p></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('Paiement')}</th><th>${t('Date')}</th><th class="r">${t('Encaissements')}</th><th class="r">${t('Frais Anderson')}</th><th class="r">${t('Colis livrés')}</th><th class="r">${t('Coût fournisseur')}</th><th class="r">${t('Payé')}</th><th class="r">${t('Reste')}</th><th class="r">${t('Trésorerie restante')}</th><th>${t('Statut')}</th><th></th></tr></thead><tbody>
    ${conf.sort((a,b)=>String(b[0].day).localeCompare(a[0].day)).map(([d,c])=>`<tr><td>${andLink(d)}</td><td class="small">${esc(d.day)}</td><td class="r num">${dzd(c.montant)}</td><td class="r num down">${dzd(c.fee)}</td><td class="r num">${c.delivered}</td><td class="r num">${dzd(c.cost)}</td><td class="r num">${dzd(c.paid)}</td><td class="r num"><b>${dzd(c.due)}</b></td><td class="r num">${dzd(c.cash)}</td><td>${andBadge(AND_PAY, c.pay)}${c.recon? ` <span class="badge red">${t('Rapprochement requis')}</span>` : ''}</td><td>${c.due>0.5? `<button class="btn sm green" data-a="andPay" data-d="${d.id}">${t('Payer')}</button>` : ''}</td></tr>`).join('') || emptyRow(11,'Aucun paiement importé')}</tbody></table></div>`;
}
function andPaysHtml(){
  const L=SUP_PAYMENTS.filter(p=>p.andId).sort((a,b)=>b.at-a.at);
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('N°')}</th><th>${t('Date')}</th><th>${t('Fournisseur')}</th><th>${t('Paiement Anderson')}</th><th class="r">${t('Montant')}</th><th>${t('Mode')}</th><th>${t('Référence')}</th><th>${t('Notes')}</th><th>${t('Saisi par')}</th><th>${t('Réception')}</th></tr></thead><tbody>
    ${L.map(p=>{ const d=ANDERSON.find(x=>x.id===p.andId); return `<tr><td><b>${esc(p.id)}</b></td><td class="small">${fDate(p.at)}</td><td class="small">${esc(supName(p.supplierId))}</td><td>${d? andLink(d) : esc(p.andId)}</td><td class="r num"><b>${dzd(p.amount)}</b></td><td class="small">${t(p.mode)}</td><td class="small">${esc(p.ref||'')}</td><td class="small">${esc(p.note||'')}</td><td class="small">${esc(p.by||'')}</td><td>${p.confirmedAt? `<span class="badge green">${t('Confirmée')}</span>` : `<span class="badge amber">${t('En attente')}</span>`}</td></tr>`; }).join('') || emptyRow(10,'Aucun paiement fournisseur')}</tbody></table></div>`;
}

/* menu (après Fournisseurs) ; l'ancien bouton « Importer une décharge » ouvre ce module */
[MENUS.admin, MENU_BASE].forEach(M=>{ const g=M.find(g=>g[1].some(i=>i[0]==='fournisseurs')) || M[0]; if(!g[1].some(i=>i[0]==='anderson')){ const j=g[1].findIndex(i=>i[0]==='fournisseurs'); g[1].splice(j<0? g[1].length : j+1, 0, ['anderson','wallet','Paiements Anderson']); } });
A.dechargeOpen = ()=>{ S.ui.and.tab='import'; if(location.hash==='#/erp/anderson') render(); else location.hash='#/erp/anderson'; };

Object.assign(AR, {'colis avec produits':'طرود معروفة المنتجات', 'à payer':'للدفع', 'déjà réglé (ancien règlement)':'مدفوع سابقاً (تسوية قديمة)', 'Paiements Anderson':'مدفوعات أندرسون', 'Paiement Anderson':'دفعة أندرسون', 'Tableau de bord financier':'لوحة المالية', 'Importer un paiement':'استيراد دفعة', 'Historique des imports':'سجل الاستيراد',
  'Rapprochement des suivis':'مطابقة أرقام التتبع', 'Colis découpés':'الطرود المقسّمة', 'Règlement fournisseur':'تسوية المورّد', 'Paiements fournisseur':'مدفوعات المورّد',
  'Décharges de paiement, coût fournisseur colis par colis, règlement':'كشوف الدفع، تكلفة المورّد لكل طرد، التسوية', 'Total encaissements':'إجمالي المقبوضات', 'Total frais Anderson':'إجمالي رسوم أندرسون',
  'Coût fournisseur':'تكلفة المورّد', 'Payé au fournisseur':'المدفوع للمورّد', 'Reste à payer au fournisseur':'المتبقي للمورّد', 'Reste à payer':'المتبقي للدفع', 'Marge brute':'الهامش الإجمالي',
  'Trésorerie restante':'السيولة المتبقية', 'Colis livrés':'الطرود المسلّمة', 'Suivis non rapprochés':'أرقام تتبع غير مطابقة', 'Net recouvert':'الصافي المحصّل', 'Encaissements':'المقبوضات',
  'Rapproché':'مطابق', 'Non rapproché':'غير مطابق', 'Partiellement rapproché':'مطابق جزئياً', 'Rapprochement requis':'تتطلب مطابقة', 'Importé':'مستورد', 'Import abandonné':'استيراد ملغى',
  'Import annulé':'تم إلغاء الاستيراد', 'Réglé — à payer':'تمت التسوية — للدفع', 'Partiellement payé':'مدفوع جزئياً', 'Payé':'مدفوع', 'Rien à payer':'لا شيء للدفع',
  'Conflit référence / suivi':'تعارض المرجع / التتبع', 'Contenu du colis à saisir':'أدخل محتوى الطرد', 'Prix d\'achat manquant':'سعر الشراء مفقود', 'À vérifier':'للتحقق',
  'Doublon dans le fichier':'مكرر في الملف', 'Déjà dans un autre paiement':'موجود في دفعة أخرى', 'Fournisseur déjà payé (ancien règlement)':'المورّد مدفوع سابقاً', 'Sans encaissement':'بدون تحصيل', 'Sans coût fournisseur':'بدون تكلفة مورّد',
  'Confirmer l\'import':'تأكيد الاستيراد', 'Annuler l\'import':'إلغاء الاستيراد', 'Choisir ou glisser la décharge d\'Anderson':'اختر أو اسحب كشف أندرسون', 'Enregistrer un paiement':'تسجيل دفعة',
  'Payer le fournisseur':'دفع المورّد', 'Montant payé':'المبلغ المدفوع', 'Date du paiement':'تاريخ الدفع', 'Mode de paiement':'طريقة الدفع', 'Référence (facultatif)':'المرجع (اختياري)', 'Notes (facultatif)':'ملاحظات (اختياري)',
  'Enregistrer le paiement':'تسجيل الدفعة', 'Contenu du colis':'محتوى الطرد', 'Commande d\'origine (référence)':'الطلب الأصلي (المرجع)', 'Ajouter un colis':'إضافة طرد', 'Modifier le contenu':'تعديل المحتوى',
  'Rattacher':'ربط', 'Saisir le contenu':'إدخال المحتوى', 'Sans coût':'بدون تكلفة', 'Recalculer':'إعادة الحساب', 'Ajustement':'تسوية', 'Frais Anderson':'رسوم أندرسون', 'Colis du paiement':'طرود الدفعة',
  'J\'ai vérifié les écarts':'تحققت من الفروقات', 'Ce paiement est déjà importé':'هذه الدفعة مستوردة مسبقاً', 'N° de suivi lus':'أرقام التتبع المقروءة', 'Références lues':'المراجع المقروءة',
  'Colis rapprochés':'الطرود المطابقة', 'Non rapprochés / à résoudre':'غير مطابقة / للحل', 'Doublons':'المكررات', 'Autres frais':'رسوم أخرى', 'Statut de paiement':'حالة الدفع', 'Tous les paiements':'كل الدفعات',
  'La trésorerie restante n\'est pas le bénéfice net : la publicité Facebook et les autres charges ne sont pas déduites.':'السيولة المتبقية ليست الربح الصافي: إعلانات فيسبوك والمصاريف الأخرى غير مخصومة.'});
Object.assign(EN, {'colis avec produits':'parcels with products', 'à payer':'to pay', 'déjà réglé (ancien règlement)':'already settled (old settlement)', 'Paiements Anderson':'Anderson payments', 'Paiement Anderson':'Anderson payment', 'Tableau de bord financier':'Financial dashboard', 'Importer un paiement':'Import payment', 'Historique des imports':'Import history',
  'Rapprochement des suivis':'Tracking reconciliation', 'Colis découpés':'Split parcels', 'Règlement fournisseur':'Supplier settlement', 'Paiements fournisseur':'Supplier payment history',
  'Total encaissements':'Total collections', 'Total frais Anderson':'Total Anderson fees', 'Coût fournisseur':'Supplier cost', 'Payé au fournisseur':'Paid to supplier', 'Reste à payer au fournisseur':'Outstanding supplier balance',
  'Reste à payer':'Outstanding', 'Marge brute':'Gross margin', 'Trésorerie restante':'Cash remaining', 'Colis livrés':'Delivered parcels', 'Suivis non rapprochés':'Unmatched tracking numbers', 'Net recouvert':'Net collected',
  'Rapproché':'Matched', 'Non rapproché':'Unmatched', 'Partiellement rapproché':'Partially matched', 'Rapprochement requis':'Reconciliation required', 'Importé':'Imported', 'Import abandonné':'Import cancelled',
  'Réglé — à payer':'Settled', 'Partiellement payé':'Partially paid', 'Payé':'Paid', 'Confirmer l\'import':'Confirm import', 'Annuler l\'import':'Cancel import', 'Enregistrer un paiement':'Record a payment',
  'Contenu du colis à saisir':'Parcel contents needed', 'Conflit référence / suivi':'Reference / tracking conflict', 'Prix d\'achat manquant':'Missing purchase price', 'Déjà dans un autre paiement':'Already in another payment'});
// colis ajoutés manuellement et relevé fournisseur
Object.assign(AR, {"Modifier la saisie manuelle":"تعديل الإدخال اليدوي", "Ajouté manuellement":"أُضيف يدوياً", "Ajouter manuellement":"إضافة يدوية", "Paiement non confirmé":"الدفعة غير مؤكدة", "n° de suivi absent":"رقم التتبع غير موجود", "Règlement fournisseur déjà commencé : la correction passe par un ajustement":"بدأت تسوية المورّد: التصحيح يكون بتعديل", "Seul un colis « Non rapproché » peut être ajouté manuellement":"لا يُضاف يدوياً إلا طرد « غير مطابق »", "Colis sans encaissement (retour ?) : pas de coût fournisseur":"طرد بلا مبلغ محصّل (مرتجع؟): لا تكلفة مورّد", "Ce n° de suivi existe dans la commande":"رقم التتبع موجود في الطلب", "utilisez « Rattacher »":"استعمل « ربط »", "Ce n° de suivi est déjà dans le paiement":"رقم التتبع موجود في الدفعة", "Ce n° de suivi est déjà saisi dans ce paiement":"رقم التتبع مُدخل مسبقاً في هذه الدفعة", "Colis traité hors ERP : ses produits et prix d'achat restent dans ce paiement Anderson. Aucune commande n'est créée.":"طرد عولج خارج الـERP: منتجاته وأسعار شرائها تبقى في دفعة أندرسون هذه. لا يُنشأ أي طلب.", "Référence ERP (facultatif)":"مرجع الـERP (اختياري)", "Client (facultatif)":"الزبون (اختياري)", "Fournisseur (produits hors catalogue)":"المورّد (منتجات خارج الكتالوج)", "Produit du catalogue ou nom libre":"منتج من الكتالوج أو اسم حر", "catalogue ERP":"كتالوج الـERP", "hors catalogue":"خارج الكتالوج", "Créé par":"أنشأه", "modifié par":"عدّله", "Indiquez au moins un produit":"أدخل منتجاً واحداً على الأقل", "Chaque produit : nom, quantité (1 ou plus) et prix d'achat":"لكل منتج: الاسم والكمية (1 أو أكثر) وسعر الشراء", "Colis enregistré":"تم حفظ الطرد", "Aucun colis payable dans ce paiement":"لا يوجد طرد مستحق الدفع في هذه الدفعة", "Relevé de règlement fournisseur":"كشف تسوية المورّد", "Dans la fenêtre d'impression, choisissez « Enregistrer au format PDF ».":"في نافذة الطباعة اختر « حفظ بصيغة PDF ».", "Télécharger PDF":"تحميل PDF", "Exporter Excel":"تصدير Excel", "Règlement commencé : correction par ajustement":"بدأت التسوية: التصحيح بتعديل", "manuel":"يدوي", "ajust.":"تعديل", "modifié le":"عُدّل في", "Coût":"التكلفة", "N° de suivi":"رقم التتبع"});
Object.assign(EN, {"Modifier la saisie manuelle":"Edit manual entry", "Ajouté manuellement":"Added manually", "Ajouter manuellement":"Add manually", "Paiement non confirmé":"Payment not confirmed", "n° de suivi absent":"tracking number missing", "Règlement fournisseur déjà commencé : la correction passe par un ajustement":"Supplier settlement already started: correct it with an adjustment", "Seul un colis « Non rapproché » peut être ajouté manuellement":"Only an unmatched parcel can be added manually", "Colis sans encaissement (retour ?) : pas de coût fournisseur":"Parcel with no collection (return?): no supplier cost", "Ce n° de suivi existe dans la commande":"This tracking number belongs to order", "utilisez « Rattacher »":"use “Link”", "Ce n° de suivi est déjà dans le paiement":"This tracking number is already in payment", "Ce n° de suivi est déjà saisi dans ce paiement":"This tracking number is already entered in this payment", "Colis traité hors ERP : ses produits et prix d'achat restent dans ce paiement Anderson. Aucune commande n'est créée.":"Parcel handled outside the ERP: its products and purchase prices stay in this Anderson payment. No order is created.", "Référence ERP (facultatif)":"ERP reference (optional)", "Client (facultatif)":"Customer (optional)", "Fournisseur (produits hors catalogue)":"Supplier (products not in catalog)", "Produit du catalogue ou nom libre":"Catalog product or free name", "catalogue ERP":"ERP catalog", "hors catalogue":"not in catalog", "Créé par":"Created by", "modifié par":"modified by", "Indiquez au moins un produit":"Enter at least one product", "Chaque produit : nom, quantité (1 ou plus) et prix d'achat":"Each product: name, quantity (1 or more) and purchase price", "Colis enregistré":"Parcel saved", "Aucun colis payable dans ce paiement":"No payable parcel in this payment", "Relevé de règlement fournisseur":"Supplier settlement statement", "Dans la fenêtre d'impression, choisissez « Enregistrer au format PDF ».":"In the print window, choose “Save as PDF”.", "Télécharger PDF":"Download PDF", "Exporter Excel":"Export Excel", "Règlement commencé : correction par ajustement":"Settlement started: correct with an adjustment", "manuel":"manual", "ajust.":"adj.", "modifié le":"modified on", "Coût":"Cost", "N° de suivi":"Tracking number"});
