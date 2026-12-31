/* ============================================================
   theme.js — alternância de tema claro/escuro.
   Como o tema agora afeta o mapa inteiro (fundo + cores),
   ao trocar recolorimos a rota e o marcador de GPS.
   ============================================================ */

App.tema = {
    aplicar(claro) {
        document.body.classList.toggle("light", claro);
        try {
            localStorage.setItem("tema", claro ? "light" : "dark");
        } catch (_) {}
        this.recolorir();
    },

    /* Reaplica as cores dependentes do tema nos elementos do mapa. */
    recolorir() {
        if (App.rota && App.rota.linha) {
            App.rota.linha.setStyle({ color: App.mapa.corRota() });
        }
        if (App.gps && App.gps.marcador) {
            App.gps.marcador.setStyle({ fillColor: App.mapa.corGps() });
        }
        this.colorirBarra();
        if (App.fundo) App.fundo.aplicarTema();
    },

    /* Barra do navegador no celular com a mesma cor do cabeçalho. */
    colorirBarra() {
        const meta = document.querySelector('meta[name="theme-color"]');
        const cor = getComputedStyle(document.body)
            .getPropertyValue("--surface")
            .trim();
        if (meta && cor) meta.setAttribute("content", cor);
    },

    init() {
        let salvo = "dark";
        try {
            salvo = localStorage.getItem("tema") || "dark";
        } catch (_) {}
        document.body.classList.toggle("light", salvo === "light");
        this.colorirBarra();

        App.dom.btnTema.addEventListener("click", () =>
            this.aplicar(!document.body.classList.contains("light"))
        );
    },
};
