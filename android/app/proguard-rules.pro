# RONA-AI / KORA Android ProGuard & R8 keep rules

-keepattributes SourceFile,LineNumberTable,InnerClasses,EnclosingMethod,Signature

# Preserve NeodragonVideoEngine and all nested tokenizer/backend/request classes
-keep class com.korastudio.app.NeodragonVideoEngine { *; }
-keep class com.korastudio.app.NeodragonVideoEngine$* { *; }

# Preserve Capacitor native plugin bridge & video transcoder classes
-keep class com.korastudio.app.KoraOnDevicePlugin { *; }
-keep class com.korastudio.app.KoraOnDevicePlugin$* { *; }
-keep class com.korastudio.app.RonaVideoTranscoder { *; }
-keep class com.korastudio.app.RonaVideoTranscoder$* { *; }

# Preserve LiteRT CompiledModel / Environment / TensorBuffer JNI & reflection bindings
-keep class com.google.ai.edge.litert.** { *; }
-keep class com.google.ai.edge.litertlm.** { *; }
-dontwarn com.google.ai.edge.litert.**
-dontwarn com.google.ai.edge.litertlm.**
