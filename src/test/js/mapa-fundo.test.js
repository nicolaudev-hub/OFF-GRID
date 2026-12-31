// Testes do mapa de fundo (js/mapa-fundo.js, js/estilo-mapa.js e ServidorMapas.java).
// Executar na raiz do projeto: node --test src/test/js/*.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn, spawnSync } = require('node:child_process');

const RAIZ = path.join(__dirname, '..', '..', '..');
const STATIC = path.join(RAIZ, 'src', 'main', 'resources', 'static');
const ler = arquivo => fs.readFileSync(path.join(STATIC, arquivo), 'utf8');

// ---- Ambiente simulado: Leaflet, MapLibre e pmtiles mínimos ----

const JF = [-21.76, -43.35];
const OURO_PRETO = [-20.38, -43.5];

function caixa([sul, oeste], [norte, leste]) {
    return { contains: ([lat, lon]) => lat >= sul && lat <= norte && lon >= oeste && lon <= leste };
}

function criarAmbiente(opcoes) {
    opcoes = Object.assign({ online: true, suportado: true, arquivoExiste: true }, opcoes);
    const ouvintes = {};
    const doMapa = {};
    const estado = {
        online: opcoes.online, centro: JF, camadas: new Set(), zoomMaximo: null,
        cargas: 0, recargas: [], estilos: [], tile: async () => ({ data: new Uint8Array(5) })
    };
    const mapa = {
        on: (evento, fn) => { doMapa[evento] = fn; },
        getCenter: () => estado.centro,
        hasLayer: c => estado.camadas.has(c),
        removeLayer: c => estado.camadas.delete(c),
        setMaxZoom: z => { estado.zoomMaximo = z; }
    };
    const elemento = { style: {} };
    const gl = {
        on: () => {},
        once: (evento, fn) => fn(),
        refreshTiles: fonte => estado.recargas.push(fonte),
        setStyle: e => estado.estilos.push(e)
    };
    const contexto = {
        console: { warn: () => {}, error: () => {} }, URL, setTimeout: () => 0, Uint8Array,
        navigator: {}, location: { href: 'https://offgrid.test/' },
        addEventListener: (evento, fn) => { ouvintes[evento] = fn; },
        L: {
            latLngBounds: caixa,
            maplibreGL: o => {
                estado.opcoesVetorial = o;
                const camada = { addTo: () => estado.camadas.add(camada), getContainer: () => elemento, getMaplibreMap: () => gl };
                estado.vetorial = camada;
                return camada;
            }
        },
        maplibregl: { addProtocol: (nome, fn) => { estado.protocolo = fn; } },
        pmtiles: {
            PMTiles: class {
                getHeader() {
                    return opcoes.arquivoExiste
                        ? Promise.resolve({ minLat: -25.32, minLon: -53.11, maxLat: -14.23, maxLon: -39.67 })
                        : Promise.reject(new Error('404'));
                }
            },
            Protocol: class { add() {} tile(p, c) { return estado.tile(p, c); } }
        }
    };
    contexto.window = contexto;
    vm.createContext(contexto);
    vm.runInContext(ler('js/estilo-mapa.js'), contexto);
    vm.runInContext(ler('js/mapa-fundo.js'), contexto);
    const mudancas = [];
    const fundo = contexto.MapaFundo.criar({
        mapa: mapa,
        carregarBibliotecas: () => { estado.cargas++; return Promise.resolve(); },
        suportado: () => opcoes.suportado,
        estaOnline: () => estado.online,
        obterTema: () => 'claro',
        aoMudar: s => mudancas.push(s)
    });
    const png = { addTo: () => estado.camadas.add(png) };
    fundo.definirPng(png, caixa([-21.95, -44.05], [-21.45, -43.18]));
    return {
        contexto, fundo, estado, png, elemento, mudancas,
        mover: centro => { estado.centro = centro; doMapa.moveend(); },
        rede: ligada => { estado.online = ligada; ouvintes[ligada ? 'online' : 'offline'](); }
    };
}

test('fundo: começa no PNG e passa para o vetorial quando ele fica pronto', async () => {
    const a = criarAmbiente();
    assert.equal(a.fundo.situacao().tipo, 'png');
    assert.ok(a.estado.camadas.has(a.png));
    assert.equal(a.estado.zoomMaximo, 15);
    assert.equal(await a.fundo.iniciar(), true);
    assert.equal(a.fundo.situacao().tipo, 'vetorial');
    assert.ok(!a.estado.camadas.has(a.png), 'o PNG sai para não ficar por cima');
    assert.equal(a.estado.zoomMaximo, 18);
    a.mover(OURO_PRETO);
    assert.equal(a.fundo.situacao().cobreCentro, true);
});

