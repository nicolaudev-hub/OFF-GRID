// Testes da interface principal (index.html + js/novo-app.js).
// Executar na raiz do projeto: node --test src/test/js/
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const STATIC = path.join(__dirname, '..', '..', 'main', 'resources', 'static');
const ler = arquivo => fs.readFileSync(path.join(STATIC, arquivo), 'utf8');

const HTML = ler('index.html');
const APP = ler(path.join('js', 'novo-app.js'));
const scripts = [...HTML.matchAll(/<script src="\.\/([^"]+)"><\/script>/g)].map(m => m[1]);

test('index.html: carrega os módulos de navegação testados', () => {
    for (const modulo of ['js/navegacao.js', 'js/instrucoes.js', 'js/rota-destino.js',
        'js/busca-destino.js', 'js/registro-sw.js', 'js/download-mapa.js']) {
        assert.ok(scripts.includes(modulo), modulo);
    }
    // Leaflet primeiro; a ligação por último.
    assert.equal(scripts[0], 'leaflet/leaflet.js');
    assert.equal(scripts[scripts.length - 1], 'js/novo-app.js');
});

test('index.html: não carrega os scripts que criam outro mapa ou outro GPS', () => {
    for (const proibido of ['js/app.js', 'js/gps.js', 'js/route.js']) {
        assert.ok(!scripts.includes(proibido), proibido);
    }
});

