<?php
/**
 * Vérification de bout en bout de l'API, sur une base SQLite jetable.
 * Lancer : php tests/smoke.php
 * Couvre ce qui ne doit jamais casser : prix décidés par le serveur, cloisonnement public / équipe,
 * droits par rôle, conflit d'écriture, anti-doublon.
 */
$root = dirname(__DIR__);
$db = sys_get_temp_dir() . '/packlik-test-' . bin2hex(random_bytes(4)) . '.sqlite';
$port = 8100 + random_int(0, 800);
$proc = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", 'router.php'], [1 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w'], 2 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w']], $pipes, $root, ['PACKLIK_DSN' => "sqlite:$db"] + getenv());
register_shutdown_function(function () use ($proc, $db) {
	proc_terminate($proc);
	foreach (glob($db . '*') as $f) {
		@unlink($f);
	}
});
usleep(900000);

/** Appel API. $jar = fichier de cookies (une session par rôle). Retourne [code HTTP, JSON]. */
function call(string $route, ?array $body = null, ?string $jar = null, ?string $csrf = null): array {
	global $port;
	$ch = curl_init("http://127.0.0.1:$port/api/?r=$route");
	$h = ['Content-Type: application/json'];
	if ($csrf) {
		$h[] = "X-CSRF: $csrf";
	}
	curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => $h]);
	if ($jar) {
		curl_setopt_array($ch, [CURLOPT_COOKIEJAR => $jar, CURLOPT_COOKIEFILE => $jar]);
	}
	if ($body !== null) {
		curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode($body)]);
	}
	$raw = curl_exec($ch);
	$code = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
	curl_close($ch);
	return [$code, json_decode((string) $raw, true)];
}
$n = 0;
function check(bool $ok, string $what): void {
	global $n;
	$n++;
	if (!$ok) {
		fwrite(STDERR, "ÉCHEC : $what\n");
		exit(1);
	}
	echo "ok  $what\n";
}

$admin = tempnam(sys_get_temp_dir(), 'pk');
$agent = tempnam(sys_get_temp_dir(), 'pk');
$pass = bin2hex(random_bytes(8));

[$c] = call('sync', ['since' => 0], null);
check($c === 401, 'synchronisation refusée sans connexion');
[$c] = call('setup', ['name' => 'Admin', 'email' => 'admin@test.local', 'password' => $pass], $admin);
check($c === 200, 'installation : compte administrateur créé');
[$c] = call('setup', ['name' => 'X', 'email' => 'x@test.local', 'password' => $pass]);
check($c === 409, 'installation impossible une seconde fois');
$csrf = call('boot', null, $admin)[1]['csrf'];
[$c] = call('sync', ['since' => 0, 'up' => []], $admin);
check($c === 403, 'écriture refusée sans jeton CSRF');

$product = ['id' => 1, 'sku' => 'T-1', 'name' => 'Boîte test', 'price' => 1000, 'cost' => 600, 'stock' => 50, 'status' => 'actif', 'weight' => 500, 'tiers' => [['min' => 3, 'price' => 800]], 'supplierId' => 1, 'priceHistory' => []];
$up = [
	['c' => 'products', 'id' => '1', 'd' => $product, 'base' => 0],
	['c' => 'products', 'id' => '2', 'd' => ['id' => 2, 'name' => 'Brouillon', 'price' => 500, 'cost' => 1, 'stock' => 5, 'status' => 'masqué'], 'base' => 0],
	['c' => 'wilayas', 'id' => '16', 'd' => ['id' => 16, 'code' => '16', 'fr' => 'Alger', 'ar' => '', 'home' => 400, 'desk' => 250, 'dhdHome' => 400, 'dhdDesk' => 250, 'active' => true], 'base' => 0],
	['c' => 'carriers', 'id' => 'dhd', 'd' => ['id' => 'dhd', 'name' => 'DHD', 'connected' => true, 'isDefault' => true, 'creds' => ['token' => 'SECRET'], 'feeFactor' => 1], 'base' => 0],
	['c' => 'kv', 'id' => 'settings', 'd' => ['_key' => 'settings', 'modules' => ['weight' => true], 'discountAgent' => 5], 'base' => 0],
	['c' => 'users', 'id' => '2', 'd' => ['id' => 2, 'name' => 'Agent', 'role' => 'agent', 'email' => 'agent@test.local', 'active' => true], 'base' => 0],
];
[$c, $r] = call('sync', ['since' => 0, 'up' => $up], $admin, $csrf);
check($c === 200 && !$r['rejected'], 'l\'admin enregistre catalogue, wilaya, transporteur, réglages, agent');