for (const [nome, opcoes] of [
    ['sem WebGL2', { suportado: false }],
    ['sem internet', { online: false }],
    ['arquivo do mapa ausente', { arquivoExiste: false }]
]) {
    test('fundo: ' + nome + ' fica no PNG', async () => {
        const a = criarAmbiente(opcoes);
        assert.equal(await a.fundo.iniciar(), false);
        assert.equal(a.fundo.situacao().tipo, 'png');
        assert.ok(a.estado.camadas.has(a.png));
        // Não baixa 1 MB de biblioteca sem poder usar.
        if (nome !== 'arquivo do mapa ausente') assert.equal(a.estado.cargas, 0);
    });
}

test('fundo: sem internet, volta ao PNG só dentro da área dele', async () => {
    const a = criarAmbiente();
    await a.fundo.iniciar();
    a.rede(false);
    assert.equal(a.fundo.situacao().tipo, 'png');
    assert.equal(a.elemento.style.visibility, 'hidden');
    assert.equal(a.estado.zoomMaximo, 15);
    a.mover(OURO_PRETO);
    const fora = a.fundo.situacao();
    assert.equal(fora.tipo, 'vetorial', 'o que já foi desenhado ainda ajuda');
    assert.equal(fora.cobreCentro, false, 'mas a tela avisa que falta mapa');
    a.rede(true);
    assert.equal(a.fundo.situacao().cobreCentro, true);
    assert.deepEqual(a.estado.recargas, ['mapa'], 'pede de novo os tiles que falharam');
});

test('fundo: aberto sem internet, tenta o vetorial quando a rede volta', async () => {
    const a = criarAmbiente({ online: false });
    await a.fundo.iniciar();
    a.rede(true);
    await a.fundo.iniciar();
    assert.equal(a.fundo.situacao().tipo, 'vetorial');
});

test('fundo: falha de rede é percebida pelos tiles; pedido cancelado e tile vazio não contam', async () => {
    const a = criarAmbiente();
    await a.fundo.iniciar();
    const pedir = cancelado => a.estado.protocolo({}, { signal: { aborted: cancelado } }).catch(() => {});

    a.estado.tile = async () => { throw new Error('abortado'); };
    await pedir(true);
    assert.equal(a.fundo.situacao().semRede, false);
    await pedir(false);
    assert.equal(a.fundo.situacao().semRede, true);
    assert.equal(a.fundo.situacao().tipo, 'png');

    a.estado.tile = async () => ({ data: new Uint8Array(0) });
    await pedir(false);
    assert.equal(a.fundo.situacao().semRede, true);
    a.estado.tile = async () => ({ data: new Uint8Array(9) });
    await pedir(false);
    assert.equal(a.fundo.situacao().tipo, 'vetorial');
});

// ---- Estilo e arquivos ----

