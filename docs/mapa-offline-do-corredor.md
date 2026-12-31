# Proposta: mapa offline do corredor da rota

**Situação:** proposta, ainda não implementada.

## O que falta

Com internet, o fundo cobre todo o Sudeste (mapa vetorial). Sem internet, só a
região da primeira viagem, que é o que o botão "Baixar mapa offline" guarda. Quem
sai de Juiz de Fora para Ouro Preto perde o fundo no caminho se ficar sem sinal.
A linha da rota, o GPS e as instruções continuam.

## Ideia

Baixar só os tiles ao longo da rota calculada, em vez da região inteira.

1. **Escolher os tiles.** Dos zooms 0 a 8, os que cobrem a rota inteira (visão
   geral). Dos zooms 9 a 14, os que passam a até 2 km da linha.
2. **Baixar um a um** com `PMTiles.getZxy()`, que lê do `sudeste.pmtiles` só o
   trecho de cada tile.
3. **Guardar como resposta 200** no Cache API, com endereço próprio
   (`/mapas-offline/{versao}/{z}/{x}/{y}`). O Cache API não aceita as respostas
   206 do arquivo original, por isso a cópia é por tile.
4. **Ler primeiro do cache.** O protocolo de `mapa-fundo.js` procura o tile
   guardado antes de pedir à rede.
5. **Guardar também** as bibliotecas de `maplibre/` e as fontes, que hoje só
   entram no cache quando são usadas.

## Tamanho estimado

Um tile de zoom 14 tem cerca de 2,3 km de lado nesta latitude. Uma rota de 216 km
pede em torno de 400 desses, mais os de zoom menor. O arquivo do Sudeste tem
840 MB para 684 mil tiles, pouco mais de 1 KB em média, mas os urbanos são bem
maiores. A expectativa é de poucos MB por rota, a confirmar medindo rotas reais.

## Decisões em aberto

- **Quando baixar:** ao calcular a rota, ou só quando a pessoa pedir (consumo de
  dados).
- **Quantas rotas guardar:** só a última, como a rota salva, ou várias.
- **Troca de versão do mapa:** o `ETag` muda; os tiles guardados podem continuar
  valendo até a rota ser recalculada.
- **Destino dos PNG:** com o corredor pronto, os tiles PNG e o botão atual podem
  sair.

O `download-mapa.js` já tem fila, tentativas, cancelamento e retomada, e serve de
base.