$pub = call('boot')[1];
$p = $pub['data']['products'];
check(count($p) === 1 && !isset($p[0][2]['cost']) && !isset($p[0][2]['supplierId']), 'boutique publique : ni prix d\'achat, ni brouillon');
check(!isset($pub['data']['orders']) && !isset($pub['data']['customers']) && !isset($pub['data']['users']), 'boutique publique : ni commandes, ni clients, ni équipe');
check(!isset($pub['data']['carriers'][0][2]['creds']), 'boutique publique : pas de clé API transporteur');
check(isset($pub['data']['wilayas'][0][2]['home']) && !isset($pub['data']['wilayas'][0][2]['dhdHome']), 'boutique publique : prix client des wilayas, pas le coût de la société');

$order = ['name' => 'Client Test', 'phone' => '0555 01 02 03', 'wilaya' => 16, 'commune' => 'Alger Centre', 'delivery' => 'home', 'items' => [['pid' => 1, 'q' => 3, 'price' => 1, 'cost' => 0]]];
[$c, $r] = call('order', $order);
check($c === 200 && $r['order']['items'][0]['price'] === 800, 'commande publique : prix recalculé par le serveur (palier 3+ = 800, pas le « 1 » envoyé)');
check(!isset($r['order']['items'][0]['cost']), 'commande publique : le prix d\'achat ne revient pas au client');
[$c, $r2] = call('order', $order);
[, $boot] = call('boot', null, $admin);
$orders = array_column(array_column($boot['data']['orders'], 2), null, 'id');
check($orders[$r2['id']]['duplicate'] === true && $orders[$r['id']]['duplicate'] === false, 'anti-doublon : la 2e commande identique est signalée');
check(call('order', ['items' => [['pid' => 2, 'q' => 1]]] + $order)[0] === 422, 'un brouillon ne se commande pas');
[$c] = call('sync', ['since' => 0, 'up' => [
	['c' => 'products', 'id' => '3', 'd' => ['id' => 3, 'name' => 'Stock zéro', 'price' => 500, 'cost' => 1, 'stock' => 0, 'status' => 'actif'], 'base' => 0],
	['c' => 'products', 'id' => '4', 'd' => ['id' => 4, 'name' => 'Rupture manuelle', 'price' => 500, 'cost' => 1, 'stock' => 99, 'status' => 'rupture'], 'base' => 0],
]], $admin, $csrf);
check(call('order', ['items' => [['pid' => 3, 'q' => 1]], 'phone' => '0555 09 09 09'] + $order)[0] === 200 && call('order', ['items' => [['pid' => 4, 'q' => 1]]] + $order)[0] === 422, 'rupture : seulement si l\'admin l\'a choisie, jamais à cause du stock compté');
check(call('order', ['phone' => '123'] + $order)[0] === 422, 'téléphone invalide refusé');
check(call('order', ['website' => 'http://spam'] + $order)[0] === 400, 'champ piège rempli (robot) refusé');
check(call('track&ref=' . $r['ref'] . '&phone=0555010203')[0] === 200 && call('track&ref=' . $r['ref'] . '&phone=0666000000')[0] === 404, 'suivi public : seulement avec le bon téléphone');
[$code, $j] = call('track&phone=%2B213555010203');
check($code === 200 && in_array($r['ref'], array_column($j['orders'], 'ref'), true) && !isset($j['orders'][0]['customerId']) && call('track&phone=0666000000')[0] === 404, 'suivi public par téléphone seul : commandes du client, sans données privées');

