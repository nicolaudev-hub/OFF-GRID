/**
 * OffGrid — trajetos salvos (favoritos)
 *
 * Guarda no aparelho quantas rotas a pessoa quiser, com nome, para abrir sem
 * internet. Cada trajeto é a rota inteira (linha, etapas e destino), no mesmo
 * formato da última rota de rota-destino.js.
 *
 * Fica no Cache API, e não no localStorage: uma rota longa passa de 500 KB e
 * o localStorage inteiro costuma ter 5 MB. O nome do cache não usa o prefixo
 * que o Service Worker limpa ao atualizar o app, então os trajetos continuam.
 *
 * Cada trajeto tem duas entradas: o resumo, lido para montar a lista, e a
 * rota, lida só ao abrir.
 *
 * const trajetos = TrajetosSalvos.criar();      // null se não houver suporte
 * trajetos.listar().then(resumos => ...);
 * trajetos.salvar(rota, 'Casa até o chalé');
 * trajetos.abrir(id).then(rota => rotaDestino.abrir(rota));
 */
(function (global) {
    'use strict';

    const NOME_CACHE = 'offgrid-trajetos-v1';
    const BASE = './trajetos-salvos/';
    const TAMANHO_MAXIMO_NOME = 60;

    // A mesma rota calculada uma vez é o mesmo trajeto.
    function idDaRota(rota) {
        return String(rota.criadaEm);
    }

    function normalizarNome(nome, reserva) {
        const limpo = String(nome || '').trim().replace(/\s+/g, ' ');
        return (limpo || reserva).slice(0, TAMANHO_MAXIMO_NOME);
    }

    function criar(opcoes) {
        const config = Object.assign({
            // Só existe em HTTPS ou localhost.
            caches: global.caches,
            agora: () => Date.now()
        }, opcoes);
        if (!config.caches) return null;

        const abrirCache = () => config.caches.open(NOME_CACHE);
        const urlResumo = id => BASE + id + '/resumo';
        const urlRota = id => BASE + id + '/rota';

        function gravar(cache, url, dados) {
            return cache.put(url, new global.Response(JSON.stringify(dados), {
                headers: { 'Content-Type': 'application/json' }
            }));
        }

        function ler(cache, url) {
            return cache.match(url).then(resposta => resposta ? resposta.json() : null);
        }

        // Mais recentes primeiro. Um resumo ilegível não derruba a lista.
        async function listar() {
            const cache = await abrirCache();
            const chaves = (await cache.keys()).filter(r => r.url.endsWith('/resumo'));
            const resumos = await Promise.all(chaves.map(chave =>
                ler(cache, chave).catch(() => null)));
            return resumos.filter(r => r && r.id && r.nome)
                .sort((a, b) => b.salvoEm - a.salvoEm);
        }

        async function salvar(rota, nome) {
            const id = idDaRota(rota);
            const resumo = {
                id: id,
                nome: normalizarNome(nome, rota.destino.nome),
                distancia: rota.distancia,
                duracao: rota.duracao,
                salvoEm: config.agora()
            };
            const cache = await abrirCache();
            // A rota antes do resumo: a lista nunca mostra um trajeto sem rota.
            await gravar(cache, urlRota(id), rota);
            await gravar(cache, urlResumo(id), resumo);
            return resumo;
        }

        // mudancas: { nome, comMapa } — só o que mudou.
        async function atualizar(id, mudancas) {
            const cache = await abrirCache();
            const resumo = await ler(cache, urlResumo(id));
            if (!resumo) throw new Error('Trajeto não encontrado neste aparelho.');
            if ('nome' in mudancas) resumo.nome = normalizarNome(mudancas.nome, resumo.nome);
            if ('comMapa' in mudancas) resumo.comMapa = Boolean(mudancas.comMapa);
            await gravar(cache, urlResumo(id), resumo);
            return resumo;
        }

        async function abrir(id) {
            return ler(await abrirCache(), urlRota(id));
        }

        async function apagar(id) {
            const cache = await abrirCache();
            await cache.delete(urlResumo(id));
            await cache.delete(urlRota(id));
        }

        return { listar, salvar, atualizar, abrir, apagar };
    }

    global.TrajetosSalvos = Object.freeze({
        criar: criar,
        idDaRota: idDaRota,
        NOME_CACHE: NOME_CACHE
    });
})(window);
