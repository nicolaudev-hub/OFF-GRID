/**
 * OffGrid — mapa de fundo dos trajetos salvos, para uso sem internet
 *
 * Baixa só os pedaços (tiles) do mapa vetorial que ficam ao longo da rota, em
 * vez do Sudeste inteiro (centenas de MB). Longe da rota ficam só os zooms
 * afastados; perto dela, até o nível das ruas.
 *
 * Cada tile vira uma resposta 200 com endereço próprio no Cache API, que não
 * aceita as respostas parciais (206) do arquivo original. O nome do cache não
 * usa o prefixo que o Service Worker limpa ao atualizar o app; sw.js usa o
 * mesmo nome para achar as bibliotecas do mapa sem rede (o teste confere).
 *
 * const mapas = MapaTrajeto.criar({ abrirArquivo });  // null sem suporte
 * mapas.carregar().then(...);          // lê o que já está guardado
 * mapas.baixar(coordenadas, { aoProgresso, sinal });  // retoma de onde parou
 * mapas.ler(z, x, y);                  // bytes do tile, ou null
 */
(function (global) {
    'use strict';

    const NOME_CACHE = 'offgrid-mapa-v1';
    const BASE = './mapa-trajetos/';
    const CHAVE_CABECALHO = BASE + 'cabecalho';
    const ZOOM_MAXIMO = 14;
    // Distância da rota coberta a partir de cada zoom. Nos afastados a tela do
    // celular mostra dezenas de km; no 14, basta a estrada e as vizinhas.
    const FAIXAS = [
        { ate: 8, metros: 30000 },
        { ate: 11, metros: 10000 },
        { ate: 13, metros: 4000 },
        { ate: 14, metros: 2000 }
    ];
    const METROS_POR_GRAU = 111320;
    const SIMULTANEOS = 6;
    const TENTATIVAS = 3;
    const ESPERA_TENTATIVA_MS = 800;

    const limitar = (valor, min, max) => Math.max(min, Math.min(max, valor));

    function colunaDe(lon, z) {
        const n = 2 ** z;
        return limitar(Math.floor((lon + 180) / 360 * n), 0, n - 1);
    }

    function linhaDe(lat, z) {
        const n = 2 ** z;
        const rad = lat * Math.PI / 180;
        return limitar(Math.floor(
            (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n), 0, n - 1);
    }

    // Pontos da rota sem trechos maiores que o passo: uma reta longa de
    // rodovia tem só dois pontos e deixaria um buraco no meio.
    function adensar(coordenadas, passoMetros) {
        const pontos = [coordenadas[0]];
        for (let i = 1; i < coordenadas.length; i++) {
            const [lonA, latA] = coordenadas[i - 1];
            const [lonB, latB] = coordenadas[i];
            const metros = METROS_POR_GRAU * Math.hypot(latB - latA,
                (lonB - lonA) * Math.cos(latA * Math.PI / 180));
            const partes = Math.max(1, Math.ceil(metros / passoMetros));
            for (let p = 1; p <= partes; p++) {
                pontos.push([lonA + (lonB - lonA) * p / partes, latA + (latB - latA) * p / partes]);
            }
        }
        return pontos;
    }

    // coordenadas: [[lon, lat], ...] da rota. Devolve ['z/x/y', ...], dos zooms
    // afastados para os próximos: um download interrompido já serve.
    function tilesDaRota(coordenadas) {
        const pontos = adensar(coordenadas, 1000);
        const chaves = [];
        for (let z = 0; z <= ZOOM_MAXIMO; z++) {
            const margem = FAIXAS.find(f => z <= f.ate).metros / METROS_POR_GRAU;
            const doZoom = new Set();
            for (const [lon, lat] of pontos) {
                const margemLon = margem / Math.cos(lat * Math.PI / 180);
                const x1 = colunaDe(lon + margemLon, z);
                const y1 = linhaDe(lat - margem, z);
                for (let x = colunaDe(lon - margemLon, z); x <= x1; x++) {
                    for (let y = linhaDe(lat + margem, z); y <= y1; y++) {
                        doZoom.add(z + '/' + x + '/' + y);
                    }
                }
            }
            chaves.push(...doZoom);
        }
        return chaves;
    }

    function criar(opcoes) {
        const config = Object.assign({
            caches: global.caches,
            // Devolve (ou promete) o leitor do arquivo pmtiles.
            abrirArquivo: null,
            // Endereços que o mapa precisa além dos tiles: bibliotecas e fontes.
            recursos: [],
            fetch: global.fetch && global.fetch.bind(global),
            persistir: () => global.navigator.storage.persist(),
            esperar: ms => new Promise(ok => setTimeout(ok, ms))
        }, opcoes);
        if (!config.caches) return null;

        let guardados = new Set();
        let cabecalho = null;
        let carregando = null;

        const abrirCache = () => config.caches.open(NOME_CACHE);
        const resposta = (corpo, tipo) =>
            new global.Response(corpo, { headers: { 'Content-Type': tipo } });

        function carregar() {
            carregando = carregando || abrirCache().then(async cache => {
                const salvo = await cache.match(CHAVE_CABECALHO);
                cabecalho = salvo ? await salvo.json() : null;
                for (const { url } of await cache.keys()) {
                    const tile = /\/mapa-trajetos\/(\d+\/\d+\/\d+)$/.exec(url);
                    if (tile) guardados.add(tile[1]);
                }
            }).catch(erro => {
                console.warn('Mapas dos trajetos indisponíveis:', erro);
            });
            return carregando;
        }

        function ler(z, x, y) {
            const chave = z + '/' + x + '/' + y;
            if (!guardados.has(chave)) return Promise.resolve(null);
            return abrirCache()
                .then(cache => cache.match(BASE + chave))
                .then(r => r ? r.arrayBuffer() : null)
                .catch(() => null);
        }

        // Há mapa guardado para este ponto, no zoom que o Leaflet mostra?
        // (um tile de 512 px no zoom z equivale ao zoom z + 1 do Leaflet)
        function cobre(lat, lon, zoomLeaflet) {
            const z = limitar(Math.floor(zoomLeaflet) - 1, 0, ZOOM_MAXIMO);
            return guardados.has(z + '/' + colunaDe(lon, z) + '/' + linhaDe(lat, z));
        }

        function situacao(coordenadas) {
            const tiles = tilesDaRota(coordenadas);
            return {
                total: tiles.length,
                guardados: tiles.filter(t => guardados.has(t)).length
            };
        }

        async function baixarTile(arquivo, cache, chave, sinal) {
            const [z, x, y] = chave.split('/').map(Number);
            for (let tentativa = 1; ; tentativa++) {
                try {
                    const tile = await arquivo.getZxy(z, x, y, sinal);
                    // Sem dados (mar, fora do Sudeste) também é resposta: guarda
                    // vazio para não pedir de novo nem contar como falta.
                    const dados = tile ? tile.data : new ArrayBuffer(0);
                    await cache.put(BASE + chave, resposta(dados, 'application/x-protobuf'));
                    guardados.add(chave);
                    return dados.byteLength;
                } catch (erro) {
                    if (sinal && sinal.aborted) throw erro;
                    if (erro && erro.name === 'QuotaExceededError') throw erro;
                    if (tentativa === TENTATIVAS) throw erro;
                    await config.esperar(ESPERA_TENTATIVA_MS * tentativa);
                }
            }
        }

        /**
         * Baixa o que falta do mapa da rota. Resolve sempre, com
         * { estado: 'completo' | 'parcial' | 'cancelado' | 'espaco', total, guardados, bytes }.
         */
        async function baixar(coordenadas, { aoProgresso = () => {}, sinal } = {}) {
            await carregar();
            const tiles = tilesDaRota(coordenadas);
            const faltam = tiles.filter(t => !guardados.has(t));
            let bytes = 0;
            let falhas = 0;
            let semEspaco = false;
            const resultado = estado => ({
                estado: estado,
                total: tiles.length,
                guardados: tiles.filter(t => guardados.has(t)).length,
                bytes: bytes
            });
            const parar = () => semEspaco || (sinal && sinal.aborted);

            try {
                // Pedido de armazenamento permanente: recusa não impede baixar.
                await Promise.resolve().then(config.persistir).catch(() => null);
                const arquivo = await config.abrirArquivo();
                const cache = await abrirCache();
                const lido = await arquivo.getHeader();
                cabecalho = {
                    limites: [lido.minLon, lido.minLat, lido.maxLon, lido.maxLat],
                    zoomMaximo: lido.maxZoom
                };
                await cache.put(CHAVE_CABECALHO,
                    resposta(JSON.stringify(cabecalho), 'application/json'));
                // Sem bibliotecas e fontes os tiles não viram mapa.
                await Promise.all(config.recursos.map(url => config.fetch(url).then(r => {
                    if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
                    return cache.put(url, r);
                })));

                let proximo = 0;
                let feitos = tiles.length - faltam.length;
                const trabalhar = async () => {
                    while (proximo < faltam.length && !parar()) {
                        const chave = faltam[proximo++];
                        try {
                            bytes += await baixarTile(arquivo, cache, chave, sinal);
                            feitos++;
                        } catch (erro) {
                            if (erro && erro.name === 'QuotaExceededError') semEspaco = true;
                            else falhas++;
                        }
                        aoProgresso({ total: tiles.length, guardados: feitos, bytes: bytes });
                    }
                };
                await Promise.all(Array.from({ length: SIMULTANEOS }, trabalhar));
            } catch (erro) {
                console.warn('Mapa do trajeto:', erro);
                if (erro && erro.name === 'QuotaExceededError') semEspaco = true;
                else falhas++;
            }
            if (sinal && sinal.aborted) return resultado('cancelado');
            if (semEspaco) return resultado('espaco');
            return resultado(falhas ? 'parcial' : 'completo');
        }

        // Apaga os tiles desta rota que nenhuma das outras usa.
        async function remover(coordenadas, outrasRotas) {
            await carregar();
            const emUso = new Set(outrasRotas.flatMap(tilesDaRota));
            const cache = await abrirCache();
            for (const chave of tilesDaRota(coordenadas)) {
                if (emUso.has(chave) || !guardados.has(chave)) continue;
                await cache.delete(BASE + chave);
                guardados.delete(chave);
            }
        }

        return {
            carregar, ler, cobre, situacao, baixar, remover,
            // null enquanto nada foi baixado.
            cabecalho: () => guardados.size ? cabecalho : null
        };
    }

    global.MapaTrajeto = Object.freeze({
        criar: criar,
        tilesDaRota: tilesDaRota,
        NOME_CACHE: NOME_CACHE
    });
})(window);
