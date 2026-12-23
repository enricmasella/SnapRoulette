package dev.nk.snaproulette;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;

/** Permiso para leer la galería, con los nombres que entiende la web. */
final class PhotoAccess {
    static final String ALL = "all";
    /** Android 14 deja dar permiso solo a unas cuantas fotos. */
    static final String SOME = "some";
    static final String DENIED = "denied";
    /** Android ya no enseña la pregunta: hay que ir a los ajustes. */
    static final String BLOCKED = "blocked";

    private static final int REQUEST = 1;
    /** Nadie contesta a un diálogo tan deprisa: si vuelve antes, no se ha enseñado. */
    private static final long INSTANT_MS = 350;
    private static final String REFUSED = "refused";

    private final Activity activity;
    private final List<CompletableFuture<String>> waiting = new ArrayList<>();
    private final SharedPreferences memory;
    private long askedAt;
    private boolean couldAskAgain;

    PhotoAccess(Activity activity) {
        this.activity = activity;
        memory = activity.getPreferences(Context.MODE_PRIVATE);
    }

    private static String[] permissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            return new String[] {
                Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VIDEO,
                Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED,
            };
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return new String[] {
                Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO,
            };
        }
        return new String[] {Manifest.permission.READ_EXTERNAL_STORAGE};
    }

    private boolean has(String permission) {
        return activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    String current() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return has(Manifest.permission.READ_EXTERNAL_STORAGE) ? ALL : DENIED;
        }
        if (has(Manifest.permission.READ_MEDIA_IMAGES)
                && has(Manifest.permission.READ_MEDIA_VIDEO)) {
            return ALL;
        }
        boolean some =
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                        && has(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED);
        return some ? SOME : DENIED;
    }

    /** Pide el permiso. Se puede llamar desde cualquier hilo menos el principal. */
    CompletableFuture<String> ask() {
        CompletableFuture<String> answer = new CompletableFuture<>();
        activity.runOnUiThread(
                () -> {
                    if (ALL.equals(current())) {
                        answer.complete(ALL);
                        return;
                    }
                    waiting.add(answer);
                    if (waiting.size() > 1) return; // la pregunta ya está en pantalla
                    couldAskAgain = canExplain();
                    askedAt = SystemClock.elapsedRealtime();
                    activity.requestPermissions(permissions(), REQUEST);
                });
        return answer;
    }

    /** Android lo permite tras la primera negativa y lo retira con la definitiva. */
    private boolean canExplain() {
        return activity.shouldShowRequestPermissionRationale(permissions()[0]);
    }

    void onResult(int requestCode) {
        if (requestCode != REQUEST) return;
        String access = current();
        if (DENIED.equals(access) && !canExplain()) {
            // Cerrar la pregunta sin contestar también acaba aquí, y esa sí se repite.
            boolean instant = SystemClock.elapsedRealtime() - askedAt < INSTANT_MS;
            boolean refused = couldAskAgain || instant || memory.getBoolean(REFUSED, false);
            if (refused) access = BLOCKED;
        }
        memory.edit().putBoolean(REFUSED, BLOCKED.equals(access)).apply();
        settle(access);
    }

    /** Si la pantalla se cierra con la pregunta a medias, nadie se queda esperando. */
    void settle(String access) {
        List<CompletableFuture<String>> answers = new ArrayList<>(waiting);
        waiting.clear();
        for (CompletableFuture<String> answer : answers) answer.complete(access);
    }
}
