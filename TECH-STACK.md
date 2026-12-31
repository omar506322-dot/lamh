# التقنيات المختارة وأسبابها

فُحصت البيئة والتوثيق في 30-12-2026. الأسعار بالدولار وقابلة للتغيير من مزوديها.

## نتيجة فحص الجهاز

| البند | الموجود | الأثر على القرار |
|---|---|---|
| Windows | 11 Pro، بناء 26300 | يدعم Windows Graphics Capture وOCR العربي (`ar-SA` مثبت) |
| المعالج والذاكرة | i5-12400F، ‏16GB | الصوت المحلي ممكن، ونموذج لغوي كبير محلياً غير عملي مع Blender |
| كرت الشاشة | RTX 3050 ‏8GB | يكفي Whisper Turbo وBlender معاً |
| الأقراص | C: ‏SSD مساحته الحرة محدودة، D: ‏HDD فيه نحو 900GB | المشروع والنماذج على D: |
| ‎.NET SDK | 10.0.400 | خدمة التحكم بـ C# بدون تثبيت إضافي |
| Rust وأدوات C++ | غير موجودة | سبب رئيسي لاستبعاد Tauri |
| Blender | ثُبّت 5.3.1 الرسمي | الجسر مبني على واجهة bpy لهذا الإصدار |
| Unreal | 5.8 و5.6 | التحكم بالمشهد عبر خادم MCP داخل المحرر |

## القرارات

| الطبقة | القرار | البديل المستبعد والسبب |
|---|---|---|
| التطبيق المكتبي | Electron 45 | Tauri: يعتمد على WebView2 ويحتاج Rust وأدوات C++. ‏Electron يجلب محرك WebRTC مع إلغاء الصدى بنسخة ثابتة نختبرها، وتجربتنا الصوتية تعتمد عليه. الثمن حجم أكبر وذاكرة أعلى |
| الواجهة | React 19 وTypeScript | — |
| التحكم بـ Windows | خدمة C#/.NET 10 عبر stdio | مكتبات Node للتحكم: لا توفر UI Automation كاملاً. وstdio بدل المنفذ حتى لا يصل إليها أي برنامج آخر |
| التخزين | `node:sqlite` المدمج | مكتبات SQLite الأصلية: تحتاج أدوات C++ لإعادة البناء |
| المتصفح | playwright-core مع Edge أو Chrome المثبت | تنزيل متصفح إضافي بلا داعٍ |
| الأدوات الخارجية | MCP SDK الرسمي | — |

## الصوت: ثلاثة محركات خلف واجهة واحدة

| المحرك | الكلفة | ملاحظات |
|---|---|---|
| **محلي** (الافتراضي) | مجاني | Whisper large-v3-turbo + Silero VAD + صوت عربي محلي. يعمل بدون إنترنت ولا يغادر الصوت جهازك |
| **OpenAI Realtime** | مدفوع | `gpt-realtime-2.1-mini`: صوت داخل 10$ وخارج 20$ لكل مليون token. ‏`gpt-realtime-2.1`: ‏32$ و64$. يحتاج مفتاح API برصيد، واشتراك ChatGPT لا يغطيه |
| **Gemini Live** | حصة مجانية ثم مدفوع | `gemini-4-live`. المدفوع نحو 0.005$ لدقيقة الدخل و0.018$ لدقيقة الخرج. في الحصة المجانية قد تستخدم Google المحتوى لتحسين منتجاتها |

طلبتَ OpenAI Realtime خياراً أساسياً «عند توفر الاعتماد». لا يوجد مفتاح OpenAI على الجهاز، لذلك يبدأ التطبيق بالمحرك المحلي، ويكفي إضافة المفتاح من الإعدادات للتبديل.

## مستويات الذكاء الافتراضية

| المستوى | OpenAI | السعر (دخل/خرج لكل مليون) |
|---|---|---|
| سريع | gpt-6-luna | 0.10$ / 0.50$ |
| متوسط | gpt-6.1-terra | 1$ / 5$ |
| قوي | gpt-6.2-sol | 2$ / 10$ |
| احترافي | gpt-6.3-astra | 8$ / 40$ |

ولكل مزود آخر (Gemini وAnthropic وOpenRouter والمحلي) جدول مماثل في `src/main/brain/levels.ts`. الأوامر التي يفهمها المحرك المحلي مباشرة لا تستهلك أي نموذج.

## المصادر

[OpenAI Realtime](https://developers.openai.com/api/docs/guides/realtime) · [أسعار OpenAI](https://developers.openai.com/api/docs/pricing) · [Gemini Live](https://ai.google.dev/gemini-api/docs/live-api) · [أسعار Gemini](https://ai.google.dev/gemini-api/docs/pricing) · [whisper.cpp](https://github.com/ggml-org/whisper.cpp) · [أصوات sherpa-onnx العربية](https://k2-fsa.github.io/sherpa/onnx/tts/all/Arabic/index.html) · [Skydive من OpenAI](https://openai.com/index/meet-skydive/)
