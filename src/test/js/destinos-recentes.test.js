// Testes dos destinos recentes (js/destinos-recentes.js).
// Executar na raiz do projeto: node --test src/test/js/
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ARQUIVO = path.join(__dirname, '..', '..', 'main', 'resources', 'static', 'js', 'destinos-recentes.js');
const contexto = { console: { warn() {} } };
contexto.window = contexto;
vm.createContext(contexto);
vm.runInContext(fs.readFileSync(ARQUIVO, 'utf8'), contexto);
const { DestinosRecentes } = contexto;

function criarArmazenamento(inicial) {
    const itens = new Map(inicial ? [['offgrid-destinos-recentes-v1', inicial]] : []);
    return {
        getItem: c => itens.has(c) ? itens.get(c) : null,
        setItem: (c, v) => { itens.set(c, v); },
        removeItem: c => { itens.delete(c); }
    };
}
const lugar = (nome, latitude) => ({ nome, latitude, longitude: -43 });
const nomes = r => Array.from(r.listar(), d => d.nome);

test('guarda os últimos, do mais recente para o mais antigo, entre aberturas', () => {
    const armazenamento = criarArmazenamento();
    const r = DestinosRecentes.criar({ armazenamento });
    for (let i = 1; i <= 7; i++) r.adicionar(lugar('L' + i, -20 - i));
    assert.deepEqual(nomes(r), ['L7', 'L6', 'L5', 'L4', 'L3']);
    assert.deepEqual(nomes(DestinosRecentes.criar({ armazenamento })), nomes(r));
});

test('repetir um lugar o traz para cima, sem duplicar', () => {
    const r = DestinosRecentes.criar({ armazenamento: criarArmazenamento() });
    r.adicionar(lugar('A', -21));
    r.adicionar(lugar('B', -22));
    r.adicionar(lugar('A', -21.0001));
    assert.deepEqual(nomes(r), ['A', 'B']);
});

test('limpar apaga; dado inválido ou sem armazenamento não quebra a tela', () => {
    const r = DestinosRecentes.criar({ armazenamento: criarArmazenamento() });
    r.adicionar(lugar('A', -21));
    r.adicionar({ nome: 'sem ponto' });
    assert.deepEqual(nomes(r), ['A']);
    r.limpar();
    assert.deepEqual(nomes(r), []);
    for (const lixo of ['{quebrado', '{}', '[null,{"nome":"x"}]']) {
        assert.deepEqual(nomes(DestinosRecentes.criar({ armazenamento: criarArmazenamento(lixo) })), []);
    }
    const sem = DestinosRecentes.criar({ armazenamento: null });
    sem.adicionar(lugar('A', -21));
    assert.deepEqual(nomes(sem), []);
});
