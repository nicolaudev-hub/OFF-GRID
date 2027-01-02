// Testes do mapa offline dos trajetos salvos (js/mapa-trajeto.js).
// Executar na raiz do projeto: node --test src/test/js/
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const STATIC = path.join(__dirname, '..', '..', 'main', 'resources', 'static');
const ler = arquivo => fs.readFileSync(path.join(STATIC, arquivo), 'utf8');
const contexto = { console: { warn() {} }, Response, setTimeout };
contexto.window = contexto;
vm.createContext(contexto);
vm.runInContext(ler('js/mapa-trajeto.js'), contexto);
const { MapaTrajeto } = contexto;

const ROTA = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'rota_jf_chale.json'), 'utf8')
    .replace(/^﻿/, '')).routes[0].geometry.coordinates;
const CURTA = [[-43.35, -21.76], [-43.36, -21.77]];

function criarCaches() {
    const dados = new Map();
    const url = pedido => new URL(pedido.url || pedido, 'https://offgrid.test/').href;
    return {
        dados,
        open: async () => ({
            put: async (c, r) => { dados.set(url(c), await r.arrayBuffer()); },
            match: async c => dados.has(url(c)) ? new Response(dados.get(url(c))) : undefined,
            keys: async () => [...dados.keys()].map(u => ({ url: u })),
            delete: async c => dados.delete(url(c))
        })
    };
}

function criarAmbiente(opcoes) {
    const a = Object.assign({
        caches: criarCaches(), pedidos: [],
        tile: async () => ({ data: new ArrayBuffer(100) })
    }, opcoes);
    a.novo = () => MapaTrajeto.criar({
        caches: a.caches,
        abrirArquivo: async () => ({
            getHeader: async () => ({ minLon: -53, minLat: -25, maxLon: -39, maxLat: -14, maxZoom: 14 }),
            getZxy: (z, x, y, sinal) => { a.pedidos.push([z, x, y].join('/')); return a.tile(z, x, y, sinal); }
        }),
        recursos: ['./maplibre/maplibre-gl.js'],
        fetch: async () => new Response('biblioteca'),
        persistir: async () => true,
        esperar: async () => {}
    });
    a.mapas = a.novo();
    return a;
}

test('tiles: cobrem toda a rota até o zoom das ruas, e não a região inteira', () => {
    const tiles = new Set(MapaTrajeto.tilesDaRota(ROTA));
    for (const z of [0, 5, 10, 14]) {
        for (const [lon, lat] of ROTA) {
            const n = 2 ** z;
            const rad = lat * Math.PI / 180;
            const y = Math.floor((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2 * n);
            assert.ok(tiles.has([z, Math.floor((lon + 180) / 360 * n), y].join('/')));
        }
    }
    // 90 km de estrada: centenas de tiles, não milhares.
    assert.ok(tiles.size > 100 && tiles.size < 700, String(tiles.size));
});

test('tiles: reta longa com só dois pontos não deixa buraco', () => {
    const colunas = new Set(MapaTrajeto.tilesDaRota([[-44, -21], [-43, -21]])
        .filter(t => t.startsWith('14/')).map(t => Number(t.split('/')[1])));
    for (let x = Math.min(...colunas); x <= Math.max(...colunas); x++) assert.ok(colunas.has(x));
});

test('baixar: guarda tiles, bibliotecas e cabeçalho, e volta depois de reabrir', async () => {
    const a = criarAmbiente();
    const andamento = [];
    const r = await a.mapas.baixar(CURTA, { aoProgresso: p => andamento.push(p.guardados) });
    assert.equal(r.estado, 'completo');
    assert.equal(r.guardados, r.total);
    assert.equal(andamento.at(-1), r.total);
    assert.ok(a.caches.dados.has('https://offgrid.test/maplibre/maplibre-gl.js'));

    const depois = a.novo();
    assert.equal(depois.cabecalho(), null);
    await depois.carregar();
    assert.equal(depois.cabecalho().zoomMaximo, 14);
    assert.equal(depois.situacao(CURTA).guardados, r.total);
    assert.equal(depois.cobre(-21.76, -43.35, 15), true);
    assert.equal(depois.cobre(-20.38, -43.5, 15), false);
    const [z, x, y] = a.pedidos.at(-1).split('/');
    assert.equal((await depois.ler(z, x, y)).byteLength, 100);
    assert.equal(await depois.ler(14, 1, 1), null);
});

test('baixar: cancelado ou com falhas, continua de onde parou', async () => {
    const a = criarAmbiente();
    const controle = new AbortController();
    const parado = await a.mapas.baixar(CURTA, {
        sinal: controle.signal,
        aoProgresso: p => { if (p.guardados === 10) controle.abort(); }
    });
    assert.equal(parado.estado, 'cancelado');
    assert.ok(parado.guardados >= 10 && parado.guardados < parado.total);

    a.tile = async z => { if (z === 14) throw new Error('sem rede'); return { data: new ArrayBuffer(1) }; };
    const falho = await a.mapas.baixar(CURTA);
    assert.equal(falho.estado, 'parcial');

    a.tile = async () => ({ data: new ArrayBuffer(1) });
    a.pedidos.length = 0;
    assert.equal((await a.mapas.baixar(CURTA)).estado, 'completo');
    assert.equal(a.pedidos.length, falho.total - falho.guardados, 'só o que faltava');
});

test('baixar: tile sem dados conta como guardado; falta de espaço é dita', async () => {
    const vazio = criarAmbiente({ tile: async () => undefined });
    assert.equal((await vazio.mapas.baixar(CURTA)).estado, 'completo');
    const cheio = criarAmbiente({
        tile: async () => { throw Object.assign(new Error('cheio'), { name: 'QuotaExceededError' }); }
    });
    assert.equal((await cheio.mapas.baixar(CURTA)).estado, 'espaco');
});

test('remover: mantém os tiles que outro trajeto usa', async () => {
    const a = criarAmbiente();
    const vizinha = [[-43.35, -21.76], [-43.20, -21.60]];
    await a.mapas.baixar(CURTA);
    await a.mapas.baixar(vizinha);
    await a.mapas.remover(CURTA, [vizinha]);
    const s = a.mapas.situacao(vizinha);
    assert.equal(s.guardados, s.total);
    await a.mapas.remover(vizinha, []);
    assert.equal(a.mapas.situacao(vizinha).guardados, 0);
    assert.equal(a.mapas.cabecalho(), null);
});

test('Service Worker: mesmo cache, e atualizar o app não o apaga', () => {
    const sw = ler('sw.js');
    assert.ok(sw.includes("CACHE_MAPA = '" + MapaTrajeto.NOME_CACHE + "'"));
    assert.ok(!MapaTrajeto.NOME_CACHE.startsWith(/PREFIXO_CACHE = '([^']+)'/.exec(sw)[1]));
});

test('recursos offline: todos existem na aplicação', () => {
    const c = { URL };
    c.window = c;
    vm.createContext(c);
    vm.runInContext(ler('js/mapa-fundo.js'), c);
    const recursos = c.MapaFundo.recursosOffline();
    assert.ok(recursos.length >= 11);
    for (const r of recursos) assert.ok(fs.existsSync(path.join(STATIC, r)), r);
});
