/**
 * OffGrid — escolha do mapa de fundo
 *
 * Dois fundos, um de cada vez, sempre por baixo do Leaflet (GPS, rota e
 * toques continuam iguais):
 * - vetorial: todo o Sudeste, lido aos pedaços de ./mapas/sudeste.pmtiles e
 *   desenhado pelo MapLibre. Precisa de internet, menos nos trechos baixados
 *   com os trajetos salvos (mapa-trajeto.js);
 * - PNG: só a região da primeira viagem, mas pode ser baixado para uso
 *   offline (download-mapa.js).
 *
 * O PNG aparece primeiro e é a reserva: fica no lugar se o vetorial não puder
 * ser usado, e volta quando falta internet dentro da área que ele cobre, a não
 * ser que o vetorial daquele ponto esteja guardado.
 *
 * Integração:
 * const fundo = MapaFundo.criar({ mapa, guardados, obterTema, aoMudar });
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
    // O mapa e o download de um trajeto podem pedir ao mesmo tempo.
    let bibliotecas = null;
    function carregarBibliotecas() {
        bibliotecas = bibliotecas || buscarBibliotecas().catch(erro => {
            bibliotecas = null; // permite tentar de novo
            throw erro;
        });
        return bibliotecas;
    }

    function buscarBibliotecas() {
        const estilo = global.document.createElement('link');
        estilo.rel = 'stylesheet';
        estilo.href = BASE_BIBLIOTECAS + 'maplibre-gl.css';
        global.document.head.appendChild(estilo);
        return Promise.all([
            carregarScript(BASE_BIBLIOTECAS + 'maplibre-gl.js'),
            carregarScript(BASE_BIBLIOTECAS + 'pmtiles.js')
        ]).then(() => carregarScript(BASE_BIBLIOTECAS + 'leaflet-maplibre-gl.js'));
    }

    // Uma só instância: o leitor guarda em memória o índice do arquivo.
    let arquivoAberto = null;
    function leitor() {
        arquivoAberto = arquivoAberto || new global.pmtiles.PMTiles(absoluta(URL_MAPA));
        return arquivoAberto;
    }

    function abrirArquivo() {
        return carregarBibliotecas().then(leitor);
    }

    // O que precisa estar no aparelho para desenhar o mapa sem internet.
    function recursosOffline() {
        const fontes = ['noto-regular', 'noto-medium'].flatMap(nome =>
            INTERVALOS_FONTE.map(intervalo => BASE_FONTES + nome + '/' + intervalo + '.pbf'));
        return ['maplibre-gl.css', 'maplibre-gl.js', 'pmtiles.js', 'leaflet-maplibre-gl.js']
            .map(arquivo => BASE_BIBLIOTECAS + arquivo)
            .concat(fontes, BASE_FONTES + 'vazio.pbf');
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
            guardados: null, // MapaTrajeto: trechos disponíveis sem internet
            aoMudar: function () {}
        }, opcoes);
        const mapa = config.mapa;

        let png = null;
        let coberturaPng = null;
        let vetorial = null;
        let coberturaVetorial = null;
        let cabecalho = null;
        let iniciando = null;
        let falhouRede = false;
        let tipoAtual = 'nenhum';

        function semRede() {
            return !config.estaOnline() || falhouRede;
        }

        function centroEm(cobertura) {
            return Boolean(cobertura) && cobertura.contains(mapa.getCenter());
        }

        function centroGuardado() {
            if (!config.guardados) return false;
            const centro = mapa.getCenter();
            return config.guardados.cobre(centro.lat, centro.lng, mapa.getZoom());
        }

        function cobreCentro() {
            if (tipoAtual !== 'vetorial') return centroEm(coberturaPng);
            return semRede() ? centroGuardado() : centroEm(coberturaVetorial);
        }

        function situacao() {
            return { tipo: tipoAtual, semRede: semRede(), cobreCentro: cobreCentro() };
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
            return png && semRede() && centroEm(coberturaPng) && !centroGuardado()
                ? 'png' : 'vetorial';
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
                fonte: {
                    tiles: ['offgrid://mapa/{z}/{x}/{y}'],
                    maxzoom: cabecalho.zoomMaximo,
                    bounds: cabecalho.limites
                },
                urlFontes: absoluta(BASE_FONTES)
            });
        }

        // Primeiro o que está guardado: mais rápido, e não gasta dados.
        async function lerTile(arquivo, pedido, controle) {
            const [z, x, y] = pedido.url.split('/').slice(-3).map(Number);
            const guardado = config.guardados && await config.guardados.ler(z, x, y);
            if (guardado) return { data: guardado };
            try {
                const tile = await arquivo.getZxy(z, x, y, controle.signal);
                // Tile vazio (fora do mapa) não passou pela rede.
                if (!tile) return { data: new Uint8Array() };
                registrarRede(false);
                return { data: tile.data };
            } catch (erro) {
                // Pedido abandonado ao mover o mapa não é falha de rede.
                if (!controle.signal.aborted) registrarRede(true);
                throw erro;
            }
        }

        // Confirma que o arquivo existe e o que cobre. Sem rede, vale o que foi
        // anotado ao baixar um trajeto.
        function lerCabecalho(arquivo) {
            const anotado = config.guardados && config.guardados.cabecalho();
            if (anotado && !config.estaOnline()) return Promise.resolve(anotado);
            return arquivo.getHeader().then(c => ({
                limites: [c.minLon, c.minLat, c.maxLon, c.maxLat],
                zoomMaximo: c.maxZoom
            })).catch(erro => {
                if (!anotado) throw erro;
                falhouRede = true;
                return anotado;
            });
        }

        function criarVetorial() {
            const arquivo = leitor();
            return lerCabecalho(arquivo).then(lido => {
                cabecalho = lido;
                global.maplibregl.addProtocol('offgrid', (pedido, controle) =>
                    lerTile(arquivo, pedido, controle));

                const [oeste, sul, leste, norte] = cabecalho.limites;
                const cobertura = global.L.latLngBounds([sul, oeste], [norte, leste]);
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
            if (vetorial || iniciando || !config.suportado()) {
                return iniciando || Promise.resolve(false);
            }
            const { guardados } = config;
            iniciando = Promise.resolve(guardados && guardados.carregar())
                .then(() => {
                    // Sem internet, só vale a pena com algum trecho guardado.
                    if (!config.estaOnline() && !(guardados && guardados.cabecalho())) return false;
                    return config.carregarBibliotecas().then(criarVetorial).then(() => true);
                })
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

    global.MapaFundo = Object.freeze({
        criar: criar,
        urlFonte: urlFonte,
        abrirArquivo: abrirArquivo,
        recursosOffline: recursosOffline,
        suportado: suportaWebGL2
    });
})(window);
