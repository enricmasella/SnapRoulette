package dev.nk.snaproulette;

import java.io.IOException;
import java.io.InputStream;

/**
 * Respuesta que se prepara al empezar a leerla. El WebView lee en un hilo de
 * trabajo, así que ahí se puede esperar al permiso o encoger una foto sin frenar
 * el resto de la página.
 */
final class LazyStream extends InputStream {
    interface Source {
        InputStream open() throws IOException;
    }

    private final Source source;
    private InputStream opened;

    LazyStream(Source source) {
        this.source = source;
    }

    private InputStream stream() throws IOException {
        if (opened == null) {
            try {
                opened = source.open();
            } catch (RuntimeException error) {
                // Permiso retirado o archivo borrado mientras tanto.
                throw new IOException(error);
            }
        }
        return opened;
    }

    @Override
    public int read() throws IOException {
        return stream().read();
    }

    @Override
    public int read(byte[] buffer, int offset, int length) throws IOException {
        return stream().read(buffer, offset, length);
    }

    @Override
    public void close() throws IOException {
        if (opened != null) opened.close();
    }
}