test('index.html: todos os scripts e estilos existem em static/', () => {
    const locais = [...HTML.matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map(m => m[1]);
    const ausentes = locais.filter(f => !fs.existsSync(path.join(STATIC, f)));
    assert.deepEqual(ausentes, []);
});

test('index.html: sem tiles de localhost:8081 nem recursos externos obrigatórios', () => {
    // config.js (do visual novo) ainda define App.CONFIG.tiles com
    // localhost:8081, mas só App.mapa.criar() o lia — e ele não é chamado.
    for (const s of scripts.filter(s => s.startsWith('js/') && s !== 'js/config.js')) {
        assert.doesNotMatch(ler(s), /localhost:8081/, s);
    }
    assert.doesNotMatch(HTML, /localhost:8081/);
    assert.doesNotMatch(APP, /CONFIG\.tiles|App\.mapa\.criar/);
    assert.doesNotMatch(HTML, /(?:src|href)="https?:/);
    assert.match(APP, /'\.\/tiles\/manifesto\.json'/);
    assert.match(APP, /'\.\/tiles\/\{z\}\/\{x\}\/\{y\}\.png'/);
});

test('novo-app.js: um único mapa e nenhum watchPosition próprio', () => {
    assert.equal((APP.match(/L\.map\(/g) || []).length, 1);
    assert.doesNotMatch(APP, /\.(watchPosition|getCurrentPosition)\(/);
    assert.doesNotMatch(APP, /App\.mapa\.criar|App\.gps|App\.rota\.carregar/);
    assert.match(APP, /NavegacaoGPS\.iniciar\(/);
    // Os módulos do visual novo carregados também não abrem GPS nem mapa.
    for (const s of scripts.filter(s => /js\/(config|util|map|simulation|theme|sidebar)\.js/.test(s))) {
        const codigo = ler(s);
        assert.doesNotMatch(codigo, /\.watchPosition\(/, s);
        if (s !== 'js/map.js') assert.doesNotMatch(codigo, /L\.map\(/, s);
    }
});

test('novo-app.js: não dispara eventos artificiais do Leaflet', () => {
    assert.doesNotMatch(APP, /\.fire\(/);
});

test('index.html: tem todos os elementos usados por novo-app.js e pelos módulos', () => {
    const ids = new Set([...APP.matchAll(/\$\('([\w-]+)'\)/g)].map(m => m[1]));
    ids.add('mapa');
    assert.ok(ids.size > 25, 'deveria encontrar os IDs usados');
    for (const id of ids) {
        assert.match(HTML, new RegExp('id="' + id + '"'), id);
    }
    // Elementos exigidos pelo download do mapa e pela escolha de destino.
    for (const id of ['offline-estado', 'offline-progresso', 'offline-detalhe',
        'offline-baixar', 'offline-cancelar', 'destino-busca', 'destino-texto',
        'destino-resultados', 'destino-mapa', 'destino-calcular', 'destino-limpar',
        'cartao-gps', 'painel-instrucoes']) {
        assert.match(HTML, new RegExp('id="' + id + '"'), id);
    }
});

test('sem trajetos fixos: só a rota até o destino escolhido', () => {
    for (const fixo of ['js/rota-parque.js', 'js/circuito-aguas.js']) {
        assert.ok(!scripts.includes(fixo), fixo);
        assert.ok(!fs.existsSync(path.join(STATIC, fixo)), fixo);
    }
    assert.doesNotMatch(APP, /rota_navegacao_offline|etapas_rota_principal|circuito_aguas/);
    assert.doesNotMatch(APP, /RotaParque|CircuitoAguas/);
    assert.doesNotMatch(HTML, /name="rota-parque"|name="circuito-aguas"/);
    assert.ok(!fs.existsSync(path.join(STATIC, 'data')), 'pasta data/ não deveria existir');
    // O GPS começa sem rota; a rota do destino entra com definirRota().
    assert.match(APP, /NavegacaoGPS\.iniciar\(\{\s*mapa: mapa,\s*aoAtualizar/);
    assert.match(APP, /navegacaoGPS\.definirRota\(/);
});

test('index.html: a escolha do destino vem antes dos cartões e do status', () => {
    // No celular o painel lateral mostra só o começo: o destino precisa estar nele.
    const destino = HTML.indexOf('id="titulo-destino"');
    assert.ok(destino > 0);
    for (const depois of ['class="stats"', 'id="status"', 'id="btn-gps"', 'id="steps-wrap"']) {
        assert.ok(destino < HTML.indexOf(depois), depois);
    }
});

test('marca: OffGrid na página, sem perder o mapa já baixado nos aparelhos', () => {
    assert.match(HTML, /<title>OffGrid · /);
    assert.match(HTML, /class="brand__title">OffGrid</);
    assert.doesNotMatch(HTML.replace(/<!--[\s\S]*?-->/g, ''), /Ibitipoca/i);
    // Outro prefixo criaria caches novos e deixaria os tiles baixados para trás.
    assert.match(ler('sw.js'), /PREFIXO_CACHE = 'ibitipoca-'/);
    assert.match(ler(path.join('js', 'download-mapa.js')), /'ibitipoca-tiles-'/);
});

// Painel com DOM mínimo: só o que App.sidebar.recolher() usa.
function criarPainel(telaEstreita) {
    const classes = new Set();
    const foco = { atual: { closest: () => null } };
    const botao = { atributos: {}, closest: () => ({}), setAttribute(n, v) { this.atributos[n] = v; }, focus() { foco.atual = this; } };
    const chamadas = [];
    const contexto = {
        document: { get activeElement() { return foco.atual; } },
        getComputedStyle: () => ({}),
        App: {
            dom: {
                app: { classList: { toggle: (c, ligar) => ligar ? classes.add(c) : classes.delete(c) } },
                sidebar: { contains: () => true },
                btnToggle: botao
            },
            estado: { mapa: { invalidateSize: () => chamadas.push('invalidateSize') } }
        }
    };
    contexto.window = { matchMedia: consulta => ({ matches: telaEstreita, consulta: consulta }) };
    vm.runInNewContext(ler(path.join('js', 'sidebar.js')), contexto);
    return { App: contexto.App, classes, botao, foco, chamadas };
}

test('painel: recolher atualiza classe, aria-expanded, foco e tamanho do mapa', () => {
    const p = criarPainel(true);
    p.App.sidebar.recolher(true);
    assert.ok(p.classes.has('sidebar-collapsed'));
    assert.equal(p.botao.atributos['aria-expanded'], 'false');
    assert.equal(p.foco.atual, p.botao, 'o foco não pode ficar em elemento escondido');
    assert.deepEqual(p.chamadas, ['invalidateSize']);
    p.App.sidebar.recolher(false);
    assert.ok(!p.classes.has('sidebar-collapsed'));
    assert.equal(p.botao.atributos['aria-expanded'], 'true');
});

test('painel: só recolhe sozinho em tela estreita, no mesmo limite do CSS', () => {
    assert.equal(criarPainel(true).App.sidebar.empilhado(), true);
    assert.equal(criarPainel(false).App.sidebar.empilhado(), false);
    assert.match(ler(path.join('js', 'sidebar.js')), /\(max-width: 760px\)/);
    assert.match(ler(path.join('css', 'map.css')), /@media \(max-width: 760px\)/);
    for (const uso of APP.matchAll(/App\.sidebar\.recolher\(/g)) {
        assert.match(APP.slice(uso.index - 160, uso.index), /App\.sidebar\.empilhado\(\)/);
    }
});

test('mapa de fundo: avisa fora da área coberta, sem texto técnico no status', () => {
    assert.match(HTML, /id="aviso-sem-mapa"[^>]*hidden/);
    // Quem sabe o que o fundo cobre é mapa-fundo.js; a página só mostra.
    assert.match(APP, /avisoSemMapa\.hidden = s\.tipo === 'nenhum' \|\| s\.cobreCentro/);
    assert.match(APP, /manifesto\.limites/);
    assert.doesNotMatch(APP, /tile\(s\) do mapa|local carregado \(versão/);
});

test('fora da rota: o recálculo aparece no painel de instruções, sempre visível', () => {
    const instrucoes = HTML.slice(HTML.indexOf('id="painel-instrucoes"'), HTML.indexOf('id="mapa"'));
    assert.match(instrucoes, /id="instr-recalculo"[^>]*hidden/);
    assert.match(instrucoes, /id="instr-recalcular"/);
    assert.match(APP, /mostrarRecalculo\(Boolean\(r\) && r\.estado === 'fora-da-rota'\)/);
    // Só recalcula quando a pessoa pede: nada automático dirigindo.
    assert.equal((APP.match(/rotaDestino\.calcular\(\)/g) || []).length, 2);
    assert.doesNotMatch(ler(path.join('js', 'instrucoes.js')), /não é recalculada/);
});

test('ícones: PNG com o tamanho declarado e disponíveis offline', () => {
    const sw = ler('sw.js');
    for (const [rel, lado] of [['icon', 32], ['apple-touch-icon', 180]]) {
        const caminho = new RegExp('rel="' + rel + '"[^>]*href="\\./([^"]+)"').exec(HTML)[1];
        const png = fs.readFileSync(path.join(STATIC, caminho));
        assert.equal(png.toString('latin1', 1, 4), 'PNG');
        assert.equal(png.readUInt32BE(16), lado);
        assert.equal(png.readUInt32BE(20), lado);
        assert.ok(sw.includes("'./" + caminho + "'"), caminho);
    }
});

test('index.html: IDs únicos', () => {
    const ids = [...HTML.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    const repetidos = ids.filter((id, i) => ids.indexOf(id) !== i);
    assert.deepEqual(repetidos, []);
});

test('novo-app.js: textos vindos de dados entram como texto, não como HTML', () => {
    // O único innerHTML monta o indicador de conexão com textos fixos.
    const usos = [...APP.matchAll(/innerHTML\s*=/g)];
    assert.equal(usos.length, 1);
    assert.match(APP, /App\.dom\.conexao\.innerHTML =/);
});
