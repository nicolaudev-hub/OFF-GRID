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
    for (const s of scripts.filter(s => s.startsWith('js/'))) {
        assert.doesNotMatch(ler(s), /localhost:8081/, s);
    }
    assert.doesNotMatch(HTML, /localhost:8081/);
    assert.doesNotMatch(HTML, /(?:src|href)="https?:/);
    assert.match(APP, /'\.\/tiles\/manifesto\.json'/);
    assert.match(APP, /'\.\/tiles\/\{z\}\/\{x\}\/\{y\}\.png'/);
});

test('novo-app.js: um único mapa e nenhum watchPosition próprio', () => {
    assert.equal((APP.match(/L\.map\(/g) || []).length, 1);
    assert.doesNotMatch(APP, /\.(watchPosition|getCurrentPosition)\(/);
    assert.match(APP, /NavegacaoGPS\.iniciar\(/);
    // Nenhum outro módulo carregado abre um segundo GPS ou mapa.
    for (const s of scripts.filter(s => s.startsWith('js/') && s !== 'js/novo-app.js')) {
        assert.doesNotMatch(ler(s), /L\.map\(/, s);
        if (s !== 'js/navegacao.js') assert.doesNotMatch(ler(s), /\.watchPosition\(/, s);
    }
});

test('estilos: toda cor ou medida usada existe, e nenhuma sobra', () => {
    const css = [...HTML.matchAll(/href="\.\/(css\/[^"]+)"/g)].map(m => ler(m[1])).join('\n');
    const js = scripts.filter(s => s.startsWith('js/')).map(ler).join('\n');
    const definidas = new Set([...css.matchAll(/^\s+(--[\w-]+):/gm)].map(m => m[1]));
    const usadas = new Set([...css.matchAll(/var\((--[\w-]+)/g), ...js.matchAll(/["'](--[\w-]+)["']/g)]
        .map(m => m[1]));
    assert.deepEqual([...usadas].filter(v => !definidas.has(v)), [], 'usadas sem definição');
    assert.deepEqual([...definidas].filter(v => !usadas.has(v)), [], 'definidas sem uso');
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
        'painel-instrucoes', 'aviso-gps', 'aviso-rede', 'rota-iniciar']) {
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

test('tela inicial: só a busca sobre o mapa; o resto espera a hora certa', () => {
    assert.match(HTML, /<div class="app" id="app" data-tela="inicio">/);
    for (const id of ['sugestoes', 'dica-mapa', 'cartao-rota', 'aviso-gps', 'aviso-rede', 'aviso-sem-mapa']) {
        assert.match(HTML, new RegExp('id="' + id + '"[^>]*hidden'), id);
    }
    // Mapa offline, tema e situação do GPS ficam no menu, que começa fechado.
    const menu = /<dialog class="menu"[\s\S]*?<\/dialog>/.exec(HTML)[0];
    assert.doesNotMatch(menu, /^<dialog[^>]*\bopen\b/);
    for (const id of ['offline-baixar', 'conexao', 'gps', 'status']) {
        assert.match(menu, new RegExp('id="' + id + '"'), id);
    }
    // A instrução só aparece navegando.
    assert.match(ler(path.join('css', 'tela.css')),
        /\.app:not\(\[data-tela="navegando"\]\) \.painel-instrucoes,/);
});

test('marca: OffGrid na página, sem perder o mapa já baixado nos aparelhos', () => {
    assert.match(HTML, /<title>OffGrid · /);
    assert.match(HTML, /class="brand__title"[^>]*>OffGrid</);
    assert.doesNotMatch(HTML.replace(/<!--[\s\S]*?-->/g, ''), /Ibitipoca/i);
    // Outro prefixo criaria caches novos e deixaria os tiles baixados para trás.
    assert.match(ler('sw.js'), /PREFIXO_CACHE = 'ibitipoca-'/);
    assert.match(ler(path.join('js', 'download-mapa.js')), /'ibitipoca-tiles-'/);
});

// DOM mínimo: só o que App.tela usa.
function criarTela(estreita) {
    const contexto = {
        App: {
            dom: {
                app: { dataset: {}, style: { setProperty(n, v) { this[n] = v; } } },
                topo: { offsetHeight: 56, getBoundingClientRect: () => ({ right: 416 }) },
                cartao: { hidden: true, get offsetHeight() { return this.hidden ? 0 : 180; } },
                sugestoes: { hidden: true }
            }
        }
    };
    contexto.window = { matchMedia: () => ({ matches: estreita }) };
    vm.runInNewContext(ler(path.join('js', 'tela.js')), contexto);
    return contexto.App;
}

test('tela: o cartão só existe com destino, e o mapa sabe o quanto ele cobre', () => {
    const App = criarTela(true);
    App.tela.definir('rota');
    assert.equal(App.dom.app.dataset.tela, 'rota');
    assert.equal(App.dom.cartao.hidden, false);
    assert.equal(App.dom.app.style['--baixo'], '180px');
    const m = App.tela.margens();
    assert.ok(m.paddingTopLeft[1] > 56 && m.paddingBottomRight[1] > 180);
    App.tela.definir('inicio');
    assert.equal(App.dom.cartao.hidden, true);
    assert.equal(App.dom.app.style['--baixo'], '0px');
});

test('tela larga: os cartões ficam à esquerda e não cobrem a base do mapa', () => {
    const App = criarTela(false);
    App.tela.definir('rota');
    assert.equal(App.dom.app.style['--baixo'], '0px');
    assert.ok(App.tela.margens().paddingTopLeft[0] > 416);
    // O mesmo limite de largura no CSS e no JavaScript.
    assert.match(ler(path.join('js', 'tela.js')), /\(max-width: 760px\)/);
    assert.match(ler(path.join('css', 'tela.css')), /@media \(min-width: 761px\)/);
});

test('rota calculada: um só enquadramento, com a margem dos cartões', () => {
    // Dois pedidos seguidos competem: o Leaflet ignora o segundo.
    assert.doesNotMatch(ler(path.join('js', 'rota-destino.js')), /fitBounds\(/);
    assert.match(APP, /animate: false \}, App\.tela\.margens\(\)/);
});

test('segurar o dedo no mapa marca o destino, menos durante a navegação', () => {
    assert.match(APP, /mapa\.on\('contextmenu', evento => \{\s*if \(App\.tela\.atual !== 'navegando'\) marcarNoMapa/);
});

// theme.js com navegador mínimo: aparelho claro ou escuro e escolha salva.
function criarTema(aparelhoClaro, salvo) {
    const guardado = new Map(salvo ? [['tema', salvo]] : []);
    const classes = new Set();
    const aparelho = { matches: aparelhoClaro, addEventListener(_, f) { this.avisar = f; } };
    const opcoes = ['auto', 'light', 'dark'].map(value => ({
        value, checked: false, addEventListener(_, f) { this.mudar = f; }
    }));
    const contexto = {
        App: { dom: { temas: opcoes } },
        localStorage: {
            getItem: c => guardado.has(c) ? guardado.get(c) : null,
            setItem: (c, v) => guardado.set(c, v),
            removeItem: c => guardado.delete(c)
        },
        document: {
            body: { classList: { toggle: (c, l) => l ? classes.add(c) : classes.delete(c) } },
            querySelector: () => null
        },
        getComputedStyle: () => ({ getPropertyValue: () => '' }),
        window: { matchMedia: () => aparelho }
    };
    vm.runInNewContext(ler(path.join('js', 'theme.js')), contexto);
    contexto.App.tema.init();
    return { guardado, aparelho, opcoes, claro: () => classes.has('light'),
        marcada: () => opcoes.find(o => o.checked).value };
}

test('tema: sem escolha segue o aparelho, inclusive quando ele muda', () => {
    const t = criarTema(true);
    assert.equal(t.marcada(), 'auto');
    assert.equal(t.claro(), true);
    t.aparelho.matches = false;
    t.aparelho.avisar();
    assert.equal(t.claro(), false);
});

test('tema: a escolha da pessoa vale mais que o aparelho e fica salva', () => {
    const t = criarTema(true, 'dark');
    assert.equal(t.marcada(), 'dark');
    assert.equal(t.claro(), false);
    t.aparelho.avisar();
    assert.equal(t.claro(), false, 'o aparelho não desfaz a escolha');
    t.opcoes[1].mudar();
    assert.equal(t.claro(), true);
    assert.equal(t.guardado.get('tema'), 'light');
    t.opcoes[0].mudar();
    assert.equal(t.guardado.has('tema'), false, 'automático não guarda nada');
});

test('tema: aplicado antes de desenhar, sem clarão ao abrir', () => {
    const inicio = HTML.slice(HTML.indexOf('<body>'), HTML.indexOf('id="app"'));
    assert.match(inicio, /localStorage\.getItem\('tema'\)/);
    assert.match(inicio, /prefers-color-scheme: light/);
});

test('navegação: começa no toque em "Iniciar" e volta sozinha só para a mesma rota', () => {
    assert.match(APP, /marca\.rota === rota\.criadaEm/);
    assert.match(APP, /if \(estavaNavegando\(salva\)\) iniciarNavegacao\(\)/);
    assert.equal((APP.match(/iniciarNavegacao\(\)/g) || []).length, 3, 'definição, botão e retomada');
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
