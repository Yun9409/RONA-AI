package com.korastudio.app

import android.content.Context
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
import java.util.ArrayDeque
import java.util.Locale
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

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
        val description: String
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
        val speaker: String? = null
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

    companion object {
        private const val TAG = "KoraQwen3Tts"
        private const val NATIVE_CLI_SO = "libaudiocpp_cli.so"
        private const val MODELS_SUBDIR = "models/audio"
        private const val DEFAULT_SAMPLE_RATE = 24000
        private const val LOG_TAIL_MAX_LINES = 50
        private const val CLI_TIMEOUT_SECONDS = 240L

        const val MODEL_BASE_06B = "qwen3-tts-0.6b-base"
        const val MODEL_BASE_17B = "qwen3-tts-1.7b-base"
        const val MODEL_VOICE_DESIGN_17B = "qwen3-tts-1.7b-voicedesign"
        const val MODEL_CUSTOM_VOICE_17B = "qwen3-tts-1.7b-customvoice"

        val MODEL_SPECS: List<ModelSpec> = listOf(
            ModelSpec(
                id = MODEL_BASE_06B,
                name = "Qwen3-TTS 보이스 클로닝",
                variant = "base",
                uiScope = "main",
                fileName = "qwen3-tts-12hz-0.6b-base-q8_0.gguf",
                url = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/Qwen3-TTS-12Hz-0.6B-Base-GGUF/qwen3-tts-12hz-0.6b-base-q8_0.gguf",
                sizeHint = "약 1.0 GB",
                minBytes = 50L * 1024L * 1024L,
                recommended = true,
                description = "기기 오프라인 목소리 복제"
            ),
            ModelSpec(
                id = MODEL_BASE_17B,
                name = "Qwen3-TTS 1.7B 보이스 클로닝",
                variant = "base",
                uiScope = "main",
                fileName = "qwen3-tts-12hz-1.7b-base-q8_0_v2.gguf",
                url = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/Qwen3-TTS-12Hz-1.7B-Base-GGUF/qwen3-tts-12hz-1.7b-base-q8_0_v2.gguf",
                sizeHint = "약 2.4 GB",
                minBytes = 100L * 1024L * 1024L,
                recommended = false,
                description = "고정밀 1.7B 오프라인 목소리 복제"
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
                description = "글 묘사로 새 캐릭터 목소리 생성"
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
                description = "기본 화자 9종과 감정 지시로 바로 합성"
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
    }

    private val appContext: Context = context.applicationContext ?: context
    private val synthLock = Any()
    private val stopRequested = AtomicBoolean(false)

    @Volatile
    private var activeProcess: Process? = null

    @Volatile
    private var activeModelId: String? = null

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
        if (requested != null && requested.variant == "base" && isModelInstalled(requested)) {
            return requested to getModelFile(requested)
        }
        val base06 = MODEL_SPECS.first { it.id == MODEL_BASE_06B }
        if (isModelInstalled(base06)) return base06 to getModelFile(base06)
        val base17 = MODEL_SPECS.first { it.id == MODEL_BASE_17B }
        if (isModelInstalled(base17)) return base17 to getModelFile(base17)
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
        val base06 = MODEL_SPECS.first { it.id == MODEL_BASE_06B }
        val base17 = MODEL_SPECS.first { it.id == MODEL_BASE_17B }
        val voiceDesign = MODEL_SPECS.first { it.id == MODEL_VOICE_DESIGN_17B }
        val customVoice = MODEL_SPECS.first { it.id == MODEL_CUSTOM_VOICE_17B }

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
        out.put("baseInstalled", baseInstalled)
        out.put("base06bInstalled", base06Installed)
        out.put("base17bInstalled", base17Installed)
        out.put("voiceDesignInstalled", voiceDesignInstalled)
        out.put("customVoiceInstalled", customVoiceInstalled)
        out.put("ready", binaryReady && (baseInstalled || voiceDesignInstalled || customVoiceInstalled))
        out.put("activeModelId", activeModelId ?: JSONObject.NULL)
        out.put("models", modelsArr)
        out.put("activeDownload", dlObj)
        return out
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
        var conn: HttpURLConnection? = null
        try {
            var currentUrl = spec.url
            var status = -1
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

            if (conn == null || status !in 200..299) {
                throw IllegalStateException("${spec.name} 다운로드 실패 (HTTP $status)")
            }

            val totalLen = conn.getHeaderField("Content-Length")?.trim()?.toLongOrNull() ?: -1L
            var received = 0L
            var lastEmit = 0L

            BufferedInputStream(conn.inputStream, 65536).use { input ->
                FileOutputStream(partFile).use { fos ->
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
                        if (now - lastEmit >= 250L || (totalLen > 0 && received >= totalLen)) {
                            lastEmit = now
                            val pct = if (totalLen > 0) {
                                min(99, ((received.toDouble() / totalLen.toDouble()) * 100.0).roundToInt())
                            } else {
                                10
                            }
                            listener?.onProgress(
                                spec.id,
                                "${spec.name} 내려받는 중",
                                pct,
                                received / (1024.0 * 1024.0),
                                if (totalLen > 0) totalLen / (1024.0 * 1024.0) else 0.0,
                                spec.fileName
                            )
                        }
                    }
                    fos.flush()
                }
            }

            if (totalLen > 0 && received != totalLen) {
                throw IllegalStateException("${spec.fileName} 파일 크기가 일치하지 않습니다 ($received/$totalLen)")
            }
            if (received < spec.minBytes) {
                throw IllegalStateException("${spec.fileName} 다운로드 파일이 손상되었습니다 ($received bytes)")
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
        } catch (e: Exception) {
            if (partFile.exists()) {
                partFile.delete()
            }
            throw e
        } finally {
            conn?.disconnect()
        }
    }

    fun deleteModel(rawModelId: String): Pair<Boolean, Long> {
        val clean = rawModelId.trim().lowercase(Locale.ROOT)
        val targets: List<ModelSpec> = when (clean) {
            MODEL_BASE_06B, "tts-qwen3-0.6b-base", "qwen3-tts-base", "qwen3-tts-clone", "qwen3-tts", "ondevice_qwen3_tts_clone" ->
                listOf(
                    MODEL_SPECS.first { it.id == MODEL_BASE_06B },
                    MODEL_SPECS.first { it.id == MODEL_BASE_17B }
                )
            else -> {
                val spec = resolveModelSpec(rawModelId)
                    ?: throw IllegalArgumentException("삭제할 수 없는 Qwen3-TTS 모델입니다: $rawModelId")
                listOf(spec)
            }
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
        stopRequested.set(true)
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
        preferredModelId: String? = null
    ): SynthesisResult {
        val cleanText = text.trim()
        if (cleanText.isEmpty()) {
            throw IllegalArgumentException("합성할 대사가 비어 있습니다.")
        }
        val cli = resolveCliBinary()
            ?: throw IllegalStateException("온디바이스 Qwen3-TTS 실행 엔진이 패키징되어 있지 않습니다.")
        val (spec, modelFile) = resolveInstalledCloneModel(preferredModelId)
            ?: throw IllegalStateException("기기 Qwen3-TTS 보이스 클로닝 모델이 설치되지 않았습니다. 보이스 스튜디오에서 모델을 먼저 설치해 주세요.")

        // Terminate any previously running model process before acquiring synthLock to protect mobile RAM.
        stop()

        synchronized(synthLock) {
            stopRequested.set(false)
            activeModelId = spec.id
            val workDir = File(appContext.cacheDir, "qwen3_clone_${System.currentTimeMillis()}")
            try {
                workDir.mkdirs()
                val refWav = resolveReferenceWavFile(workDir, voiceId, referenceWavPath, referenceWavBase64)
                    ?: throw IllegalStateException("참조 목소리 WAV 파일을 찾을 수 없습니다. 보이스 보관함에서 목소리를 먼저 등록해 주세요.")

                val lang = normalizeLanguage(language)
                val args = mutableListOf(
                    cli.absolutePath,
                    "--task", "clon",
                    "--family", "qwen3_tts",
                    "--model", modelFile.absolutePath,
                    "--backend", "cpu",
                    "--threads", resolveThreadCount().toString(),
                    "--text", cleanText,
                    "--language", lang,
                    "--voice-ref", refWav.absolutePath,
                    "--out-format", "pcm16",
                    "--out-dir", workDir.absolutePath
                )
                val cleanRefText = referenceText?.trim().orEmpty()
                if (cleanRefText.isNotEmpty()) {
                    args.add("--reference-text")
                    args.add(cleanRefText)
                } else {
                    args.add("--request-option")
                    args.add("x_vector_only_mode=true")
                }

                val rawWav = runCliAndReadWav(args, workDir)
                val clampedSpeed = speed.coerceIn(0.5f, 2.0f)
                val processed = postProcessWav(rawWav, clampedSpeed)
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

    fun designVoice(
        description: String,
        text: String,
        speed: Float,
        language: String?
    ): SynthesisResult {
        val cleanDesc = description.trim()
        val cleanText = text.trim()
        if (cleanDesc.isEmpty()) {
            throw IllegalArgumentException("목소리 묘사를 입력해 주세요.")
        }
        if (cleanText.isEmpty()) {
            throw IllegalArgumentException("생성할 샘플 대사를 입력해 주세요.")
        }
        val cli = resolveCliBinary()
            ?: throw IllegalStateException("온디바이스 Qwen3-TTS 실행 엔진이 패키징되어 있지 않습니다.")
        val spec = MODEL_SPECS.first { it.id == MODEL_VOICE_DESIGN_17B }
        if (!isModelInstalled(spec)) {
            throw IllegalStateException("기기 Qwen3-TTS 1.7B 보이스 디자인 모델이 설치되지 않았습니다. 받기 버튼으로 먼저 설치해 주세요.")
        }
        val modelFile = getModelFile(spec)

        // Ensure previous model process is fully released before launching 1.7B VoiceDesign.
        stop()

        synchronized(synthLock) {
            stopRequested.set(false)
            activeModelId = spec.id
            val workDir = File(appContext.cacheDir, "qwen3_vdes_${System.currentTimeMillis()}")
            try {
                workDir.mkdirs()
                val lang = normalizeLanguage(language)
                val args = listOf(
                    cli.absolutePath,
                    "--task", "vdes",
                    "--family", "qwen3_tts",
                    "--model", modelFile.absolutePath,
                    "--backend", "cpu",
                    "--threads", resolveThreadCount().toString(),
                    "--text", cleanText,
                    "--language", lang,
                    "--instruct", cleanDesc,
                    "--out-format", "pcm16",
                    "--out-dir", workDir.absolutePath
                )

                val rawWav = runCliAndReadWav(args, workDir)
                val clampedSpeed = speed.coerceIn(0.8f, 1.2f)
                val processed = postProcessWav(rawWav, clampedSpeed)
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
        language: String?
    ): SynthesisResult {
        val speakerSpec = resolveCustomSpeaker(speaker)
            ?: throw IllegalArgumentException(
                "지원하는 기본 화자 9종 중 하나를 선택해 주세요: ${CUSTOM_SPEAKERS.joinToString(", ") { it.id }}"
            )
        val cleanText = text.trim()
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

        // Ensure previous model process is fully released before launching 1.7B CustomVoice.
        stop()

        synchronized(synthLock) {
            stopRequested.set(false)
            activeModelId = spec.id
            val workDir = File(appContext.cacheDir, "qwen3_custom_${System.currentTimeMillis()}")
            try {
                workDir.mkdirs()
                val lang = normalizeLanguage(language)
                val args = mutableListOf(
                    cli.absolutePath,
                    "--task", "tts",
                    "--family", "qwen3_tts",
                    "--model", modelFile.absolutePath,
                    "--backend", "cpu",
                    "--threads", resolveThreadCount().toString(),
                    "--text", cleanText,
                    "--language", lang,
                    "--request-option", "voice_id=${speakerSpec.apiId}",
                    "--out-format", "pcm16",
                    "--out-dir", workDir.absolutePath
                )
                val cleanInstruct = instruction?.trim().orEmpty()
                if (cleanInstruct.isNotEmpty()) {
                    args.add("--instruct")
                    args.add(cleanInstruct)
                }

                val rawWav = runCliAndReadWav(args, workDir)
                val clampedSpeed = speed.coerceIn(0.5f, 2.0f)
                val processed = postProcessWav(rawWav, clampedSpeed)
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

    private fun resolveThreadCount(): Int {
        val cores = Runtime.getRuntime().availableProcessors()
        return max(2, min(4, cores / 2))
    }

    private fun normalizeLanguage(raw: String?): String {
        val clean = raw?.trim()?.lowercase(Locale.ROOT)?.split('-', '_')?.firstOrNull().orEmpty()
        return if (clean.isEmpty()) "ko" else clean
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
        if (!referenceWavBase64.isNullOrBlank()) {
            val trimmed = referenceWavBase64.trim()
            val b64 = if (trimmed.contains(",")) trimmed.substringAfter(",").trim() else trimmed
            val bytes = Base64.decode(b64, Base64.DEFAULT)
            if (bytes != null && bytes.size >= 44) {
                val tempRef = File(workDir, "ref_voice.wav")
                FileOutputStream(tempRef).use { fos ->
                    fos.write(bytes)
                    fos.flush()
                }
                return tempRef
            }
        }
        val safeId = sanitizeVoiceKey(voiceId)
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

    private fun runCliAndReadWav(cmd: List<String>, outDir: File): ByteArray {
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

        val finished = try {
            proc.waitFor(CLI_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            false
        } finally {
            if (activeProcess === proc) {
                activeProcess = null
            }
        }

        if (!finished) {
            terminateProcessQuietly(proc)
            joinQuietly(logThread, 1500L)
            if (stopRequested.get()) {
                throw IllegalStateException("음성 합성이 중지되었습니다.")
            }
            val tail = formatLogTail(logRing)
            throw IllegalStateException(
                "Qwen3-TTS 음성 생성 시간이 초과되었습니다." + if (tail.isNotEmpty()) "\n$tail" else ""
            )
        }

        joinQuietly(logThread, 2000L)
        val exitCode = proc.exitValue()
        val tail = formatLogTail(logRing)

        if (stopRequested.get()) {
            throw IllegalStateException("음성 합성이 중지되었습니다.")
        }

        if (exitCode != 0) {
            val reason = when {
                tail.isNotEmpty() -> tail
                exitCode == 137 -> "기기 메모리 부족으로 음성 생성이 종료되었습니다 (SIGKILL · 코드 137)"
                exitCode == 143 -> "외부 종료 신호로 중단되었습니다 (SIGTERM · 코드 143)"
                else -> "엔진 오류 (종료 코드 $exitCode)"
            }
            Log.e(TAG, "libaudiocpp_cli.so failed rc=$exitCode\n$reason")
            throw IllegalStateException("Qwen3-TTS 온디바이스 합성 실패: $reason")
        }

        val wavFile = findGeneratedWav(outDir)
            ?: throw IllegalStateException(
                "Qwen3-TTS 음성 파일이 생성되지 않았습니다." + if (tail.isNotEmpty()) "\n$tail" else ""
            )
        return readAllBytes(wavFile)
    }

    private fun findGeneratedWav(dir: File): File? {
        val files = dir.listFiles() ?: return null
        return files
            .filter {
                it.isFile &&
                    it.name.lowercase(Locale.ROOT).endsWith(".wav") &&
                    !it.name.equals("ref_voice.wav", ignoreCase = true) &&
                    it.length() >= 44L
            }
            .maxByOrNull { it.lastModified() }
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
                var bestCorr = Float.NEGATIVE_INFINITY
                val searchMin = max(0, inPos - searchRadius)
                val searchMax = min(input.size - winLen, inPos + searchRadius)
                var cand = searchMin
                while (cand <= searchMax) {
                    var corr = 0f
                    var k = 0
                    while (k < synHop) {
                        corr += input[prevEndInPos + k] * input[cand + k]
                        k += 4
                    }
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

    private fun postProcessWav(rawWav: ByteArray, speed: Float): Triple<ByteArray, Int, Double> {
        val parsed = parseWavToMonoFloat(rawWav)
            ?: return Triple(rawWav, DEFAULT_SAMPLE_RATE, 0.0)
        val scaled = timeScalePreservingPitch(parsed.samples, parsed.sampleRate, speed)
        val finalWav = if (abs(speed - 1.0f) <= 0.02f) rawWav else encodeMonoPcm16Wav(scaled, parsed.sampleRate)
        val durationSec = ((scaled.size.toDouble() / parsed.sampleRate.toDouble()) * 100.0).roundToInt() / 100.0
        return Triple(finalWav, parsed.sampleRate, durationSec)
    }
}
