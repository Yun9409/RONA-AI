package com.korastudio.app

import android.app.ActivityManager
import android.content.Context
import android.os.StatFs
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.StandardCharsets
import java.text.Normalizer
import java.util.ArrayDeque
import java.util.Locale
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Independent Android ARM64 on-device Qwen3-TTS engine powered by audio.cpp v0.9.9 CLI
 * (`libaudiocpp_cli.so` packaged in `nativeLibraryDir` for Android 10+ W^X compliance).
 *
 * Models are stored under app-private `filesDir/models/audio/`.
 * Each synthesis runs a bounded one-shot subprocess and terminates immediately after completion
 * or model switch so local chat models do not suffer RAM contention.
 */
class KoraQwen3TtsEngine(context: Context) {

    data class ModelSpec(
        val id: String,
        val name: String,
        val variant: String, // "base" | "voicedesign" | "customvoice"
        val uiScope: String, // "main" | "voice_create"
        val fileName: String,
        val url: String,
        val sizeHint: String,
        val minBytes: Long,
        val recommended: Boolean,
        val description: String,
        val expectedBytes: Long = minBytes
    )

    data class CustomSpeakerSpec(
        val id: String,
        val apiId: String
    )

    data class SynthesisResult(
        val wavBytes: ByteArray,
        val sampleRate: Int,
        val durationSec: Double,
        val modelId: String,
        val speaker: String? = null,
        val resolvedRefPath: String? = null
    )

    interface DownloadProgressListener {
        fun onProgress(
            modelId: String,
            phase: String,
            percent: Int,
            downloadedMb: Double,
            totalMb: Double,
            fileName: String
        )
    }

    interface SynthesisProgressListener {
        fun onProgress(modelId: String, phase: String, elapsedSec: Int, detail: String)
    }

    companion object {
        private const val TAG = "KoraQwen3Tts"
        private const val NATIVE_CLI_SO = "libaudiocpp_cli.so"
        private const val MODELS_SUBDIR = "models/audio"
        private const val DEFAULT_SAMPLE_RATE = 24000
        private const val LOG_TAIL_MAX_LINES = 50
        private const val CLI_TIMEOUT_SECONDS = 420L
        private const val CLI_TRUE_STALL_TIMEOUT_MS = 120_000L
        private const val CLI_UNREADABLE_CPU_STALL_MS = 270_000L
        private const val CPU_PROBE_INTERVAL_MS = 3_000L
        private const val VOXCPM2_DEFAULT_INFERENCE_STEPS = 6
        private const val VOXCPM2_RETRY_BADCASE_MAX_TIMES = 1
        private const val ORPHAN_WORKDIR_MAX_AGE_MS = 3_600_000L
        private const val DOWNLOAD_FREE_SPACE_HEADROOM_BYTES = 256L * 1024L * 1024L
        private const val MIN_RAM_BYTES_06B = 1_400L * 1024L * 1024L
        private const val MIN_RAM_BYTES_17B = 1_850L * 1024L * 1024L
        private const val MIN_RAM_BYTES_VOXCPM2 = 3_600L * 1024L * 1024L
        private const val VOXCPM2_SAMPLE_RATE = 48000
        private const val VOXCPM2_REF_TRAILING_SILENCE_SEC = 0.75
        private const val MIN_AUDIBLE_PEAK = 0.012f
        private const val MIN_AUDIBLE_RMS = 0.0015f
        private const val MIN_AUDIBLE_DURATION_SEC = 0.08
        private const val MAX_THERMAL_SAFE_THREADS = 6
        private const val ALL_BIG_CORE_MIN_FREQ_KHZ = 2_500_000L
        internal const val DEFAULT_OUTPUT_WAV_NAME = "output.wav"

        const val MODEL_VOXCPM2_Q8 = "voxcpm2-q8"
        const val MODEL_BASE_06B = "qwen3-tts-0.6b-base"
        const val MODEL_BASE_17B = "qwen3-tts-1.7b-base"
        const val MODEL_VOICE_DESIGN_17B = "qwen3-tts-1.7b-voicedesign"
        const val MODEL_CUSTOM_VOICE_17B = "qwen3-tts-1.7b-customvoice"

        val MODEL_SPECS: List<ModelSpec> = listOf(
            ModelSpec(
                id = MODEL_VOXCPM2_Q8,
                name = "VoxCPM2 한국어 자연 음성",
                variant = "voxcpm2",
                uiScope = "main",
                fileName = "voxcpm2-q8_0.gguf",
                url = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/VoxCPM2-GGUF/voxcpm2-q8_0.gguf",
                sizeHint = "약 3.0 GB",
                minBytes = 200L * 1024L * 1024L,
                recommended = true,
                description = "48kHz 자연스러운 한국어 목소리 복제 및 보이스 디자인",
                expectedBytes = 3_000_000_000L
            ),
            ModelSpec(
                id = MODEL_BASE_06B,
                name = "Qwen3-TTS 보이스 클로닝",
                variant = "base",
                uiScope = "main",
                fileName = "qwen3-tts-12hz-0.6b-base-q8_0.gguf",
                url = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/Qwen3-TTS-12Hz-0.6B-Base-GGUF/qwen3-tts-12hz-0.6b-base-q8_0.gguf",
                sizeHint = "약 2.0 GB",
                minBytes = 50L * 1024L * 1024L,
                recommended = true,
                description = "기기 오프라인 목소리 복제",
                expectedBytes = 2_000_000_000L
            ),
            ModelSpec(
                id = MODEL_BASE_17B,
                name = "Qwen3-TTS 1.7B 보이스 클로닝",
                variant = "base",
                uiScope = "main",
                fileName = "qwen3-tts-12hz-1.7b-base-q8_0_v2.gguf",
                url = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/Qwen3-TTS-12Hz-1.7B-Base-GGUF/qwen3-tts-12hz-1.7b-base-q8_0_v2.gguf",
                sizeHint = "약 2.7 GB",
                minBytes = 100L * 1024L * 1024L,
                recommended = false,
                description = "고정밀 1.7B 오프라인 목소리 복제",
                expectedBytes = 2_700_000_000L
            ),
            ModelSpec(
                id = MODEL_VOICE_DESIGN_17B,
                name = "Qwen3-TTS 1.7B 보이스 디자인",
                variant = "voicedesign",
                uiScope = "voice_create",
                fileName = "qwen3-tts-12hz-1.7b-voicedesign-q8_0.gguf",
                url = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/Qwen3-TTS-12Hz-1.7B-VoiceDesign-GGUF/qwen3-tts-12hz-1.7b-voicedesign-q8_0.gguf",
                sizeHint = "약 2.4 GB",
                minBytes = 100L * 1024L * 1024L,
                recommended = false,
                description = "글 묘사로 새 캐릭터 목소리 생성",
                expectedBytes = 2_400_000_000L
            ),
            ModelSpec(
                id = MODEL_CUSTOM_VOICE_17B,
                name = "Qwen3-TTS 1.7B 커스텀 보이스",
                variant = "customvoice",
                uiScope = "voice_create",
                fileName = "qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf",
                url = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/Qwen3-TTS-12Hz-1.7B-CustomVoice-GGUF/qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf",
                sizeHint = "약 2.4 GB",
                minBytes = 100L * 1024L * 1024L,
                recommended = false,
                description = "기본 화자 9종과 감정 지시로 바로 합성",
                expectedBytes = 2_400_000_000L
            )
        )

        val CUSTOM_SPEAKERS: List<CustomSpeakerSpec> = listOf(
            CustomSpeakerSpec("Sohee", "sohee"),
            CustomSpeakerSpec("Serena", "serena"),
            CustomSpeakerSpec("Vivian", "vivian"),
            CustomSpeakerSpec("Ryan", "ryan"),
            CustomSpeakerSpec("Aiden", "aiden"),
            CustomSpeakerSpec("Ono_Anna", "ono_anna"),
            CustomSpeakerSpec("Dylan", "dylan"),
            CustomSpeakerSpec("Eric", "eric"),
            CustomSpeakerSpec("Uncle_Fu", "uncle_fu")
        )

        fun resolveModelSpec(rawId: String?): ModelSpec? {
            val clean = rawId?.trim()?.lowercase(Locale.ROOT) ?: return null
            if (clean.isEmpty()) return null
            return when (clean) {
                MODEL_VOXCPM2_Q8, "tts-voxcpm2-q8", "voxcpm2", "voxcpm2-q8_0", "ondevice_voxcpm2_tts" ->
                    MODEL_SPECS.first { it.id == MODEL_VOXCPM2_Q8 }
                MODEL_BASE_06B, "tts-qwen3-0.6b-base", "qwen3-tts-base", "qwen3-tts-clone", "qwen3-tts", "ondevice_qwen3_tts_clone" ->
                    MODEL_SPECS.first { it.id == MODEL_BASE_06B }
                MODEL_BASE_17B, "tts-qwen3-1.7b-base" ->
                    MODEL_SPECS.first { it.id == MODEL_BASE_17B }
                MODEL_VOICE_DESIGN_17B, "tts-qwen3-1.7b-voicedesign", "qwen3-tts-voicedesign", "voicedesign" ->
                    MODEL_SPECS.first { it.id == MODEL_VOICE_DESIGN_17B }
                MODEL_CUSTOM_VOICE_17B, "tts-qwen3-1.7b-customvoice", "qwen3-tts-customvoice", "customvoice" ->
                    MODEL_SPECS.first { it.id == MODEL_CUSTOM_VOICE_17B }
                else -> MODEL_SPECS.firstOrNull { it.id.equals(clean, ignoreCase = true) }
            }
        }

        fun resolveCustomSpeaker(raw: String?): CustomSpeakerSpec? {
            val clean = raw?.trim()?.lowercase(Locale.ROOT) ?: return null
            if (clean.isEmpty()) return null
            return CUSTOM_SPEAKERS.firstOrNull {
                it.id.lowercase(Locale.ROOT) == clean || it.apiId == clean
            }
        }

        internal fun normalizeSynthesisText(raw: String): String {
            if (raw.isEmpty()) return ""
            var s = try {
                Normalizer.normalize(raw, Normalizer.Form.NFC)
            } catch (_: Throwable) {
                raw
            }
            // Strip zero-width / bidi / control chars and surrogate emoji pictographs that cause infinite decode hangs.
            s = s.replace(Regex("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F\\u200B-\\u200F\\u202A-\\u202E\\u2060\\uFEFF]"), "")
            s = s.replace(Regex("[\\uD800-\\uDFFF]"), "")
            s = s.replace(Regex("\\p{So}"), "")
            // Normalize full-width punctuation and ellipsis
            s = s
                .replace('？', '?')
                .replace('！', '!')
                .replace('，', ',')
                .replace('。', '.')
                .replace('…', '.')
                .replace('·', ' ')
            // Collapse excessive repeated punctuation
            s = s.replace(Regex("([!?.])\\1{2,}"), "$1")
            // Separate mixed Hangul / Latin-digit script boundaries cleanly to avoid tokenizer stalls
            s = s.replace(Regex("([가-힣])([A-Za-z0-9])"), "$1 $2")
            s = s.replace(Regex("([A-Za-z0-9])([가-힣])"), "$1 $2")
            s = s.replace(Regex("\\s+"), " ").trim()
            return s
        }

        internal fun isReliableReferenceText(cleanRefText: String): Boolean {
            if (cleanRefText.isEmpty()) return false
            if (Regex("\\.(wav|mp3|m4a|ogg|flac|aac|webm)$", RegexOption.IGNORE_CASE).containsMatchIn(cleanRefText)) {
                return false
            }
            val meaningful = cleanRefText.replace(Regex("[\\s\\p{P}\\p{S}]+"), "")
            return meaningful.length >= 4
        }

        @JvmStatic
        internal fun buildQwen3TtsBaseCliArgs(
            cliPath: String,
            modelPath: String,
            threads: Int,
            text: String,
            language: String,
            voiceRefPath: String,
            outDir: String,
            referenceText: String? = null,
            maxTokens: Int? = null
        ): Pair<List<String>, List<String>> {
            val outWavPath = File(outDir, DEFAULT_OUTPUT_WAV_NAME).absolutePath
            val baseArgs = mutableListOf(
                cliPath,
                "--task", "clon",
                "--family", "qwen3_tts",
                "--model", modelPath,
                "--backend", "cpu",
                "--threads", threads.coerceIn(2, MAX_THERMAL_SAFE_THREADS).toString(),
                "--text", text,
                "--language", language,
                "--voice-ref", voiceRefPath,
                "--out-format", "pcm16",
                "--out", outWavPath,
                "--out-dir", outDir
            )
            val cleanRefText = normalizeSynthesisText(referenceText.orEmpty())
            val useIcl = isReliableReferenceText(cleanRefText)
            if (useIcl) {
                baseArgs.add("--reference-text")
                baseArgs.add(cleanRefText)
            } else {
                baseArgs.add("--request-option")
                baseArgs.add("x_vector_only_mode=true")
            }
            val primary = ArrayList(baseArgs).apply {
                if (!useIcl) {
                    add("--request-option")
                    add("text_conditioning_mode=incremental")
                }
                if (maxTokens != null && maxTokens > 0) {
                    add("--max-tokens")
                    add(maxTokens.toString())
                }
            }
            return primary to baseArgs
        }

        @JvmStatic
        internal fun buildQwen3TtsVoiceDesignCliArgs(
            cliPath: String,
            modelPath: String,
            threads: Int,
            text: String,
            language: String,
            instruct: String,
            outDir: String,
            maxTokens: Int? = null
        ): Pair<List<String>, List<String>> {
            val outWavPath = File(outDir, DEFAULT_OUTPUT_WAV_NAME).absolutePath
            val baseArgs = listOf(
                cliPath,
                "--task", "vdes",
                "--family", "qwen3_tts",
                "--model", modelPath,
                "--backend", "cpu",
                "--threads", threads.coerceIn(2, MAX_THERMAL_SAFE_THREADS).toString(),
                "--text", text,
                "--language", language,
                "--instruct", instruct,
                "--out-format", "pcm16",
                "--out", outWavPath,
                "--out-dir", outDir
            )
            val primary = if (maxTokens != null && maxTokens > 0) {
                baseArgs + listOf("--max-tokens", maxTokens.toString())
            } else {
                baseArgs
            }
            return primary to baseArgs
        }

        @JvmStatic
        internal fun buildQwen3TtsCustomVoiceCliArgs(
            cliPath: String,
            modelPath: String,
            threads: Int,
            text: String,
            language: String,
            speakerApiId: String,
            instruction: String?,
            outDir: String,
            maxTokens: Int? = null
        ): Pair<List<String>, List<String>> {
            val outWavPath = File(outDir, DEFAULT_OUTPUT_WAV_NAME).absolutePath
            val baseArgs = mutableListOf(
                cliPath,
                "--task", "tts",
                "--family", "qwen3_tts",
                "--model", modelPath,
                "--backend", "cpu",
                "--threads", threads.coerceIn(2, MAX_THERMAL_SAFE_THREADS).toString(),
                "--text", text,
                "--language", language,
                "--request-option", "voice_id=$speakerApiId",
                "--out-format", "pcm16",
                "--out", outWavPath,
                "--out-dir", outDir
            )
            val cleanInstruct = instruction?.trim().orEmpty()
            if (cleanInstruct.isNotEmpty()) {
                baseArgs.add("--instruct")
                baseArgs.add(cleanInstruct)
            }
            val primary = if (maxTokens != null && maxTokens > 0) {
                ArrayList(baseArgs).apply {
                    add("--max-tokens")
                    add(maxTokens.toString())
                }
            } else {
                baseArgs
            }
            return primary to baseArgs
        }

        @JvmStatic
        internal fun buildVoxCpm2CliArgs(
            cliPath: String,
            modelPath: String,
            threads: Int,
            text: String,
            outDir: String,
            voiceRefPath: String? = null,
            referenceText: String? = null,
            maxTokens: Int? = null
        ): Pair<List<String>, List<String>> {
            val outWavPath = File(outDir, DEFAULT_OUTPUT_WAV_NAME).absolutePath
            val baseArgs = mutableListOf(
                cliPath,
                "--task", "tts",
                "--family", "voxcpm2",
                "--model", modelPath,
                "--backend", "cpu",
                "--threads", threads.coerceIn(2, MAX_THERMAL_SAFE_THREADS).toString(),
                "--session-option", "voxcpm2.mem_saver=true",
                "--session-option", "voxcpm2.audiovae_tile_frames=128",
                "--guidance-scale", "2.0",
                "--num-inference-steps", VOXCPM2_DEFAULT_INFERENCE_STEPS.toString(),
                "--request-option", "retry_badcase=true",
                "--request-option", "retry_badcase_max_times=$VOXCPM2_RETRY_BADCASE_MAX_TIMES",
                "--request-option", "retry_badcase_ratio_threshold=6",
                "--request-option", "chunk_strategy=continuation",
                "--text", text,
                "--out-format", "pcm16",
                "--out", outWavPath,
                "--out-dir", outDir
            )
            if (!voiceRefPath.isNullOrBlank()) {
                baseArgs.add("--voice-ref")
                baseArgs.add(voiceRefPath)
                val cleanRefText = normalizeSynthesisText(referenceText.orEmpty())
                if (isReliableReferenceText(cleanRefText)) {
                    baseArgs.add("--request-option")
                    baseArgs.add("ultimate_clone=true")
                    baseArgs.add("--reference-text")
                    baseArgs.add(cleanRefText)
                } else {
                    baseArgs.add("--request-option")
                    baseArgs.add("ultimate_clone=false")
                }
            }
            val primary = if (maxTokens != null && maxTokens > 0) {
                ArrayList(baseArgs).apply {
                    add("--max-tokens")
                    add(maxTokens.toString())
                }
            } else {
                baseArgs
            }
            return primary to baseArgs
        }

        @JvmStatic
        internal fun findGeneratedWav(dir: File): File? {
            val preferred = File(dir, DEFAULT_OUTPUT_WAV_NAME)
            if (preferred.exists() && preferred.isFile && preferred.length() >= 44L) {
                return preferred
            }
            val files = dir.listFiles() ?: return null
            return files
                .filter {
                    it.isFile &&
                        it.name.lowercase(Locale.ROOT).endsWith(".wav") &&
                        !it.name.equals("ref_voice.wav", ignoreCase = true) &&
                        !it.name.equals("ref_voice_padded.wav", ignoreCase = true) &&
                        it.length() >= 44L
                }
                .maxByOrNull { it.lastModified() }
        }
    }

