# Fiche mémoire — ce qui a été fait et où

Journal des changements, du plus récent au plus ancien. La fiche agent (`AGENTS.md`) explique comment le code est construit.

## 16 décembre 2026 — Suivi financier par commande (Bundle) : colis d'une commande payés par plusieurs décharges

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Réunir les encaissements d'une commande découpée, toutes décharges confondues | Page « Suivi financier par commande » (`#/erp/bundles`, admin). Le bundle est calculé à chaque affichage : colis = `o.parcels` + `o.andAlloc`, transactions = lignes des décharges confirmées (`ANDERSON`) + anciennes décharges (`o.dhdReal`, ignorées si réimportées). Statuts PENDING, PARTIALLY_COLLECTED, FULLY_COLLECTED, NEEDS_REVIEW | `bdTxs`, `bdMatch`, `bdBuild`, `bdAll` |
| Montant attendu de chaque colis | Après l'envoi, `feeFixed` met toute la livraison sur le colis 1 dans `parcelAmounts` : la répartition envoyée à la société est refaite (livraison par colis), l'écart d'un tarif changé depuis est réparti à parts égales. Colis créé chez Anderson : montant par colis inconnu, seul le total est vérifié | `bdAmounts`, `bdParcels` |
| Jamais deux fois | Empreinte = n° de transaction + n° de suivi (Anderson ne donne pas de n° par ligne), jamais le montant. Colis vu une 2e fois : non compté, « À vérifier », l'admin tranche (doublon / complément) | `bdTxs`, `bdBuild` |
| Livraison ≠ encaissement | La commande passe « Payée » à la première décharge (inchangé) : le bundle l'ignore. Statut par colis : décharge, sinon lecture chez la société (`carrier.track` accepte `tracking`, limité aux suivis de la commande), sinon « Non connu » | `bdDelivery`, `A.bdRead`, `api/carriers.php` |
| Transactions non rapprochées, corrections tracées | Onglet dédié ; rattachement à une commande et à un colis avec motif ; écarts, doublons et colis plus attendus acceptés avec motif, annulables ; une décision tombe si le montant change. Collection `bundles` : admin seul, `history` en ajout seul, suppression refusée | `bdLinkSet`, `A.bdOkSave`, `api/lib.php`, `api/index.php` |

Aucun changement de schéma (table `records` existante), ni dans `assets/anderson.js`, le découpage, les factures ou le règlement fournisseur. Tests : `node tests/bundle.js` (scénarios A à G + fournisseur inchangé), `tests/smoke.php` (5 vérifications). Non fait : écran dans l'application mobile ; lecture du statut par colis non essayée avec le vrai compte Anderson.

