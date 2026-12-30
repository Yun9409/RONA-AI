package com.korastudio.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files

class KoraQwen3TtsEngineTest {

    private fun argValue(args: List<String>, flag: String): String? {
        val idx = args.indexOf(flag)
        return if (idx >= 0 && idx + 1 < args.size) args[idx + 1] else null
    }

    @Test
    fun allFourCliArgBuildersIncludeOutOutputWavAlongsideOutDir() {
        val workDir = Files.createTempDirectory("rona-qwen3-args-").toFile()
        try {
            val expectedOut = File(workDir, KoraQwen3TtsEngine.DEFAULT_OUTPUT_WAV_NAME).absolutePath

            val basePair = KoraQwen3TtsEngine.buildQwen3TtsBaseCliArgs(
                cliPath = "/bin/libaudiocpp_cli.so",
                modelPath = "/models/qwen3-base.gguf",
                threads = 4,
                text = "안녕하세요 테스트입니다.",
                language = "korean",
                voiceRefPath = "/voices/ref.wav",
                outDir = workDir.absolutePath,
                referenceText = "참조 대사입니다.",
                maxTokens = 256
            )
            assertEquals(expectedOut, argValue(basePair.first, "--out"))
            assertEquals(workDir.absolutePath, argValue(basePair.first, "--out-dir"))
            assertEquals(expectedOut, argValue(basePair.second, "--out"))
            assertEquals(workDir.absolutePath, argValue(basePair.second, "--out-dir"))

            val vdesPair = KoraQwen3TtsEngine.buildQwen3TtsVoiceDesignCliArgs(
                cliPath = "/bin/libaudiocpp_cli.so",
                modelPath = "/models/qwen3-vdes.gguf",
                threads = 4,
                text = "보이스 디자인 테스트입니다.",
                language = "korean",
                instruct = "차분하고 따뜻한 여성 목소리",
                outDir = workDir.absolutePath,
                maxTokens = 256
            )
            assertEquals(expectedOut, argValue(vdesPair.first, "--out"))
            assertEquals(workDir.absolutePath, argValue(vdesPair.first, "--out-dir"))
            assertEquals(expectedOut, argValue(vdesPair.second, "--out"))

            val customPair = KoraQwen3TtsEngine.buildQwen3TtsCustomVoiceCliArgs(
                cliPath = "/bin/libaudiocpp_cli.so",
                modelPath = "/models/qwen3-custom.gguf",
                threads = 4,
                text = "커스텀 보이스 테스트입니다.",
                language = "korean",
                speakerApiId = "sohee",
                instruction = "밝게",
                outDir = workDir.absolutePath,
                maxTokens = 256
            )
            assertEquals(expectedOut, argValue(customPair.first, "--out"))
            assertEquals(workDir.absolutePath, argValue(customPair.first, "--out-dir"))
            assertEquals(expectedOut, argValue(customPair.second, "--out"))

            val voxPair = KoraQwen3TtsEngine.buildVoxCpm2CliArgs(
                cliPath = "/bin/libaudiocpp_cli.so",
                modelPath = "/models/voxcpm2-q8_0.gguf",
                threads = 4,
                text = "한국어 자연 음성 테스트입니다.",
                outDir = workDir.absolutePath,
                voiceRefPath = "/voices/ref_padded.wav",
                referenceText = "참조 음성 문장입니다.",
                maxTokens = 256
            )
            assertEquals(expectedOut, argValue(voxPair.first, "--out"))
            assertEquals(workDir.absolutePath, argValue(voxPair.first, "--out-dir"))
            assertEquals(expectedOut, argValue(voxPair.second, "--out"))
            assertFalse("VoxCPM2 CLI must not pass --language", voxPair.first.contains("--language"))
        } finally {
            workDir.deleteRecursively()
        }
    }

    @Test
    fun findGeneratedWavPrefersValidOutputWavAndFallsBackToDirectoryScan() {
        val dir = Files.createTempDirectory("rona-qwen3-wav-").toFile()
        try {
            val validPayload = ByteArray(128) { 1 }
            val refWav = File(dir, "ref_voice.wav")
            val paddedRef = File(dir, "ref_voice_padded.wav")
            val fallbackWav = File(dir, "chunk_000.wav")
            val outputWav = File(dir, "output.wav")

            FileOutputStream(refWav).use { it.write(validPayload) }
            FileOutputStream(paddedRef).use { it.write(validPayload) }
            FileOutputStream(fallbackWav).use { it.write(validPayload) }
            FileOutputStream(outputWav).use { it.write(validPayload) }
            // Even when fallbackWav has a newer mtime, output.wav must take top priority
            assertTrue(fallbackWav.setLastModified(System.currentTimeMillis() + 5_000L))

            val pickedPrimary = KoraQwen3TtsEngine.findGeneratedWav(dir)
            assertNotNull(pickedPrimary)
            assertEquals("output.wav", pickedPrimary!!.name)

            // Truncated (<44 bytes) output.wav must fall back to valid directory scan excluding ref_voice*.wav
            FileOutputStream(outputWav).use { it.write(ByteArray(16)) }
            val pickedAfterTruncated = KoraQwen3TtsEngine.findGeneratedWav(dir)
            assertNotNull(pickedAfterTruncated)
            assertEquals("chunk_000.wav", pickedAfterTruncated!!.name)

            // Missing output.wav falls back cleanly as well
            assertTrue(outputWav.delete())
            val pickedFallback = KoraQwen3TtsEngine.findGeneratedWav(dir)
            assertNotNull(pickedFallback)
            assertEquals("chunk_000.wav", pickedFallback!!.name)
        } finally {
            dir.deleteRecursively()
        }
    }
}
