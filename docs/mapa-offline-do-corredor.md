# Mapa offline do caminho de um trajeto

**Situação:** implementado em `js/mapa-trajeto.js`, junto dos trajetos salvos
(`js/trajetos-salvos.js`).

## Como funciona

Ao salvar um trajeto (estrela no cartão da rota), o app baixa só os pedaços do
mapa (tiles) ao longo dele, em vez do Sudeste inteiro.

1. **Escolha dos tiles.** Quanto mais perto do nível das ruas, mais estreita a
   faixa em volta da rota:

   | Zoom | Distância da rota |
   | --- | --- |
   | 0 a 8 | 30 km |
   | 9 a 11 | 10 km |
   | 12 e 13 | 4 km |
   | 14 | 2 km |

2. **Download.** `PMTiles.getZxy()` lê do `sudeste.pmtiles` só o trecho de cada
   tile, seis por vez, dos zooms afastados para os próximos. Dá para parar e
   continuar depois.
3. **Armazenamento.** Cada tile vira uma resposta 200 no cache `offgrid-mapa-v1`,
   porque o Cache API não aceita as respostas 206 do arquivo original.
   Bibliotecas de `maplibre/` e fontes vão junto.
4. **Uso.** `mapa-fundo.js` lê primeiro o que está guardado, com ou sem internet.
   Sem internet, usa o mapa guardado onde houver e o PNG no resto da área dele.
5. **Limpeza.** Apagar um trajeto remove só os tiles que nenhum outro usa.
   Atualizar o app não apaga nada: o nome do cache fica fora do prefixo que o
   Service Worker limpa.

## Tamanho

O trajeto Juiz de Fora → Ibitipoca (90 km) usa 251 tiles. Bibliotecas e fontes
somam 1,7 MB, uma vez só. O espaço dos tiles ainda precisa ser medido com o
arquivo real do Sudeste: os testes usam um mapa reduzido.

## Decisões

- **Quando baixar:** só quando a pessoa salva o trajeto, com a opção marcada.
  Calcular uma rota não gasta dados com mapa.
- **Troca de versão do mapa:** os tiles guardados continuam valendo. Se o esquema
  dos dados mudar, troca-se o número no nome do cache.

## Em aberto

- **Destino dos PNG:** o botão "Baixar mapa offline" do menu guarda a região da
  primeira viagem. Pode sair quando o mapa dos trajetos estiver validado na
  estrada.