## 13 décembre 2026 (2) — Centre de pilotage : performance des confirmatrices

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Savoir qui travaille vite et bien, avec des heures fiables | Nouvelle table `events` (heure du serveur, compte de la session, jamais modifiée, aucune route pour l'éditer). Le serveur compare chaque commande enregistrée avant / après et note : attribution / transfert, ouverture, appel (compteur `calls` qui monte ; ouvrir n'est pas appeler), confirmation, annulation (`after` si déjà confirmée), rappel programmé, adresse corrigée. Marche aussi pour l'application mobile sans la modifier. 2e appel du même compte sur la même commande en moins de 60 s : gardé, marqué `dup`, non compté. Colonne `src` (`manual` ; `tel` réservé à une future téléphonie). Migration relancée sur les bases existantes (marque `meta.events_v`) | `api/lib.php` (`perf_diff`, `perf_log`, `migrate`), `api/index.php` (`sync`, `create_order`) |
| Ne pas pouvoir réécrire l'historique | Les lignes déjà enregistrées de `o.history` sont gardées telles quelles par le serveur ; seuls des ajouts passent | `keep_history` |
| Accès | Route `perf.events` : admin et manager = toute l'équipe ; confirmatrice = ses actions et les attributions de ses commandes ; autres rôles : 403. Page `#/erp/performance` (admin, manager) ; `#/erp/monscore` « Mes indicateurs » pour la confirmatrice (sans comparaison ni points à vérifier) | `api/index.php`, `assets/perf.js` |
| Indicateurs, score, comparaison | Productivité, confirmation, rapidité (moyenne + médiane + n), rappels (à la charge de la détentrice à l'heure prévue), qualité de livraison rattachée à la 1re confirmation (retours « liés » ou « externes » selon le motif de la dernière tentative, liste réglable), relances de livraison comptées à part. Score = 25 % confirmation, 20 % premier appel dans le délai, 20 % rappels à l'heure, 25 % livraison réussie, 10 % commandes appelées (réglable). Chaque % avec numérateur / dénominateur ; sous le minimum : « Données insuffisantes », pas de score. Comparaison triable, période précédente de même durée, classement par score seulement | `pfCalc`, `pfFinish`, `pfCompare`, `pfDetail` |
| Charge, alertes, analyses, journal | Charge actuelle, rappels en retard, commandes hors délai, charge active moyenne, traitées par heure et non traitées en fin de service (seulement si un horaire est configuré). Alertes à seuils réglables. Analyses chiffrées (meilleurs, accompagnement, déséquilibre, étape la plus lente, pistes). Journal des 300 dernières actions par confirmatrice. Points à vérifier (doublons, décisions très rapides, changements de décision, jours sans action) présentés comme des questions, pas des fautes | `pfLive`, `pfAlerts`, `pfInsights`, `pfTimeline`, `pfWorkload` |
| Réglages, pannes, rapports | `SETTINGS.perf` (admin) : poids, SLA, tolérance, minimums, motifs de retour liés, seuils, horaires par confirmatrice, pannes (les délais sont suspendus pendant une panne). Excel (.xlsx : équipe, détail n/d, période précédente, charge, définitions) et PDF ; boutons rapport du jour / semaine / mois | `pfSettings`, `pfXlsx`, `pfReportHtml` |
| Tests | `node tests/perf.js` : 4 profils (rapide et fiable, lente avec retours, trop peu de commandes, réattributions), doublons, exclusions, horaires, pannes, alertes, analyses. `tests/smoke.php` : journal tenu par le serveur, doublon marqué, historique protégé, lecture limitée par rôle | `tests/perf.js`, `tests/smoke.php` |

Non fait : rien n'est reconstitué avant la mise en service (les chiffres commencent au premier enregistrement). Pas de téléphonie branchée (tous les appels sont « manuels »). L'application mobile n'a pas l'écran de pilotage (le journal y est pourtant tenu, côté serveur). Les tests PHP n'ont pas pu être lancés sur ce poste (PHP absent).

## 13 décembre 2026 — Regroupement des commandes (doublons, plusieurs commandes d'un même client)

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Un seul colis quand un client commande plusieurs fois | Après chaque synchronisation, les postes admin / manager / gérant regroupent les commandes non expédiées (Nouvelle, En attente, Rappel, À préparer, Prête ; sans suivi, sans versement) qui ont le même téléphone (05 / +213 / 00213 normalisés), la même wilaya, commune, adresse normalisée (accents, arabe, « Logts », « Bt »…) et type de livraison, un nom compatible, dans la fenêtre réglable (`SETTINGS.consolHours`, 24 h, 0 = désactivé). Commande « En appel » : attend la fin de l'appel | `csAuto`, `csMatch`, `csNorm`, `csPhone` |
| Garder les commandes d'origine | Principale = la plus avancée (Prête > À préparer > autres), sinon la plus ancienne : elle garde son numéro (référence Anderson) et reçoit les produits ; les autres passent `merged` (« Regroupée », `mergedInto`, `mergePrev`) avec leur contenu intact. `o.consol.parts` = photo de chaque commande (n°, date, source, client, adresse, produits, remise, livraison, total) ; `o.consol.log` = regroupements / séparations (par qui, critères) | `csMerge`, `csSnap` |
| Prix, remises, livraison, fournisseur | Même produit, même prix de vente et d'achat → quantités additionnées ; sinon ligne à part. Remises converties en montant (somme). Une seule livraison (règles existantes) ; découpage remis à zéro. Panier identique = doublon : rien n'est ajouté. Une commande `merged` n'a aucun statut de livraison : ni à régler au fournisseur, ni expédiable (refus aussi côté serveur `carrier_send`), ni facturable ; Anderson la met « À vérifier » | `csAdd`, `api/carriers.php`, `assets/anderson.js`, `assets/documents.js` |
| Suggestions et confirmatrice | Même téléphone + autre adresse ou autre nom, ou autre téléphone + même adresse : suggestion (moyenne) ; nom semblable + même commune : faible. Écran d'appel et volet de la commande : regroupement en cours, autres commandes du client, « Confirmer le regroupement » / « Garder séparées », « Expédier à part », « Liste et total vérifiés ». Envoi bloqué tant que la liste regroupée n'est pas vérifiée (ou la commande confirmée) | `csWarn`, `preSendCheck` |
| Annuler, statistiques | « Expédier à part » avant l'expédition (refusé si la principale a un suivi, ou si ses produits ont été retouchés : pas de double comptage) ; la paire n'est plus regroupée. Page « Regroupement des commandes » (admin, manager, gérant) : regroupements, suggestions, statistiques (commandes reçues, doublons détectés, automatiques, manuels, gardés séparés, colis évités, frais estimés d'après `dhdFeeOf`) | `csSplit`, `viewConsol`, `csStats` |

Tests : `node tests/consol.js` (14 scénarios demandés). Non fait : écrans du regroupement dans l'application mobile (elle affiche seulement le statut « Regroupée »), `php tests/smoke.php` (PHP absent du poste).

## 13 décembre 2026 — Paiements Anderson : colis ajoutés à la main, relevé fournisseur PDF / Excel

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Compléter un colis « Non rapproché » traité hors ERP, sans créer de commande | Bouton « Ajouter manuellement » : référence, client, notes facultatifs ; produits du catalogue (prix d'achat repris, modifiable) ou nom libre avec prix saisi. Gardé sur la ligne du paiement : `r.st='manual'`, `r.lines` (source MANUAL), `r.manual` (créé par / le, modifié par / le, versions précédentes dans `hist`). Refusé si le suivi est connu d'une commande (« Rattacher »), déjà dans un autre paiement ou saisi deux fois, ou si le colis n'a rien encaissé. Un colis manuel n'est plus recalculé ni rattachable (compté une fois). Modifiable tant qu'aucun paiement fournisseur enregistré ne l'inclut ; ensuite correction par ajustement | `andManBlock`, `A.andManSave`, `andLocked` |
| Coût fournisseur ERP + manuel | `andCalc` : `erp`, `man`, `adj` ; total, reste à payer, trésorerie et solde fournisseur incluent les colis manuels ; le paiement fournisseur les reprend (`lines[].items[].name`, sans `orderId`) | `andCalc`, `A.andPaySave`, `supPayDetail` (app.js) |
| Relevé de règlement fournisseur | « Télécharger PDF » : relevé A4 par fournisseur (colis ERP et manuels, produits, résumé, reste à payer, notes, signatures), imprimé avec le mécanisme des factures → « Enregistrer au format PDF ». « Exporter Excel » : vrai `.xlsx` écrit sans bibliothèque (feuilles Résumé et Détail produits, formules `SUMIFS` / `SUBTOTAL`, format DA, filtre, en-tête figé) ; ouvert et recalculé par Excel sans réparation | `andStmtHtml`, `andXlsxBuild`, `andZip` |

Tests M1–M12 dans `tests/anderson.js`. Non fait : PDF généré directement en fichier (le navigateur l'enregistre depuis l'impression), application mobile.

## 11 décembre 2026 — Module « Paiements Anderson » et règlement du fournisseur

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Importer la décharge Anderson (PDF, Excel, CSV) avec aperçu avant enregistrement | Nouveau menu « Paiements Anderson » (admin). PDF lu par position du texte (colonnes d'après les en-têtes, lignes d'après le n° de suivi) : références vides, noms arabes (NFKC), cellules sur deux lignes, Net décalé du dernier colis. `.xlsx` lu sans bibliothèque, `.xls` exporté en HTML, CSV `;`/`,`/tabulation ; le vieux `.xls` binaire est refusé avec un message (l'enregistrer en .xlsx). Contrôles : colis lus / annoncés, chaque total de colonne, Montant − frais = Net, Net = total du document. Cellules corrigeables, ligne ajoutable ; confirmation malgré un écart seulement après « J'ai vérifié les écarts ». Rien n'est écrit avant « Confirmer l'import » ; un import abandonné laisse une trace sans montant. Vérifié sur la vraie décharge 636762 | `assets/anderson.js`, `tests/anderson.js`, `tests/fixtures/anderson-636762.json` (positions réelles, noms et téléphones remplacés) |
| Rapprocher par n° de suivi et référence | Suivi = colis, référence = commande (`PK-1068-2` → `PK-1068`). Référence vide → suivi seul. Suivi et référence sur deux commandes → « Conflit », choix explicite. Commande retournée / annulée dans l'ERP → « À vérifier » | `andEval` |
| Commandes découpées (dans l'ERP ou chez Anderson) | Contenu d'un colis : découpage de l'ERP (`o.parcels`) ou contenu saisi (`o.andAlloc[suivi]`, onglet « Colis découpés »). Suivi inconnu d'une commande connue → « Contenu du colis à saisir », pas de coût tant qu'il n'est pas saisi. La somme des colis ne peut pas dépasser la commande | `andContents`, `andAlSave` |
| Coût fournisseur par colis, figé | Coût = quantité × prix d'achat actuel du produit (sinon celui de la ligne de commande), calculé pour chaque colis livré du paiement, figé dans la ligne (`r.lines`) à la confirmation. Un prix modifié ensuite ne change rien ; correction = ajustement daté et signé | `andFreeze`, `A.andAdj` |
| Règlement fournisseur, paiements partiels, pas de double paiement | Paiement saisi (montant, date, mode, référence, notes) → `SUP_PAYMENTS` avec `andId` (sort de la Réserve fournisseur, visible dans le portail fournisseur). Montant plafonné au reste à payer. « Payé » seulement quand les paiements couvrent le coût. Une commande dont un colis est réglé ici quitte « À régler » de Fournisseurs (état `anderson`) ; le reste à payer du module s'ajoute au solde du fournisseur | `A.andPaySave`, `supStateOf`, `supBalanceOf` |
| Doublons | Même paiement : id `AND-<n° transaction>` = clé primaire du serveur (second import refusé, test dans `tests/smoke.php`). Même suivi deux fois dans le fichier → « Doublon » ; suivi déjà dans un autre paiement → signalé, non recompté. Réimport seulement après « Annuler l'import » (impossible si le fournisseur a déjà été payé), l'ancien import reste dans l'historique | `andDone`, `A.andVoid` |
| Tableau de bord, détail, historique | Onglets : Tableau de bord financier (10 indicateurs, filtres date / paiement / fournisseur / statut), Importer, Historique des imports, Rapprochement des suivis, Colis découpés, Règlement fournisseur, Paiements fournisseur ; page de chaque paiement (`#/erp/anderson/AND-…`) avec export CSV | `viewAnderson` |
| Ne pas casser l'existant | La confirmation garde l'effet de l'ancien import de décharge (versement comptable `VDHD-…`, commandes « Payées ») via `dechargeApply` ; le bouton « Importer une décharge » de Comptabilité ouvre ce module | `assets/erp-plus.js`, `tests/decharge.js` |

Non fait : lecture OCR d'un PDF scanné (message d'erreur, passer par l'Excel), `.xls` binaire 97-2003, application mobile (le module est sur le site seulement). Le compte fournisseur ne lit pas la collection `anderson` : son portail (site et application) montre encore ces commandes « à régler » commande par commande, au coût de la commande entière. `php tests/smoke.php` non lancé ici (PHP absent du poste).

## 7 décembre 2026 — Versements EcoTrack lus par l'API

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Séparer l'argent du fournisseur sans saisir les versements à la main | Le statut EcoTrack `payed` (« Payé au vendeur ») devient l'étape `paid` (`encaissed` = argent encore chez la société → reste « Livrée »). « Synchroniser » (admin) relit aussi les commandes livrées : une commande payée passe « Encaissée », regroupée dans un versement `VDHD-…` par société et par jour du paiement ; la répartition dans les caisses (dont la Réserve fournisseur) et la part « À régler » du fournisseur se font seules. Frais = estimation de l'ERP (l'API ne donne ni n° de transaction ni frais réels). À confirmer au premier vrai versement | `api/carriers.php` (`carrier_step`), `assets/kando-track.js` (`A.dhdSync`), `tests/carriers.php` |
| Voir, pour chaque versement (« Facturation » EcoTrack), mon bénéfice et l'argent du fournisseur | Comptabilité → onglet versements : colonnes Encaissé, Frais de livraison, Net reçu (décharge), Part fournisseur (détail par fournisseur s'il y en a plusieurs), Bénéfice, Écart, ligne Total. Champ « N° transaction » (ex. 644302) et champ « Net reçu » : saisir le Net recouvert de la décharge remplace les frais estimés (écart = net estimé − net reçu, à justifier s'il est positif) (colonne Frais). Bénéfice = prix de vente des produits (remise déduite) − prix d'achat, sans livraison, pub ni commissions (demande du propriétaire) | `assets/erp-plus.js` (`dhdPayCalc`, `dhdPayHtml`, `CH.dhdExt`, `CH.dhdNet`) |

## 2 décembre 2026 — Suivi de colis par téléphone

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Rechercher ses commandes / colis avec le seul numéro de téléphone | Page « Suivi de commande » : n° de commande facultatif ; téléphone seul → les 20 dernières commandes du client (données publiques via `public_order`, sans nom ni adresse). `+213…` accepté comme `0…`. Limite : 30 recherches / 10 min par IP | `api/index.php` (`track`), `assets/tajer.js` (`viewTrack`, `SUB.track`), `tests/smoke.php` |

## 29 novembre 2026 — Commandes de plus de 20 kg : un bordereau par colis

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Le poids arrivait dans la remarque, la case Poids d'EcoTrack (Anderson) restait à 0,00 kg | Le poids part dans le champ `weight` (l'ancien `poids` n'était pas lu) ; plus de « Poids : … » dans la remarque. À confirmer au premier envoi réel | `api/carriers.php` (`carrier_send`) |
| Commande découpée = un seul colis chez la société | Un colis créé par élément de `parcels` : même nom / téléphone / commune, poids propre, référence `REF-1`, `REF-2`…, montant sur le colis 1 et 0 sur les autres (remarque « Colis 2/2 (payé avec le colis 1) »). Chaque numéro est écrit sur `parcels[i]` dès sa création ; un nouvel essai après une erreur ne recrée pas les colis déjà faits. L'annulation supprime tous les colis | `api/carriers.php` (`carrier_send`, `carrier_cancel`), `assets/kando.js` (`shipOrders`), `mobile/lib/erp/rules.dart` |
| Pouvoir découper / modifier le découpage | `canSplit()` (admin, gérant, tant qu'aucun colis n'est créé) : bouton dans la fiche commande pour toute commande, case Poids cliquable dans « Commandes à confirmer », l'éditeur reprend le découpage enregistré. Au-delà du poids max, découpage automatique à l'envoi | `assets/app.js`, `assets/kando.js`, `mobile/lib/erp/orders.dart` |
| Imprimer les bordereaux | Le bouton bordereau ouvre la liste des bordereaux (un par colis) | `assets/kando-track.js` (`kPrint`) |

## 28 novembre 2026 (4) — Achat (Purchase) du pixel Facebook plus fiable

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Le pixel Facebook ne comptait pas bien les achats | Le Purchase ne partait que du navigateur du client, sans données client : perdu avec les bloqueurs, l'iPhone, le navigateur de Facebook, et mal attribué. Ajouté : (1) **API de conversions** : à chaque commande de la boutique, le serveur envoie aussi le Purchase à Meta (même `event_id` « order-PK-… » que le pixel : pas de doublon), avec téléphone, prénom, nom, commune et pays hachés en SHA-256, IP, navigateur, cookies `_fbp` / `_fbc`, valeur = produits + livraison ; il faut saisir le token « API de conversions » dans ERP › Pixels. (2) **Correspondance avancée** du pixel : les mêmes données client (hachées par le pixel) avant le Purchase | `api/index.php` (`meta_capi_purchase`), `assets/app.js` (`metaSend`), `assets/tajer.js` (`SUB.cod`) |

## 28 novembre 2026 (3) — Boutique réduite sur téléphone en arabe

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Sur téléphone, en arabe (langue par défaut), la page s'affichait en tout petit dans un coin | Cause : le champ piège anti-robot du formulaire (`.tj-hp`) était caché avec `left:-9999px` ; en RTL la page peut défiler vers la gauche, elle faisait donc 10 375 px de large et le téléphone dézoomait. Le champ est maintenant caché sur place (taille 1 px, `clip-path`). Largeur de la page : 375 px sur l'accueil, la boutique, la fiche produit et le panier | `assets/extra.css` |

## 28 novembre 2026 (2) — Sécurité de la plateforme

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Ne jamais toucher la base de données du site sans permission | Règle 0 ajoutée à la fiche agent | `AGENTS.md` |
| Sécuriser la plateforme | Contrôle du site en ligne (lecture seule) : base SQLite, `config.php`, `.git`, `data/`, `tests/`, fichiers de l'API → 403 ; HTTPS forcé ; cookie de session `secure`, `HttpOnly`, `SameSite=Lax`. Corrigé : la version de PHP n'est plus annoncée, en-tête HSTS ajouté, le coût facturé par la société (`dhdHome`, `dhdDesk`) n'est plus envoyé à la boutique publique | `api/lib.php`, `tests/smoke.php` |

Points relevés, non corrigés (à décider) : un agent peut lire par l'API toutes les commandes et tous les clients (le filtre « mes commandes » est fait dans le navigateur) ; un fournisseur peut modifier les bons de commande et paiements fournisseur existants ; derrière le CDN Hostinger, la limite par adresse IP (connexion, commandes) risque de compter tous les visiteurs ensemble.

## 28 novembre 2026 — Rupture seulement à la main

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Tous les produits toujours en stock ; rupture seulement quand l'admin la choisit | Un produit n'est indisponible que si son statut est « rupture » (sauf « sur commande »). Le stock compté (même à 0 ou négatif) ne bloque plus : ni la boutique (badge, bouton, comparateur, upsell), ni la commande publique côté serveur, ni la confirmation, ni l'envoi. Le stock reste compté et les alertes « stock bas » restent dans l'ERP | `assets/app.js` (`isOut`, `canOrder`, `preSendCheck`, `resConfirm`), `assets/kando.js`, `assets/kando-form.js`, `assets/tajer.js`, `api/index.php` (commande), `mobile/lib/models.dart`, `mobile/lib/screens/product_screen.dart`, `mobile/lib/erp/rules.dart` ; tests `tests/smoke.php`, `mobile/test/erp_rules_test.dart` |

## 27 novembre 2026 (9) — Produits d'une catégorie : ajout, retrait, ordre

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Ajouter / retirer des produits dans n'importe quelle catégorie | ERP › Produits › Catégories : bouton « Produits » sur chaque ligne → liste des produits de la catégorie, menu « Ajouter un produit », croix pour retirer (un produit sans catégorie revient dans « Tout ») | `assets/erp-plus.js` (`catProdModal`, `A.catP*`, `CH.catPAdd`) |
| Ranger les produits (premier, dernier) | Dans la même fenêtre : mettre en premier, monter, descendre, mettre en dernier. Ordre enregistré dans la catégorie (`c.pids`, dans `SETTINGS.cats`) | `assets/erp-plus.js` |
| La boutique suit cet ordre | Nouveau tri « Recommandés » (par défaut) ; produits non rangés à la fin. Application : le tri « Pertinence » suit le même ordre | `assets/app.js` (`catRank`, `viewShop`), `mobile/lib/models.dart` (`Category.pids`), `mobile/lib/screens/shop_screen.dart` |

## 27 novembre 2026 (8) — Changements du site portés dans l'application Android

| Demande (site) | Dans l'application | Où |
| --- | --- | --- |
| Thème moderne de la boutique | Cartes produit sans cadre : photo sur fond gris arrondi (fond blanc de la photo fondu, `BlendMode.multiply`), prix en noir, étiquette blanche, « Ajouter au panier » blanc à bordure + « Acheter maintenant » orange, boutons arrondis ; catégories de l'accueil en tuiles grises avec nombre de produits | `mobile/lib/widgets/common.dart` (`kWell`, `NetImg(blend:)`, `ProductCard`, `PriceText`), `mobile/lib/screens/home_screen.dart` |
| Slides : bannière plein cadre | Une slide avec `banner` / `bannerM` s'affiche en image plein cadre cliquable (version téléphone d'abord). Vidéos non lues dans l'application : la slide garde alors son texte. La case « Affichée » (`on`) est maintenant respectée (avant : ignorée). Photo de slide en carré blanc arrondi | `mobile/lib/models.dart` (`Slide`), `mobile/lib/screens/home_screen.dart` |
| Photo du produit en plein écran | Appui sur la photo : plein écran, glisser entre les photos, pincer pour zoomer, compteur. Les miniatures changent maintenant la photo affichée | `mobile/lib/screens/product_screen.dart`, `openPhotoViewer` dans `common.dart` |
| Arabe par défaut | Déjà fait (`state.dart`) | |
| Construction de l'APK en échec depuis le 27 nov. (12 tests) | Le logo du menu de l'espace équipe (`BrandMark`) débordait de 6,8 px dans le menu de 284 px : texte passé en `Flexible` + « … ». Le rappel « Paiement à la livraison » du formulaire de commande débordait sur petit écran : passe à la ligne. Nouveau test `test/shop_screens_test.dart` (slides, accueil et fiche produit à 360 px en arabe et français, photo plein écran). 34 tests OK | `mobile/lib/erp/erp_app.dart`, `mobile/lib/widgets/cod_form.dart`, `mobile/test/shop_screens_test.dart` |

Non porté : pixel Meta (le pixel ne fonctionne que dans un navigateur ; une application demande le SDK Facebook App Events et son propre réglage chez Meta), vue « une seule page » des commandes à confirmer (l'application suit déjà le schéma liste → fiche), corrections propres au navigateur (rechargement en défilant, panneau noir).

## 27 novembre 2026 (7) — ERP sur téléphone : plus de « rechargement » en défilant ; arabe à chaque visite

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Le problème de rechargement en défilant (produits, commandes) persiste | Vraie cause (vue en direct) : toutes les 30 s, l'ERP redessinait la page entière pour les comptes à rebours, sur **toutes** les pages, même en plein défilement ; la synchro aussi dès qu'une donnée change. Sur téléphone, redessiner pendant un glissement coupe l'élan et fait clignoter les photos. Maintenant : `quietRender()` — aucun rendu en arrière-plan pendant un défilement / toucher (attend 2 s de calme) ni pendant une saisie ; la minuterie de 30 s ne redessine que s'il y a un `.countdown` à l'écran ; `softRender()` passe par `quietRender()` | `assets/app.js` (`quietRender`, minuterie 30 s), `assets/backend.js` (`softRender`) |
| L'arabe n'apparaissait pas par défaut | Le choix de langue était mémorisé pour toujours (un clic sur EN gardait l'anglais). Maintenant chaque nouvelle visite s'ouvre en arabe ; un autre choix ne dure que le temps de l'onglet (`sessionStorage`). Application mobile : arabe par défaut si aucune langue n'a été choisie | `assets/app.js` (`S.lang`, `A.lang`), `mobile/lib/state.dart` |

## 27 novembre 2026 (6) — Pixel Meta réellement relié (PageView, ViewContent, AddToCart, InitiateCheckout, Purchase)

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Relier le site au pixel Meta et suivre achat et ajout au panier | Le module Pixels ne faisait que simuler (journal). Maintenant le script de Meta (`fbevents.js`) est chargé pour chaque pixel Facebook **actif** saisi dans ERP › Pixels, et les événements partent vraiment : PageView (chaque page), ViewContent (une fois par fiche), AddToCart (une fois par clic, avant : deux fois), InitiateCheckout, Purchase (montant en DZD, produits, nombre d'articles, `eventID` = `order-<réf>`). Rien n'est envoyé depuis l'ERP. La fonction interne `fbq` s'appelle maintenant `pxTrack` (« fbq » est le nom du script de Meta). CSP : `connect.facebook.net` et `www.facebook.com` autorisés | `assets/app.js` (`pxTrack`, `metaReady`, `metaSend`), `assets/backend.js`, `assets/shop-plus.js`, `assets/tajer.js`, `index.php` |

À régler dans l'ERP : module Pixels activé, pixel Facebook ajouté avec son ID et « Actif », « Quand envoyer l'achat » = **À la commande sur le site** (les modes « confirmé » / « livré » se déclenchent dans l'ERP, donc rien n'est envoyé à Meta : il faudrait l'API Conversions côté serveur). TikTok : toujours simulé.

## 27 novembre 2026 (5) — L'ERP ne « se recharge » plus en défilant ; arabe par défaut

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| En faisant défiler (produits, commandes…), la page se recharge et la recherche est perdue | Deux causes. 1) Toutes les 10 s, la synchronisation redessine la page (`softRender` → `render`) : les listes qui défilent revenaient en haut. `render()` mémorise maintenant la position de chaque zone qui défile (et de la page) et la remet quand on reste sur la même page (`domPath`). 2) Sur téléphone, glisser vers le bas en haut de page déclenchait le « tirer pour actualiser » du navigateur, qui rechargeait tout : désactivé dans l'ERP (`overscroll-behavior-y:contain`), gardé sur la boutique | `assets/app.js` (`render`, `domPath`), `assets/app.css` |
| Langue par défaut : arabe | Premier visiteur en arabe ; le choix de langue est gardé dans le navigateur (`localStorage pk_lang`) ; `<html lang="ar" dir="rtl">` | `assets/app.js` (`S.lang`, `A.lang`), `index.php` |

Non fait : l'application mobile Flutter (`mobile/`) n'est pas modifiée.

## 27 novembre 2026 (4) — ERP masqué par un panneau noir (téléphone et ordinateur)

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Un panneau noir avec « Payées » couvrait le menu et le tableau de bord de l'ERP | Collision de nom : la visionneuse photo de la boutique utilisait la classe `.lb`, déjà prise par les libellés de l'entonnoir du tableau de bord (Reçues… Payées), qui devenaient des calques plein écran. Classes renommées `.pklb` ; `.var-opt` du thème limité à la boutique. Vérifié : aucune page ERP admin plus large qu'un téléphone (390 px), menu ☰ en tiroir | `assets/theme.css`, `assets/tajer.js` (`lbOpen`) |

Règle : dans `theme.css`, toute nouvelle classe doit être unique (chercher le nom dans `assets/*.js` avant) ou préfixée `#app:has(>.shop-h)`.

## 27 novembre 2026 (3) — Bannières de slides, boutons téléphone, photo en plein écran

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Importer un modèle Slider Revolution dans les slides | Impossible tel quel (extension WordPress payante, son moteur ne tourne pas ici). À la place : chaque slide peut devenir une **bannière plein cadre** — image ou vidéo MP4/WEBM envoyée depuis ERP › Boutique › Slides, avec une version téléphone facultative ; le lien du bouton rend la bannière cliquable. Champs `banner` / `bannerM` de la slide | `assets/shop-plus.js` (`bannerMedia`, `heroHtml`, `A.slBanner`, `A.slBannerDel`), `assets/theme.css` |
| Photo de slide qui débordait (ordinateur) | La photo est un carré arrondi de 340 px max, photo entière sur fond blanc | `assets/theme.css` |
| Boutons des cartes produit sur téléphone comme avant | « Ajouter au panier » et « Acheter maintenant » de nouveau en deux boutons pleine largeur avec leur texte (taille du texte adaptée à l'écran) | `assets/theme.css` |
| Photo du produit en plein écran au clic | Visionneuse : flèches, clavier (← → Échap), glisser du doigt, compteur ; revient sur la dernière photo vue. Désactivée dans l'aperçu de l'éditeur de pages | `assets/tajer.js` (`lbOpen`), `assets/theme.css` (`.lb`) |

## 27 novembre 2026 (2) — Boutique optimisée pour téléphone (style WoodMart)

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| La boutique n'est pas adaptée au téléphone (page catégorie trop large) | Cause : la colonne de filtres (240 px) du thème s'appliquait aussi au téléphone. Sur téléphone : en-tête compact (logo, compte, panier ; puis recherche et langue), filtres dans un panneau qui glisse (bouton « Filtres », sans JS : case `#fltT`), cartes produit 2 colonnes avec panier en icône + « Acheter maintenant », catégories de l'accueil en carrousel, barre du bas (Accueil, Boutique, Panier, WhatsApp, Connexion — mêmes réglages que l'en-tête ; remplace le bouton WhatsApp flottant), champs en 16 px (pas de zoom iOS), pied de page sur une colonne | `assets/theme.css` (fin), `assets/app.js` (`viewShop`), `assets/shop-plus.js` (`shopShell` : `.mbar`) |

## 27 novembre 2026 — Thème moderne de la boutique

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Les pages où les clients commandent paraissent vieilles ; un thème moderne avec les mêmes options | Nouvelle feuille chargée en dernier, apparence seulement (aucun HTML ni réglage changé) : police Inter (arabe : Cairo), en-tête blanc translucide, recherche arrondie, panier noir, catégories en pastilles grises, slides plus grandes, cartes produit sans cadre sur fond gris (photos fondues), prix en noir, « Acheter maintenant » orange, fiche produit et formulaire de commande épurés, mini-panier et pied de page revus. Les classes partagées avec l’ERP sont limitées à la boutique (`#app:has(>.shop-h)`). Fond par défaut des slides : #F4F3F0 au lieu de la pêche (les slides déjà enregistrées gardent leur couleur) | `assets/theme.css`, `index.php`, `assets/shop-plus.js`, `assets/app.js` (slide par défaut) |

Non fait : l’application mobile (`mobile/`) garde son apparence.

## 26 novembre 2026 (2) — Commandes à confirmer sur une seule page

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Voir la commande, changer le statut et voir l'historique au même endroit | Vue « Une page » (par défaut) : statuts en onglets en haut, liste compacte à gauche (nom, total, produit, wilaya, statut, heure), commande ouverte à droite : client et téléphone, actions (fiche d'appel, modifier, envoyer), boutons de statut + note, produits et total, livraison, historique. Sur téléphone : la liste, puis la commande en plein écran avec « Liste » pour revenir. Bouton « Tableau » pour l'ancienne vue (choix gardé dans le navigateur). Les filtres détaillés se replient derrière « Filtres » | `assets/kando.js` (`kRowItem`, `kPane`, `kHistList`), `assets/extra.css` (fin) |

Non fait : l'application mobile (`mobile/`) garde son écran actuel.

## 26 novembre 2026 — changements du site (20-23 nov.) portés dans l'application, APK 32 bits

| Demande (site) | Dans l'application | Où |
| --- | --- | --- |
| Poids des produits en kg (stockés en grammes) | Fiche produit : champ « Poids (kg) » ; liste Produits : poids affiché | `mobile/lib/erp/pages.dart` |
| Modification rapide poids / prix d'achat dans le tableau Produits | Bouton crayon sur chaque produit : poids (admin, gérant), prix d'achat (admin seul) ; journal « Poids produit » / « Prix d'achat » | `pages.dart` (`_quickEdit`), `rules.dart` (`setProductWeight`, `setProductCost`) |
| Stop desk : pas de commune | Formulaire de commande : commune masquée et non demandée au bureau ; confirmation et contrôle avant envoi ne la demandent plus pour le bureau | `mobile/lib/widgets/cod_form.dart`, `rules.dart` (`confApply`, `preSendCheck`) |
| Alerte commande lourde | Après confirmation, avertissement si la commande dépasse 20 kg | `mobile/lib/erp/orders.dart` (`_conf`) |
| Découpage des colis manuel + frais par colis | Fiche commande › Livraison : nombre de colis, « Découper la commande » / « Modifier le découpage » (admin, gérant). Écran : recalcul selon le kg max, ajout d'un colis, déplacement d'une quantité vers un autre colis, poids et frais (base + surpoids) par colis, total, annulation du découpage | `mobile/lib/erp/split_page.dart`, `rules.dart` (`proposeParcels`, `saveSplit`, `resetSplit`) |
| Boutique en défilement infini | 24 produits, puis 24 de plus en arrivant en bas (remis à 24 au changement de catégorie, tri ou recherche) | `mobile/lib/screens/shop_screen.dart` |
| APK 32 bits | La version release ne garde que `armeabi-v7a` (bibliothèques 64 bits retirées) ; l'action GitHub la construit (artifact `packlik-apk`) | `mobile/android/app/build.gradle.kts` |

Non porté : les poids / prix d'achat de démonstration ajoutés à `assets/app.js` (données de démo du navigateur) ; l'application lit les produits du serveur.

## 15 novembre 2026 (5) — ERP natif dans l'application mobile

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Une vraie application Flutter pour l'ERP, pas une page web | L'espace équipe n'est plus le site dans une WebView : connexion, menus de chaque rôle (admin, gérant, manager, agent, fournisseur, livreur) et pages natives. Données et synchronisation par l'API du site (`boot` / `sync`, même protocole que `assets/backend.js`) ; règles portées depuis `app.js`, `kando.js`, `documents.js`, `livreur.js` | `mobile/lib/erp/` |
| Pages faites | Tableaux de bord, commandes à confirmer, ma file, écran d'appel, rappels, mes livraisons, file globale, cas difficiles, suivi, préparation, expédition (API société ou livreur), retours, fiche commande (statuts de confirmation, rappel daté, produits, upsell, historique), produits, stock, clients, équipe, journal, tournée / argent / historique / performances du livreur, ventes du fournisseur | `mobile/lib/erp/` |
| Tous les modules en natif | Livraison, Coût Meta, Pixels, Statistiques, Fournisseurs, Achats, Finance, Comptabilité, Factures et documents (PDF), Boutique, Répartition, Modules, Paramètres, Classement, portail fournisseur complet. Seul l'éditeur visuel des pages reste sur le site | `mobile/lib/erp/` |
| Construction sur GitHub | Action « Application mobile » : analyse, tests, test de bout en bout (serveur PHP + base jetable), APK téléchargeable dans Actions › Artifacts | `.github/workflows/mobile-apk.yml` |
| Écarts voulus avec le site | Suggestion d'achat sans le faux volume de démonstration du site ; tentative échouée saisie au bureau avec un motif choisi (le site en tire un au hasard) ; pas d'écriture de notifications par le fournisseur (le serveur les refuse) | `mobile/lib/erp/rules2.dart`, `supplier_pages.dart` |
| Vérifications | Règles et synchronisation (serveur simulé), chaque page de chaque rôle en 360 px et tablette, parcours complet contre un vrai serveur local | `mobile/test/` |
| Adresse par défaut | Le site Hostinger `honeydew-jackal-507877.hostingersite.com` | `mobile/lib/config.dart` |

## 15 novembre 2026 (4) — commandes, en-tête, connexion, livreur, application mobile

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Historique des commandes | Colonne « Historique » (dernière action, quand, qui, nombre d'étapes) dans Commandes à confirmer et Suivi ; fenêtre chronologique complète | `assets/erp-plus.js` (fin) |
| Annuler l'envoi | Le colis est supprimé chez la société (API Yalidine / EcoTrack-DHD / Noest, route `carrier.cancel`), la commande revient dans « Commandes à confirmer » au statut « En attente », le stock est réintégré | `api/carriers.php` (`carrier_cancel`), `assets/erp-plus.js` (`cancelShipment`) |
| Raccourci fiche d'appel | Bouton casque en tête des actions de chaque commande | `assets/erp-plus.js` |
| En-tête et pied de page entièrement modifiables | Éditeur › « En-tête et pied de page » : nom, logo, icône, bandeau, recherche, connexion, catégories, menu, téléphones, WhatsApp, e-mail, adresse, textes, liens, réseaux sociaux (`SETTINGS.site.brand`) | `assets/shop-plus.js` (`shopShell`), `assets/page-editor.js` |
| Bouton Connexion + belle page de connexion | Bouton « Connexion » / « Mon espace » dans l'en-tête ; page de connexion en deux panneaux (aussi pour l'installation) | `assets/shop-plus.js` (`authCard`) |
| Rôle Livreur | Compte relié à une fiche livreur (Équipe › Ajouter › Livreur). Ma tournée (appeler, WhatsApp, itinéraire, je pars, livrée, échec avec motif, note), Mon argent, Historique, Performances. Le serveur ne lui envoie que ses commandes et leurs clients et n'accepte que les changements de livraison (`guard_courier`) ; 5 vérifications ajoutées à `tests/smoke.php` | `assets/livreur.js`, `api/lib.php`, `api/index.php` |
| Application mobile | Flutter (Android / iOS) dans `mobile/` : boutique native (accueil, boutique, fiche produit, panier avec formulaire, confirmation, français / arabe) + espace équipe (ERP complet, tous les rôles dont livreur). Voir `mobile/README.md` | `mobile/` |

## 15 novembre 2026 (3) — déploiement

GitHub est relié à Hostinger par le propriétaire (hPanel › GIT) : le déploiement passe par là (webhook ou bouton
« Déployer »). Pas d'action GitHub ni de FTP. Voir « Déployer sur Hostinger » dans `README.md`.

## 15 novembre 2026 (2) — menu, formulaire, chargement, éditeur de pages

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Changer la place des rubriques du menu admin | « Réorganiser le menu » en bas du menu : glisser-déposer ou flèches, groupes renommables, ajout/suppression de groupes, retour par défaut ; enregistré dans `SETTINGS.menuOrder` | `assets/erp-plus.js` (fin) |
| « Ajouter au panier » → dans le formulaire, supprimable | Le formulaire liste les produits (quantité +/−, croix pour retirer) ; sur une fiche produit, « Ajouter au panier » d'un autre produit l'ajoute au formulaire ; la page Panier n'est plus que le formulaire | `assets/shop-plus.js` (`codForm`) |
| Plus d'écran « Chargement » | Les données de départ sont écrites dans la page (`<script type="application/json" id="pk-boot">`) : plus d'appel `boot` à l'ouverture ; compression gzip ajoutée au `.htaccess` | `index.php`, `api/lib.php` (`boot` déplacé), `assets/backend.js`, `.htaccess` |
| Ajouter / modifier les champs du formulaire | ERP › Boutique › Formulaire : renommer, texte d'exemple, déplacer, obligatoire, affiché, pleine largeur ; ajouter des champs (texte, texte long, nombre, e-mail, date, liste de choix, case à cocher) joints à la note de la commande. Nom, téléphone, wilaya, commune, livraison restent obligatoires | `assets/shop-plus.js` |
| Éditeur de pages professionnel | ERP › Boutique › Pages : éditeur plein écran, aperçu ordinateur / tablette / mobile, clic sur un élément → texte, police (dont Google Fonts), taille, graisse, interligne, couleurs, fond (couleur ou image), bordure, arrondi, ombre, opacité, marges, animation à l'apparition (fondu, montée, zoom…), masquer (partout / mobile / ordinateur), monter / descendre, ajouter un bloc (titre, texte, bouton, image, vidéo, espace), annuler / rétablir. Bouton « Modifier la page » sur la boutique | `assets/page-editor.js` |
| Bug trouvé en route | Le serveur transformait les objets vides `{}` en listes `[]` : tout ce qu'on y ajoutait ensuite (réglages de la boutique…) était perdu. Corrigé (`jdec`) | `api/lib.php`, `api/index.php` |

## 15 novembre 2026 — série de demandes du propriétaire

| Demande | Ce qui a été fait | Où |
| --- | --- | --- |
| Ordre du menu | Tableau de bord, Produits, Gestion de stock, Livraison, Coût Meta, Pixels, Équipe et accès, Statistiques, Fournisseurs, Clients, Achats, Finance, Comptabilité, puis « Commandes » (à confirmer, suivi, documents) et « Système » | `assets/app.js` → `MENUS.admin` |
| Un seul module Livraison | Onglets Sociétés de livraison / Livreurs / Règles / Tarifs ; l'ancien lien `#/erp/livreurs` ouvre l'onglet Livreurs | `assets/delivery.js` |
| Retirer « Tentatives de livraison » | Retiré des menus et des vues de tous les rôles ; les alertes mènent au Suivi | `assets/app.js` |
| Design des commandes (pas comme Kando) | Rail vertical des statuts, tableau blanc dense, statuts = point de couleur + texte, onglets soulignés | `assets/extra.css` (fin), `kPillStyle` dans `assets/kando.js` |
| « Nouvelle commande » sans liste | Le bouton ouvre directement le formulaire | `assets/kando.js` |
| Source / Plateforme | Source = Facebook, Instagram, TikTok, WhatsApp… (`o.platform`) ; Plateforme = Boutique (site) ou Manuel (`o.source`). Champ « Source » ajouté au formulaire | `assets/erp-plus.js` (`kConfCell`), `assets/kando-form.js` |
| Bug : la fenêtre produit se ferme/rouvre à chaque étape | La fenêtre redessinée ne rejoue plus l'animation d'ouverture | `assets/kando.js` (`renderOverlay`) |
| Bug : le menu remonte en haut | La position de défilement du menu est gardée à chaque rendu | `assets/app.js` (`render`) |
| Produits : actions groupées | Cases à cocher, Modifier (statut, fournisseur, catégories, prix %, grammage), Mettre à la corbeille, Supprimer ; onglet Corbeille (restaurer / supprimer). Un produit déjà vendu va à la corbeille au lieu d'être supprimé | `assets/erp-plus.js` |
| Grammage | Champ « Grammage (g) » dans l'onglet Général et colonne dans la liste ; colonne « Poids (kg) » affichée dans les commandes, « Poids total (kg) » dans le formulaire | `assets/erp-plus.js`, `assets/kando.js`, `assets/kando-form.js` |
| Catégories avec photo | Ajouter / modifier / supprimer / réordonner, photo affichée sur l'accueil ; enregistrées dans `SETTINGS.cats` | `assets/erp-plus.js`, `assets/app.js` (tuiles) |
| Description complète riche | Éditeur : style, police, taille, gras/italique/souligné/barré, couleurs, alignement, listes, lien, photo, vidéo (fichier ou YouTube) ; HTML nettoyé (`rteClean`) | `assets/erp-plus.js`, `assets/tajer.js`, `api/index.php` (vidéos), `index.php` (CSP YouTube) |
| Fournisseurs sans DHD | Plusieurs fournisseurs ; libellés « société de livraison » ; colonne « Fournisseur » sur les produits et les commandes ; part, états et paiements calculés par fournisseur | `assets/erp-plus.js` |
| Finance et comptabilité automatiques | Journal généré depuis les encaissements (par société/livreur et par jour), frais, retours, livreurs, paiements fournisseurs, pub, dépenses ; comptes de tiers calculés | `assets/erp-plus.js` |
| Facture, proforma, bon de livraison, décharge | Modèle A4 professionnel, numérotation automatique (FAC-2026-0001…), montant en lettres, texte modifiable, impression / PDF ; BL créé à l'expédition et facture à la livraison (réglable) ; aussi dans le menu « Plus » d'une commande | `assets/documents.js` |
| Carte produit | En haut « Ajouter au panier », en bas « Acheter maintenant » (ouvre la fiche produit) | `assets/app.js` (`pcard`) |
| Ajouter au panier → panneau à droite | Mini-panier latéral avec « Voir le panier » et « Commander » | `assets/shop-plus.js` |
| Même formulaire au panier | La page Panier montre les produits et le formulaire COD de la fiche produit | `assets/shop-plus.js` |
| Slides, formulaire, fiche produit réglables | Page ERP « Boutique » : slides (photo, textes, bouton, lien, couleurs, ordre), formulaire (titre, bouton, couleur, champs), fiche produit (ordre des blocs, côté des photos, produits associés), textes | `assets/shop-plus.js` |
| Modifier toutes les pages | Admin connecté : bouton « Modifier la page » sur la boutique, clic sur un texte → nouveau texte, par langue ; liste de tous les textes dans ERP › Boutique | `assets/shop-plus.js` |
| En-tête | Sous-barre supprimée ; Connexion, Favoris, Comparer retirés ; les 3 langues dans l'en-tête | `assets/app.js` (`shopShell`) |
| Retirer « Suivi de commande » (boutique) | Liens retirés, l'adresse renvoie à l'accueil | `assets/app.js`, `assets/shop-plus.js` |
| Entrer dans l'admin par /admin | `/admin` redirige vers l'ERP | `index.php`, `.htaccess`, `router.php` |

### Limites connues

- Les nouveaux textes sont en français ; l'arabe et l'anglais s'ajoutent dans ERP › Boutique › Textes des pages.
- Le portail fournisseur (rôle Fournisseur) garde l'ancien calcul (tous les produits) : à filtrer par fournisseur si plusieurs fournisseurs ont un accès.
- L'édition directe d'un texte sur la page ne marche que pour les textes de l'interface ; noms de produits,
  catégories et slides se modifient dans leur fiche.

## Avant

Voir l'historique git : identité PackLik, catalogue réel, module livraison, Coût Meta, formulaire COD.
