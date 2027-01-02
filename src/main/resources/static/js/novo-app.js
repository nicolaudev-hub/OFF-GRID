/**
 * OffGrid — ligação da interface (index.html) à navegação
 *
 * - um único mapa Leaflet; o fundo (vetorial ou PNG) é de mapa-fundo.js;
 * - um único watchPosition, o de NavegacaoGPS (navegacao.js), iniciado sem
 *   rota; a rota até o destino entra com definirRota() quando é calculada;
 * - destino livre: busca (busca-destino.js) ou toque no mapa, rota da
 *   posição atual até o destino (rota-destino.js) e instruções
 *   (instrucoes.js);
 * - download offline (download-mapa.js) e Service Worker (registro-sw.js).
 *
 * O que aparece em cada momento (busca, rota, navegação) é de tela.js.
 * theme.js, tela.js e simulation.js dependem de App.dom e App.estado,
 * preenchidos aqui.
 */
(function () {
    'use strict';

    // Evita inicialização duplicada se o script for incluído duas vezes.
    if (window.NovoAppIniciado) return;
    window.NovoAppIniciado = true;

    const $ = id => document.getElementById(id);

    App.dom = {
        app: $('app'),
        topo: $('topo'),
        cartao: $('cartao-rota'),
        sugestoes: $('sugestoes'),
        menu: $('menu'),
        menuFechar: $('menu-fechar'),
        status: $('status'),
        conexao: $('conexao'),
        distancia: $('distancia'),
        tempo: $('tempo'),
        gps: $('gps'),
        stepsWrap: $('steps-wrap'),
        stepsList: $('steps-list'),
        btnGps: $('btn-gps'),
        btnSim: $('btn-sim'),
        temas: document.querySelectorAll('input[name="tema"]'),
        btnToggle: $('btn-toggle')
    };

    // ---- Status ----
    let mensagemMapa = '';
    let mensagemOffline = '';

    function atualizarStatus() {
        App.dom.status.textContent = [mensagemMapa, mensagemOffline]
            .filter(Boolean).join(' ');
    }

    // Registrado após o carregamento para não competir com a rota e os tiles.
    window.addEventListener('load', () => {
        window.RegistroSW.registrar(resultado => {
            // Só o que pede atenção: o normal é a cópia offline estar pronta.
            mensagemOffline = resultado.estado === 'pronto' ? '' : resultado.mensagem;
            atualizarStatus();
        });
    });

    function atualizarConexao() {
        const online = navigator.onLine;
        App.dom.conexao.innerHTML =
            '<span class="dot ' + (online ? 'dot--on' : 'dot--off') + '"></span>' +
            (online ? 'Com internet' : 'Sem internet');
        $('aviso-rede').hidden = online;
    }

    atualizarConexao();
    window.addEventListener('online', atualizarConexao);
    window.addEventListener('offline', atualizarConexao);

    // ---- Mapa (único) ----
    const mapa = L.map('mapa', { zoomControl: false })
        .setView([-21.764227, -43.350427], 10);
    L.control.zoom({
        position: 'bottomright',
        zoomInTitle: 'Aproximar',
        zoomOutTitle: 'Afastar'
    }).addTo(mapa);
    mapa.attributionControl.setPrefix(false); // créditos do Leaflet no menu
    App.estado.mapa = mapa;

    // O Leaflet só percebe redimensionamento da janela; a barra do navegador
    // no celular também muda a altura do mapa. Avisa uma vez por quadro.
    if (typeof ResizeObserver === 'function') {
        let quadroPendente = false;
        new ResizeObserver(() => {
            if (quadroPendente) return;
            quadroPendente = true;
            requestAnimationFrame(() => {
                quadroPendente = false;
                mapa.invalidateSize({ animate: false });
            });
        }).observe(mapa.getContainer());
    }

    // Mapa vetorial de todo o Sudeste com internet; PNG da região da primeira
    // viagem como reserva offline (mapa-fundo.js). Fora da cobertura o fundo
    // fica vazio: sem aviso, parece defeito.
    const avisoSemMapa = $('aviso-sem-mapa');
    let coberturaMapa = null;

    // Trechos baixados com os trajetos salvos. Sem WebGL2 o mapa vetorial não
    // aparece neste aparelho: baixar só ocuparia espaço.
    const mapasGuardados = window.MapaFundo.suportado()
        ? window.MapaTrajeto.criar({
            abrirArquivo: window.MapaFundo.abrirArquivo,
            recursos: window.MapaFundo.recursosOffline()
        })
        : null;

    const fundo = window.MapaFundo.criar({
        mapa: mapa,
        guardados: mapasGuardados,
        obterTema: () => document.body.classList.contains('light') ? 'claro' : 'escuro',
        aoMudar: s => {
            avisoSemMapa.hidden = s.tipo === 'nenhum' || s.cobreCentro;
            avisoSemMapa.textContent = s.semRede
                ? 'Sem internet, o mapa de fundo não cobre esta área. ' +
                    'A rota e o GPS continuam funcionando.'
                : 'Sem mapa de fundo nesta área. A rota e o GPS continuam funcionando.';
        }
    });
    App.fundo = fundo;
    // Depois do carregamento, para não competir com o GPS e a rota.
    window.addEventListener('load', () => fundo.iniciar());

    // O que a rota perde sem internet: só o PNG pode ser baixado.
    function rotaSaiDoMapa(coordenadas) {
        return Boolean(coberturaMapa) &&
            coordenadas.some(([lon, lat]) => !coberturaMapa.contains([lat, lon]));
    }

    // Tiles PNG gerados por scripts/gerar-tiles.mjs e servidos pela aplicação.
    fetch('./tiles/manifesto.json')
        .then(resposta => {
            if (!resposta.ok) throw new Error('Manifesto dos tiles indisponível.');
            return resposta.json();
        })
        .then(manifesto => {
            const [oeste, sul, leste, norte] = manifesto.limites;
            const cobertura = L.latLngBounds([sul, oeste], [norte, leste]);
            coberturaMapa = cobertura;
            atualizarDetalheRota();

            // Um tile de 512 px no zoom z equivale ao zoom z + 1 do Leaflet.
            const camadaMapa = L.tileLayer('./tiles/{z}/{x}/{y}.png', {
                tileSize: manifesto.tamanhoTile,
                zoomOffset: -1,
                minZoom: 1,
                maxZoom: 15,
                maxNativeZoom: manifesto.zoomMax + 1,
                bounds: cobertura,
                attribution: manifesto.atribuicao
            });
            camadaMapa.on('tileerror', () => {
                mensagemMapa = 'Parte do mapa de fundo não carregou.';
                atualizarStatus();
            });
            fundo.definirPng(camadaMapa, cobertura);
        })
        .catch(erro => {
            console.error('Erro ao preparar o mapa de fundo:', erro);
            mensagemMapa = erro.message || 'Não foi possível carregar o mapa de fundo.';
            atualizarStatus();
        });

    // ---- Download do mapa para uso offline ----
    const offlineEstado = $('offline-estado');
    const offlineProgresso = $('offline-progresso');
    const offlineDetalhe = $('offline-detalhe');
    const botaoBaixar = $('offline-baixar');
    const botaoCancelar = $('offline-cancelar');

    function formatarMB(bytes) {
        return (bytes / 1048576).toLocaleString('pt-BR', {
            minimumFractionDigits: 1,
            maximumFractionDigits: 1
        }) + ' MB';
    }

    function mostrarDownload(r) {
        const contagem = r.concluidos + ' de ' + r.total + ' tiles';
        const baixando = r.estado === 'baixando';
        let estado;
        let detalhe = '';
        let rotuloBotao = 'Continuar download';

        switch (r.estado) {
            case 'baixando':
                estado = 'Baixando mapa: ' + r.percentual + '% (' + contagem + ')';
                detalhe = formatarMB(r.bytesConcluidos) + ' de ' +
                    formatarMB(r.bytesTotais) + ' guardados; ' +
                    formatarMB(r.bytesTransferidos) + ' transferidos nesta sessão.';
                if (r.falhas.length) {
                    detalhe += ' ' + r.falhas.length + ' falha(s) até agora.';
                }
                break;
            case 'completo':
                estado = 'Mapa disponível offline (' + r.total + ' tiles, ' +
                    formatarMB(r.bytesTotais) + ').';
                detalhe = 'Versão ' + r.versao + '.';
                if (r.persistente === false) {
                    detalhe += ' O navegador não garantiu armazenamento permanente; ' +
                        'no iPhone, use o app adicionado à Tela de Início.';
                }
                rotuloBotao = 'Mapa offline completo';
                break;
            case 'incompleto':
                if (r.concluidos === 0) {
                    estado = 'Mapa offline ainda não baixado.';
                    rotuloBotao = 'Baixar mapa offline (' + formatarMB(r.bytesTotais) + ')';
                } else {
                    estado = 'Mapa offline incompleto: ' + contagem + '.';
                }
                break;
            case 'cancelado':
                estado = 'Download cancelado: ' + contagem + ' guardados.';
                break;
            case 'parcial':
            case 'espaco':
            case 'erro':
                estado = r.mensagem;
                if (r.total) detalhe = contagem + ' guardados.';
                rotuloBotao = r.concluidos ? 'Continuar download' : 'Tentar novamente';
                break;
            default:
                estado = r.mensagem || 'Mapa offline indisponível.';
        }

        offlineEstado.textContent = estado;
        offlineEstado.classList.toggle('completo', r.estado === 'completo');
        offlineEstado.classList.toggle('problema',
            ['parcial', 'espaco', 'erro', 'indisponivel'].includes(r.estado));
        offlineDetalhe.textContent = detalhe;
        offlineProgresso.hidden = !r.total || !(baixando || r.concluidos);
        offlineProgresso.value = r.percentual || 0;
        botaoBaixar.hidden = baixando;
        botaoBaixar.textContent = rotuloBotao;
        botaoBaixar.disabled = r.estado === 'completo' || r.estado === 'indisponivel';
        botaoCancelar.hidden = !baixando;
        if (!baixando) {
            botaoCancelar.disabled = false;
            botaoCancelar.textContent = 'Cancelar';
        }
    }

    const downloadMapa = window.DownloadMapa.criar({ aoProgresso: mostrarDownload });

    botaoBaixar.addEventListener('click', () => {
        botaoBaixar.disabled = true;
        downloadMapa.baixar();
    });

    botaoCancelar.addEventListener('click', () => {
        botaoCancelar.disabled = true;
        botaoCancelar.textContent = 'Cancelando...';
        downloadMapa.cancelar();
    });

    downloadMapa.verificar().then(resultado => {
        // Não sobrescreve o progresso se o usuário já iniciou o download.
        if (!downloadMapa.emAndamento()) mostrarDownload(resultado);
    });

    // ---- Instruções passo a passo ----
    // Usam as leituras que navegacao.js já entrega; não abrem outro GPS.
    const painelInstrucoes = $('painel-instrucoes');
    const instrIcone = $('instr-icone');
    const instrDestino = $('instr-destino');
    const instrTexto = $('instr-texto');
    const instrDistancia = $('instr-distancia');
    const instrSeguinte = $('instr-seguinte');
    const instrAviso = $('instr-aviso');
    const instrAnuncio = $('instr-anuncio');
    const instrRecalculo = $('instr-recalculo');
    const instrRecalcular = $('instr-recalcular');
    const instrRecalculoEstado = $('instr-recalculo-estado');

    let ultimaLeituraGPS = null;
    let navegacaoGPS = null;
    let acompanhadorDestino = null;
    let preparoDestino = null;
    let rotaDoAcompanhadorDestino = null;
    let motivoSemInstrucoes = 'Escolha um destino para ver as instruções.';
    let preparoDaLista = null;
    let indiceDestacado = -1;

    // As instruções seguem a rota até o destino escolhido, quando existe.
    function acompanhadorAtivo() {
        return acompanhadorDestino;
    }

    function preparoAtivo() {
        return acompanhadorDestino ? preparoDestino : null;
    }

    function tituloInstrucoes() {
        return acompanhadorDestino
            ? 'Instruções até ' + rotaDoAcompanhadorDestino.destino.nome
            : 'Sem destino definido';
    }

    function maiuscula(texto) {
        return texto.charAt(0).toUpperCase() + texto.slice(1);
    }

    // Lista das manobras da rota ativa; tocar numa delas mostra o ponto.
    function montarLista() {
        const preparo = preparoAtivo();
        if (preparo === preparoDaLista) return;
        preparoDaLista = preparo;
        indiceDestacado = -1;
        App.dom.stepsList.textContent = '';
        App.estado.stepEls = [];

        if (!preparo || !preparo.valido) {
            botaoEtapas.hidden = true;
            mostrarEtapas(false);
            return;
        }

        preparo.manobras.forEach((manobra, i) => {
            const [lon, lat] = manobra.etapa.manobra.localizacao;
            const seguinte = preparo.manobras[i + 1];

            const li = document.createElement('li');
            li.className = 'step';
            li.tabIndex = 0;
            li.setAttribute('role', 'button');

            const icone = document.createElement('span');
            icone.className = 'step__icon';
            icone.textContent = manobra.icone;
            const corpo = document.createElement('span');
            corpo.className = 'step__body';
            const texto = document.createElement('span');
            texto.className = 'step__text';
            texto.textContent = maiuscula(manobra.texto);
            const meta = document.createElement('span');
            meta.className = 'step__meta';
            meta.textContent = seguinte
                ? 'Trecho de ' + window.InstrucoesNavegacao.formatarDistancia(
                    seguinte.posicao - manobra.posicao)
                : 'Destino';
            corpo.append(texto, meta);
            li.append(icone, corpo);

            // Ver uma etapa pausa o acompanhamento do GPS; o botão de
            // localização retoma.
            const mostrar = () => {
                pararDeSeguir();
                // No celular a lista cobre boa parte do mapa.
                if (App.tela.estreita()) mostrarEtapas(false);
                mostrarPonto([lat, lon], 15);
            };
            li.addEventListener('click', mostrar);
            li.addEventListener('keydown', e => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    mostrar();
                }
            });

            App.dom.stepsList.appendChild(li);
            App.estado.stepEls.push(li);
        });

        botaoEtapas.hidden = false;
    }

    const botaoEtapas = $('btn-etapas');
    function mostrarEtapas(visivel) {
        App.dom.stepsWrap.hidden = !visivel;
        botaoEtapas.setAttribute('aria-expanded', String(visivel));
        botaoEtapas.classList.toggle('btn--active', visivel);
        const atual = visivel && App.estado.stepEls[indiceDestacado];
        if (atual) atual.scrollIntoView({ block: 'nearest' });
    }
    botaoEtapas.addEventListener('click', () => mostrarEtapas(App.dom.stepsWrap.hidden));

    function destacarManobra(indice) {
        if (typeof indice !== 'number' || indice === indiceDestacado) return;
        const anterior = App.estado.stepEls[indiceDestacado];
        if (anterior) anterior.classList.remove('step--active');
        indiceDestacado = indice;
        const atual = App.estado.stepEls[indice];
        if (atual) {
            atual.classList.add('step--active');
            atual.setAttribute('aria-current', 'step');
            if (anterior) anterior.removeAttribute('aria-current');
        }
    }

    // Fora da rota, o recálculo fica junto do aviso: com o painel recolhido
    // (celular), o botão "Recalcular" do cartão não está à vista.
    function mostrarRecalculo(visivel) {
        if (instrRecalculo.hidden === !visivel) return;
        instrRecalculo.hidden = !visivel;
        instrRecalculoEstado.textContent = '';
    }

    function mostrarInstrucoes(r) {
        mostrarRecalculo(Boolean(r) && r.estado === 'fora-da-rota');
        instrDestino.textContent = tituloInstrucoes();
        montarLista();

        if (!r) {
            instrIcone.textContent = '…';
            instrTexto.textContent = motivoSemInstrucoes;
            instrDistancia.textContent = '';
            instrSeguinte.textContent = '';
            instrAviso.textContent = '';
            return;
        }

        instrIcone.textContent = r.icone || '…';
        // Com a distância em destaque, a frase não a repete.
        const distancia = r.instrucao && r.estado !== 'chegou'
            ? r.distanciaManobraTexto || '' : '';
        instrDistancia.textContent = distancia;
        instrTexto.textContent = distancia && r.textoManobra
            ? maiuscula(r.textoManobra)
            : r.instrucao || r.mensagem || '';
        mostrarRestante(r);
        instrSeguinte.textContent = r.seguinte ? 'Depois: ' + r.seguinte : '';
        instrAviso.textContent = r.instrucao ? (r.mensagem || '') : '';
        painelInstrucoes.classList.toggle('alerta',
            ['fora-da-rota', 'sem-sinal', 'confirmando'].includes(r.estado));
        destacarManobra(r.indiceManobra);

        // Anuncia só quando a manobra muda, não a cada metro.
        const anuncio = r.textoManobra || r.mensagem || '';
        if (instrAnuncio.textContent !== anuncio) instrAnuncio.textContent = anuncio;
    }

    // Cartão: totais antes de sair; durante a navegação, o que falta.
    function mostrarRestante(r) {
        const rota = rotaDoAcompanhadorDestino;
        if (!rota) return;
        let metros = rota.distancia;
        let segundos = rota.duracao;
        const navegando = App.tela.atual === 'navegando';
        if (navegando) {
            // Com sinal ruim a distância não é confiável: fica a última.
            if (!r || typeof r.restanteMetros !== 'number') return;
            metros = r.restanteMetros;
            segundos = rota.duracao * Math.min(1, metros / rota.distancia);
        }
        App.dom.tempo.textContent = App.util.tempo(Math.max(60, segundos));
        App.dom.distancia.textContent = App.util.distanciaCurta(metros);
        $('chegada').textContent = navegando
            ? 'chegada às ' + new Date(Date.now() + segundos * 1000)
                .toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
            : '';
    }

    function alimentarInstrucoes() {
        const acompanhador = acompanhadorAtivo();
        if (!acompanhador) {
            mostrarInstrucoes(null);
            return;
        }
        try {
            mostrarInstrucoes(ultimaLeituraGPS
                ? acompanhador.atualizar(ultimaLeituraGPS)
                : acompanhador.estadoAtual());
        } catch (erro) {
            console.error('Erro ao atualizar as instruções:', erro);
        }
    }

    // ---- Destino livre: rota da posição atual até o destino escolhido ----
    const formBusca = $('destino-busca');
    const campoBusca = $('destino-texto');
    const botaoBuscar = $('destino-buscar');
    const buscaEstado = $('destino-busca-estado');
    const listaResultados = $('destino-resultados');
    const botaoEscolherNoMapa = $('destino-mapa');
    const destinoEstado = $('destino-estado');
    const destinoDetalhe = $('destino-detalhe');
    const destinoCalcular = $('destino-calcular');
    const destinoLimpar = $('destino-limpar');
    const destinoNome = $('destino-nome');
    const rotaResumo = $('rota-resumo');
    const rotaIniciar = $('rota-iniciar');
    const NOME_PONTO = 'Ponto marcado';

    // Só o que muda a decisão de quem vai sair: se a rota ainda serve daqui
    // e o que se perde sem internet. Distância e tempo estão no resumo.
    function descreverRota(rota, recalculadaAgora) {
        const avisos = [];
        if (!recalculadaAgora && ultimaLeituraGPS) {
            const afastamento = window.NavegacaoGPS.distanciaMetros(
                [ultimaLeituraGPS.latitude, ultimaLeituraGPS.longitude],
                [rota.origem.latitude, rota.origem.longitude]);
            if (afastamento > 300) {
                avisos.push('Ela começa a ' + window.InstrucoesNavegacao
                    .formatarDistancia(afastamento) +
                    ' de você. Para sair daqui, toque em "Recalcular".');
            }
        }
        if (!rota.etapas.length) avisos.push('Esta rota não tem etapas de navegação.');
        // Trajeto salvo: quem diz se o mapa está no aparelho é mostrarMapaTrajeto.
        if (!salvoAtual() && rotaSaiDoMapa(rota.coordenadas)) {
            avisos.push('Sem internet, parte do caminho fica sem mapa de fundo.' +
                (trajetos && mapasGuardados ? ' Para levar o mapa, salve o trajeto na estrela.' : ''));
        }
        return avisos.join(' ');
    }

    // Também roda quando a cobertura do mapa chega depois da rota salva.
    function atualizarDetalheRota() {
        const e = rotaDestino && rotaDestino.estadoAtual();
        destinoDetalhe.textContent = e && e.rota
            ? descreverRota(e.rota, e.estado === 'pronta' && e.recalculadaAgora)
            : '';
    }

    function mostrarDestino(e) {
        const problema = ['erro', 'sem-rede', 'aguardando-gps', 'fora-da-cobertura']
            .includes(e.estado);
        destinoNome.textContent = e.destino ? e.destino.nome : 'Destino não marcado';
        destinoCalcular.hidden = !e.destino;
        mostrarCoordenadas(e.destino);
        destinoEstado.classList.toggle('problema', problema);
        destinoEstado.textContent = e.mensagem;
        destinoDetalhe.textContent = e.rota
            ? descreverRota(e.rota, e.estado === 'pronta' && e.recalculadaAgora)
            : '';
        destinoCalcular.disabled = e.estado === 'calculando';
        destinoCalcular.textContent = e.rota ? 'Recalcular' : 'Calcular rota';
        destinoCalcular.classList.toggle('btn--principal', !e.rota);
        rotaIniciar.hidden = !e.rota;
        rotaResumo.hidden = !e.rota;

        // Instruções, cartões, Simular e o alerta de desvio seguem a rota atual.
        const rota = e.rota || null;
        if (rota !== rotaDoAcompanhadorDestino) {
            rotaDoAcompanhadorDestino = rota;
            acompanhadorDestino = null;
            preparoDestino = null;
            if (App.sim.timer) App.sim.parar();
            const coordenadas = rota ? rota.coordenadas.map(([lon, lat]) => [lat, lon]) : [];
            App.estado.pontos = coordenadas;
            if (rota) {
                preparoDestino = window.InstrucoesNavegacao.preparar(rota.etapas, coordenadas);
                acompanhadorDestino = window.InstrucoesNavegacao.criarAcompanhador(preparoDestino);
            }
            if (navegacaoGPS) navegacaoGPS.definirRota(rota ? coordenadas : null);
            alimentarInstrucoes();
        }

        marcarSalvo();

        // Recalcular no caminho não tira a pessoa da navegação.
        const navegando = App.tela.atual === 'navegando' && rota;
        if (!navegando) irPara(rota ? 'rota' : e.destino || problema ? 'destino' : 'inicio');
        mostrarRestante(null);

        if (e.estado === 'pronta' && e.recalculadaAgora) {
            if (navegando) {
                lembrarNavegacao(rota);
                seguirPosicao();
            } else {
                mostrarRotaInteira();
            }
        }
    }

    // Para conferir o ponto e mandar para alguém. Cinco casas: cerca de 1 m.
    const coordenadas = $('coordenadas');
    const coordenadasTexto = $('coordenadas-texto');
    const coordenadasCopiar = $('coordenadas-copiar');

    function mostrarCoordenadas(destino) {
        coordenadas.hidden = !destino;
        coordenadasCopiar.textContent = 'Copiar';
        coordenadasCopiar.hidden = !navigator.clipboard; // só existe em HTTPS
        coordenadasTexto.textContent = destino
            ? destino.latitude.toFixed(5) + ', ' + destino.longitude.toFixed(5) : '';
    }

    coordenadasCopiar.addEventListener('click', () => {
        navigator.clipboard.writeText(coordenadasTexto.textContent).then(
            () => { coordenadasCopiar.textContent = 'Copiado'; },
            () => { coordenadasCopiar.textContent = 'Não foi possível copiar'; });
    });

    function pararDeSeguir() {
        if (navegacaoGPS) navegacaoGPS.pararDeSeguir();
        marcarSeguindo(false);
    }

    // Antes de sair, o trajeto inteiro na parte do mapa que está à vista.
    function mostrarRotaInteira() {
        if (!App.estado.pontos.length) return;
        pararDeSeguir();
        // Sem animação: o Leaflet ignora um enquadramento pedido no meio de outro.
        mapa.fitBounds(L.latLngBounds(App.estado.pontos),
            Object.assign({ animate: false }, App.tela.margens()));
    }

    function mostrarPonto(latLng, zoomMinimo) {
        const zoom = Math.max(mapa.getZoom(), zoomMinimo);
        mapa.fitBounds(L.latLngBounds([latLng]),
            Object.assign({ maxZoom: zoom }, App.tela.margens()));
    }

    // ---- Navegação ----
    // O iPhone pode recarregar a página no meio da viagem: a marca faz a
    // navegação voltar sozinha, só para a mesma rota e por algumas horas.
    const CHAVE_NAVEGANDO = 'offgrid:navegando';
    const VALIDADE_NAVEGANDO_MS = 12 * 60 * 60 * 1000;

    function lembrarNavegacao(rota) {
        try {
            if (rota) {
                localStorage.setItem(CHAVE_NAVEGANDO,
                    JSON.stringify({ rota: rota.criadaEm, desde: Date.now() }));
            } else {
                localStorage.removeItem(CHAVE_NAVEGANDO);
            }
        } catch (erro) {
            console.warn('Não foi possível guardar o estado da navegação:', erro);
        }
    }

    function estavaNavegando(rota) {
        try {
            const marca = JSON.parse(localStorage.getItem(CHAVE_NAVEGANDO));
            return Boolean(marca && rota) && marca.rota === rota.criadaEm &&
                Date.now() - marca.desde < VALIDADE_NAVEGANDO_MS;
        } catch (erro) {
            return false;
        }
    }

    function irPara(tela) {
        App.tela.definir(tela);
        const navegando = tela === 'navegando';
        rotaIniciar.textContent = navegando ? 'Encerrar' : 'Iniciar';
        rotaIniciar.classList.toggle('btn--principal', !navegando);
    }

    function iniciarNavegacao() {
        const rota = rotaDoAcompanhadorDestino;
        if (!rota) return;
        if (App.sim.timer) App.sim.parar();
        lembrarNavegacao(rota);
        mostrarEtapas(false);
        mostrarRestante(null);
        irPara('navegando');
        alimentarInstrucoes();
        seguirPosicao();
    }

    function encerrarNavegacao() {
        lembrarNavegacao(null);
        mostrarEtapas(false);
        irPara('rota');
        mostrarRestante(null);
        mostrarRotaInteira();
    }

    rotaIniciar.addEventListener('click', () => {
        if (App.tela.atual === 'navegando') encerrarNavegacao();
        else iniciarNavegacao();
    });

    let rotaDestino = null;
    let buscaDestino = null;
    try {
        rotaDestino = window.RotaDestino.criar({
            mapa: mapa,
            obterPosicao: () => ultimaLeituraGPS && {
                latitude: ultimaLeituraGPS.latitude,
                longitude: ultimaLeituraGPS.longitude,
                precisao: ultimaLeituraGPS.precisao,
                timestamp: ultimaLeituraGPS.recebidaEm
            },
            aoMudar: mostrarDestino
        });
        buscaDestino = window.BuscaDestino.criar();
    } catch (erroDestino) {
        console.error('Escolha de destino indisponível:', erroDestino);
        destinoEstado.textContent = 'Escolha de destino indisponível nesta página.';
    }

    function fecharBusca(nome) {
        listaResultados.hidden = true;
        listaResultados.textContent = '';
        buscaEstado.textContent = '';
        App.tela.sugerir(false);
        campoBusca.value = nome === NOME_PONTO ? '' : nome;
        campoBusca.blur();
    }

    function escolherDestino(destino) {
        if (!rotaDestino) return;
        fecharBusca(destino.nome);
        const e = rotaDestino.definirDestino(destino);
        if (e.estado === 'destino-definido') {
            // Ponto marcado não tem endereço: as coordenadas o distinguem.
            recentes.adicionar(destino.descricao ? destino
                : Object.assign({}, destino, { descricao: coordenadasTexto.textContent }));
            atualizarRecentes();
            pararDeSeguir();
            mostrarPonto([destino.latitude, destino.longitude], 13);
        }
    }

    // Linha das listas de busca e de trajetos: nome em destaque e detalhe.
    function linhaDeLugar(titulo, detalhe, aoTocar) {
        const botao = document.createElement('button');
        botao.type = 'button';
        botao.className = 'destino-resultado';
        const nome = document.createElement('span');
        nome.className = 'destino-resultado__nome';
        nome.textContent = titulo;
        const descricao = document.createElement('span');
        descricao.className = 'destino-resultado__descricao';
        descricao.textContent = detalhe;
        botao.append(nome, descricao);
        botao.addEventListener('click', aoTocar);
        return botao;
    }

    function mostrarResultados(r) {
        buscaEstado.textContent = r.mensagem;
        buscaEstado.classList.toggle('problema', r.estado === 'erro' || r.estado === 'sem-rede');
        listaResultados.textContent = '';
        r.resultados.forEach(resultado => {
            const item = document.createElement('li');
            item.appendChild(linhaDeLugar(resultado.nome, resultado.descricao,
                () => escolherDestino(resultado)));
            listaResultados.appendChild(item);
        });
        listaResultados.hidden = r.resultados.length === 0;
        mostrarListas();
    }

    formBusca.addEventListener('submit', evento => {
        evento.preventDefault();
        if (!buscaDestino) return;
        // Coordenadas não precisam de busca: funcionam sem internet.
        const ponto = window.BuscaDestino.lerCoordenadas(campoBusca.value);
        if (ponto) {
            escolherDestino(Object.assign({ nome: NOME_PONTO }, ponto));
            return;
        }
        botaoBuscar.disabled = true;
        buscaEstado.classList.remove('problema');
        buscaEstado.textContent = 'Buscando...';
        App.tela.sugerir(true);
        buscaDestino.buscar(campoBusca.value)
            .then(mostrarResultados)
            .finally(() => { botaoBuscar.disabled = false; });
    });

    // ---- Trajetos salvos ----
    const trajetos = window.TrajetosSalvos.criar();
    const botaoSalvar = $('rota-salvar');
    const secaoSalvos = $('salvos');
    const listaSalvos = $('salvos-lista');
    const dialogoTrajeto = $('trajeto');
    const trajetoNome = $('trajeto-nome');
    const trajetoEstado = $('trajeto-estado');
    const trajetoApagar = $('trajeto-apagar');
    let salvos = [];

    function salvoAtual() {
        const rota = rotaDoAcompanhadorDestino;
        return rota && salvos.find(s => s.id === window.TrajetosSalvos.idDaRota(rota));
    }

    function marcarSalvo() {
        const salvo = salvoAtual();
        botaoSalvar.hidden = !trajetos || !rotaDoAcompanhadorDestino;
        botaoSalvar.setAttribute('aria-pressed', String(Boolean(salvo)));
        if (salvo) destinoNome.textContent = salvo.nome;
        mostrarMapaTrajeto();
        atualizarDetalheRota();
    }

    // ---- Mapa do caminho de cada trajeto salvo ----
    const linhaMapa = $('mapa-trajeto');
    const mapaEstado = $('mapa-trajeto-estado');
    const mapaAcao = $('mapa-trajeto-acao');
    const baixando = new Map(); // id do trajeto -> { controle, percentual }
    let falhaMapa = null; // { id, texto } do último download que não terminou

    function mostrarMapaTrajeto() {
        const salvo = salvoAtual();
        linhaMapa.hidden = !salvo || !mapasGuardados;
        if (linhaMapa.hidden) return;
        const atual = baixando.get(salvo.id);
        if (atual) {
            mapaEstado.textContent = 'Baixando o mapa do caminho: ' + atual.percentual + '%';
            mapaAcao.textContent = 'Parar';
            mapaAcao.hidden = false;
            return;
        }
        const s = mapasGuardados.situacao(rotaDoAcompanhadorDestino.coordenadas);
        const completo = s.guardados === s.total;
        mapaAcao.hidden = completo;
        mapaAcao.textContent = s.guardados ? 'Continuar' : 'Baixar';
        mapaEstado.textContent = completo
            ? 'Mapa do caminho baixado.'
            : falhaMapa && falhaMapa.id === salvo.id
                ? falhaMapa.texto
                : s.guardados
                    ? 'Mapa do caminho: ' + percentual(s) + '% baixado.'
                    : 'O mapa do caminho não está neste aparelho.';
    }

    // Nunca arredonda para 100 antes de terminar.
    function percentual(s) {
        return Math.floor(s.guardados / s.total * 100);
    }

    function baixarMapaTrajeto(salvo, rota) {
        const atual = { controle: new AbortController(), percentual: 0 };
        baixando.set(salvo.id, atual);
        falhaMapa = null;
        mostrarMapaTrajeto();
        return mapasGuardados.baixar(rota.coordenadas, {
            sinal: atual.controle.signal,
            aoProgresso: p => {
                if (percentual(p) === atual.percentual) return;
                atual.percentual = percentual(p);
                mostrarMapaTrajeto();
            }
        }).then(r => {
            baixando.delete(salvo.id);
            if (r.estado === 'espaco') {
                falhaMapa = { id: salvo.id, texto: 'Faltou espaço no aparelho para o mapa do caminho.' };
            } else if (r.estado === 'parcial') {
                falhaMapa = { id: salvo.id, texto: 'O download do mapa parou em ' +
                    percentual(r) + '%. Confira a internet.' };
            }
            return trajetos.atualizar(salvo.id, { comMapa: r.estado === 'completo' })
                .catch(() => null) // apagado durante o download
                .then(atualizarSalvos);
        });
    }

    mapaAcao.addEventListener('click', () => {
        const salvo = salvoAtual();
        const atual = baixando.get(salvo.id);
        if (atual) atual.controle.abort();
        else baixarMapaTrajeto(salvo, rotaDoAcompanhadorDestino);
    });

    // Só os trechos que nenhum outro trajeto usa.
    async function apagarTrajeto(id) {
        const rota = await trajetos.abrir(id);
        const atual = baixando.get(id);
        if (atual) atual.controle.abort();
        await trajetos.apagar(id);
        if (!rota || !mapasGuardados) return;
        const outras = await Promise.all((await trajetos.listar()).map(s => trajetos.abrir(s.id)));
        await mapasGuardados.remover(rota.coordenadas,
            outras.filter(Boolean).map(r => r.coordenadas));
    }

    // Com resultados de busca na tela, as outras listas só atrapalhariam.
    function mostrarListas() {
        const buscando = !listaResultados.hidden;
        secaoSalvos.hidden = !salvos.length || buscando;
        secaoRecentes.hidden = !listaRecentes.childElementCount || buscando;
    }

    // ---- Destinos recentes ----
    const recentes = window.DestinosRecentes.criar();
    const secaoRecentes = $('recentes');
    const listaRecentes = $('recentes-lista');

    function atualizarRecentes() {
        listaRecentes.textContent = '';
        recentes.listar().forEach(destino => {
            const item = document.createElement('li');
            item.appendChild(linhaDeLugar(destino.nome, destino.descricao,
                () => escolherDestino(destino)));
            listaRecentes.appendChild(item);
        });
        mostrarListas();
    }
    atualizarRecentes();

    $('recentes-limpar').addEventListener('click', () => {
        recentes.limpar();
        atualizarRecentes();
        campoBusca.focus(); // o botão tocado sumiu
    });

    function atualizarSalvos() {
        if (!trajetos) return Promise.resolve();
        return trajetos.listar().then(lista => {
            salvos = lista;
            listaSalvos.textContent = '';
            salvos.forEach(salvo => {
                const item = document.createElement('li');
                item.appendChild(linhaDeLugar(salvo.nome,
                    App.util.distanciaCurta(salvo.distancia) + ', ' +
                        App.util.tempo(salvo.duracao) + (salvo.comMapa ? ', com mapa' : ''),
                    () => abrirTrajeto(salvo.id)));
                listaSalvos.appendChild(item);
            });
            mostrarListas();
            marcarSalvo();
        }).catch(erro => console.warn('Trajetos salvos indisponíveis:', erro));
    }

    function abrirTrajeto(id) {
        trajetos.abrir(id).catch(() => null).then(rota => {
            const e = rotaDestino.abrir(rota);
            fecharBusca(e.destino ? e.destino.nome : '');
            if (e.estado === 'pronta') mostrarRotaInteira();
        });
    }

    botaoSalvar.addEventListener('click', () => {
        const salvo = salvoAtual();
        const nome = salvo ? salvo.nome : rotaDoAcompanhadorDestino.destino.nome;
        $('trajeto-titulo').textContent = salvo ? 'Trajeto salvo' : 'Salvar trajeto';
        $('trajeto-salvar').textContent = salvo ? 'Salvar nome' : 'Salvar';
        trajetoNome.value = nome === NOME_PONTO ? '' : nome;
        trajetoEstado.textContent = '';
        trajetoApagar.hidden = !salvo;
        $('trajeto-com-mapa-linha').hidden = Boolean(salvo) || !mapasGuardados;
        dialogoTrajeto.showModal();
    });
    $('trajeto-cancelar').addEventListener('click', () => dialogoTrajeto.close());

    // O diálogo só fecha depois de gravar: se falhar, a pessoa fica sabendo.
    function concluirTrajeto(operacao) {
        operacao.then(atualizarSalvos).then(() => dialogoTrajeto.close(), erro => {
            console.error('Trajeto salvo:', erro);
            trajetoEstado.textContent = erro && erro.name === 'QuotaExceededError'
                ? 'Sem espaço no aparelho para guardar este trajeto.'
                : 'Não foi possível guardar a mudança neste aparelho.';
        });
    }

    $('trajeto-form').addEventListener('submit', evento => {
        evento.preventDefault();
        const salvo = salvoAtual();
        concluirTrajeto(salvo
            ? trajetos.atualizar(salvo.id, { nome: trajetoNome.value })
            : salvarTrajeto(rotaDoAcompanhadorDestino));
    });

    function salvarTrajeto(rota) {
        return trajetos.salvar(rota, trajetoNome.value).then(salvo => {
            // Segue sozinho, com o progresso no cartão; o diálogo já pode fechar.
            if (mapasGuardados && $('trajeto-com-mapa').checked) baixarMapaTrajeto(salvo, rota);
        });
    }

    // Apaga só o favorito: a rota continua aberta na tela.
    trajetoApagar.addEventListener('click', () => {
        const nome = rotaDoAcompanhadorDestino.destino.nome;
        concluirTrajeto(apagarTrajeto(salvoAtual().id).then(() => {
            destinoNome.textContent = nome;
        }));
    });

    // As sugestões abrem com o campo e fecham quando a pessoa volta ao mapa.
    campoBusca.addEventListener('focus', () => {
        mostrarListas();
        App.tela.sugerir(true);
        campoBusca.select();
    });
    formBusca.addEventListener('keydown', evento => {
        if (evento.key !== 'Escape') return;
        App.tela.sugerir(false);
        campoBusca.blur();
    });
    mapa.on('dragstart click', () => {
        App.tela.sugerir(false);
        campoBusca.blur();
    });

    // "Escolher no mapa": o próximo toque no mapa define o destino.
    const dicaMapa = $('dica-mapa');
    let escolhendoNoMapa = false;
    function definirModoMapa(ligado) {
        escolhendoNoMapa = ligado;
        dicaMapa.hidden = !ligado;
        document.body.classList.toggle('escolhendo-destino', ligado);
        App.tela.sugerir(false);
        App.tela.medir();
    }

    botaoEscolherNoMapa.addEventListener('click', () => definirModoMapa(true));
    $('dica-mapa-cancelar').addEventListener('click', () => {
        definirModoMapa(false);
        App.dom.btnToggle.focus();
    });

    mapa.on('click', evento => {
        if (!escolhendoNoMapa) return;
        marcarNoMapa(evento.latlng);
    });

    // Dedo parado no mapa, ou botão direito do mouse. Navegando não vale: um
    // toque demorado no suporte trocaria o destino no meio da viagem.
    mapa.on('contextmenu', evento => {
        if (App.tela.atual !== 'navegando') marcarNoMapa(evento.latlng);
    });

    function marcarNoMapa(latlng) {
        definirModoMapa(false);
        escolherDestino({ latitude: latlng.lat, longitude: latlng.lng, nome: NOME_PONTO });
    }

    destinoCalcular.addEventListener('click', () => {
        if (rotaDestino) rotaDestino.calcular();
    });

    instrRecalcular.addEventListener('click', () => {
        if (!rotaDestino) return;
        instrRecalcular.disabled = true;
        instrRecalculoEstado.textContent = 'Calculando...';
        rotaDestino.calcular().then(e => {
            instrRecalculoEstado.textContent = e.estado === 'pronta' ? '' : e.mensagem;
        }).finally(() => { instrRecalcular.disabled = false; });
    });

    destinoLimpar.addEventListener('click', () => {
        if (rotaDestino) rotaDestino.limpar();
        campoBusca.value = '';
        // O botão tocado some; focar o campo abriria o teclado no celular.
        App.dom.btnToggle.focus();
    });

    // ---- Controles da tela ----
    App.tema.init();
    App.tela.init();
    App.dom.btnSim.addEventListener('click', () => {
        App.sim.toggle();
        // No celular a lista cobriria o percurso simulado.
        if (App.sim.timer && App.tela.estreita()) mostrarEtapas(false);
    });

    // O botão de localização aciona o "Centralizar" do próprio navegacao.js,
    // que retoma o acompanhamento; não abre outro GPS.
    function seguirPosicao() {
        const centralizar = mapa.getContainer().querySelector('.botao-centralizar');
        if (!centralizar) return;
        centralizar.click();
        marcarSeguindo(Boolean(ultimaLeituraGPS));
    }
    function marcarSeguindo(seguindo) {
        App.dom.btnGps.setAttribute('aria-pressed', String(seguindo));
    }
    App.dom.btnGps.addEventListener('click', seguirPosicao);
    mapa.on('dragstart', () => marcarSeguindo(false));

    // ---- GPS (único watchPosition, o de navegacao.js) ----
    // Começa sem rota: mostra a posição e serve de origem para o cálculo.
    // A rota entra depois, com definirRota(), quando o destino é calculado.
    const avisoGPS = $('aviso-gps');
    try {
        navegacaoGPS = window.NavegacaoGPS.iniciar({
            mapa: mapa,
            aoAtualizar: function (dados) {
                const mensagens = {
                    aguardando: 'Aguardando permissão e sinal...',
                    indisponivel: 'GPS indisponível neste navegador.',
                    erro: dados.mensagem || 'Erro ao obter localização.',
                    ativo: dados.precisaoInsuficiente
                        ? 'GPS ativo (precisão baixa)'
                        : 'GPS ativo',
                    desvio: 'ATENÇÃO: possível desvio da rota!'
                };

                let texto = mensagens[dados.estado] ||
                    dados.mensagem ||
                    'Estado GPS desconhecido';
                if (dados.estado === 'indisponivel' && dados.mensagem) {
                    texto = dados.mensagem;
                }
                if (typeof dados.precisaoMetros === 'number') {
                    texto += ' | Precisão: ±' + Math.round(dados.precisaoMetros) + ' m';
                }
                if (typeof dados.distanciaRotaMetros === 'number') {
                    texto += ' | Distância da rota: ' +
                        Math.round(dados.distanciaRotaMetros) + ' m';
                }

                App.dom.gps.textContent = texto;
                // Sobre o mapa, só quando falta a posição; o resto está no menu.
                const semPosicao = ['erro', 'indisponivel'].includes(dados.estado);
                avisoGPS.hidden = !semPosicao;
                if (semPosicao) {
                    avisoGPS.textContent = texto;
                    marcarSeguindo(false);
                } else if (typeof dados.seguindo === 'boolean') {
                    marcarSeguindo(dados.seguindo);
                }
                App.dom.gps.setAttribute('aria-live',
                    dados.estado === 'desvio' || dados.estado === 'erro'
                        ? 'assertive' : 'polite');

                if (typeof dados.latitude === 'number') {
                    const primeira = ultimaLeituraGPS === null;
                    ultimaLeituraGPS = {
                        latitude: dados.latitude,
                        longitude: dados.longitude,
                        precisao: dados.precisaoMetros,
                        timestamp: dados.timestamp,
                        recebidaEm: Date.now()
                    };
                    // A rota salva pode ter aparecido antes da posição.
                    if (primeira) atualizarDetalheRota();
                    alimentarInstrucoes();
                } else if (dados.estado === 'erro' && acompanhadorAtivo()) {
                    mostrarInstrucoes(acompanhadorAtivo().marcarSemSinal());
                }
            }
        });
    } catch (erroGPS) {
        App.dom.gps.textContent = 'Não foi possível iniciar o GPS: ' + erroGPS.message;
        console.error('Falha ao iniciar o GPS:', erroGPS);
    }

    // Sem internet, a última rota calculada continua disponível.
    Promise.resolve(mapasGuardados && mapasGuardados.carregar()).then(atualizarSalvos);
    if (rotaDestino) {
        const salva = rotaDestino.restaurar().rota;
        if (salva) {
            fecharBusca(salva.destino.nome);
            if (estavaNavegando(salva)) iniciarNavegacao();
            else mostrarRotaInteira();
        }
    }
})();
