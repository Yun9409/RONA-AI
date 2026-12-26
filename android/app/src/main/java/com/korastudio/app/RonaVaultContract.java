package com.korastudio.app;

import android.content.Context;

import java.io.File;

/**
 * Shared storage Vault constants and directory helpers across RONA Android modules.
 */
public final class RonaVaultContract {
    public static final String GALLERY_QUEUE_DIR = "kora_browser_gallery";
    public static final String RONA_VAULT_DIR = "rona_vault";
    public static final String LEGACY_KORA_VAULT_DIR = "kora_vault";
    public static final String KORA_VAULT_DIR = RONA_VAULT_DIR;
    public static final String KORA_VAULT_GALLERY_SUBDIR = "gallery";
    public static final String KORA_VAULT_GAMES_SUBDIR = "games";
    public static final String KORA_VAULT_SD_MODELS_SUBDIR = "sd_models";
    public static final String KORA_VAULT_LLM_MODELS_SUBDIR = "llm_models";
    public static final String KORA_VAULT_MODULES_SUBDIR = "modules";
    public static final String KORA_VAULT_MEDIA_SUBDIR = "media";
    public static final String KORA_VAULT_ASR_MODELS_SUBDIR = "asr_models";
    public static final String KORA_VAULT_VOICE_MODELS_SUBDIR = "voice_models";

    public static final String PREFS_GALLERY_SYNC = "kora_gallery_sync_state";
    public static final String KEY_DOWNLOADED_HASHES = "downloaded_hashes";
    public static final String KEY_TOMBSTONE_IDS = "tombstone_ids";
    public static final String KEY_TOMBSTONE_HASHES = "tombstone_hashes";
    public static final String KEY_TOMBSTONE_FILE_KEYS = "tombstone_file_keys";

    private RonaVaultContract() {}

    public static void ensureNoMediaSilent(File dir) {
        if (dir == null) return;
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        if (!dir.isDirectory()) return;
        File nomedia = new File(dir, ".nomedia");
        try {
            if (!nomedia.exists()) {
                //noinspection ResultOfMethodCallIgnored
                nomedia.createNewFile();
            }
        } catch (Throwable ignored) {
            // Best-effort .nomedia sentinel
        }
    }

    public static File getKoraVaultRoot(Context ctx) {
        if (ctx == null) return null;
        File ext = ctx.getExternalFilesDir(null);
        File base = ext != null ? ext : ctx.getFilesDir();
        if (base == null) return null;
        File root = new File(base, KORA_VAULT_DIR);
        ensureNoMediaSilent(root);
        return root;
    }

    public static File getKoraVaultSubDir(Context ctx, String subDir) {
        File root = getKoraVaultRoot(ctx);
        if (root == null) return null;
        File sub = new File(root, subDir);
        ensureNoMediaSilent(sub);
        return sub;
    }

    public static File getLegacyKoraVaultRoot(Context ctx) {
        if (ctx == null) return null;
        File ext = ctx.getExternalFilesDir(null);
        File base = ext != null ? ext : ctx.getFilesDir();
        if (base == null) return null;
        File legacyRoot = new File(base, LEGACY_KORA_VAULT_DIR);
        if (!legacyRoot.isDirectory()) return null;
        ensureNoMediaSilent(legacyRoot);
        return legacyRoot;
    }

    public static File getLegacyKoraVaultSubDir(Context ctx, String subDir) {
        File legacyRoot = getLegacyKoraVaultRoot(ctx);
        if (legacyRoot == null) return null;
        File sub = new File(legacyRoot, subDir);
        if (!sub.isDirectory()) return null;
        ensureNoMediaSilent(sub);
        return sub;
    }
}
