package com.korastudio.app

import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Independent Capacitor plugin exposing Android ARM64 on-device Qwen3-TTS
 * (Voice Cloning, Voice Design, and Custom Voice) powered by `libaudiocpp_cli.so`.
 */
@CapacitorPlugin(name = "KoraQwen3Tts")
class KoraQwen3TtsPlugin : Plugin() {

    private val ioExecutor: ExecutorService = Executors.newCachedThreadPool()
    private val downloadActive = AtomicBoolean(false)
    private val downloadCancelFlag = AtomicBoolean(false)

    @Volatile
    private var engineInstance: KoraQwen3TtsEngine? = null

    @Volatile
    private var downloadModelId: String = ""

    @Volatile
    private var downloadPercent: Int = 0

    @Volatile
    private var downloadPhase: String = ""

    @Volatile
    private var downloadedMb: Double = 0.0

    @Volatile
    private var totalMb: Double = 0.0

    private fun getEngine(): KoraQwen3TtsEngine {
        val cur = engineInstance
        if (cur != null) return cur
        synchronized(this) {
            val existing = engineInstance
            if (existing != null) return existing
            val created = KoraQwen3TtsEngine(context)
            engineInstance = created
            return created
        }
    }

    private fun toJsObject(json: org.json.JSONObject): JSObject {
        return JSObject(json.toString())
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        ioExecutor.execute {
            try {
                val statusJson = getEngine().getStatusJson(
                    downloadActive = downloadActive.get(),
                    downloadModelId = downloadModelId,
                    downloadPercent = downloadPercent,
                    downloadPhase = downloadPhase,
                    downloadedMb = downloadedMb,
                    totalMb = totalMb
                )
                call.resolve(toJsObject(statusJson))
            } catch (t: Throwable) {
                call.reject(t.message ?: "Qwen3-TTS 상태를 조회하지 못했습니다.")
            }
        }
    }

    @PluginMethod
    fun downloadModel(call: PluginCall) {
        val modelId = call.getString("modelId")?.trim().orEmpty()
        if (modelId.isEmpty()) {
            call.reject("설치할 Qwen3-TTS 모델 ID가 필요합니다.")
            return
        }
        if (!downloadActive.compareAndSet(false, true)) {
            call.reject("이미 Qwen3-TTS 모델을 내려받고 있습니다.")
            return
        }
        downloadCancelFlag.set(false)
        downloadModelId = modelId
        downloadPercent = 0
        downloadPhase = "다운로드 준비 중"
        downloadedMb = 0.0
        totalMb = 0.0

        ioExecutor.execute {
            var resolvedPayload: JSObject? = null
            var rejectedMessage: String? = null
            try {
                val engine = getEngine()
                val spec = engine.downloadModel(
                    rawModelId = modelId,
                    cancelFlag = downloadCancelFlag,
                    listener = object : KoraQwen3TtsEngine.DownloadProgressListener {
                        override fun onProgress(
                            modelId: String,
                            phase: String,
                            percent: Int,
                            downloadedMb: Double,
                            totalMb: Double,
                            fileName: String
                        ) {
                            this@KoraQwen3TtsPlugin.downloadModelId = modelId
                            this@KoraQwen3TtsPlugin.downloadPhase = phase
                            this@KoraQwen3TtsPlugin.downloadPercent = percent
                            this@KoraQwen3TtsPlugin.downloadedMb = downloadedMb
                            this@KoraQwen3TtsPlugin.totalMb = totalMb

                            val ev = JSObject()
                            ev.put("modelId", modelId)
                            ev.put("phase", phase)
                            ev.put("percent", percent)
                            ev.put("downloadedMB", downloadedMb)
                            ev.put("totalMB", totalMb)
                            ev.put("fileName", fileName)
                            notifyListeners("qwen3TtsDownloadProgress", ev)
                        }
                    }
                )
                downloadModelId = spec.id
                downloadPercent = 100
                downloadPhase = "설치 완료"
                val statusJson = engine.getStatusJson(
                    downloadActive = false,
                    downloadModelId = "",
                    downloadPercent = 100,
                    downloadPhase = ""
                )
                resolvedPayload = toJsObject(statusJson)
            } catch (t: Throwable) {
                val cancelled = downloadCancelFlag.get()
                downloadPhase = if (cancelled) "취소됨" else "오류"
                val ev = JSObject()
                ev.put("modelId", downloadModelId)
                ev.put("phase", if (cancelled) "cancelled" else "error")
                ev.put("percent", downloadPercent)
                ev.put("downloadedMB", downloadedMb)
                ev.put("totalMB", totalMb)
                notifyListeners("qwen3TtsDownloadProgress", ev)
                rejectedMessage = t.message ?: "Qwen3-TTS 모델 다운로드에 실패했습니다."
            } finally {
                downloadActive.set(false)
            }
            if (resolvedPayload != null) {
                call.resolve(resolvedPayload)
            } else {
                call.reject(rejectedMessage ?: "Qwen3-TTS 모델 다운로드에 실패했습니다.")
            }
        }
    }

