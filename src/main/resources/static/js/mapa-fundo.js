/**
 * OffGrid — escolha do mapa de fundo
 *
 * Dois fundos, um de cada vez, sempre por baixo do Leaflet (GPS, rota e
 * toques continuam iguais):
 * - vetorial: todo o Sudeste, lido aos pedaços de ./mapas/sudeste.pmtiles e
 *   desenhado pelo MapLibre. Precisa de internet;
 * - PNG: só a região da primeira viagem, mas pode ser baixado para uso
 *   offline (download-mapa.js).
 *
 * O PNG aparece primeiro e é a reserva: fica no lugar se o vetorial não puder
 * ser usado, e volta quando falta internet dentro da área que ele cobre.
 *
 * Integração:
 * const fundo = MapaFundo.criar({ mapa, obterTema, aoMudar });
 * fundo.definirPng(camadaLeaflet, coberturaLatLngBounds);
 * fundo.iniciar();      // tenta o vetorial, sem bloquear o resto do app
 * fundo.aplicarTema();
 * fundo.situacao() -> { tipo: 'vetorial' | 'png' | 'nenhum', semRede, cobreCentro }
 */
(function (global) {
    'use strict';

    const URL_MAPA = './mapas/sudeste.pmtiles';
    const BASE_BIBLIOTECAS = './maplibre/';
    const BASE_FONTES = './mapa/fontes/';
    // Só os intervalos usados em português; os outros recebem uma fonte vazia
    // (um pedido com erro deixaria o tile inteiro sem nomes).
    const INTERVALOS_FONTE = ['0-255', '256-511', '8192-8447'];
    const ZOOM_MAXIMO_VETORIAL = 18;
    // Acima disso o Safari do iPhone para de desenhar os PNG ampliados.
    const ZOOM_MAXIMO_PNG = 15;
    const ESPERA_PRIMEIRO_DESENHO_MS = 10000;
    const ATRIBUICAO = '<a href="https://www.openmaptiles.org/" target="_blank">&copy; OpenMapTiles</a> ' +
        '<a href="https://www.openstreetmap.org/copyright" target="_blank">&copy; OpenStreetMap contributors</a>';

    function carregarScript(url) {
        return new Promise((ok, falha) => {
            const script = global.document.createElement('script');
            script.src = url;
            script.onload = ok;
            script.onerror = () => {
                script.remove();
                falha(new Error('Não foi possível carregar ' + url));
            };
            global.document.head.appendChild(script);
        });
    }

    // Carregadas só quando há chance de usar: não atrasam o GPS nem a rota.
    function carregarBibliotecas() {
        if (global.L.maplibreGL && global.pmtiles) return Promise.resolve();
        const estilo = global.document.createElement('link');
        estilo.rel = 'stylesheet';
        estilo.href = BASE_BIBLIOTECAS + 'maplibre-gl.css';
        global.document.head.appendChild(estilo);
        return Promise.all([
            carregarScript(BASE_BIBLIOTECAS + 'maplibre-gl.js'),
            carregarScript(BASE_BIBLIOTECAS + 'pmtiles.js')
        ]).then(() => carregarScript(BASE_BIBLIOTECAS + 'leaflet-maplibre-gl.js'));
    }

    function suportaWebGL2() {
        try {
            return Boolean(global.document.createElement('canvas').getContext('webgl2'));
        } catch (erro) {
            return false;
        }
    }

    function absoluta(caminho) {
        return new URL(caminho, global.location.href).href;
    }

    function urlFonte(url) {
        const intervalo = /\/(\d+-\d+)\.pbf$/.exec(url);
        return intervalo && !INTERVALOS_FONTE.includes(intervalo[1])
            ? absoluta(BASE_FONTES + 'vazio.pbf')
            : url;
    }

    function criar(opcoes) {
        const config = Object.assign({
            carregarBibliotecas: carregarBibliotecas,
            suportado: suportaWebGL2,
            estaOnline: () => !global.navigator || global.navigator.onLine !== false,
            obterTema: () => 'escuro',
            aoMudar: function () {}
        }, opcoes);
        const mapa = config.mapa;

        let png = null;
        let coberturaPng = null;
        let vetorial = null;
        let coberturaVetorial = null;
        let iniciando = null;
        let falhouRede = false;
        let tipoAtual = 'nenhum';

        function semRede() {
            return !config.estaOnline() || falhouRede;
        }

        function centroEm(cobertura) {
            return Boolean(cobertura) && cobertura.contains(mapa.getCenter());
        }

        function situacao() {
            return {
                tipo: tipoAtual,
                semRede: semRede(),
                cobreCentro: centroEm(tipoAtual === 'vetorial' && !semRede()
                    ? coberturaVetorial : coberturaPng)
            };
        }

        function mostrarVetorial(visivel) {
            const elemento = vetorial && vetorial.getContainer();
            // visibility, e não display: escondido, ele continua tentando os tiles
            // e percebe quando a rede volta.
            if (elemento) elemento.style.visibility = visivel ? '' : 'hidden';
        }

        function escolher() {
            if (!vetorial) return png ? 'png' : 'nenhum';
            // Sem internet e fora da área do PNG, o que já foi desenhado do
            // vetorial ainda ajuda mais do que um fundo vazio.
            return png && semRede() && centroEm(coberturaPng) ? 'png' : 'vetorial';
        }

        function atualizar() {
            const tipo = escolher();
            if (tipo !== tipoAtual) {
                tipoAtual = tipo;
                mostrarVetorial(tipo === 'vetorial');
                if (png) {
                    if (tipo === 'png' && !mapa.hasLayer(png)) png.addTo(mapa);
                    if (tipo === 'vetorial' && mapa.hasLayer(png)) mapa.removeLayer(png);
                }
                mapa.setMaxZoom(tipo === 'vetorial' ? ZOOM_MAXIMO_VETORIAL : ZOOM_MAXIMO_PNG);
            }
            config.aoMudar(situacao());
        }

        // Só avisa quando muda: cada tile passa por aqui.
        function registrarRede(falhou) {
            if (falhouRede === falhou) return;
            falhouRede = falhou;
            atualizar();
        }

        function definirPng(camada, cobertura) {
            png = camada;
            coberturaPng = cobertura;
            atualizar();
        }

        function estilo() {
            return global.EstiloMapa.criar({
                tema: config.obterTema(),
                urlMapa: 'pmtiles://' + absoluta(URL_MAPA),
                urlFontes: absoluta(BASE_FONTES)
            });
        }

        function criarVetorial() {
            const arquivo = new global.pmtiles.PMTiles(absoluta(URL_MAPA));
            // Lê só o começo do arquivo: confirma que existe e o que cobre.
            return arquivo.getHeader().then(cabecalho => {
                const protocolo = new global.pmtiles.Protocol();
                protocolo.add(arquivo);
                global.maplibregl.addProtocol('pmtiles', (pedido, controle) =>
                    protocolo.tile(pedido, controle).then(resposta => {
                        // Tile vazio (fora do mapa) não passou pela rede.
                        if (resposta && resposta.data && resposta.data.byteLength) {
                            registrarRede(false);
                        }
                        return resposta;
                    }, erro => {
                        // Pedido abandonado ao mover o mapa não é falha de rede.
                        const cancelado = controle && controle.signal.aborted;
                        if (!cancelado) registrarRede(true);
                        throw erro;
                    }));

                const cobertura = global.L.latLngBounds(
                    [cabecalho.minLat, cabecalho.minLon], [cabecalho.maxLat, cabecalho.maxLon]);
                const camada = global.L.maplibreGL({
                    style: estilo(),
                    attributionControl: { customAttribution: ATRIBUICAO },
                    transformRequest: url => ({ url: urlFonte(url) })
                });
                camada.addTo(mapa);
                const gl = camada.getMaplibreMap();
                // Sem isto, cada tile que falha sem internet vira erro no console.
                gl.on('error', evento => console.warn('Mapa de fundo:',
                    evento.error && evento.error.message));

                // Troca só depois do primeiro desenho, para o fundo não piscar.
                return new Promise(ok => {
                    gl.once('load', ok);
                    setTimeout(ok, ESPERA_PRIMEIRO_DESENHO_MS);
                }).then(() => {
                    vetorial = camada;
                    coberturaVetorial = cobertura;
                    atualizar();
                });
            });
        }

        // Pode ser chamada de novo: tenta outra vez se ainda não deu certo.
        function iniciar() {
            if (vetorial || iniciando || !config.estaOnline() || !config.suportado()) {
                return iniciando || Promise.resolve(false);
            }
            iniciando = config.carregarBibliotecas()
                .then(criarVetorial)
                .then(() => true)
                .catch(erro => {
                    // Continua no PNG; a volta da conexão tenta de novo.
                    console.warn('Mapa vetorial indisponível:', erro);
                    return false;
                })
                .finally(() => { iniciando = null; });
            return iniciando;
        }

        function aoVoltarRede() {
            falhouRede = false;
            if (vetorial) {
                // Pede de novo os tiles que falharam enquanto não havia rede.
                vetorial.getMaplibreMap().refreshTiles('mapa');
                atualizar();
            } else {
                iniciar();
            }
        }

        mapa.on('moveend', atualizar);
        global.addEventListener('online', aoVoltarRede);
        global.addEventListener('offline', atualizar);

        return {
            definirPng: definirPng,
            iniciar: iniciar,
            situacao: situacao,
            aplicarTema: () => {
                if (vetorial) vetorial.getMaplibreMap().setStyle(estilo());
            }
        };
    }

    global.MapaFundo = Object.freeze({ criar: criar, urlFonte: urlFonte });
})(window);
