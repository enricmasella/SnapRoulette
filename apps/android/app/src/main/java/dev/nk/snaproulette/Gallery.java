package dev.nk.snaproulette;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.net.Uri;
import android.provider.MediaStore;
import android.provider.MediaStore.Files.FileColumns;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Lee la galería del móvil. Solo entrega lo que la web pide por su número. */
final class Gallery {
    /** Lado mayor de la foto que sale de aquí; la web la vuelve a encoger al subirla. */
    private static final int MAX_SIDE = 1600;
    private static final int QUALITY = 92;
    /** Lo mismo que acepta el servidor por archivo. */
    private static final long MAX_BYTES = 20_000_000;
    /** De sobra para sortear, y la lista sigue siendo ligera. */
    private static final int MAX_ENTRIES = 5_000;
    /** Por debajo suelen ser iconos y pegatinas, no fotos. */
    private static final int MIN_WIDTH = 320;

    private final ContentResolver resolver;

    Gallery(ContentResolver resolver) {
        this.resolver = resolver;
    }

    /** Una muestra al azar de la galería: `[{id, kind}]`. */
    JSONArray list(boolean photos, boolean videos) {
        List<String> kinds = new ArrayList<>();
        if (photos) kinds.add(FileColumns.MEDIA_TYPE + "=" + FileColumns.MEDIA_TYPE_IMAGE);
        if (videos) kinds.add(FileColumns.MEDIA_TYPE + "=" + FileColumns.MEDIA_TYPE_VIDEO);
        List<JSONObject> entries = new ArrayList<>();
        String[] columns = {
            FileColumns._ID,
            FileColumns.MEDIA_TYPE,
            FileColumns.SIZE,
            FileColumns.MIME_TYPE,
            MediaStore.MediaColumns.WIDTH,
        };
        Uri files = MediaStore.Files.getContentUri("external");
        try (Cursor cursor =
                resolver.query(files, columns, String.join(" OR ", kinds), null, null)) {
            while (cursor != null && cursor.moveToNext()) {
                boolean video = cursor.getInt(1) == FileColumns.MEDIA_TYPE_VIDEO;
                // Los GIF y los vídeos suben enteros; el resto se encoge.
                boolean whole = video || "image/gif".equals(cursor.getString(3));
                long size = cursor.getLong(2);
                int width = cursor.getInt(4);
                if (size <= 0 || (whole && size > MAX_BYTES)) continue;
                if (!video && width > 0 && width < MIN_WIDTH) continue;
                entries.add(
                        new JSONObject()
                                .put("id", cursor.getString(0))
                                .put("kind", video ? "video" : "photo"));
            }
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        Collections.shuffle(entries);
        return new JSONArray(entries.subList(0, Math.min(entries.size(), MAX_ENTRIES)));
    }

    static Uri uriOf(boolean video, long id) {
        Uri table =
                video
                        ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                        : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        return ContentUris.withAppendedId(table, id);
    }

    /** Tipo con el que `open` entrega el archivo. */
    String typeOf(boolean video, long id) {
        String type = resolver.getType(uriOf(video, id));
        if (video) return type != null ? type : "video/mp4";
        return "image/gif".equals(type) ? type : "image/jpeg";
    }

    InputStream open(boolean video, long id) throws IOException {
        Uri uri = uriOf(video, id);
        if (video || "image/gif".equals(resolver.getType(uri))) {
            InputStream stream = resolver.openInputStream(uri);
            if (stream == null) throw new FileNotFoundException(uri.toString());
            return stream;
        }
        return shrink(uri);
    }

    /** Endereza la foto, la encoge y la pasa a JPEG: así también valen las HEIC. */
    private InputStream shrink(Uri uri) throws IOException {
        Bitmap bitmap =
                ImageDecoder.decodeBitmap(
                        ImageDecoder.createSource(resolver, uri),
                        (decoder, info, source) -> {
                            int width = info.getSize().getWidth();
                            int height = info.getSize().getHeight();
                            float scale = Math.min(1f, (float) MAX_SIDE / Math.max(width, height));
                            decoder.setTargetSize(
                                    Math.max(1, Math.round(width * scale)),
                                    Math.max(1, Math.round(height * scale)));
                            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                        });
        try {
            ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, jpeg);
            return new ByteArrayInputStream(jpeg.toByteArray());
        } finally {
            bitmap.recycle();
        }
    }
}
