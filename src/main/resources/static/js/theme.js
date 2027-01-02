/* ============================================================
   theme.js — tema claro, escuro ou automático (o do aparelho).
   A classe "light" em <body> troca as cores da página; o mapa de
   fundo acompanha. Sem escolha salva, vale o automático.
   O começo de index.html aplica a mesma regra antes de desenhar.
   ============================================================ */

App.tema = {
    CHAVE: "tema",
    escolha: "auto", // "auto" | "light" | "dark"

    lerEscolha() {
        try {
            const salvo = localStorage.getItem(this.CHAVE);
            return salvo === "light" || salvo === "dark" ? salvo : "auto";
        } catch (_) {
            return "auto";
        }
    },

    escolher(escolha) {
        this.escolha = escolha;
        try {
            if (escolha === "auto") localStorage.removeItem(this.CHAVE);
            else localStorage.setItem(this.CHAVE, escolha);
        } catch (_) {}
        this.aplicar();
    },

    aplicar() {
        const claro =
            this.escolha === "auto"
                ? this.aparelhoClaro.matches
                : this.escolha === "light";
        document.body.classList.toggle("light", claro);
        this.colorirBarra();
        if (App.fundo) App.fundo.aplicarTema();
    },

    /* Barra do navegador no celular com a mesma cor dos cartões. */
    colorirBarra() {
        const meta = document.querySelector('meta[name="theme-color"]');
        const cor = getComputedStyle(document.body)
            .getPropertyValue("--surface")
            .trim();
        if (meta && cor) meta.setAttribute("content", cor);
    },

    init() {
        this.aparelhoClaro = window.matchMedia("(prefers-color-scheme: light)");
        // O aparelho pode trocar sozinho ao anoitecer, com o app aberto.
        this.aparelhoClaro.addEventListener("change", () => this.aplicar());

        this.escolha = this.lerEscolha();
        App.dom.temas.forEach((opcao) => {
            opcao.checked = opcao.value === this.escolha;
            opcao.addEventListener("change", () => this.escolher(opcao.value));
        });
        this.aplicar();
    },
};