test('estilo: dados e fontes do próprio app, com crédito visível', async () => {
    const a = criarAmbiente();
    await a.fundo.iniciar();
    const estilo = a.estado.opcoesVetorial.style;
    assert.equal(estilo.sources.mapa.url, 'pmtiles://https://offgrid.test/mapas/sudeste.pmtiles');
    assert.match(estilo.glyphs, /^https:\/\/offgrid\.test\/mapa\/fontes\//);
    const ids = estilo.layers.map(c => c.id);
    assert.equal(new Set(ids).size, ids.length, 'IDs de camada repetidos');
    const credito = a.estado.opcoesVetorial.attributionControl.customAttribution;
    assert.match(credito, /OpenMapTiles/);
    assert.match(credito, /OpenStreetMap contributors/);
    a.fundo.aplicarTema();
    assert.equal(a.estado.estilos.length, 1);
});

test('fontes: todo intervalo pedido existe; os não usados recebem a fonte vazia', () => {
    const { contexto } = criarAmbiente();
    const base = 'https://offgrid.test/mapa/fontes/noto-regular/';
    assert.equal(contexto.MapaFundo.urlFonte(base + '0-255.pbf'), base + '0-255.pbf');
    assert.equal(contexto.MapaFundo.urlFonte(base + '19968-20223.pbf'),
        'https://offgrid.test/mapa/fontes/vazio.pbf');
    for (const fonte of ['noto-regular', 'noto-medium']) {
        for (const intervalo of ['0-255', '256-511', '8192-8447']) {
            assert.ok(fs.existsSync(path.join(STATIC, 'mapa', 'fontes', fonte, intervalo + '.pbf')));
        }
    }
    assert.ok(fs.statSync(path.join(STATIC, 'mapa', 'fontes', 'vazio.pbf')).size > 0);
});

test('bibliotecas: nada vem de CDN e as licenças acompanham os arquivos', () => {
    const modulo = ler('js/mapa-fundo.js') + ler('js/estilo-mapa.js');
    const externos = [...modulo.matchAll(/https?:\/\/[^\s'"<]+/g)].map(m => m[0])
        .filter(u => !/^https:\/\/www\.(openmaptiles|openstreetmap)\.org\//.test(u));
    assert.deepEqual(externos, []);
    for (const arquivo of ['maplibre-gl.js', 'maplibre-gl.css', 'pmtiles.js', 'leaflet-maplibre-gl.js',
        'LICENSE-maplibre-gl.txt', 'LICENSE-maplibre-gl-leaflet.txt']) {
        assert.ok(fs.existsSync(path.join(STATIC, 'maplibre', arquivo)), arquivo);
    }
});

test('Git: o arquivo do mapa, de centenas de MB, fica de fora', () => {
    assert.match(fs.readFileSync(path.join(RAIZ, '.gitignore'), 'utf8'), /^\*\.pmtiles\r?$/m);
});

// ---- Servidor Java ----

const CLASSES = path.join(RAIZ, 'target', 'classes');
const compilado = fs.existsSync(path.join(CLASSES, 'ServidorMapas.class'));

// Mesmo critério de tiles.test.js: o executável real da JVM.
function localizarJava() {
    const candidatos = process.env.JAVA_HOME ? [path.join(process.env.JAVA_HOME, 'bin', 'java')] : [];
    for (const candidato of candidatos.concat('java')) {
        const r = spawnSync(candidato, ['-XshowSettings:properties', '-version'], { encoding: 'utf8' });
        const home = /java\.home = (.+)/.exec(r.stderr || '');
        if (home) return path.join(home[1].trim(), 'bin', 'java');
    }
    throw new Error('Java não encontrado');
}

test('servidor Java: /mapas entrega só o trecho pedido e só arquivos da pasta',
    { skip: !compilado && 'rode mvn verify antes', timeout: 30000 }, async () => {
        const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'mapas-'));
        const conteudo = Buffer.from(Array.from({ length: 200000 }, (_, i) => i % 251));
        fs.writeFileSync(path.join(pasta, 'teste.pmtiles'), conteudo);
        fs.writeFileSync(path.join(pasta, 'segredo.txt'), 'não');
        const porta = 20000 + Math.floor(Math.random() * 20000);
        const servidor = spawn(localizarJava(), ['-cp', CLASSES, 'ServidorWeb'], {
            env: { ...process.env, PORT: String(porta), MAPAS_DIR: pasta },
            stdio: ['ignore', 'pipe', 'inherit']
        });
        try {
            await new Promise((ok, falha) => {
                servidor.on('error', falha);
                servidor.on('exit', codigo => falha(new Error('encerrou antes de iniciar: ' + codigo)));
                servidor.stdout.on('data', d => { if (String(d).includes('Servidor iniciado')) ok(); });
            });
            const pedir = (caminho, range) => fetch(`http://localhost:${porta}/mapas/${caminho}`,
                range ? { headers: { Range: range } } : {});

            const inteiro = await pedir('teste.pmtiles');
            assert.equal(inteiro.status, 200);
            assert.ok(Buffer.from(await inteiro.arrayBuffer()).equals(conteudo));

            // O trecho do meio passa do tamanho do buffer do servidor (64 KB).
            for (const [range, de, ate] of [['bytes=0-6', 0, 6], ['bytes=1000-150999', 1000, 150999],
                ['bytes=199990-', 199990, 199999], ['bytes=199990-999999', 199990, 199999]]) {
                const r = await pedir('teste.pmtiles', range);
                assert.equal(r.status, 206, range);
                assert.equal(r.headers.get('content-range'), `bytes ${de}-${ate}/200000`);
                assert.equal(r.headers.get('etag'), inteiro.headers.get('etag'));
                assert.ok(Buffer.from(await r.arrayBuffer()).equals(conteudo.subarray(de, ate + 1)), range);
            }

            const alem = await pedir('teste.pmtiles', 'bytes=200000-200010');
            assert.equal(alem.status, 416);
            assert.equal(alem.headers.get('content-range'), 'bytes */200000');

            for (const caminho of ['segredo.txt', 'ausente.pmtiles', '..%2Fteste.pmtiles',
                'sub%2Fteste.pmtiles', '']) {
                assert.equal((await pedir(caminho)).status, 404, caminho);
            }
        } finally {
            servidor.kill();
            fs.rmSync(pasta, { recursive: true, force: true });
        }
    });
