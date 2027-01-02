/* ============================================================
   tela.js — o que aparece sobre o mapa em cada momento.

   Telas (atributo data-tela de #app; o CSS decide o que mostrar):
   - inicio: só a busca;
   - destino: lugar escolhido, ainda sem rota;
   - rota: trajeto inteiro à vista, antes de sair;
   - navegando: instrução em cima, tempo restante embaixo.

   Também cuida do menu, das sugestões da busca e da parte do mapa
   que os cartões cobrem. Não cria mapa nem GPS.
   ============================================================ */

App.tela = {
    atual: "inicio",

    init() {
        const { btnToggle, menu, menuFechar } = App.dom;
        btnToggle.addEventListener("click", () => menu.showModal());
        menuFechar.addEventListener("click", () => menu.close());
        // O fundo escurecido pertence ao próprio <dialog>.
        menu.addEventListener("click", (e) => {
            if (e.target === menu && !this.dentro(menu, e)) menu.close();
        });

        if (typeof ResizeObserver === "function") {
            new ResizeObserver(() => this.medir()).observe(App.dom.cartao);
        }
        window.addEventListener("resize", () => this.medir());
        this.medir();
    },

    dentro(elemento, { clientX, clientY }) {
        const r = elemento.getBoundingClientRect();
        return (
            clientX >= r.left &&
            clientX <= r.right &&
            clientY >= r.top &&
            clientY <= r.bottom
        );
    },

    definir(nome) {
        this.atual = nome;
        App.dom.app.dataset.tela = nome;
        App.dom.cartao.hidden = nome === "inicio";
        this.medir();
    },

    /* Lista sob a busca: resultados e "Escolher no mapa". */
    sugerir(visivel) {
        App.dom.sugestoes.hidden = !visivel;
    },

    /* Celular: cartão embaixo. Telas largas: coluna à esquerda (tela.css). */
    estreita() {
        return window.matchMedia("(max-width: 760px)").matches;
    },

    /* Créditos do mapa e botão de localização ficam acima do cartão. */
    medir() {
        const { app, cartao } = App.dom;
        const altura = this.estreita() ? cartao.offsetHeight : 0;
        app.style.setProperty("--baixo", altura + "px");
    },

    /* Espaço coberto em cada lado, para enquadrar a rota na parte visível. */
    margens() {
        const folga = 36;
        const { topo, cartao } = App.dom;
        return this.estreita()
            ? {
                  paddingTopLeft: [folga, topo.offsetHeight + folga],
                  paddingBottomRight: [folga, cartao.offsetHeight + folga],
              }
            : {
                  paddingTopLeft: [
                      topo.getBoundingClientRect().right + folga,
                      folga,
                  ],
                  paddingBottomRight: [folga * 2, folga],
              };
    },
};
