import com.sun.net.httpserver.HttpExchange;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * /mapas/arquivo.pmtiles — mapa de fundo vetorial, entregue aos pedaços.
 *
 * O arquivo tem centenas de MB e fica fora do jar e do Git, na pasta de
 * MAPAS_DIR (padrão: ./mapas). O navegador pede só os trechos que a tela
 * mostra (cabeçalho Range, resposta 206). Em produção o Caddy atende este
 * caminho antes de chegar aqui; esta classe serve o desenvolvimento local.
 */
public final class ServidorMapas {

    private static final Pattern CAMINHO =
            Pattern.compile("^/mapas/([a-z0-9][a-z0-9_-]{0,63}\\.pmtiles)$");
    private static final Pattern INTERVALO = Pattern.compile("^bytes=(\\d{1,15})-(\\d{0,15})$");
    private static final int TAMANHO_BUFFER = 64 * 1024;

    private final Path pasta;

    private ServidorMapas(Path pasta) {
        this.pasta = pasta;
    }

    static ServidorMapas doAmbiente() {
        return new ServidorMapas(Path.of(System.getenv().getOrDefault("MAPAS_DIR", "mapas")));
    }

    void atender(HttpExchange requisicao) throws IOException {
        try (requisicao) {
            if (!requisicao.getRequestMethod().equals("GET")) {
                requisicao.getResponseHeaders().set("Allow", "GET");
                requisicao.sendResponseHeaders(405, -1);
                return;
            }

            // O padrão não aceita barras nem "..": só arquivos da própria pasta.
            Matcher caminho = CAMINHO.matcher(requisicao.getRequestURI().getPath());
            Path arquivo = caminho.matches() ? pasta.resolve(caminho.group(1)) : null;
            if (arquivo == null || !Files.isRegularFile(arquivo)) {
                requisicao.sendResponseHeaders(404, -1);
                return;
            }

            try (FileChannel canal = FileChannel.open(arquivo, StandardOpenOption.READ)) {
                enviar(requisicao, canal, Files.getLastModifiedTime(arquivo).toMillis());
            }
        }
    }

    private static void enviar(HttpExchange requisicao, FileChannel canal, long modificadoEm)
            throws IOException {
        long tamanho = canal.size();
        var cabecalhos = requisicao.getResponseHeaders();
        cabecalhos.set("Content-Type", "application/octet-stream");
        cabecalhos.set("Accept-Ranges", "bytes");
        // Muda quando o mapa é trocado: o leitor percebe e recomeça.
        cabecalhos.set("ETag", "\"" + Long.toHexString(modificadoEm) + "-"
                + Long.toHexString(tamanho) + "\"");

        long inicio = 0;
        long fim = tamanho - 1;
        int status = 200;
        String pedido = requisicao.getRequestHeaders().getFirst("Range");
        Matcher intervalo = pedido == null ? null : INTERVALO.matcher(pedido.trim());
        // Range em formato que não atendemos (vários trechos, final do arquivo)
        // é ignorado, como a especificação permite: responde o arquivo inteiro.
        if (intervalo != null && intervalo.matches()) {
            inicio = Long.parseLong(intervalo.group(1));
            if (!intervalo.group(2).isEmpty()) {
                fim = Math.min(fim, Long.parseLong(intervalo.group(2)));
            }
            if (inicio >= tamanho || fim < inicio) {
                cabecalhos.set("Content-Range", "bytes */" + tamanho);
                requisicao.sendResponseHeaders(416, -1);
                return;
            }
            status = 206;
            cabecalhos.set("Content-Range", "bytes " + inicio + "-" + fim + "/" + tamanho);
        }

        long restante = fim - inicio + 1;
        requisicao.sendResponseHeaders(status, restante == 0 ? -1 : restante);
        ByteBuffer buffer = ByteBuffer.allocate(TAMANHO_BUFFER);
        long posicao = inicio;
        try (OutputStream saida = requisicao.getResponseBody()) {
            while (restante > 0) {
                buffer.clear().limit((int) Math.min(buffer.capacity(), restante));
                int lidos = canal.read(buffer, posicao);
                if (lidos < 0) {
                    return;
                }
                saida.write(buffer.array(), 0, lidos);
                posicao += lidos;
                restante -= lidos;
            }
        }
    }
}