check(call('login', ['email' => 'agent@test.local', 'password' => 'x'], $agent)[0] === 401, 'agent sans mot de passe : connexion impossible');
check(call('password', ['uid' => 2, 'password' => $pass], $admin, $csrf)[0] === 200, 'l\'admin définit le mot de passe de l\'agent');
check(call('login', ['email' => 'agent@test.local', 'password' => $pass], $agent)[0] === 200, 'l\'agent se connecte');
$ab = call('boot', null, $agent)[1];
$acsrf = $ab['csrf'];
$rev = fn(string $coll, string $id, array $b) => array_column($b['data'][$coll], 1, 0)[$id];
check(!isset($ab['data']['cashboxes']) && !isset($ab['data']['carriers'][0][2]['creds']), 'agent : ni caisses, ni clés API');
$o = $orders[$r['id']];
$o['status'] = 'unreach';
[$c, $res] = call('sync', ['since' => $ab['rev'], 'up' => [
	['c' => 'orders', 'id' => (string) $o['id'], 'd' => $o, 'base' => $rev('orders', (string) $o['id'], $ab)],
	['c' => 'kv', 'id' => 'settings', 'd' => ['_key' => 'settings', 'discountAgent' => 100], 'base' => $rev('kv', 'settings', $ab)],
	['c' => 'products', 'id' => '1', 'd' => ['price' => 1] + $product, 'base' => $rev('products', '1', $ab)],
	['c' => 'users', 'id' => '2', 'd' => ['id' => 2, 'name' => 'Agent', 'role' => 'admin', 'email' => 'agent@test.local', 'active' => true], 'base' => $rev('users', '2', $ab)],
]], $agent, $acsrf);
$rej = array_map(fn($x) => $x[0], $res['rejected']);
sort($rej);
check($rej === ['kv', 'products'], 'agent : peut traiter sa commande, pas modifier réglages ni produits');
$after = call('boot', null, $admin)[1];
check(array_column(array_column($after['data']['users'], 2), 'role', 'id')[2] === 'agent', 'agent : ne peut pas se donner le rôle admin');
[$c, $res] = call('sync', ['since' => $after['rev'], 'up' => [['c' => 'orders', 'id' => (string) $o['id'], 'd' => ['status' => 'cancelled'] + $o, 'base' => $rev('orders', (string) $o['id'], $ab)]]], $admin, $csrf);
check(count($res['rejected']) === 1, 'conflit : une écriture basée sur une version périmée est refusée');
[$c, $res] = call('sync', ['since' => $after['rev'], 'del' => [['c' => 'orders', 'id' => (string) $o['id']]]], $admin, $csrf);
check(count($res['rejected']) === 1, 'une commande ne se supprime pas');
$pay = ['id' => 'AND-636762', 'ext' => '636762', 'status' => 'confirmed', 'rows' => []];
[$c, $res] = call('sync', ['since' => 0, 'up' => [['c' => 'anderson', 'id' => 'AND-636762', 'd' => $pay, 'base' => 0]]], $admin, $csrf);
check($c === 200 && !$res['rejected'], 'paiement Anderson enregistré par l\'admin');
[$c, $res] = call('sync', ['since' => 0, 'up' => [['c' => 'anderson', 'id' => 'AND-636762', 'd' => ['rows' => [1]] + $pay, 'base' => 0]]], $admin, $csrf);
check(count($res['rejected']) === 1, 'paiement Anderson : le même n° de transaction ne s\'importe pas deux fois');
[$c, $res] = call('sync', ['since' => 0, 'up' => [['c' => 'anderson', 'id' => 'AND-1', 'd' => $pay, 'base' => 0]]], $agent, $acsrf);
check(!isset(call('boot', null, $agent)[1]['data']['anderson']) && count($res['rejected']) === 1, 'paiements Anderson : ni lus ni écrits par un agent');
// suivi financier par commande (bundles) : corrections manuelles réservées à l'admin, audit jamais réécrit ni supprimé
$lk = ['id' => 'L-ECV1', 'track' => 'ECV1', 'orderId' => $r['id'], 'k' => null, 'history' => [['at' => 1, 'who' => 'Admin', 'action' => 'Transaction rattachée à la main', 'note' => 'a']]];
[, $res] = call('sync', ['since' => 0, 'up' => [['c' => 'bundles', 'id' => 'L-ECV1', 'd' => $lk, 'base' => 0]]], $admin, $csrf);
$b = call('boot', null, $admin)[1];
check(!$res['rejected'] && isset($b['data']['bundles']), 'bundle : rattachement manuel enregistré par l\'admin');
[, $res] = call('sync', ['since' => 0, 'up' => [['c' => 'bundles', 'id' => 'L-ECV1', 'd' => ['orderId' => 999] + $lk, 'base' => 0], ['c' => 'bundles', 'id' => 'B-1', 'd' => ['id' => 'B-1'], 'base' => 0]]], $agent, $acsrf);
check(count($res['rejected']) === 2 && !isset(call('boot', null, $agent)[1]['data']['bundles']), 'bundle : ni lu ni écrit par un agent');
[, $res] = call('sync', ['since' => 0, 'up' => [['c' => 'bundles', 'id' => 'L-ECV1', 'd' => ['orderId' => 999] + $lk, 'base' => 0]]], $admin, $csrf);
check(count($res['rejected']) === 1, 'bundle : deux postes ne rattachent pas le même suivi à deux commandes');
$lk2 = $lk;
$lk2['history'] = [['at' => 9, 'who' => 'X', 'action' => 'réécrit'], ['at' => 2, 'who' => 'Admin', 'action' => 'Rattachement retiré']];
call('sync', ['since' => 0, 'up' => [['c' => 'bundles', 'id' => 'L-ECV1', 'd' => $lk2, 'base' => $rev('bundles', 'L-ECV1', $b)]]], $admin, $csrf);
[, $res] = call('sync', ['since' => 0, 'del' => [['c' => 'bundles', 'id' => 'L-ECV1']]], $admin, $csrf);
$bl = array_column(call('boot', null, $admin)[1]['data']['bundles'], 2)[0];
check(array_column($bl['history'], 'at') === [1, 2] && count($res['rejected']) === 1, 'bundle : l\'audit ne se réécrit pas et ne se supprime pas');
[$c, $res] = call('carrier.track', ['orderId' => $r['id'], 'tracking' => 'ECV-AUTRE'], $admin, $csrf);
check($c === 422 && str_contains($res['error'], 'appartient pas'), 'suivi d\'un colis : refusé si le n° n\'est pas de cette commande');
check(call('logout', [], $agent, $acsrf)[0] === 200 && call('sync', ['since' => 0], $agent, $acsrf)[0] === 401, 'déconnexion : session fermée');