    private val appContext: Context = context.applicationContext ?: context
    private val synthLock = Any()
    private val activeGeneration = AtomicLong(0L)
    private val workDirSeq = AtomicLong(0L)

    @Volatile
    private var cachedCliHelpKey: String? = null

    @Volatile
    private var cachedCliHelpText: String? = null

    @Volatile
    private var activeProcess: Process? = null

    @Volatile
    private var activeModelId: String? = null

    @Volatile
    private var cachedThreadCount: Int? = null

    init {
        cleanupOrphanWorkDirs()
    }

    private fun cleanupOrphanWorkDirs() {
        try {
            val cacheDir = appContext.cacheDir ?: return
            val now = System.currentTimeMillis()
            val entries = cacheDir.listFiles() ?: return
            for (entry in entries) {
                if (entry.isDirectory && entry.name.startsWith("qwen3_")) {
                    val ageMs = now - entry.lastModified()
                    if (ageMs >= ORPHAN_WORKDIR_MAX_AGE_MS) {
                        deleteRecursively(entry)
                    }
                }
            }
        } catch (_: Throwable) {
            // Ignore orphan work dir cleanup failures during initialization
        }
    }

    private fun createWorkDir(prefix: String): File {
        val seq = workDirSeq.incrementAndGet()
        val shortUuid = UUID.randomUUID().toString().substring(0, 8)
        return File(appContext.cacheDir, "${prefix}_${System.currentTimeMillis()}_${seq}_$shortUuid")
    }

    private fun supportsCliFlag(cli: File, flag: String): Boolean {
        val key = "${cli.absolutePath}:${cli.length()}:${cli.lastModified()}"
        var helpText = if (cachedCliHelpKey == key) cachedCliHelpText else null
        if (helpText == null) {
            helpText = try {
                val pb = ProcessBuilder(listOf(cli.absolutePath, "--help"))
                pb.redirectErrorStream(true)
                val env = pb.environment()
                val nativeLibDir = appContext.applicationInfo.nativeLibraryDir
                if (!nativeLibDir.isNullOrEmpty()) {
                    val prevLd = env["LD_LIBRARY_PATH"]
                    env["LD_LIBRARY_PATH"] =
                        if (!prevLd.isNullOrEmpty()) "$nativeLibDir:$prevLd" else nativeLibDir
                }
                val p = pb.start()
                val sb = StringBuilder()
                val reader = Thread({
                    try {
                        BufferedReader(InputStreamReader(p.inputStream, StandardCharsets.UTF_8)).use { br ->
                            while (true) {
                                val line = br.readLine() ?: break
                                sb.append(line).append('\n')
                            }
                        }
                    } catch (_: Throwable) {
                    }
                }, "qwen3-tts-help-probe").apply {
                    isDaemon = true
                    start()
                }
                if (!p.waitFor(3L, TimeUnit.SECONDS)) {
                    terminateProcessQuietly(p)
                }
                joinQuietly(reader, 500L)
                sb.toString()
            } catch (_: Throwable) {
                ""
            }
            cachedCliHelpKey = key
            cachedCliHelpText = helpText
        }
        return helpText.contains(flag)
    }

    private fun computeSafeMaxTokens(textLength: Int, requestedMaxTokens: Int?, isDesign: Boolean): Int {
        val upper = if (isDesign) 900 else 600
        if (requestedMaxTokens != null && requestedMaxTokens > 0) {
            return requestedMaxTokens.coerceIn(64, upper)
        }
        return max(120, min(if (isDesign) 640 else 420, textLength * 5 + 96))
    }

    fun getModelsDir(): File = File(appContext.filesDir, MODELS_SUBDIR)

    fun resolveCliBinary(): File? {
        val nativeDir = appContext.applicationInfo.nativeLibraryDir ?: return null
        if (nativeDir.isEmpty()) return null
        val bin = File(nativeDir, NATIVE_CLI_SO)
        return if (bin.exists() && bin.isFile) bin else null
    }