    @PluginMethod
    fun cancelDownload(call: PluginCall) {
        downloadCancelFlag.set(true)
        downloadPhase = "취소 중"
        val res = JSObject()
        res.put("ok", true)
        call.resolve(res)
    }

    @PluginMethod
    fun deleteModel(call: PluginCall) {
        val modelId = call.getString("modelId")?.trim().orEmpty()
        if (modelId.isEmpty()) {
            call.reject("삭제할 Qwen3-TTS 모델 ID가 필요합니다.")
            return
        }
        if (downloadActive.get() && downloadModelId.equals(modelId, ignoreCase = true)) {
            call.reject("현재 내려받는 중인 모델은 삭제할 수 없습니다. 다운로드를 먼저 취소해 주세요.")
            return
        }
        ioExecutor.execute {
            try {
                val engine = getEngine()
                val (deleted, freedBytes) = engine.deleteModel(modelId)
                val statusJson = engine.getStatusJson(
                    downloadActive = downloadActive.get(),
                    downloadModelId = downloadModelId,
                    downloadPercent = downloadPercent,
                    downloadPhase = downloadPhase,
                    downloadedMb = downloadedMb,
                    totalMb = totalMb
                )
                val res = JSObject()
                res.put("ok", true)
                res.put("modelId", modelId)
                res.put("deleted", deleted)
                res.put("freedBytes", freedBytes)
                res.put("freedMB", freedBytes / (1024.0 * 1024.0))
                res.put("status", toJsObject(statusJson))
                call.resolve(res)
            } catch (t: Throwable) {
                call.reject(t.message ?: "Qwen3-TTS 모델 삭제에 실패했습니다.")
            }
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        ioExecutor.execute {
            try {
                getEngine().stop()
                val res = JSObject()
                res.put("ok", true)
                call.resolve(res)
            } catch (t: Throwable) {
                call.reject(t.message ?: "Qwen3-TTS 중지에 실패했습니다.")
            }
        }
    }

    private fun createSynthesisProgressListener(): KoraQwen3TtsEngine.SynthesisProgressListener {
        return object : KoraQwen3TtsEngine.SynthesisProgressListener {
            override fun onProgress(modelId: String, phase: String, elapsedSec: Int, detail: String) {
                val ev = JSObject()
                ev.put("modelId", modelId)
                ev.put("phase", phase)
                ev.put("elapsedSec", elapsedSec)
                ev.put("detail", detail)
                notifyListeners("qwen3TtsSynthesisProgress", ev)
            }
        }
    }

    @PluginMethod
    fun synthesizeClone(call: PluginCall) {
        val text = call.getString("text")?.trim().orEmpty()
        val referenceWavPath = call.getString("referenceWavPath")
        val referenceWavBase64 = call.getString("referenceWavBase64")
        val voiceId = call.getString("voiceId")
        val referenceText = call.getString("referenceText") ?: call.getString("promptText")
        val speed = call.getDouble("speed", 1.0)?.toFloat() ?: 1.0f
        val pitch = call.getDouble("pitch", 1.0)?.toFloat() ?: 1.0f
        val language = call.getString("language", "ko")
        val preferredModelId = call.getString("modelId")
        val maxTokens = call.getInt("maxTokens")

        ioExecutor.execute {
            try {
                val out = getEngine().synthesizeClone(
                    text = text,
                    referenceWavPath = referenceWavPath,
                    referenceWavBase64 = referenceWavBase64,
                    voiceId = voiceId,
                    referenceText = referenceText,
                    speed = speed,
                    language = language,
                    preferredModelId = preferredModelId,
                    maxTokens = maxTokens,
                    progressListener = createSynthesisProgressListener(),
                    pitch = pitch
                )
                val res = JSObject()
                res.put("ok", true)
                res.put("audioBase64", Base64.encodeToString(out.wavBytes, Base64.NO_WRAP))
                res.put("mimeType", "audio/wav")
                res.put("sampleRate", out.sampleRate)
                res.put("durationSec", out.durationSec)
                res.put("modelId", out.modelId)
                if (!out.resolvedRefPath.isNullOrBlank()) {
                    res.put("referenceWavPath", out.resolvedRefPath)
                }
                call.resolve(res)
            } catch (t: Throwable) {
                call.reject(t.message ?: "온디바이스 Qwen3-TTS 목소리 복제에 실패했습니다.")
            }
        }
    }

    @PluginMethod
    fun designVoice(call: PluginCall) {
        val description = call.getString("description")?.trim().orEmpty()
        val text = call.getString("text")?.trim().orEmpty()
        val speed = call.getDouble("speed", 1.0)?.toFloat() ?: 1.0f
        val pitch = call.getDouble("pitch", 1.0)?.toFloat() ?: 1.0f
        val language = call.getString("language", "ko")
        val maxTokens = call.getInt("maxTokens")

        ioExecutor.execute {
            try {
                val out = getEngine().designVoice(
                    description = description,
                    text = text,
                    speed = speed,
                    language = language,
                    maxTokens = maxTokens,
                    progressListener = createSynthesisProgressListener(),
                    pitch = pitch
                )
                val res = JSObject()
                res.put("ok", true)
                res.put("audioBase64", Base64.encodeToString(out.wavBytes, Base64.NO_WRAP))
                res.put("mimeType", "audio/wav")
                res.put("sampleRate", out.sampleRate)
                res.put("durationSec", out.durationSec)
                res.put("modelId", out.modelId)
                call.resolve(res)
            } catch (t: Throwable) {
                call.reject(t.message ?: "온디바이스 보이스 디자인 생성에 실패했습니다.")
            }
        }
    }

    @PluginMethod
    fun synthesizeCustomVoice(call: PluginCall) {
        val speaker = call.getString("speaker")?.trim().orEmpty()
        val instruction = call.getString("instruction")
        val text = call.getString("text")?.trim().orEmpty()
        val speed = call.getDouble("speed", 1.0)?.toFloat() ?: 1.0f
        val pitch = call.getDouble("pitch", 1.0)?.toFloat() ?: 1.0f
        val language = call.getString("language", "ko")
        val maxTokens = call.getInt("maxTokens")

        ioExecutor.execute {
            try {
                val out = getEngine().synthesizeCustomVoice(
                    speaker = speaker,
                    instruction = instruction,
                    text = text,
                    speed = speed,
                    language = language,
                    maxTokens = maxTokens,
                    progressListener = createSynthesisProgressListener(),
                    pitch = pitch
                )
                val res = JSObject()
                res.put("ok", true)
                res.put("speaker", out.speaker ?: speaker)
                res.put("audioBase64", Base64.encodeToString(out.wavBytes, Base64.NO_WRAP))
                res.put("mimeType", "audio/wav")
                res.put("sampleRate", out.sampleRate)
                res.put("durationSec", out.durationSec)
                res.put("modelId", out.modelId)
                call.resolve(res)
            } catch (t: Throwable) {
                call.reject(t.message ?: "온디바이스 커스텀 보이스 합성에 실패했습니다.")
            }
        }
    }

    override fun handleOnDestroy() {
        downloadCancelFlag.set(true)
        try {
            engineInstance?.stop()
        } catch (_: Throwable) {
            // Ignore cleanup failure
        }
        try {
            ioExecutor.shutdownNow()
        } catch (_: Throwable) {
            // Ignore
        }
        super.handleOnDestroy()
    }
}
