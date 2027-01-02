/**
 * OffGrid — busca de destinos por nome
 *
 * Consulta ./api/buscar, que o ServidorWeb encaminha ao Nominatim
 * (OpenStreetMap) respeitando a política de uso: no máximo 1 busca por
 * segundo para o app inteiro, identificação do app e cache.
 *
 * A política do Nominatim não permite autocompletar: a busca só acontece
 * quando o usuário confirma (botão ou Enter), nunca a cada letra digitada.
 *
 * Integração:
 * const busca = BuscaDestino.criar();
 * busca.buscar('Juiz de Fora').then(r => r.resultados);
 * // r.estado: 'ok' | 'vazia' | 'invalida' | 'sem-rede' | 'erro'
 * BuscaDestino.lerCoordenadas('-21.76, -43.35'); // ponto, ou null; sem rede
 */
(function (global) {
    'use strict';

    const URL_BUSCA = './api/buscar';
    const TAMANHO_MINIMO = 3;
    const TAMANHO_MAXIMO = 120;
    const TEMPO_LIMITE_MS = 15000;

    const DECIMAL = '([-+]?\\d{1,3}\\.\\d+)';
    const COM_VIRGULA = '([-+]?\\d{1,3},\\d+)';
    const GRAUS = '(\\d{1,3})\\s*°\\s*(?:(\\d{1,2})\\s*[\'′’]\\s*)?(?:(\\d{1,2}(?:[.,]\\d+)?)\\s*(?:"|″|”|\'\')\\s*)?';
    const PAR_DECIMAL = new RegExp('^' + DECIMAL + '\\s*[,;\\s]\\s*' + DECIMAL + '$');
    const PAR_COM_VIRGULA = new RegExp('^' + COM_VIRGULA + '\\s*[,;\\s]\\s*' + COM_VIRGULA + '$');
    const PAR_GRAUS = new RegExp('^' + GRAUS + '([NS])[\\s,;]*' + GRAUS + '([EWLO])$', 'i');
    // Num link de lugar, !3d/!4d é o ponto; o @ é só onde a tela estava.
    const PONTO_DO_LINK = new RegExp('!3d' + DECIMAL + '!4d' + DECIMAL);
    const PAR_NO_LINK = new RegExp(DECIMAL + ',' + DECIMAL);

    /**
     * Ponto a partir de um texto colado: "-21.76, -43.35", "-21,76 -43,35",
     * 21°45'40"S 43°21'0"W ou o endereço de um link de mapa ou "geo:".
     * Números sem casas decimais não contam: podem ser parte de um endereço.
     */
    function lerCoordenadas(textoBruto) {
        const texto = String(textoBruto || '').trim();
        let par;
        const graus = PAR_GRAUS.exec(texto);
        if (graus) {
            const valor = (g, m, s, negativo) => (negativo ? -1 : 1) *
                (Number(g) + Number(m || 0) / 60 + Number((s || '0').replace(',', '.')) / 3600);
            par = [valor(graus[1], graus[2], graus[3], /s/i.test(graus[4])),
                valor(graus[5], graus[6], graus[7], /[wo]/i.test(graus[8]))];
        } else {
            let achado;
            if (/^(https?|geo):/i.test(texto)) {
                // Links levam a vírgula codificada.
                const link = texto.replace(/%2C/gi, ',').replace(/(%20|\+)/g, '');
                achado = PONTO_DO_LINK.exec(link) || PAR_NO_LINK.exec(link);
            } else {
                achado = PAR_DECIMAL.exec(texto) || PAR_COM_VIRGULA.exec(texto);
            }
            if (!achado) return null;
            par = [achado[1], achado[2]].map(n => Number(n.replace(',', '.')));
        }
        const [latitude, longitude] = par;
        if (!(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180)) return null;
        return { latitude: latitude, longitude: longitude };
    }

    // Converte um item do Nominatim (formato jsonv2) no formato do app.
    function converterResultado(item) {
        if (!item) return null;
        const latitude = Number(item.lat);
        const longitude = Number(item.lon);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
        const descricao = typeof item.display_name === 'string' ? item.display_name.trim() : '';
        const nome = (typeof item.name === 'string' && item.name.trim()) ||
            descricao.split(',')[0].trim();
        if (!nome) return null;
        return {
            nome: nome,
            descricao: descricao,
            latitude: latitude,
            longitude: longitude,
            tipo: item.addresstype || item.type || ''
        };
    }

    function criar(opcoes) {
        const config = Object.assign({
            fetch: global.fetch && global.fetch.bind(global),
            estaOnline: () => !global.navigator || global.navigator.onLine !== false
        }, opcoes);

        let emAndamento = null;
        let textoEmAndamento = '';

        function buscar(textoBruto) {
            const texto = String(textoBruto || '').trim().replace(/\s+/g, ' ');
            if (/^https?:/i.test(texto)) {
                return Promise.resolve({
                    estado: 'invalida',
                    resultados: [],
                    mensagem: 'Este link não traz as coordenadas do lugar. Abra-o, copie ' +
                        'as coordenadas e cole aqui.'
                });
            }
            if (texto.length < TAMANHO_MINIMO || texto.length > TAMANHO_MAXIMO) {
                return Promise.resolve({
                    estado: 'invalida',
                    resultados: [],
                    mensagem: 'Digite de ' + TAMANHO_MINIMO + ' a ' + TAMANHO_MAXIMO +
                        ' caracteres para buscar.'
                });
            }
            // Cliques repetidos no botão não geram buscas repetidas.
            if (emAndamento && texto === textoEmAndamento) return emAndamento;
            if (!config.estaOnline()) {
                return Promise.resolve({
                    estado: 'sem-rede',
                    resultados: [],
                    mensagem: 'Sem internet: a busca precisa de conexão. Você ainda ' +
                        'pode escolher o destino tocando no mapa.'
                });
            }

            const controle = typeof AbortController === 'function'
                ? new AbortController() : null;
            const temporizador = setTimeout(() => {
                if (controle) controle.abort();
            }, TEMPO_LIMITE_MS);

            textoEmAndamento = texto;
            emAndamento = config.fetch(URL_BUSCA + '?q=' + encodeURIComponent(texto),
                controle ? { signal: controle.signal } : {})
                .then(resposta => {
                    if (resposta.status === 429) {
                        throw new Error('Muitas buscas seguidas. Aguarde alguns ' +
                            'segundos e tente de novo.');
                    }
                    if (resposta.status === 400) {
                        throw new Error('Busca inválida. Revise o texto digitado.');
                    }
                    if (!resposta.ok) {
                        throw new Error('O serviço de busca está indisponível ' +
                            '(HTTP ' + resposta.status + ').');
                    }
                    return resposta.json().catch(() => {
                        throw new Error('O serviço de busca respondeu em formato inesperado.');
                    });
                })
                .then(dados => {
                    if (!Array.isArray(dados)) {
                        throw new Error('O serviço de busca respondeu em formato inesperado.');
                    }
                    const resultados = dados.map(converterResultado).filter(Boolean);
                    if (!resultados.length) {
                        return {
                            estado: 'vazia',
                            resultados: [],
                            mensagem: 'Nada encontrado para "' + texto + '" na região ' +
                                'Sudeste. Tente o nome da cidade junto, ou toque no mapa.'
                        };
                    }
                    return {
                        estado: 'ok',
                        resultados: resultados,
                        mensagem: resultados.length === 1
                            ? '1 resultado. Toque nele para definir o destino.'
                            : resultados.length + ' resultados. Toque em um para definir o destino.'
                    };
                })
                .catch(erro => ({
                    estado: 'erro',
                    resultados: [],
                    mensagem: erro && erro.name === 'AbortError'
                        ? 'A busca demorou demais. Tente de novo.'
                        : erro && erro.name === 'TypeError'
                            ? 'Não foi possível acessar o serviço de busca (sem internet?).'
                            : (erro && erro.message) || 'Falha na busca.'
                }))
                .finally(() => {
                    clearTimeout(temporizador);
                    emAndamento = null;
                    textoEmAndamento = '';
                });
            return emAndamento;
        }

        return { buscar: buscar };
    }

    global.BuscaDestino = Object.freeze({
        criar: criar,
        converterResultado: converterResultado,
        lerCoordenadas: lerCoordenadas
    });
})(window);