// livreur : ne voit que ses commandes, ne change que la livraison
$liv = tempnam(sys_get_temp_dir(), 'pk');
$now = call('boot', null, $admin)[1];
$all = array_column(array_column($now['data']['orders'], 2), null, 'id');
$mine = $all[$r['id']];
$other = $all[$r2['id']];
$mine['courierId'] = 7;
$mine['status'] = 'sent';
[$c, $res] = call('sync', ['since' => $now['rev'], 'up' => [
	['c' => 'orders', 'id' => (string) $mine['id'], 'd' => $mine, 'base' => $rev('orders', (string) $mine['id'], $now)],
	['c' => 'users', 'id' => '3', 'd' => ['id' => 3, 'name' => 'Livreur', 'role' => 'livreur', 'courierId' => 7, 'email' => 'liv@test.local', 'active' => true], 'base' => 0],
]], $admin, $csrf);
check($c === 200 && !$res['rejected'], 'l\'admin crée un livreur et lui confie une commande');
call('password', ['uid' => 3, 'password' => $pass], $admin, $csrf);
check(call('login', ['email' => 'liv@test.local', 'password' => $pass], $liv)[0] === 200, 'le livreur se connecte');
$lb = call('boot', null, $liv)[1];
$lo = array_column(array_column($lb['data']['orders'] ?? [], 2), null, 'id');
$lc = array_column(array_column($lb['data']['customers'] ?? [], 2), null, 'id');
check(array_keys($lo) === [$mine['id']] && count($lc) === 1 && !isset($lb['data']['cashboxes']) && !isset($lb['data']['carriers'][0][2]['creds']), 'livreur : seulement sa commande et son client, ni caisses ni clés API');
$d = $lo[$mine['id']];
$d['status'] = 'delivered';
$d['cashWithCourier'] = true;
$d['items'][0]['price'] = 1;
$d['history'][] = ['at' => 1, 'who' => 'Livreur', 'action' => 'Livrée'];
[$c, $res] = call('sync', ['since' => $lb['rev'], 'up' => [['c' => 'orders', 'id' => (string) $d['id'], 'd' => $d, 'base' => $rev('orders', (string) $d['id'], $lb)]]], $liv, $lb['csrf']);
$saved = array_column(array_column(call('boot', null, $admin)[1]['data']['orders'], 2), null, 'id')[$mine['id']];
check(!$res['rejected'] && $saved['status'] === 'delivered' && $saved['cashWithCourier'] === true && $saved['items'][0]['price'] === 800, 'livreur : marque « livrée », mais ne peut pas changer le prix');
$other['courierId'] = 7;
[$c, $res] = call('sync', ['since' => $lb['rev'], 'up' => [['c' => 'orders', 'id' => (string) $other['id'], 'd' => ['status' => 'delivered'] + $other, 'base' => $rev('orders', (string) $other['id'], $now)]]], $liv, $lb['csrf']);
check(count($res['rejected']) === 1, 'livreur : ne peut pas toucher la commande d\'un autre');