    fun isBinaryReady(): Boolean = resolveCliBinary() != null

    fun getModelFile(spec: ModelSpec): File = File(getModelsDir(), spec.fileName)

    fun isModelInstalled(spec: ModelSpec): Boolean {
        val f = getModelFile(spec)
        return f.exists() && f.isFile && f.length() >= spec.minBytes
    }

    fun resolveInstalledCloneModel(preferredModelId: String? = null): Pair<ModelSpec, File>? {
        val requested = resolveModelSpec(preferredModelId)
        if (requested != null) {
            if ((requested.variant == "base" || requested.variant == "voxcpm2") && isModelInstalled(requested)) {
                return requested to getModelFile(requested)
            }
            if (requested.id == MODEL_VOXCPM2_Q8) {
                return null
            }
        }
        val base06 = MODEL_SPECS.first { it.id == MODEL_BASE_06B }
        if (isModelInstalled(base06)) return base06 to getModelFile(base06)
        val base17 = MODEL_SPECS.first { it.id == MODEL_BASE_17B }
        if (isModelInstalled(base17)) return base17 to getModelFile(base17)
        val voxcpm2 = MODEL_SPECS.first { it.id == MODEL_VOXCPM2_Q8 }
        if (isModelInstalled(voxcpm2)) return voxcpm2 to getModelFile(voxcpm2)
        return null
    }

    fun getStatusJson(
        downloadActive: Boolean,
        downloadModelId: String?,
        downloadPercent: Int,
        downloadPhase: String?,
        downloadedMb: Double = 0.0,
        totalMb: Double = 0.0
    ): JSONObject {
        val cli = resolveCliBinary()
        val binaryReady = cli != null
        val voxcpm2 = MODEL_SPECS.first { it.id == MODEL_VOXCPM2_Q8 }
        val base06 = MODEL_SPECS.first { it.id == MODEL_BASE_06B }
        val base17 = MODEL_SPECS.first { it.id == MODEL_BASE_17B }
        val voiceDesign = MODEL_SPECS.first { it.id == MODEL_VOICE_DESIGN_17B }
        val customVoice = MODEL_SPECS.first { it.id == MODEL_CUSTOM_VOICE_17B }

        val voxcpm2Installed = isModelInstalled(voxcpm2)
        val base06Installed = isModelInstalled(base06)
        val base17Installed = isModelInstalled(base17)
        val baseInstalled = base06Installed || base17Installed
        val voiceDesignInstalled = isModelInstalled(voiceDesign)
        val customVoiceInstalled = isModelInstalled(customVoice)

        val modelsArr = JSONArray()
        for (spec in MODEL_SPECS) {
            val file = getModelFile(spec)
            val installed = file.exists() && file.isFile && file.length() >= spec.minBytes
            val item = JSONObject()
            item.put("id", spec.id)
            item.put("name", spec.name)
            item.put("kind", "tts")
            item.put("variant", spec.variant)
            item.put("uiScope", spec.uiScope)
            item.put("description", spec.description)
            item.put("sizeHint", spec.sizeHint)
            item.put("recommended", spec.recommended)
            item.put("installed", installed)
            item.put("sizeBytes", if (installed) file.length() else 0L)
            item.put("path", file.absolutePath)
            modelsArr.put(item)
        }

        val dlObj = JSONObject()
        dlObj.put("active", downloadActive)
        dlObj.put("modelId", downloadModelId ?: "")
        dlObj.put("percent", max(0, min(100, downloadPercent)))
        dlObj.put("phase", downloadPhase ?: "")
        dlObj.put("downloadedMB", downloadedMb)
        dlObj.put("totalMB", totalMb)

        val out = JSONObject()
        out.put("ok", true)
        out.put("available", binaryReady)
        out.put("binaryReady", binaryReady)
        out.put("binaryPath", cli?.absolutePath ?: "")
        out.put("modelsDir", getModelsDir().absolutePath)
        out.put("voxcpm2Installed", voxcpm2Installed)
        out.put("baseInstalled", baseInstalled)
        out.put("base06bInstalled", base06Installed)
        out.put("base17bInstalled", base17Installed)
        out.put("voiceDesignInstalled", voiceDesignInstalled)
        out.put("customVoiceInstalled", customVoiceInstalled)
        out.put("ready", binaryReady && (voxcpm2Installed || baseInstalled || voiceDesignInstalled || customVoiceInstalled))
        out.put("activeModelId", activeModelId ?: JSONObject.NULL)
        out.put("models", modelsArr)
        out.put("activeDownload", dlObj)
        return out
    }

    private fun ensureSufficientStorage(dir: File, neededBytes: Long, modelName: String) {
        val required = max(0L, neededBytes) + DOWNLOAD_FREE_SPACE_HEADROOM_BYTES
        val available = try {
            StatFs(dir.absolutePath).availableBytes
        } catch (_: Throwable) {
            return
        }
        if (available < required) {
            val needGb = String.format(Locale.US, "%.2f", required / (1024.0 * 1024.0 * 1024.0))
            val availGb = String.format(Locale.US, "%.2f", available / (1024.0 * 1024.0 * 1024.0))
            throw IllegalStateException(
                "기기 저장 공간이 부족해 $modelName 모델을 설치할 수 없습니다. 필요 공간 약 ${needGb} GB, 현재 남은 공간 약 ${availGb} GB"
            )
        }
    }

    private fun parseContentRange(header: String?): Pair<Long, Long> {
        val raw = header?.trim() ?: return -1L to -1L
        val slashIdx = raw.lastIndexOf('/')
        val total = if (slashIdx >= 0 && slashIdx + 1 < raw.length) {
            val t = raw.substring(slashIdx + 1).trim()
            if (t == "*") -1L else (t.toLongOrNull() ?: -1L)
        } else {
            -1L
        }
        val rangePart = (if (slashIdx >= 0) raw.substring(0, slashIdx) else raw)
            .removePrefix("bytes")
            .trim()
        val dashIdx = rangePart.indexOf('-')
        val start = if (dashIdx > 0) {
            rangePart.substring(0, dashIdx).trim().toLongOrNull() ?: -1L
        } else {
            -1L
        }
        return start to total
    }

