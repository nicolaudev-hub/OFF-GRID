// Testes dos trajetos salvos (js/trajetos-salvos.js).
// Executar na raiz do projeto: node --test src/test/js/
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const STATIC = path.join(__dirname, '..', '..', 'main', 'resources', 'static');
const contexto = { console: console, Response: Response };
contexto.window = contexto;
vm.createContext(contexto);
vm.runInContext(fs.readFileSync(path.join(STATIC, 'js', 'trajetos-salvos.js'), 'utf8'), contexto);
const { TrajetosSalvos } = contexto;

// Cache API em memória, com o que o módulo usa.
function criarCaches() {
    const dados = new Map();
    const url = pedido => new URL(pedido.url || pedido, 'https://offgrid.test/').href;
    const cache = {
        falhar: null,
        async put(chave, resposta) {
            if (cache.falhar && cache.falhar(url(chave))) throw new Error('QuotaExceededError');
            dados.set(url(chave), await resposta.text());
        },
        async match(chave) {
            return dados.has(url(chave)) ? new Response(dados.get(url(chave))) : undefined;
        },
        async keys() { return [...dados.keys()].map(u => ({ url: u })); },
        async delete(chave) { return dados.delete(url(chave)); }
    };
    return { dados, cache, open: async () => cache };
}

const rota = (criadaEm, nome) => ({
    formato: 1, criadaEm, distancia: 89600, duracao: 6360,
    destino: { latitude: -21.8, longitude: -43.8, nome },
    origem: { latitude: -21.7, longitude: -43.3 },
    coordenadas: [[-43.3, -21.7], [-43.8, -21.8]], etapas: []
});

test('salvar, listar e abrir: a rota volta igual, a mais recente primeiro', async () => {
    let agora = 100;
    const t = TrajetosSalvos.criar({ caches: criarCaches(), agora: () => agora++ });
    await t.salvar(rota(1, 'Lima Duarte'), '  Casa   até o chalé ');
    await t.salvar(rota(2, 'Ouro Preto'), '');
    const lista = await t.listar();
    assert.deepEqual(Array.from(lista, r => r.nome), ['Ouro Preto', 'Casa até o chalé']);
    assert.equal(lista[1].distancia, 89600);
    assert.deepEqual(JSON.parse(JSON.stringify(await t.abrir('1'))), rota(1, 'Lima Duarte'));
    assert.equal(await t.abrir('999'), null);
});

test('salvar a mesma rota de novo não duplica; renomear mantém a rota', async () => {
    const t = TrajetosSalvos.criar({ caches: criarCaches() });
    await t.salvar(rota(1, 'Lima Duarte'), 'A');
    await t.salvar(rota(1, 'Lima Duarte'), 'B');
    assert.equal((await t.listar()).length, 1);
    await t.atualizar('1', { nome: 'C' });
    await t.atualizar('1', { comMapa: true });
    const [resumo] = await t.listar();
    assert.equal(resumo.nome, 'C');
    assert.equal(resumo.comMapa, true);
    assert.equal((await t.abrir('1')).criadaEm, 1);
    await assert.rejects(t.atualizar('7', { nome: 'X' }), /não encontrado/);
});

test('apagar remove só o trajeto pedido, sem deixar sobras', async () => {
    const caches = criarCaches();
    const t = TrajetosSalvos.criar({ caches });
    await t.salvar(rota(1, 'A'));
    await t.salvar(rota(2, 'B'));
    await t.apagar('1');
    assert.deepEqual(Array.from(await t.listar(), r => r.id), ['2']);
    assert.ok([...caches.dados.keys()].every(u => !u.includes('/1/')));
});

test('falta de espaço ao gravar a rota: o trajeto não entra na lista', async () => {
    const caches = criarCaches();
    caches.cache.falhar = u => u.endsWith('/rota');
    const t = TrajetosSalvos.criar({ caches });
    await assert.rejects(t.salvar(rota(1, 'A')));
    assert.equal((await t.listar()).length, 0);
});

test('resumo ilegível não derruba a lista; sem Cache API o recurso some', async () => {
    const caches = criarCaches();
    const t = TrajetosSalvos.criar({ caches });
    await t.salvar(rota(1, 'A'));
    caches.dados.set('https://offgrid.test/trajetos-salvos/9/resumo', '{quebrado');
    assert.equal((await t.listar()).length, 1);
    assert.equal(TrajetosSalvos.criar({ caches: undefined }), null);
});

test('atualizar o app não apaga os trajetos', () => {
    // O Service Worker só limpa caches com o próprio prefixo.
    const sw = fs.readFileSync(path.join(STATIC, 'sw.js'), 'utf8');
    const prefixo = /PREFIXO_CACHE = '([^']+)'/.exec(sw)[1];
    assert.ok(!TrajetosSalvos.NOME_CACHE.startsWith(prefixo));
});
