import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const localDequantizerJavaPath = path.join(
  repoRoot,
  'android',
  'app',
  'src',
  'main',
  'java',
  'com',
  'korastudio',
  'app',
  'SafetensorsInt8Dequantizer.java'
);
const modularVideoDequantizerJavaPath = path.resolve(
  repoRoot,
  '..',
  'rona-engine-video',
  'lib',
  'src',
  'main',
  'java',
  'com',
  'korastudio',
  'app',
  'SafetensorsInt8Dequantizer.java'
);
const dequantizerJavaPath = existsSync(localDequantizerJavaPath)
  ? localDequantizerJavaPath
  : modularVideoDequantizerJavaPath;
const dequantizerTestJavaPath = path.join(
  repoRoot,
  'android',
  'app',
  'src',
  'test',
  'java',
  'com',
  'korastudio',
  'app',
  'SafetensorsInt8DequantizerTest.java'
);
const pluginJavaPath = path.join(
  repoRoot,
  'android',
  'app',
  'src',
  'main',
  'java',
  'com',
  'korastudio',
  'app',
  'KoraOnDevicePlugin.java'
);

describe('INT8 Safetensors 네이티브 스트리밍 역양자화 실실행 테스트 (JVM)', () => {
  it('SafetensorsInt8Dequantizer.java 및 전체 JUnit 테스트 케이스가 컴파일·실행 통과한다', () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'rona-int8-dequant-'));
    try {
      // Minimal org.junit shim so SafetensorsInt8DequantizerTest.java executes directly on JDK without Android SDK
      const junitDir = path.join(tmpDir, 'org', 'junit');
      const runnerDir = path.join(tmpDir, 'com', 'korastudio', 'app');
      const classesDir = path.join(tmpDir, 'classes');
      execFileSync(process.execPath, [
        '-e',
        `const fs=require('fs');fs.mkdirSync(${JSON.stringify(junitDir)},{recursive:true});fs.mkdirSync(${JSON.stringify(runnerDir)},{recursive:true});fs.mkdirSync(${JSON.stringify(classesDir)},{recursive:true});`,
      ]);

      writeFileSync(
        path.join(junitDir, 'Test.java'),
        `package org.junit;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
@Retention(RetentionPolicy.RUNTIME)
public @interface Test {}
`
      );
      writeFileSync(
        path.join(junitDir, 'Assert.java'),
        `package org.junit;
import java.util.Arrays;
import java.util.Objects;
public final class Assert {
    public static void assertTrue(boolean c) { assertTrue("Expected true", c); }
    public static void assertTrue(String m, boolean c) { if (!c) throw new AssertionError(m); }
    public static void assertFalse(boolean c) { assertFalse("Expected false", c); }
    public static void assertFalse(String m, boolean c) { if (c) throw new AssertionError(m); }
    public static void assertNotNull(String m, Object o) { if (o == null) throw new AssertionError(m); }
    public static void assertNotNull(Object o) { assertNotNull("Expected non-null", o); }
    public static void assertEquals(Object a, Object b) { assertEquals("Mismatch: expected=" + a + ", actual=" + b, a, b); }
    public static void assertEquals(String m, Object a, Object b) { if (!Objects.equals(a, b)) throw new AssertionError(m); }
    public static void assertEquals(long a, long b) { if (a != b) throw new AssertionError("expected=" + a + ", actual=" + b); }
    public static void assertEquals(float a, float b, float d) { assertEquals("expected=" + a + ", actual=" + b, a, b, d); }
    public static void assertEquals(String m, float a, float b, float d) {
        if (Float.isNaN(a) && Float.isNaN(b)) return;
        if (Math.abs(a - b) > d) throw new AssertionError(m + " (expected=" + a + ", actual=" + b + ")");
    }
    public static void assertArrayEquals(byte[] a, byte[] b) {
        if (!Arrays.equals(a, b)) throw new AssertionError("byte[] mismatch");
    }
    public static void fail(String m) { throw new AssertionError(m); }
}
`
      );
      writeFileSync(
        path.join(runnerDir, 'Int8TestRunner.java'),
        `package com.korastudio.app;
import java.lang.reflect.Method;
import org.junit.Test;
public final class Int8TestRunner {
    public static void main(String[] args) throws Exception {
        SafetensorsInt8DequantizerTest suite = new SafetensorsInt8DequantizerTest();
        int passed = 0;
        for (Method m : SafetensorsInt8DequantizerTest.class.getDeclaredMethods()) {
            if (m.isAnnotationPresent(Test.class)) {
                m.invoke(suite);
                System.out.println("PASS " + m.getName());
                passed++;
            }
        }
        if (passed < 6) {
            throw new AssertionError("Expected at least 6 test methods, ran " + passed);
        }
        System.out.println("TOTAL_PASSED=" + passed);
    }
}
`
      );

      execFileSync(
        'javac',
        [
          '--release',
          '21',
          '-Xlint:all',
          '-Werror',
          '-d',
          classesDir,
          path.join(junitDir, 'Test.java'),
          path.join(junitDir, 'Assert.java'),
          dequantizerJavaPath,
          dequantizerTestJavaPath,
          path.join(runnerDir, 'Int8TestRunner.java'),
        ],
        { encoding: 'utf8', stdio: 'pipe' }
      );

      const output = execFileSync(
        'java',
        ['-cp', classesDir, 'com.korastudio.app.Int8TestRunner'],
        { encoding: 'utf8', stdio: 'pipe' }
      );

      assert.match(output, /PASS fastPathSkipsNonInt8SafetensorsWithZeroPreprocessing/);
      assert.match(output, /PASS dequantizesTensorwiseAndPreservesMixedF16Bf16F32AndStripsAuxTensors/);
      assert.match(output, /PASS dequantizesPerRowPerChannelAndScaleVariants/);
      assert.match(output, /PASS dequantizesInt8Blockwise2DAnd1DGroupwiseAndCeilTiles/);
      assert.match(output, /PASS dequantizesInt8ConvrotMatchesReferenceHadamardInverseAcrossGroupSizes/);
      assert.match(output, /PASS rejectsUnsupportedInt8FormatsWithoutCreatingCorruptOutput/);
      assert.match(output, /PASS checksDiskSpaceAndCleansUpTempFileOnFailureOrCancellation/);
      assert.match(output, /PASS streamsLargeMultiChunkTensorAndNestedComfyParamsAndFileQuantMetadata/);
      assert.match(output, /TOTAL_PASSED=8/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('KoraOnDevicePlugin INT8/FP8 전처리 연동 및 가드레일 정적 검증', () => {
  it('convertSdModelInternal이 헤더 사전 검사, 공간 체크, 0~50%/50~100% 진행률, finally 임시 파일 삭제를 연결한다', () => {
    const pluginSrc = readFileSync(pluginJavaPath, 'utf8');
    const dequantSrc = readFileSync(dequantizerJavaPath, 'utf8');
    const unifiedDequantSrc = readFileSync(
      path.join(repoRoot, 'android', 'app', 'src', 'main', 'java', 'com', 'korastudio', 'app', 'SafetensorsDequantizer.java'),
      'utf8'
    );
    const lockSrc = readFileSync(path.join(repoRoot, 'rona-artifacts.lock.json'), 'utf8');

    // INT8 / FP8 unified preprocessing hooks in KoraOnDevicePlugin.java
    assert.ok(pluginSrc.includes('SafetensorsDequantizer.isSafetensorsPath(inputAbsPath)'));
    assert.ok(pluginSrc.includes('SafetensorsDequantizer.inspect(inputFile)'));
    assert.ok(pluginSrc.includes('SafetensorsDequantizer.dequantizeToBf16('));
    assert.ok(pluginSrc.includes('.dequant_bf16.tmp.safetensors'));
    assert.ok(pluginSrc.includes('getAvailableDiskBytesForDir(workDir)'));
    assert.ok(pluginSrc.includes('Math.min(50, Math.max(0, (int) Math.round(pct * 0.50)))'));
    assert.ok(pluginSrc.includes('usedDequantPreprocess ? Math.min(99, 50 + (int) Math.round(rawPct * 0.50)) : rawPct'));
    assert.ok(pluginSrc.includes('if (dequantTmpFile != null && dequantTmpFile.exists())'));

    // Ensure zero-overhead bypass & lockfile/Hexagon guardrails untouched
    assert.ok(lockSrc.includes('rona-engine-sdcpp-arm64-v8a-v1.0.5.zip'));
    assert.ok(pluginSrc.includes('pb.environment().put("KORA_OPENCL_DISABLE", "1")'));
    assert.ok(pluginSrc.includes('remove("GGML_HEXAGON_POWER_MODE")'));
    assert.ok(pluginSrc.includes('auto(htp-safe)'));

    // Forbidden words check across new/modified Java files
    const forbiddenRe = /(공식|호환판|호환|완전판|최종|완전|완벽|초고도|원본\s*기준)/;
    assert.equal(forbiddenRe.test(dequantSrc), false, 'SafetensorsInt8Dequantizer.java에 금지어가 포함되어 있습니다.');
    assert.equal(forbiddenRe.test(unifiedDequantSrc), false, 'SafetensorsDequantizer.java에 금지어가 포함되어 있습니다.');
  });
});