    fun downloadModel(
        rawModelId: String,
        cancelFlag: AtomicBoolean,
        listener: DownloadProgressListener?
    ): ModelSpec {
        val spec = resolveModelSpec(rawModelId)
            ?: throw IllegalArgumentException("지원하지 않는 Qwen3-TTS 모델입니다: $rawModelId")

        val dir = getModelsDir()
        if (!dir.exists() && !dir.mkdirs()) {
            throw IllegalStateException("모델 폴더를 생성할 수 없습니다: ${dir.absolutePath}")
        }

        val dest = getModelFile(spec)
        if (isModelInstalled(spec)) {
            val mb = dest.length() / (1024.0 * 1024.0)
            listener?.onProgress(spec.id, "설치 완료", 100, mb, mb, spec.fileName)
            return spec
        }

        val partFile = File(dir, "${spec.fileName}.part")
        val initialExisting = if (partFile.exists() && partFile.isFile) partFile.length() else 0L
        val estimatedTotal = max(spec.expectedBytes, spec.minBytes)
        ensureSufficientStorage(dir, max(0L, estimatedTotal - initialExisting), spec.name)

        var conn: HttpURLConnection? = null
        try {
            var status = -1
            var existingBytes = 0L

            for (attempt in 0 until 2) {
                existingBytes = if (attempt == 0 && partFile.exists() && partFile.isFile) partFile.length() else 0L
                var currentUrl = spec.url
                status = -1
                for (hop in 0 until 8) {
                    if (cancelFlag.get()) {
                        throw IllegalStateException("모델 다운로드가 취소되었습니다.")
                    }
                    val u = URL(currentUrl)
                    conn = (u.openConnection() as HttpURLConnection).apply {
                        instanceFollowRedirects = false
                        connectTimeout = 20_000
                        readTimeout = 60_000
                        requestMethod = "GET"
                        setRequestProperty("User-Agent", "RONA-Android-Qwen3Tts/1.0")
                        if (existingBytes > 0L) {
                            setRequestProperty("Range", "bytes=$existingBytes-")
                        }
                    }
                    status = conn.responseCode
                    if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                        val loc = conn.getHeaderField("Location")?.trim()
                        conn.disconnect()
                        conn = null
                        if (loc.isNullOrEmpty()) {
                            throw IllegalStateException("리다이렉트 위치 헤더가 비어 있습니다: ${spec.fileName}")
                        }
                        currentUrl = URL(u, loc).toString()
                        continue
                    }
                    break
                }

                if (status == 416 && existingBytes > 0L && attempt == 0) {
                    conn?.disconnect()
                    conn = null
                    if (partFile.exists()) {
                        partFile.delete()
                    }
                    ensureSufficientStorage(dir, estimatedTotal, spec.name)
                    continue
                }
                break
            }

            val activeConn = conn
            if (activeConn == null || (status != 200 && status != 206)) {
                throw IllegalStateException("${spec.name} 다운로드 실패: HTTP $status")
            }

            val contentLength = activeConn.getHeaderField("Content-Length")?.trim()?.toLongOrNull() ?: -1L
            val appendMode: Boolean
            var received: Long
            val totalLen: Long

            if (status == 206 && existingBytes > 0L) {
                val (rangeStart, rangeTotal) = parseContentRange(activeConn.getHeaderField("Content-Range"))
                if (rangeStart < 0L || rangeStart == existingBytes) {
                    appendMode = true
                    received = existingBytes
                    totalLen = when {
                        rangeTotal > 0L -> rangeTotal
                        contentLength > 0L -> existingBytes + contentLength
                        else -> -1L
                    }
                } else if (rangeStart == 0L) {
                    appendMode = false
                    received = 0L
                    totalLen = if (rangeTotal > 0L) rangeTotal else contentLength
                } else {
                    if (partFile.exists()) {
                        partFile.delete()
                    }
                    throw IllegalStateException("${spec.fileName} 이어받기 범위가 일치하지 않아 다시 다운로드가 필요합니다.")
                }
            } else {
                appendMode = false
                received = 0L
                totalLen = contentLength
            }

            val remainingNeeded = when {
                appendMode && totalLen > received -> totalLen - received
                appendMode && contentLength > 0L -> contentLength
                !appendMode && totalLen > 0L -> max(0L, totalLen - existingBytes)
                else -> 0L
            }
            if (remainingNeeded > 0L) {
                ensureSufficientStorage(dir, remainingNeeded, spec.name)
            }

            var lastEmit = 0L
            if (appendMode && received > 0L && totalLen > 0L) {
                val resumePct = min(99, ((received.toDouble() / totalLen.toDouble()) * 100.0).roundToInt())
                listener?.onProgress(
                    spec.id,
                    "${spec.name} 이어받는 중",
                    resumePct,
                    received / (1024.0 * 1024.0),
                    totalLen / (1024.0 * 1024.0),
                    spec.fileName
                )
                lastEmit = System.currentTimeMillis()
            }

            BufferedInputStream(activeConn.inputStream, 65536).use { input ->
                FileOutputStream(partFile, appendMode).use { fos ->
                    val buf = ByteArray(65536)
                    while (true) {
                        if (cancelFlag.get()) {
                            throw IllegalStateException("모델 다운로드가 취소되었습니다.")
                        }
                        val n = input.read(buf)
                        if (n < 0) break
                        if (n == 0) continue
                        fos.write(buf, 0, n)
                        received += n.toLong()
                        val now = System.currentTimeMillis()
                        if (now - lastEmit >= 250L || (totalLen > 0L && received >= totalLen)) {
                            lastEmit = now
                            val pct = if (totalLen > 0L) {
                                min(99, ((received.toDouble() / totalLen.toDouble()) * 100.0).roundToInt())
                            } else {
                                10
                            }
                            listener?.onProgress(
                                spec.id,
                                "${spec.name} 내려받는 중",
                                pct,
                                received / (1024.0 * 1024.0),
                                if (totalLen > 0L) totalLen / (1024.0 * 1024.0) else 0.0,
                                spec.fileName
                            )
                        }
                    }
                    fos.flush()
                }
            }

            if (totalLen > 0L && received != totalLen) {
                if (partFile.exists()) {
                    partFile.delete()
                }
                throw IllegalStateException("${spec.fileName} 파일 크기가 일치하지 않습니다: $received / $totalLen")
            }
            if (received < spec.minBytes) {
                if (partFile.exists()) {
                    partFile.delete()
                }
                throw IllegalStateException("${spec.fileName} 다운로드 파일이 손상되었습니다: $received bytes")
            }
            if (dest.exists()) {
                dest.delete()
            }
            if (!partFile.renameTo(dest)) {
                throw IllegalStateException("${spec.fileName} 모델 저장 이동에 실패했습니다.")
            }

            val finalMb = received / (1024.0 * 1024.0)
            listener?.onProgress(spec.id, "설치 완료", 100, finalMb, finalMb, spec.fileName)
            return spec
        } finally {
            conn?.disconnect()
        }
    }

    fun deleteModel(rawModelId: String): Pair<Boolean, Long> {
        val clean = rawModelId.trim().lowercase(Locale.ROOT)
        val targets: List<ModelSpec> = if (clean == "qwen3-tts-all-base") {
            listOf(
                MODEL_SPECS.first { it.id == MODEL_BASE_06B },
                MODEL_SPECS.first { it.id == MODEL_BASE_17B }
            )
        } else {
            val spec = resolveModelSpec(rawModelId)
                ?: throw IllegalArgumentException("삭제할 수 없는 Qwen3-TTS 모델입니다: $rawModelId")
            listOf(spec)
        }

        // Stop any running process before deleting files so file descriptors are released cleanly.
        stop()

        var deletedAny = false
        var freedBytes = 0L
        val dir = getModelsDir()
        for (spec in targets) {
            val file = getModelFile(spec)
            if (file.exists() && file.isFile) {
                val sz = file.length()
                if (file.delete()) {
                    deletedAny = true
                    freedBytes += sz
                }
            }
            val part = File(dir, "${spec.fileName}.part")
            if (part.exists()) {
                val sz = part.length()
                if (part.delete()) {
                    freedBytes += sz
                }
            }
        }
        return deletedAny to freedBytes
    }

    fun stop() {
        activeGeneration.incrementAndGet()
        terminateProcessQuietly(activeProcess)
        activeProcess = null
        activeModelId = null
    }

    fun synthesizeClone(
        text: String,
        referenceWavPath: String?,
        referenceWavBase64: String?,
        voiceId: String?,
        referenceText: String?,
        speed: Float,
        language: String?,
        preferredModelId: String? = null,
        maxTokens: Int? = null,
        progressListener: SynthesisProgressListener? = null,
        pitch: Float = 1.0f
    ): SynthesisResult {
        val cleanText = normalizeSynthesisText(text)
        if (cleanText.isEmpty()) {
            throw IllegalArgumentException("합성할 대사가 비어 있습니다.")
        }
        val cli = resolveCliBinary()
            ?: throw IllegalStateException("온디바이스 음성 실행 엔진이 패키징되어 있지 않습니다.")
        val requestedSpec = resolveModelSpec(preferredModelId)
        val (spec, modelFile) = resolveInstalledCloneModel(preferredModelId)
            ?: throw IllegalStateException(
                if (requestedSpec?.id == MODEL_VOXCPM2_Q8) {
                    "기기 VoxCPM2 한국어 자연 음성 모델이 설치되지 않았습니다. 보이스 스튜디오에서 모델을 먼저 설치해 주세요."
                } else {
                    "기기 Qwen3-TTS 보이스 클로닝 모델이 설치되지 않았습니다. 보이스 스튜디오에서 모델을 먼저 설치해 주세요."
                }
            )
        val isVoxCpm2 = spec.id == MODEL_VOXCPM2_Q8

        // Claim a new generation and stop any previously running process to protect mobile RAM.
        val myGen = activeGeneration.incrementAndGet()
        terminateProcessQuietly(activeProcess)

        synchronized(synthLock) {
            if (activeGeneration.get() != myGen) {
                throw IllegalStateException("음성 합성이 중지되었습니다.")
            }
            prepareMemoryForSynthesis(spec, modelFile, progressListener)
            activeModelId = spec.id
            val workDir = createWorkDir(if (isVoxCpm2) "qwen3_voxcpm2" else "qwen3_clone")
            try {
                workDir.mkdirs()
                progressListener?.onProgress(spec.id, "preparing", 0, "참조 음성을 준비하는 중입니다.")
                val refWav = resolveReferenceWavFile(workDir, voiceId, referenceWavPath, referenceWavBase64)
                    ?: throw IllegalStateException(
                        if (isVoxCpm2) {
                            "VoxCPM2 보이스 클로닝에 필요한 참조 목소리 WAV 파일을 찾을 수 없습니다. 보이스 보관함에서 목소리를 먼저 등록해 주세요."
                        } else {
                            "참조 목소리 WAV 파일을 찾을 수 없습니다. 보이스 보관함에서 목소리를 먼저 등록해 주세요."
                        }
                    )

                val cleanRefText = normalizeSynthesisText(referenceText.orEmpty())
                val supportsMaxTokens = supportsCliFlag(cli, "--max-tokens")
                val tokenCap = computeSafeMaxTokens(cleanText.length, maxTokens, isDesign = false)

                val argsPair: Pair<List<String>, List<String>> = if (isVoxCpm2) {
                    val paddedFile = File(workDir, "ref_voice_padded.wav")
                    val paddedRefPath = appendTrailingSilenceToWavFile(
                        refWav,
                        paddedFile,
                        VOXCPM2_REF_TRAILING_SILENCE_SEC
                    ).absolutePath
                    buildVoxCpm2CliArgs(
                        cliPath = cli.absolutePath,
                        modelPath = modelFile.absolutePath,
                        threads = resolveThreadCount(),
                        text = cleanText,
                        outDir = workDir.absolutePath,
                        voiceRefPath = paddedRefPath,
                        referenceText = cleanRefText,
                        maxTokens = if (supportsMaxTokens) tokenCap else null
                    )
                } else {
                    val lang = normalizeLanguage(language)
                    buildQwen3TtsBaseCliArgs(
                        cliPath = cli.absolutePath,
                        modelPath = modelFile.absolutePath,
                        threads = resolveThreadCount(),
                        text = cleanText,
                        language = lang,
                        voiceRefPath = refWav.absolutePath,
                        outDir = workDir.absolutePath,
                        referenceText = cleanRefText,
                        maxTokens = if (supportsMaxTokens) tokenCap else null
                    )
                }

                val chunkTimeoutMs = computeDynamicTimeoutMs(cleanText.length, isDesign = false)
                val rawWav = runCliWithGuardrails(
                    argsPair.first,
                    argsPair.second,
                    workDir,
                    myGen,
                    spec.id,
                    progressListener,
                    chunkTimeoutMs
                )
                progressListener?.onProgress(spec.id, "postprocessing", 0, "음성을 마무리하는 중입니다.")
                val clampedSpeed = speed.coerceIn(0.5f, 2.0f)
                val processed = postProcessWav(
                    rawWav,
                    clampedSpeed,
                    pitch,
                    expectedSampleRate = if (isVoxCpm2) VOXCPM2_SAMPLE_RATE else null
                )
                val persistentRefPath = try {
                    if (refWav.parentFile?.canonicalPath != workDir.canonicalPath) refWav.absolutePath else null
                } catch (_: Throwable) {
                    if (refWav.parentFile?.absolutePath != workDir.absolutePath) refWav.absolutePath else null
                }
                progressListener?.onProgress(spec.id, "completed", 0, "음성 합성이 완료되었습니다.")
                return SynthesisResult(
                    wavBytes = processed.first,
                    sampleRate = processed.second,
                    durationSec = processed.third,
                    modelId = spec.id,
                    resolvedRefPath = persistentRefPath
                )
            } finally {
                terminateProcessQuietly(activeProcess)
                activeProcess = null
                activeModelId = null
                deleteRecursively(workDir)
            }
        }
    }

    fun designVoice(
        description: String,
        text: String,
        speed: Float,
        language: String?,
        preferredModelId: String? = null,
        maxTokens: Int? = null,
        progressListener: SynthesisProgressListener? = null,
        pitch: Float = 1.0f
    ): SynthesisResult {
        val cleanDesc = description.trim()
        val cleanText = normalizeSynthesisText(text)
        if (cleanDesc.isEmpty()) {
            throw IllegalArgumentException("목소리 묘사를 입력해 주세요.")
        }
        if (cleanText.isEmpty()) {
            throw IllegalArgumentException("생성할 샘플 대사를 입력해 주세요.")
        }
        val cli = resolveCliBinary()
            ?: throw IllegalStateException("온디바이스 음성 실행 엔진이 패키징되어 있지 않습니다.")
        val requestedSpec = resolveModelSpec(preferredModelId)
        val voxSpec = MODEL_SPECS.first { it.id == MODEL_VOXCPM2_Q8 }
        val qwenVdesSpec = MODEL_SPECS.first { it.id == MODEL_VOICE_DESIGN_17B }
        val useVoxCpm2 = when {
            requestedSpec?.id == MODEL_VOXCPM2_Q8 -> true
            requestedSpec?.id == MODEL_VOICE_DESIGN_17B -> false
            isModelInstalled(voxSpec) && !isModelInstalled(qwenVdesSpec) -> true
            else -> false
        }
        val spec = if (useVoxCpm2) voxSpec else qwenVdesSpec
        if (!isModelInstalled(spec)) {
            throw IllegalStateException(
                if (useVoxCpm2) {
                    "기기 VoxCPM2 한국어 자연 음성 모델이 설치되지 않았습니다. 받기 버튼으로 먼저 설치해 주세요."
                } else {
                    "기기 Qwen3-TTS 1.7B 보이스 디자인 모델이 설치되지 않았습니다. 받기 버튼으로 먼저 설치해 주세요."
                }
            )
        }
        val modelFile = getModelFile(spec)

        val myGen = activeGeneration.incrementAndGet()
        terminateProcessQuietly(activeProcess)

        synchronized(synthLock) {
            if (activeGeneration.get() != myGen) {
                throw IllegalStateException("음성 합성이 중지되었습니다.")
            }
            prepareMemoryForSynthesis(spec, modelFile, progressListener)
            activeModelId = spec.id
            val workDir = createWorkDir(if (useVoxCpm2) "qwen3_voxcpm2_vdes" else "qwen3_vdes")
            try {
                workDir.mkdirs()
                progressListener?.onProgress(spec.id, "preparing", 0, "보이스 디자인을 준비하는 중입니다.")
                val tokenCap = computeSafeMaxTokens(cleanText.length, maxTokens, isDesign = true)
                val supportsMaxTokens = supportsCliFlag(cli, "--max-tokens")
                val argsPair: Pair<List<String>, List<String>> = if (useVoxCpm2) {
                    val voxText = formatVoxCpm2VoiceDesignText(cleanDesc, cleanText)
                    buildVoxCpm2CliArgs(
                        cliPath = cli.absolutePath,
                        modelPath = modelFile.absolutePath,
                        threads = resolveThreadCount(),
                        text = voxText,
                        outDir = workDir.absolutePath,
                        voiceRefPath = null,
                        referenceText = null,
                        maxTokens = if (supportsMaxTokens) tokenCap else null
                    )
                } else {
                    val lang = normalizeLanguage(language)
                    buildQwen3TtsVoiceDesignCliArgs(
                        cliPath = cli.absolutePath,
                        modelPath = modelFile.absolutePath,
                        threads = resolveThreadCount(),
                        text = cleanText,
                        language = lang,
                        instruct = cleanDesc,
                        outDir = workDir.absolutePath,
                        maxTokens = if (supportsMaxTokens) tokenCap else null
                    )
                }

                val chunkTimeoutMs = computeDynamicTimeoutMs(cleanText.length, isDesign = true)
                val rawWav = runCliWithGuardrails(
                    argsPair.first,
                    argsPair.second,
                    workDir,
                    myGen,
                    spec.id,
                    progressListener,
                    chunkTimeoutMs
                )
                progressListener?.onProgress(spec.id, "postprocessing", 0, "음성을 마무리하는 중입니다.")
                val clampedSpeed = speed.coerceIn(0.8f, 1.2f)
                val processed = postProcessWav(
                    rawWav,
                    clampedSpeed,
                    pitch,
                    expectedSampleRate = if (useVoxCpm2) VOXCPM2_SAMPLE_RATE else null
                )
                progressListener?.onProgress(spec.id, "completed", 0, "음성 합성이 완료되었습니다.")
                return SynthesisResult(
                    wavBytes = processed.first,
                    sampleRate = processed.second,
                    durationSec = processed.third,
                    modelId = spec.id
                )
            } finally {
                terminateProcessQuietly(activeProcess)
                activeProcess = null
                activeModelId = null
                deleteRecursively(workDir)
            }
        }
    }

    fun synthesizeCustomVoice(
        speaker: String,
        instruction: String?,
        text: String,
        speed: Float,
        language: String?,
        maxTokens: Int? = null,
        progressListener: SynthesisProgressListener? = null,
        pitch: Float = 1.0f
    ): SynthesisResult {
        val speakerSpec = resolveCustomSpeaker(speaker)
            ?: throw IllegalArgumentException(
                "지원하는 기본 화자 9종 중 하나를 선택해 주세요: ${CUSTOM_SPEAKERS.joinToString(", ") { it.id }}"
            )
        val cleanText = normalizeSynthesisText(text)
        if (cleanText.isEmpty()) {
            throw IllegalArgumentException("합성할 대사가 비어 있습니다.")
        }
        val cli = resolveCliBinary()
            ?: throw IllegalStateException("온디바이스 Qwen3-TTS 실행 엔진이 패키징되어 있지 않습니다.")
        val spec = MODEL_SPECS.first { it.id == MODEL_CUSTOM_VOICE_17B }
        if (!isModelInstalled(spec)) {
            throw IllegalStateException("기기 Qwen3-TTS 1.7B 커스텀 보이스 모델이 설치되지 않았습니다. 받기 버튼으로 먼저 설치해 주세요.")
        }
        val modelFile = getModelFile(spec)

        val myGen = activeGeneration.incrementAndGet()
        terminateProcessQuietly(activeProcess)

        synchronized(synthLock) {
            if (activeGeneration.get() != myGen) {
                throw IllegalStateException("음성 합성이 중지되었습니다.")
            }
            prepareMemoryForSynthesis(spec, modelFile, progressListener)
            activeModelId = spec.id
            val workDir = createWorkDir("qwen3_custom")
            try {
                workDir.mkdirs()
                progressListener?.onProgress(spec.id, "preparing", 0, "커스텀 보이스를 준비하는 중입니다.")
                val lang = normalizeLanguage(language)
                val tokenCap = computeSafeMaxTokens(cleanText.length, maxTokens, isDesign = false)
                val supportsMaxTokens = supportsCliFlag(cli, "--max-tokens")
                val argsPair = buildQwen3TtsCustomVoiceCliArgs(
                    cliPath = cli.absolutePath,
                    modelPath = modelFile.absolutePath,
                    threads = resolveThreadCount(),
                    text = cleanText,
                    language = lang,
                    speakerApiId = speakerSpec.apiId,
                    instruction = instruction,
                    outDir = workDir.absolutePath,
                    maxTokens = if (supportsMaxTokens) tokenCap else null
                )

                val chunkTimeoutMs = computeDynamicTimeoutMs(cleanText.length, isDesign = false)
                val rawWav = runCliWithGuardrails(argsPair.first, argsPair.second, workDir, myGen, spec.id, progressListener, chunkTimeoutMs)
                progressListener?.onProgress(spec.id, "postprocessing", 0, "음성을 마무리하는 중입니다.")
                val clampedSpeed = speed.coerceIn(0.5f, 2.0f)
                val processed = postProcessWav(rawWav, clampedSpeed, pitch)
                progressListener?.onProgress(spec.id, "completed", 0, "음성 합성이 완료되었습니다.")
                return SynthesisResult(
                    wavBytes = processed.first,
                    sampleRate = processed.second,
                    durationSec = processed.third,
                    modelId = spec.id,
                    speaker = speakerSpec.id
                )
            } finally {
                terminateProcessQuietly(activeProcess)
                activeProcess = null
                activeModelId = null
                deleteRecursively(workDir)
            }
        }
    }

    private fun readCpuMaxFreqsKhz(expectedCores: Int): List<Long> {
        val limit = expectedCores.coerceIn(1, 32)
        val freqs = ArrayList<Long>(limit)
        for (i in 0 until limit) {
            val freqFile = File("/sys/devices/system/cpu/cpu$i/cpufreq/cpuinfo_max_freq")
            try {
                if (freqFile.exists() && freqFile.isFile && freqFile.canRead()) {
                    val value = BufferedReader(
                        InputStreamReader(FileInputStream(freqFile), StandardCharsets.US_ASCII)
                    ).use { br ->
                        br.readLine()?.trim()?.toLongOrNull()
                    }
                    if (value != null && value > 0L) {
                        freqs.add(value)
                    }
                }
            } catch (_: Throwable) {
                // SELinux or OEM kernel restricted cpufreq sysfs; ignore and fall back cleanly.
            }
        }
        return freqs
    }

    internal fun computeThreadCount(totalCores: Int, cpuMaxFreqsKhz: List<Long>): Int {
        val cores = max(1, totalCores)
        if (cores < 8) {
            return min(4, max(2, cores / 2))
        }
        val minReadable = max(2, cores / 2)
        if (cpuMaxFreqsKhz.size >= minReadable) {
            val minFreq = cpuMaxFreqsKhz.minOrNull() ?: 0L
            val maxFreq = cpuMaxFreqsKhz.maxOrNull() ?: 0L
            if (maxFreq > 0L) {
                val perfCores = if (maxFreq > minFreq) {
                    if (minFreq >= ALL_BIG_CORE_MIN_FREQ_KHZ) {
                        cpuMaxFreqsKhz.size
                    } else {
                        cpuMaxFreqsKhz.count { it > minFreq }
                    }
                } else {
                    cores - 2
                }
                return perfCores.coerceIn(4, MAX_THERMAL_SAFE_THREADS)
            }
        }
        return min(MAX_THERMAL_SAFE_THREADS, max(4, cores - 2))
    }

    private fun resolveThreadCount(): Int {
        cachedThreadCount?.let { return it }
        val cores = max(1, Runtime.getRuntime().availableProcessors())
        val freqs = if (cores >= 8) readCpuMaxFreqsKhz(cores) else emptyList()
        val resolved = computeThreadCount(cores, freqs).coerceIn(2, MAX_THERMAL_SAFE_THREADS)
        cachedThreadCount = resolved
        Log.d(TAG, "Resolved Qwen3-TTS thread count=$resolved (cores=$cores, readableFreqs=${freqs.size})")
        return resolved
    }

    private fun prepareMemoryForSynthesis(
        spec: ModelSpec,
        modelFile: File,
        progressListener: SynthesisProgressListener?
    ) {
        progressListener?.onProgress(spec.id, "preparing", 0, "기기 메모리를 확보하는 중입니다.")
        var unloadedAny = false
        try {
            val unloaded = KoraOnDevicePlugin.unloadHeavyEnginesForVoiceStatic("qwen3_tts:${spec.id}")
            if (unloaded != null && unloaded.isNotEmpty()) {
                unloadedAny = true
                Log.i(TAG, "Unloaded resident engines before Qwen3-TTS: ${unloaded.joinToString(", ")}")
            }
        } catch (t: Throwable) {
            Log.w(TAG, "Failed to unload resident engines before Qwen3-TTS: ${t.message}")
        }
        if (unloadedAny) {
            try {
                System.gc()
                Thread.sleep(250L)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
            }
        }
        val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return
        val memInfo = ActivityManager.MemoryInfo()
        am.getMemoryInfo(memInfo)
        val modelBytes = max(modelFile.length(), spec.expectedBytes)
        val requiredAvailBytes = when (spec.id) {
            MODEL_VOXCPM2_Q8 -> MIN_RAM_BYTES_VOXCPM2
            MODEL_BASE_06B -> max(MIN_RAM_BYTES_06B, (modelBytes * 65L) / 100L)
            else -> max(MIN_RAM_BYTES_17B, (modelBytes * 75L) / 100L)
        }
        if (memInfo.lowMemory || (memInfo.availMem > 0L && memInfo.availMem < requiredAvailBytes)) {
            val availMb = (memInfo.availMem / (1024L * 1024L)).coerceAtLeast(0L)
            val needMb = (requiredAvailBytes / (1024L * 1024L)).coerceAtLeast(1L)
            Log.w(TAG, "Aborting Qwen3-TTS preflight due to low RAM: avail=${availMb}MB need=${needMb}MB lowMemory=${memInfo.lowMemory}")
            throw IllegalStateException(
                "기기 여유 메모리가 부족해 온디바이스 음성을 생성할 수 없습니다. 현재 여유 약 ${availMb} MB, 필요 약 ${needMb} MB입니다. 실행 중인 다른 앱을 정리하거나 PC 서버 음성을 사용해 주세요."
            )
        }
    }

    internal fun formatVoxCpm2VoiceDesignText(styleDescription: String, text: String): String {
        val cleanText = text.trim()
        val rawStyle = styleDescription.trim()
        if (rawStyle.isEmpty()) return cleanText
        val unwrapped = if (rawStyle.startsWith("(") && rawStyle.endsWith(")")) {
            rawStyle.substring(1, rawStyle.length - 1).trim()
        } else {
            rawStyle
        }
        return if (unwrapped.isEmpty()) cleanText else "($unwrapped)$cleanText"
    }

    internal fun appendTrailingSilenceToWavBytes(
        wavBytes: ByteArray,
        silenceSec: Double = VOXCPM2_REF_TRAILING_SILENCE_SEC
    ): ByteArray {
        val parsed = parseWavToMonoFloat(wavBytes) ?: return wavBytes
        if (silenceSec <= 0.0 || parsed.samples.isEmpty()) return wavBytes
        val padSamples = max(1, (parsed.sampleRate * silenceSec).roundToInt())
        val padded = FloatArray(parsed.samples.size + padSamples)
        System.arraycopy(parsed.samples, 0, padded, 0, parsed.samples.size)
        return encodeMonoPcm16Wav(padded, parsed.sampleRate)
    }

    private fun appendTrailingSilenceToWavFile(
        src: File,
        outFile: File,
        silenceSec: Double = VOXCPM2_REF_TRAILING_SILENCE_SEC
    ): File {
        return try {
            val raw = readAllBytes(src)
            val padded = appendTrailingSilenceToWavBytes(raw, silenceSec)
            FileOutputStream(outFile).use { fos ->
                fos.write(padded)
                fos.flush()
            }
            if (outFile.exists() && outFile.length() >= 44L) outFile else src
        } catch (t: Throwable) {
            Log.w(TAG, "Failed to pad trailing silence on reference WAV: ${t.message}")
            src
        }
    }

    internal fun computeDynamicTimeoutMs(textLength: Int, isDesign: Boolean): Long {
        val baseMs = if (isDesign) 150_000L else 120_000L
        val perCharMs = if (isDesign) 4_000L else 3_200L
        val computed = baseMs + textLength.coerceAtLeast(1).toLong() * perCharMs
        return min(CLI_TIMEOUT_SECONDS * 1000L, max(120_000L, computed))
    }

    internal fun extractProcessPid(proc: Process): Long? {
        try {
            val m = proc.javaClass.getMethod("pid")
            val v = m.invoke(proc)
            if (v is Number) {
                val pid = v.toLong()
                if (pid > 0L) return pid
            }
        } catch (_: Throwable) {
            // Fall through to legacy field lookup on older Android libcore
        }
        var cls: Class<*>? = proc.javaClass
        while (cls != null) {
            try {
                val f = cls.getDeclaredField("pid")
                f.isAccessible = true
                val v = f.get(proc)
                if (v is Number) {
                    val pid = v.toLong()
                    if (pid > 0L) return pid
                }
            } catch (_: Throwable) {
                // Keep walking superclass hierarchy
            }
            cls = cls.superclass
        }
        return null
    }

    internal fun parseProcStatCpuTicks(statContent: String?): Long? {
        if (statContent.isNullOrBlank()) return null
        val rparen = statContent.lastIndexOf(')')
        if (rparen < 0 || rparen + 2 >= statContent.length) return null
        val rest = statContent.substring(rparen + 2).trim()
        if (rest.isEmpty()) return null
        val fields = rest.split(Regex("\\s+"))
        // After ')', field 0 is state (field 3 in /proc/<pid>/stat), so utime (14) = index 11, stime (15) = index 12.
        if (fields.size <= 12) return null
        val utime = fields[11].toLongOrNull() ?: return null
        val stime = fields[12].toLongOrNull() ?: return null
        return utime + stime
    }

    private fun readProcessCpuTicks(pid: Long): Long? {
        if (pid <= 0L) return null
        val statFile = File("/proc/$pid/stat")
        if (!statFile.exists() || !statFile.canRead()) return null
        return try {
            val content = BufferedReader(
                InputStreamReader(FileInputStream(statFile), StandardCharsets.US_ASCII)
            ).use { it.readLine() }
            parseProcStatCpuTicks(content)
        } catch (_: Throwable) {
            null
        }
    }

    private fun computeOutputDirActivityStamp(outDir: File): Long {
        val files = outDir.listFiles() ?: return 0L
        var sum = 0L
        for (f in files) {
            if (f.isFile && f.name.lowercase(Locale.ROOT).endsWith(".wav") &&
                !f.name.equals("ref_voice.wav", ignoreCase = true) &&
                !f.name.equals("ref_voice_padded.wav", ignoreCase = true)
            ) {
                sum += f.length()
            }
        }
        return sum
    }

    internal fun extractStructuredStderrDetail(logTail: String): String {
        if (logTail.isBlank()) return ""
        val lines = logTail.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
        if (lines.isEmpty()) return ""
        val priorityLines = lines.filter { line ->
            val low = line.lowercase(Locale.ROOT)
            low.contains("error") ||
                low.contains("fail") ||
                low.contains("abort") ||
                low.contains("exception") ||
                low.contains("oom") ||
                low.contains("bad_alloc") ||
                low.contains("killed") ||
                low.contains("segfault") ||
                low.contains("invalid") ||
                low.contains("unknown")
        }
        val chosen = if (priorityLines.isNotEmpty()) priorityLines.takeLast(3) else lines.takeLast(3)
        return chosen.joinToString(" | ").take(320)
    }

    private fun normalizeLanguage(raw: String?): String {
        val trimmed = raw?.trim()?.lowercase(Locale.ROOT).orEmpty()
        if (trimmed.isEmpty()) return "korean"
        val base = trimmed.split('-', '_', ' ').firstOrNull().orEmpty()
        return when (base) {
            "ko", "kor", "korean", "한국어", "한글" -> "korean"
            "en", "eng", "english" -> "english"
            "ja", "jp", "jpn", "japanese" -> "japanese"
            "zh", "zho", "cn", "chinese" -> "chinese"
            "de", "deu", "german" -> "german"
            "fr", "fra", "french" -> "french"
            "ru", "rus", "russian" -> "russian"
            "pt", "por", "portuguese" -> "portuguese"
            "es", "spa", "spanish" -> "spanish"
            "it", "ita", "italian" -> "italian"
            else -> "korean"
        }
    }

    private fun resolveReferenceWavFile(
        workDir: File,
        voiceId: String?,
        referenceWavPath: String?,
        referenceWavBase64: String?
    ): File? {
        if (!referenceWavPath.isNullOrBlank()) {
            val existing = File(referenceWavPath.trim())
            if (existing.exists() && existing.isFile && existing.length() >= 44L) {
                return existing
            }
        }
        val safeId = sanitizeVoiceKey(voiceId)
        if (!referenceWavBase64.isNullOrBlank()) {
            val trimmed = referenceWavBase64.trim()
            val b64 = if (trimmed.contains(",")) trimmed.substringAfter(",").trim() else trimmed
            val bytes = Base64.decode(b64, Base64.DEFAULT)
            if (bytes != null && bytes.size >= 44) {
                if (safeId != "default_voice") {
                    try {
                        val voicesDir = File(appContext.filesDir, "voices")
                        if (!voicesDir.exists()) {
                            voicesDir.mkdirs()
                        }
                        if (voicesDir.exists() && voicesDir.isDirectory) {
                            val cachedFile = File(voicesDir, "$safeId.wav")
                            val tmpFile = File(voicesDir, "$safeId.${UUID.randomUUID().toString().substring(0, 8)}.tmp")
                            FileOutputStream(tmpFile).use { fos ->
                                fos.write(bytes)
                                fos.flush()
                            }
                            var renamed = tmpFile.renameTo(cachedFile)
                            if (!renamed) {
                                if (cachedFile.exists()) {
                                    cachedFile.delete()
                                }
                                renamed = tmpFile.renameTo(cachedFile)
                            }
                            if (renamed && cachedFile.exists() && cachedFile.length() >= 44L) {
                                return cachedFile
                            }
                            tmpFile.delete()
                        }
                    } catch (e: Throwable) {
                        Log.w(TAG, "Failed to persist cached reference WAV for $safeId: ${e.message}")
                    }
                }
                val tempRef = File(workDir, "ref_voice.wav")
                FileOutputStream(tempRef).use { fos ->
                    fos.write(bytes)
                    fos.flush()
                }
                return tempRef
            }
        }
        val candidates = mutableListOf<File>()
        candidates.add(File(File(appContext.filesDir, "voices"), "$safeId.wav"))
        appContext.getExternalFilesDir(null)?.let { extDir ->
            candidates.add(File(File(extDir, "voices"), "$safeId.wav"))
        }
        for (c in candidates) {
            if (c.exists() && c.isFile && c.length() >= 44L) {
                return c
            }
        }
        return null
    }

    private fun sanitizeVoiceKey(raw: String?): String {
        val base = (raw?.trim() ?: "").replace(Regex("[^a-zA-Z0-9_-]+"), "_")
        return if (base.isEmpty()) "default_voice" else base.take(48)
    }

    private class CliExitException(
        val exitCode: Int,
        val logTail: String,
        message: String
    ) : IllegalStateException(message)

    private fun replaceThreadsArg(cmd: List<String>, newThreads: Int): List<String> {
        val out = ArrayList(cmd)
        val idx = out.indexOf("--threads")
        if (idx >= 0 && idx + 1 < out.size) {
            out[idx + 1] = newThreads.toString()
        }
        return out
    }

    private fun runCliWithGuardrails(
        primaryCmd: List<String>,
        compatBaseCmd: List<String>,
        outDir: File,
        expectedGen: Long,
        modelId: String,
        progressListener: SynthesisProgressListener?,
        totalTimeoutMs: Long = CLI_TIMEOUT_SECONDS * 1000L
    ): ByteArray {
        return try {
            runCliAndReadWav(primaryCmd, outDir, expectedGen, modelId, progressListener, safeEnv = false, totalTimeoutMs = totalTimeoutMs)
        } catch (err: CliExitException) {
            if (activeGeneration.get() != expectedGen) {
                throw IllegalStateException("음성 합성이 중지되었습니다.")
            }
            val lowerTail = err.logTail.lowercase(Locale.ROOT)
            val unknownFlag = primaryCmd.size != compatBaseCmd.size &&
                (lowerTail.contains("unknown") ||
                    lowerTail.contains("unrecognized") ||
                    lowerTail.contains("max-tokens") ||
                    lowerTail.contains("text_conditioning_mode") ||
                    lowerTail.contains("invalid"))
            val crashFallback = err.exitCode == 132 || err.exitCode == 137 || err.exitCode == 139
            if (!unknownFlag && !crashFallback) {
                throw err
            }
            val fallbackCmd = if (crashFallback) {
                replaceThreadsArg(compatBaseCmd, 2)
            } else {
                compatBaseCmd
            }
            Log.w(TAG, "Qwen3-TTS CLI fallback retry after exit=${err.exitCode} (unknownFlag=$unknownFlag crashFallback=$crashFallback)")
            progressListener?.onProgress(modelId, "retrying", 0, "안전 모드로 다시 시도하는 중입니다.")
            runCliAndReadWav(fallbackCmd, outDir, expectedGen, modelId, progressListener, safeEnv = crashFallback, totalTimeoutMs = totalTimeoutMs)
        }
    }

    private fun runCliAndReadWav(
        cmd: List<String>,
        outDir: File,
        expectedGen: Long,
        modelId: String,
        progressListener: SynthesisProgressListener?,
        safeEnv: Boolean = false,
        totalTimeoutMs: Long = CLI_TIMEOUT_SECONDS * 1000L
    ): ByteArray {
        val pb = ProcessBuilder(cmd)
        pb.directory(getModelsDir().takeIf { it.isDirectory } ?: outDir)
        pb.redirectErrorStream(true)

        val env = pb.environment()
        val nativeLibDir = appContext.applicationInfo.nativeLibraryDir
        if (!nativeLibDir.isNullOrEmpty()) {
            val prevLd = env["LD_LIBRARY_PATH"]
            env["LD_LIBRARY_PATH"] = if (!prevLd.isNullOrEmpty()) "$nativeLibDir:$prevLd" else nativeLibDir
        }
        appContext.cacheDir?.let { env["TMPDIR"] = it.absolutePath }
        // Future Vulkan path guard against Adreno integer dot-product driver crashes (default execution remains CPU multithread).
        env["GGML_VK_DISABLE_INTEGER_DOT_PRODUCT"] = "1"
        if (safeEnv) {
            env["GGML_OPENMP"] = "0"
            env["OMP_NUM_THREADS"] = "2"
        }

        val startMs = System.currentTimeMillis()
        val lastOutputAt = AtomicLong(startMs)
        val proc = pb.start()
        activeProcess = proc

        val logRing = ArrayDeque<String>(LOG_TAIL_MAX_LINES + 2)
        val logThread = Thread({
            try {
                BufferedReader(InputStreamReader(proc.inputStream, StandardCharsets.UTF_8)).use { br ->
                    while (true) {
                        val line = br.readLine() ?: break
                        val trimmed = line.trim()
                        if (trimmed.isEmpty()) continue
                        lastOutputAt.set(System.currentTimeMillis())
                        Log.d(TAG, trimmed)
                        synchronized(logRing) {
                            if (logRing.size >= LOG_TAIL_MAX_LINES) {
                                logRing.removeFirst()
                            }
                            logRing.addLast(trimmed)
                        }
                    }
                }
            } catch (_: Throwable) {
                // Stream closed on process termination
            }
        }, "qwen3-tts-cli-log").apply {
            isDaemon = true
            start()
        }

        var finished = false
        var stalled = false
        var timedOut = false
        var cancelled = false
        var lastProgressEmitMs = startMs
        val effectiveTimeoutMs = max(60_000L, min(CLI_TIMEOUT_SECONDS * 1000L, totalTimeoutMs))
        val childPid = extractProcessPid(proc)
        var lastCpuProbeMs = startMs
        var lastCpuTicks: Long? = childPid?.let { readProcessCpuTicks(it) }
        var cpuProbeReadable = lastCpuTicks != null
        var lastCpuActiveAt = startMs
        var lastOutDirBytes = computeOutputDirActivityStamp(outDir)

        progressListener?.onProgress(modelId, "synthesizing", 0, "기기에서 음성을 생성하는 중입니다.")

        try {
            while (true) {
                if (activeGeneration.get() != expectedGen) {
                    cancelled = true
                    break
                }
                if (proc.waitFor(500L, TimeUnit.MILLISECONDS)) {
                    finished = true
                    break
                }
                val now = System.currentTimeMillis()
                val elapsedMs = now - startMs
                if (now - lastCpuProbeMs >= CPU_PROBE_INTERVAL_MS) {
                    lastCpuProbeMs = now
                    val ticksNow = childPid?.let { readProcessCpuTicks(it) }
                    if (ticksNow != null) {
                        cpuProbeReadable = true
                        if (lastCpuTicks == null || ticksNow > lastCpuTicks) {
                            lastCpuTicks = ticksNow
                            lastCpuActiveAt = now
                        }
                    }
                    val outBytesNow = computeOutputDirActivityStamp(outDir)
                    if (outBytesNow > lastOutDirBytes) {
                        lastOutDirBytes = outBytesNow
                        lastCpuActiveAt = now
                    }
                }
                if (now - lastProgressEmitMs >= 2000L) {
                    lastProgressEmitMs = now
                    progressListener?.onProgress(
                        modelId,
                        "synthesizing",
                        (elapsedMs / 1000L).toInt(),
                        "기기에서 음성을 생성하는 중입니다."
                    )
                }
                val lastActivityAt = max(lastOutputAt.get(), lastCpuActiveAt)
                val idleMs = now - lastActivityAt
                val stallLimitMs = if (cpuProbeReadable) CLI_TRUE_STALL_TIMEOUT_MS else CLI_UNREADABLE_CPU_STALL_MS
                if (!proc.isAlive) {
                    finished = true
                    break
                }
                if (idleMs >= stallLimitMs) {
                    stalled = true
                    break
                }
                if (elapsedMs >= effectiveTimeoutMs) {
                    timedOut = true
                    break
                }
            }
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            cancelled = true
        } finally {
            if (!finished) {
                terminateProcessQuietly(proc)
            }
            if (activeProcess === proc) {
                activeProcess = null
            }
        }

        val familyLabel = resolveModelFamilyDisplayName(modelId)

        if (!finished) {
            terminateProcessQuietly(proc)
            joinQuietly(logThread, 1500L)
            val elapsedSec = ((System.currentTimeMillis() - startMs) / 1000L).toInt()
            if (cancelled || activeGeneration.get() != expectedGen) {
                progressListener?.onProgress(modelId, "cancelled", elapsedSec, "음성 합성이 중지되었습니다.")
                throw IllegalStateException("음성 합성이 중지되었습니다.")
            }
            val tail = formatLogTail(logRing)
            val keyDetail = extractStructuredStderrDetail(tail)
            if (stalled) {
                val stallSec = ((if (cpuProbeReadable) CLI_TRUE_STALL_TIMEOUT_MS else CLI_UNREADABLE_CPU_STALL_MS) / 1000L).toInt()
                val detailSuffix = if (keyDetail.isNotEmpty()) " ($keyDetail)" else ""
                progressListener?.onProgress(modelId, "stalled", elapsedSec, "${stallSec}초 동안 엔진 진행이 없어 합성을 중단했습니다.")
                throw IllegalStateException(
                    "$familyLabel 엔진이 ${stallSec}초 동안 CPU 진행 및 출력 없이 멈춰 합성을 중단했습니다.$detailSuffix"
                )
            }
            if (timedOut) {
                val limitSec = (effectiveTimeoutMs / 1000L).toInt()
                val detailSuffix = if (keyDetail.isNotEmpty()) " ($keyDetail)" else ""
                progressListener?.onProgress(modelId, "error", elapsedSec, "음성 생성 시간이 초과되었습니다.")
                throw IllegalStateException(
                    "$familyLabel 음성 생성 제한 시간 ${limitSec}초를 초과했습니다. 문장을 짧게 나누어 다시 시도해 주세요.$detailSuffix"
                )
            }
            val detailSuffix = if (keyDetail.isNotEmpty()) " ($keyDetail)" else ""
            progressListener?.onProgress(modelId, "error", elapsedSec, "음성 생성이 완료되지 못했습니다.")
            throw IllegalStateException(
                "$familyLabel 음성 생성이 완료되지 못했습니다.$detailSuffix"
            )
        }

        joinQuietly(logThread, 2000L)
        val exitCode = proc.exitValue()
        val tail = formatLogTail(logRing)
        val keyDetail = extractStructuredStderrDetail(tail)
        val elapsedSec = ((System.currentTimeMillis() - startMs) / 1000L).toInt()

        if (activeGeneration.get() != expectedGen) {
            progressListener?.onProgress(modelId, "cancelled", elapsedSec, "음성 합성이 중지되었습니다.")
            throw IllegalStateException("음성 합성이 중지되었습니다.")
        }

        if (exitCode != 0) {
            val baseCause = when (exitCode) {
                132 -> "기기 CPU 명령어 호환 오류"
                137 -> "기기 메모리 부족(OOM)"
                139 -> "음성 엔진 메모리 접근 오류"
                143 -> "외부 종료 신호로 중단"
                else -> "엔진 비정상 종료"
            }
            val reason = if (keyDetail.isNotEmpty()) {
                "$baseCause (종료 코드 $exitCode) · $keyDetail"
            } else {
                "$baseCause (종료 코드 $exitCode)"
            }
            Log.e(TAG, "libaudiocpp_cli.so failed rc=$exitCode family=$familyLabel\n$reason")
            progressListener?.onProgress(modelId, "error", elapsedSec, reason)
            throw CliExitException(exitCode, tail, "$familyLabel 온디바이스 합성 실패: $reason")
        }

        val wavFile = findGeneratedWav(outDir)
            ?: throw IllegalStateException(
                "$familyLabel 음성 파일이 생성되지 않았습니다." +
                    if (keyDetail.isNotEmpty()) " ($keyDetail)" else ""
            )
        return readAllBytes(wavFile)
    }

    internal fun resolveModelFamilyDisplayName(modelId: String): String {
        val clean = modelId.trim().lowercase(Locale.ROOT)
        return if (clean == MODEL_VOXCPM2_Q8 || clean.contains("voxcpm2")) {
            "VoxCPM2"
        } else {
            "Qwen3-TTS"
        }
    }

    private fun terminateProcessQuietly(proc: Process?) {
        if (proc == null) return
        try {
            proc.destroy()
            if (!proc.waitFor(300L, TimeUnit.MILLISECONDS)) {
                proc.destroyForcibly()
            }
        } catch (_: Throwable) {
            try {
                proc.destroyForcibly()
            } catch (_: Throwable) {
                // Ignore
            }
        }
    }

    private fun joinQuietly(t: Thread, timeoutMs: Long) {
        try {
            t.join(timeoutMs)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }
    }

    private fun formatLogTail(ring: ArrayDeque<String>): String {
        val sb = StringBuilder()
        synchronized(ring) {
            for (line in ring) {
                if (sb.isNotEmpty()) sb.append('\n')
                sb.append(line)
            }
        }
        return sb.toString().trim()
    }

    private fun readAllBytes(file: File): ByteArray {
        FileInputStream(file).use { fis ->
            ByteArrayOutputStream(max(4096, file.length().toInt())).use { bos ->
                val buf = ByteArray(16384)
                while (true) {
                    val n = fis.read(buf)
                    if (n < 0) break
                    if (n > 0) bos.write(buf, 0, n)
                }
                return bos.toByteArray()
            }
        }
    }

    private fun deleteRecursively(f: File?) {
        if (f == null || !f.exists()) return
        if (f.isDirectory) {
            f.listFiles()?.forEach { deleteRecursively(it) }
        }
        f.delete()
    }

    private data class ParsedWav(
        val samples: FloatArray,
        val sampleRate: Int
    )

    private fun parseWavToMonoFloat(wavBytes: ByteArray): ParsedWav? {
        if (wavBytes.size < 44) return null
        if (wavBytes[0] != 'R'.code.toByte() || wavBytes[1] != 'I'.code.toByte() ||
            wavBytes[2] != 'F'.code.toByte() || wavBytes[3] != 'F'.code.toByte()
        ) {
            return null
        }
        val bb = ByteBuffer.wrap(wavBytes).order(ByteOrder.LITTLE_ENDIAN)
        var offset = 12
        var audioFormat = 1
        var channels = 1
        var sampleRate = DEFAULT_SAMPLE_RATE
        var bitsPerSample = 16
        var dataOffset = -1
        var dataSize = 0

        while (offset + 8 <= wavBytes.size) {
            val chunkId = String(wavBytes, offset, 4, StandardCharsets.US_ASCII)
            val chunkSize = bb.getInt(offset + 4)
            val bodyStart = offset + 8
            if (chunkId == "fmt " && chunkSize >= 16 && bodyStart + 16 <= wavBytes.size) {
                audioFormat = bb.getShort(bodyStart).toInt() and 0xFFFF
                channels = max(1, bb.getShort(bodyStart + 2).toInt() and 0xFFFF)
                sampleRate = max(8000, bb.getInt(bodyStart + 4))
                bitsPerSample = max(8, bb.getShort(bodyStart + 14).toInt() and 0xFFFF)
            } else if (chunkId == "data") {
                dataOffset = bodyStart
                dataSize = min(max(0, chunkSize), wavBytes.size - bodyStart)
                break
            }
            offset = bodyStart + max(0, chunkSize) + (chunkSize and 1)
        }
        if (dataOffset < 0 || dataSize <= 0) return null

        val bytesPerSample = bitsPerSample / 8
        if (bytesPerSample <= 0) return null
        val frameSize = bytesPerSample * channels
        if (frameSize <= 0) return null
        val frameCount = dataSize / frameSize
        if (frameCount <= 0) return null

        val mono = FloatArray(frameCount)
        val dataBb = ByteBuffer.wrap(wavBytes, dataOffset, frameCount * frameSize).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until frameCount) {
            var sum = 0f
            for (c in 0 until channels) {
                val sample = when {
                    audioFormat == 3 && bitsPerSample == 32 -> dataBb.float.coerceIn(-1f, 1f)
                    bitsPerSample == 16 -> dataBb.short.toFloat() / 32768f
                    bitsPerSample == 24 -> {
                        val b0 = dataBb.get().toInt() and 0xFF
                        val b1 = dataBb.get().toInt() and 0xFF
                        val b2 = dataBb.get().toInt()
                        val v = (b2 shl 16) or (b1 shl 8) or b0
                        v.toFloat() / 8388608f
                    }
                    else -> {
                        if (bytesPerSample == 4) dataBb.int.toFloat() / 2147483648f
                        else ((dataBb.get().toInt() and 0xFF) - 128).toFloat() / 128f
                    }
                }
                sum += sample
            }
            mono[i] = (sum / channels.toFloat()).coerceIn(-1f, 1f)
        }
        return ParsedWav(mono, sampleRate)
    }

    private fun encodeMonoPcm16Wav(samples: FloatArray, sampleRate: Int): ByteArray {
        val dataBytes = samples.size * 2
        val totalSize = 44 + dataBytes
        val out = ByteArray(totalSize)
        val bb = ByteBuffer.wrap(out).order(ByteOrder.LITTLE_ENDIAN)
        out[0] = 'R'.code.toByte(); out[1] = 'I'.code.toByte(); out[2] = 'F'.code.toByte(); out[3] = 'F'.code.toByte()
        bb.putInt(4, 36 + dataBytes)
        out[8] = 'W'.code.toByte(); out[9] = 'A'.code.toByte(); out[10] = 'V'.code.toByte(); out[11] = 'E'.code.toByte()
        out[12] = 'f'.code.toByte(); out[13] = 'm'.code.toByte(); out[14] = 't'.code.toByte(); out[15] = ' '.code.toByte()
        bb.putInt(16, 16)
        bb.putShort(20, 1) // PCM
        bb.putShort(22, 1) // Mono
        bb.putInt(24, sampleRate)
        bb.putInt(28, sampleRate * 2)
        bb.putShort(32, 2)
        bb.putShort(34, 16)
        out[36] = 'd'.code.toByte(); out[37] = 'a'.code.toByte(); out[38] = 't'.code.toByte(); out[39] = 'a'.code.toByte()
        bb.putInt(40, dataBytes)
        var pos = 44
        for (s in samples) {
            val v = (s.coerceIn(-1f, 1f) * 32767f).roundToInt().coerceIn(-32768, 32767)
            bb.putShort(pos, v.toShort())
            pos += 2
        }
        return out
    }

    /**
     * Pitch-preserving WSOLA time-scale when requested speaking speed differs from 1.0x.
     */
    private fun timeScalePreservingPitch(input: FloatArray, sampleRate: Int, speed: Float): FloatArray {
        if (abs(speed - 1.0f) <= 0.02f || input.size < sampleRate / 10) {
            return input
        }
        val winLen = max(256, (sampleRate * 0.032).roundToInt())
        val synHop = winLen / 2
        val anaHop = max(1, (synHop * speed).roundToInt())
        val searchRadius = max(32, (sampleRate * 0.012).roundToInt())

        val hann = FloatArray(winLen) { i ->
            (0.5 * (1.0 - cos((2.0 * PI * i) / (winLen - 1)))).toFloat()
        }

        val estOutLen = max(winLen, (input.size / speed).roundToInt() + winLen)
        val out = FloatArray(estOutLen)
        val norm = FloatArray(estOutLen)

        var inPos = 0
        var outPos = 0
        var prevEndInPos = 0

        while (inPos + winLen <= input.size && outPos + winLen <= estOutLen) {
            var bestInPos = inPos
            if (outPos > 0 && prevEndInPos + synHop <= input.size) {
                var energyA = 0f
                var k0 = 0
                while (k0 < synHop) {
                    val a = input[prevEndInPos + k0]
                    energyA += a * a
                    k0 += 4
                }
                var bestCorr = Float.NEGATIVE_INFINITY
                val searchMin = max(0, inPos - searchRadius)
                val searchMax = min(input.size - winLen, inPos + searchRadius)
                var cand = searchMin
                while (cand <= searchMax) {
                    var dot = 0f
                    var energyB = 0f
                    var k = 0
                    while (k < synHop) {
                        val a = input[prevEndInPos + k]
                        val b = input[cand + k]
                        dot += a * b
                        energyB += b * b
                        k += 4
                    }
                    val corr = dot / sqrt(energyA * energyB + 1e-12f)
                    if (corr > bestCorr) {
                        bestCorr = corr
                        bestInPos = cand
                    }
                    cand += 2
                }
            }

            for (i in 0 until winLen) {
                val w = hann[i]
                out[outPos + i] += input[bestInPos + i] * w
                norm[outPos + i] += w
            }
            prevEndInPos = bestInPos + synHop
            inPos += anaHop
            outPos += synHop
        }

        val finalLen = max(1, min(estOutLen, outPos + synHop))
        val trimmed = FloatArray(finalLen)
        for (i in 0 until finalLen) {
            val n = norm[i]
            trimmed[i] = if (n > 1e-4f) (out[i] / n).coerceIn(-1f, 1f) else 0f
        }
        return trimmed
    }

    private fun resampleLinear(input: FloatArray, ratio: Float): FloatArray {
        if (input.isEmpty() || abs(ratio - 1.0f) <= 0.001f) {
            return input
        }
        val outLen = max(1, (input.size.toDouble() / ratio.toDouble()).roundToInt())
        val out = FloatArray(outLen)
        val lastIdx = input.size - 1
        for (i in 0 until outLen) {
            val srcPos = i.toDouble() * ratio.toDouble()
            val idx = srcPos.toInt().coerceIn(0, lastIdx)
            val nextIdx = min(lastIdx, idx + 1)
            val frac = (srcPos - idx.toDouble()).toFloat().coerceIn(0f, 1f)
            out[i] = (input[idx] + (input[nextIdx] - input[idx]) * frac).coerceIn(-1f, 1f)
        }
        return out
    }

    private fun validateAudibleSamples(samples: FloatArray, sampleRate: Int) {
        if (samples.isEmpty() || sampleRate <= 0) {
            throw IllegalStateException("생성된 음성 파일이 비어 있습니다. 다시 시도해 주세요.")
        }
        val durationSec = samples.size.toDouble() / sampleRate.toDouble()
        if (!durationSec.isFinite() || durationSec < MIN_AUDIBLE_DURATION_SEC) {
            throw IllegalStateException("생성된 음성 길이가 너무 짧아 재생할 수 없습니다.")
        }
        var peak = 0f
        var sumSq = 0.0
        for (s in samples) {
            if (!s.isFinite()) continue
            val a = abs(s)
            if (a > peak) peak = a
            sumSq += (s * s).toDouble()
        }
        val rms = sqrt(sumSq / samples.size.toDouble()).toFloat()
        if (peak < MIN_AUDIBLE_PEAK || rms < MIN_AUDIBLE_RMS) {
            Log.w(TAG, "Rejected silent Qwen3-TTS output: duration=${String.format(Locale.US, "%.2f", durationSec)}s peak=$peak rms=$rms")
            throw IllegalStateException(
                "음성 합성 결과에 유효한 소리가 감지되지 않았습니다. 대사를 짧게 나누어 다시 시도해 주세요."
            )
        }
    }

    private fun postProcessWav(
        rawWav: ByteArray,
        speed: Float,
        pitch: Float = 1.0f,
        expectedSampleRate: Int? = null
    ): Triple<ByteArray, Int, Double> {
        val parsed = parseWavToMonoFloat(rawWav)
            ?: throw IllegalStateException("생성된 WAV 오디오 형식을 해석할 수 없습니다.")
        if (expectedSampleRate != null && parsed.sampleRate != expectedSampleRate) {
            throw IllegalStateException(
                "생성된 음성 샘플레이트가 예상(${expectedSampleRate}Hz)과 다릅니다 (${parsed.sampleRate}Hz)."
            )
        }
        validateAudibleSamples(parsed.samples, parsed.sampleRate)
        val clampedPitch = pitch.coerceIn(0.5f, 1.5f)
        val needsPitch = abs(clampedPitch - 1.0f) > 0.02f
        val needsSpeed = abs(speed - 1.0f) > 0.02f
        if (!needsPitch && !needsSpeed) {
            val durationSec = ((parsed.samples.size.toDouble() / parsed.sampleRate.toDouble()) * 100.0).roundToInt() / 100.0
            return Triple(rawWav, parsed.sampleRate, durationSec)
        }
        val effectiveWsolaSpeed = if (needsPitch) (speed / clampedPitch) else speed
        val timeScaled = timeScalePreservingPitch(parsed.samples, parsed.sampleRate, effectiveWsolaSpeed)
        val finalSamples = if (needsPitch) resampleLinear(timeScaled, clampedPitch) else timeScaled
        validateAudibleSamples(finalSamples, parsed.sampleRate)
        val finalWav = encodeMonoPcm16Wav(finalSamples, parsed.sampleRate)
        val durationSec = ((finalSamples.size.toDouble() / parsed.sampleRate.toDouble()) * 100.0).roundToInt() / 100.0
        return Triple(finalWav, parsed.sampleRate, durationSec)
    }
}
