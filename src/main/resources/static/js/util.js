/* ============================================================
   util.js — distância e tempo como aparecem na tela
   (a distância até a manobra, arredondada para quem dirige, é de
   instrucoes.js)
   ============================================================ */

App.util = {
    distanciaCurta(metros) {
        return metros >= 1000
            ? (metros / 1000).toFixed(1).replace(".", ",") + " km"
            : Math.round(metros) + " m";
    },

    tempo(segundos) {
        const min = Math.round(segundos / 60);
        const h = Math.floor(min / 60);
        const m = min % 60;
        return h > 0 ? `${h} h ${m} min` : `${m} min`;
    },
};
