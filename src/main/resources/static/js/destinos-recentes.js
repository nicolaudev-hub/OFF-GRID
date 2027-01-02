/**
 * OffGrid — últimos destinos escolhidos
 *
 * Lista curta, só neste aparelho: nada é enviado ao servidor. Serve para
 * repetir um destino sem buscar de novo, inclusive sem internet.
 *
 * const recentes = DestinosRecentes.criar();
 * recentes.adicionar({ nome, descricao, latitude, longitude });
 * recentes.listar(); recentes.limpar();
 */
(function (global) {
    'use strict';

    const CHAVE = 'offgrid-destinos-recentes-v1';
    const QUANTIDADE = 5;
    // Diferença em graus tratada como o mesmo lugar (cerca de 30 m).
    const MESMO_LUGAR = 0.0003;

    function valido(d) {
        return Boolean(d) && typeof d.nome === 'string' && d.nome !== '' &&
            Number.isFinite(d.latitude) && Number.isFinite(d.longitude);
    }

    function mesmoLugar(a, b) {
        return Math.abs(a.latitude - b.latitude) < MESMO_LUGAR &&
            Math.abs(a.longitude - b.longitude) < MESMO_LUGAR;
    }

    function criar(opcoes) {
        const config = Object.assign({
            armazenamento: (function () {
                try { return global.localStorage; } catch (erro) { return null; }
            })()
        }, opcoes);

        function listar() {
            try {
                const lista = JSON.parse(config.armazenamento.getItem(CHAVE));
                return Array.isArray(lista) ? lista.filter(valido).slice(0, QUANTIDADE) : [];
            } catch (erro) {
                return [];
            }
        }

        // O mais recente primeiro; repetir um lugar só o traz para cima.
        function adicionar(destino) {
            if (!valido(destino)) return;
            const novo = {
                nome: destino.nome,
                descricao: destino.descricao || '',
                latitude: destino.latitude,
                longitude: destino.longitude
            };
            const lista = [novo].concat(listar().filter(d => !mesmoLugar(d, novo)));
            try {
                config.armazenamento.setItem(CHAVE, JSON.stringify(lista.slice(0, QUANTIDADE)));
            } catch (erro) {
                console.warn('Destino recente não guardado:', erro);
            }
        }

        function limpar() {
            try {
                config.armazenamento.removeItem(CHAVE);
            } catch (erro) {
                console.warn('Destinos recentes não apagados:', erro);
            }
        }

        return { listar, adicionar, limpar };
    }

    global.DestinosRecentes = Object.freeze({ criar: criar, QUANTIDADE: QUANTIDADE });
})(window);
