/**
 * OffGrid — aparência do mapa vetorial (tema claro e escuro)
 *
 * Monta o estilo do MapLibre para tiles no esquema OpenMapTiles. As ruas
 * aparecem conforme a importância e o zoom; o destaque fica para o que ajuda
 * a dirigir: rodovias, números das rodovias, cidades e nomes de ruas.
 *
 * Fontes e dados vêm do próprio app, nunca de outro servidor.
 */
(function (global) {
    'use strict';

    const CORES = {
        claro: {
            fundo: '#f3f1ec', mata: '#d3e4c4', verde: '#dfebd3', urbano: '#e9e6df',
            agua: '#a9cfe8', predio: '#dedad2', limite: '#a79fb3',
            via: '#ffffff', contorno: '#d3cdc1', trilha: '#b9a98c',
            principal: '#fde9b0', contornoPrincipal: '#dcbf77',
            rodovia: '#f9c56b', contornoRodovia: '#d79a3a', trem: '#b5b0a8',
            texto: '#2f3542', textoFraco: '#666d7a', textoAgua: '#4a7f9f', halo: '#ffffff'
        },
        escuro: {
            fundo: '#161a22', mata: '#1a2a22', verde: '#1b2723', urbano: '#1c212b',
            agua: '#17324a', predio: '#222835', limite: '#6a6480',
            via: '#454e5e', contorno: '#11151c', trilha: '#6b614f',
            principal: '#5d5a4b', contornoPrincipal: '#11151c',
            rodovia: '#8f7440', contornoRodovia: '#11151c', trem: '#3b4250',
            texto: '#e4e8f0', textoFraco: '#a2abbc', textoAgua: '#7fb0d0', halo: '#10131a'
        }
    };

    const NOME = ['coalesce', ['get', 'name:pt'], ['get', 'name:latin'], ['get', 'name']];
    const REGULAR = ['noto-regular'];
    const MEDIA = ['noto-medium'];

    // Largura que cresce com o zoom: pares [zoom, pixels].
    function porZoom(pares) {
        return ['interpolate', ['exponential', 1.5], ['zoom']].concat(pares.flat());
    }

    // Cada grupo de vias vira duas linhas: o contorno por baixo e a via por cima.
    const VIAS = [
        { id: 'local', classes: ['minor', 'service'], zoom: 11.5, cor: 'via', borda: 'contorno',
            largura: [[12, 0.6], [14, 2.6], [17, 13], [19, 34]] },
        { id: 'terciaria', classes: ['tertiary'], zoom: 10, cor: 'via', borda: 'contorno',
            largura: [[10, 0.8], [14, 4], [17, 17], [19, 40]] },
        { id: 'principal', classes: ['primary', 'secondary'], zoom: 7, cor: 'principal',
            borda: 'contornoPrincipal', largura: [[7, 0.6], [10, 1.8], [14, 5.5], [17, 21], [19, 46]] },
        { id: 'rodovia', classes: ['motorway', 'trunk'], zoom: 4, cor: 'rodovia',
            borda: 'contornoRodovia', largura: [[4, 0.6], [8, 1.8], [12, 4], [14, 7], [17, 25], [19, 52]] }
    ];

    function filtroClasses(classes) {
        return ['in', ['get', 'class'], ['literal', classes]];
    }

    function camadasVias(c) {
        const contornos = [];
        const preenchimentos = [];
        VIAS.forEach(v => {
            const base = {
                type: 'line', source: 'mapa', 'source-layer': 'transportation',
                minzoom: v.zoom, filter: filtroClasses(v.classes),
                layout: { 'line-cap': 'round', 'line-join': 'round' }
            };
            contornos.push(Object.assign({}, base, {
                id: 'via-' + v.id + '-contorno',
                paint: {
                    'line-color': c[v.borda],
                    'line-width': porZoom(v.largura.map(([z, l]) => [z, l + Math.min(2.4, l * 0.5 + 0.4)]))
                }
            }));
            preenchimentos.push(Object.assign({}, base, {
                id: 'via-' + v.id,
                paint: {
                    'line-color': c[v.cor],
                    'line-width': porZoom(v.largura),
                    // Túnel mais apagado: a via continua, mas não está à vista.
                    'line-opacity': ['case', ['==', ['get', 'brunnel'], 'tunnel'], 0.45, 1]
                }
            }));
        });
        return contornos.concat(preenchimentos);
    }

    function area(id, camada, cor, filtro, extras) {
        return Object.assign({
            id: id, type: 'fill', source: 'mapa', 'source-layer': camada,
            paint: { 'fill-color': cor }
        }, filtro ? { filter: filtro } : {}, extras);
    }

    // Capital de estado ou do país. Os nomes cobrem cidades sem essa marca no
    // OpenStreetMap; a classe "city" evita vilas e bairros homônimos.
    const E_CAPITAL = ['all',
        ['==', ['get', 'class'], 'city'],
        ['any',
            ['match', ['to-number', ['get', 'capital'], 0], [2, 3, 4], true, false],
            ['match', ['coalesce', ['get', 'name'], ''],
                ['Belo Horizonte', 'Rio de Janeiro', 'São Paulo', 'Vitória'], true, false]]];

    function textoLugar(c, id, classes, zoom, zoomMaximo, tamanhos, extras) {
        return Object.assign({
            id: id, type: 'symbol', source: 'mapa', 'source-layer': 'place',
            minzoom: zoom, maxzoom: zoomMaximo, filter: filtroClasses(classes),
            layout: {
                'text-field': NOME, 'text-font': MEDIA, 'text-max-width': 8,
                'text-size': ['interpolate', ['linear'], ['zoom']].concat(tamanhos.flat()),
                // Lugares mais importantes têm prioridade quando não cabem todos.
                'symbol-sort-key': ['coalesce', ['get', 'rank'], 99]
            },
            paint: { 'text-color': c.texto, 'text-halo-color': c.halo, 'text-halo-width': 1.6 }
        }, extras);
    }

    /**
     * opcoes: { tema: 'claro' | 'escuro', fonte, urlFontes }
     * fonte: de onde vêm os tiles ({ tiles, maxzoom, bounds } do MapLibre).
     * urlFontes termina em barra e aponta para a pasta das fontes.
     */
    function criar(opcoes) {
        const c = CORES[opcoes.tema] || CORES.claro;
        return {
            version: 8,
            glyphs: opcoes.urlFontes + '{fontstack}/{range}.pbf',
            sources: { mapa: Object.assign({ type: 'vector' }, opcoes.fonte) },
            layers: [].concat(
                { id: 'fundo', type: 'background', paint: { 'background-color': c.fundo } },
                area('urbano', 'landuse', c.urbano,
                    filtroClasses(['residential', 'suburb', 'neighbourhood', 'commercial', 'industrial', 'retail'])),
                area('verde', 'landcover', c.verde, filtroClasses(['grass', 'farmland', 'wetland']),
                    { paint: { 'fill-color': c.verde, 'fill-opacity': 0.7 } }),
                area('mata', 'landcover', c.mata, filtroClasses(['wood'])),
                area('parque', 'park', c.mata, null, { paint: { 'fill-color': c.mata, 'fill-opacity': 0.5 } }),
                area('agua', 'water', c.agua, ['!=', ['get', 'brunnel'], 'tunnel']),
                {
                    id: 'rio', type: 'line', source: 'mapa', 'source-layer': 'waterway', minzoom: 8,
                    filter: ['!=', ['get', 'brunnel'], 'tunnel'],
                    paint: { 'line-color': c.agua, 'line-width': porZoom([[8, 0.6], [14, 2], [18, 8]]) }
                },
                area('predio', 'building', c.predio, null, { minzoom: 14.5 }),
                {
                    id: 'trem', type: 'line', source: 'mapa', 'source-layer': 'transportation', minzoom: 10,
                    filter: filtroClasses(['rail', 'transit']),
                    paint: { 'line-color': c.trem, 'line-width': porZoom([[10, 0.6], [14, 1.4], [18, 4]]) }
                },
                {
                    id: 'trilha', type: 'line', source: 'mapa', 'source-layer': 'transportation', minzoom: 13,
                    filter: filtroClasses(['path', 'track']),
                    paint: {
                        'line-color': c.trilha, 'line-dasharray': [2, 1.5],
                        'line-width': porZoom([[13, 0.8], [16, 1.8], [19, 4]])
                    }
                },
                camadasVias(c),
                {
                    id: 'limite-estado', type: 'line', source: 'mapa', 'source-layer': 'boundary',
                    filter: ['all', ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
                    paint: {
                        'line-color': c.limite, 'line-dasharray': [4, 2],
                        'line-width': porZoom([[4, 0.8], [12, 2]])
                    }
                },
                {
                    id: 'nome-via', type: 'symbol', source: 'mapa', 'source-layer': 'transportation_name',
                    minzoom: 13, filter: ['has', 'name'],
                    layout: {
                        'symbol-placement': 'line', 'text-field': NOME, 'text-font': REGULAR,
                        'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10.5, 17, 14],
                        'symbol-spacing': 320
                    },
                    paint: { 'text-color': c.textoFraco, 'text-halo-color': c.halo, 'text-halo-width': 1.4 }
                },
                {
                    // Número da rodovia (BR-040, MG-353), o que está nas placas.
                    id: 'numero-rodovia', type: 'symbol', source: 'mapa',
                    'source-layer': 'transportation_name', minzoom: 7,
                    filter: ['all', ['has', 'ref'],
                        filtroClasses(['motorway', 'trunk', 'primary', 'secondary'])],
                    layout: {
                        'symbol-placement': 'line', 'symbol-spacing': 420,
                        'text-rotation-alignment': 'viewport', 'text-field': ['get', 'ref'],
                        'text-font': MEDIA, 'text-size': 11, 'text-padding': 12
                    },
                    paint: { 'text-color': c.texto, 'text-halo-color': c.halo, 'text-halo-width': 2.4 }
                },
                {
                    id: 'nome-agua', type: 'symbol', source: 'mapa', 'source-layer': 'water_name', minzoom: 9,
                    layout: { 'text-field': NOME, 'text-font': REGULAR, 'text-size': 12, 'text-max-width': 7 },
                    paint: { 'text-color': c.textoAgua, 'text-halo-color': c.halo, 'text-halo-width': 1.2 }
                },
                textoLugar(c, 'nome-bairro', ['suburb', 'quarter', 'neighbourhood', 'hamlet'], 12, 17,
                    [[12, 11], [16, 14]],
                    { paint: { 'text-color': c.textoFraco, 'text-halo-color': c.halo, 'text-halo-width': 1.4 } }),
                textoLugar(c, 'nome-vila', ['village'], 9.5, 16, [[9, 11], [14, 15]]),
                textoLugar(c, 'nome-cidade-pequena', ['town'], 7, 15, [[7, 11], [13, 17]]),
                textoLugar(c, 'nome-cidade', ['city'], 3, 15, [[4, 12], [8, 15], [13, 22]],
                    { filter: ['all', filtroClasses(['city']), ['!', E_CAPITAL]] }),
                // Por último: a camada de cima escolhe lugar primeiro. Sem isto,
                // Vila Velha tomava o lugar de Vitória.
                textoLugar(c, 'nome-capital', ['city'], 3, 15, [[4, 13.5], [8, 17], [13, 23]],
                    { filter: E_CAPITAL })
            )
        };
    }

    global.EstiloMapa = Object.freeze({ criar: criar });
})(window);
