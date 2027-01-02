/* ============================================================
   config.js — estado compartilhado pelos módulos da tela
   Define window.App, usado por tela.js, theme.js, simulation.js,
   util.js e novo-app.js, que preenche os elementos da página.
   ============================================================ */

window.App = window.App || {};

App.estado = {
    mapa: null,
    pontos: [], // rota até o destino como [[lat,lng], ...] (vazia sem destino)
    stepEls: [], // elementos <li> das instruções
};

App.dom = {};