// journal de travail des confirmatrices : tenu par le serveur, à partir des commandes enregistrées
check(call('perf.events', null, $liv)[0] === 403, 'journal des confirmatrices : refusé au livreur');
[, $r5] = call('order', ['phone' => '0555 77 88 99'] + $order);
$b = call('boot', null, $admin)[1];
$o5 = array_column(array_column($b['data']['orders'], 2), null, 'id')[$r5['id']];
call('sync', ['since' => $b['rev'], 'up' => [['c' => 'orders', 'id' => (string) $o5['id'], 'd' => ['agentId' => 2] + $o5, 'base' => $rev('orders', (string) $o5['id'], $b)]]], $admin, $csrf);
call('login', ['email' => 'agent@test.local', 'password' => $pass], $agent);
$ab = call('boot', null, $agent)[1];
$o5 = array_column(array_column($ab['data']['orders'], 2), null, 'id')[$r5['id']];
$o5['history'][0]['at'] = 1; // tentative de vieillir l'historique
$o5['history'][] = ['at' => 2, 'who' => 'Agent', 'action' => 'Injoignable 1'];
[, $res] = call('sync', ['since' => $ab['rev'], 'up' => [['c' => 'orders', 'id' => (string) $o5['id'], 'd' => ['calls' => 1, 'status' => 'unreach', 'nextCall' => 4102444800000] + $o5, 'base' => $rev('orders', (string) $o5['id'], $ab)]]], $agent, $ab['csrf']);
$ab2 = call('boot', null, $agent)[1];
$o5 = array_column(array_column($ab2['data']['orders'], 2), null, 'id')[$r5['id']];
check(!$res['rejected'] && $o5['history'][0]['at'] !== 1 && count($o5['history']) === 2, 'historique d\'une commande : les lignes enregistrées ne se modifient pas, les ajouts passent');
call('sync', ['since' => $ab2['rev'], 'up' => [['c' => 'orders', 'id' => (string) $o5['id'], 'd' => ['calls' => 2, 'status' => 'toprep', 'nextCall' => null] + $o5, 'base' => $rev('orders', (string) $o5['id'], $ab2)]]], $agent, $ab['csrf']);
[$c, $ev] = call('perf.events&from=0', null, $admin);
$mine5 = array_values(array_filter($ev['events'], fn($e) => $e[2] === $r5['id']));
$types = array_map(fn($e) => $e[3] . ($e[5]['dup'] ?? '' ? '*' : ''), $mine5);
check($c === 200 && $types === ['assign', 'contact', 'fu', 'contact*', 'confirm'], 'journal : attribution, appel, rappel programmé, 2e appel en moins de 60 s marqué doublon, confirmation (' . implode(',', $types) . ')');
check($mine5[0][1] === 1 && $mine5[0][5]['to'] === 2 && $mine5[1][1] === 2 && $mine5[1][0] > 1000000000000, 'journal : compte de la session et heure du serveur');
$aev = call('perf.events&from=0', null, $agent)[1]['events'];
check($aev && !array_filter($aev, fn($e) => $e[1] !== 2 && !($e[3] === 'assign' && ($e[5]['to'] === 2 || $e[5]['from'] === 2))), 'journal : une confirmatrice ne lit que ses propres actions');

echo "\n$n vérifications réussies.\n";
