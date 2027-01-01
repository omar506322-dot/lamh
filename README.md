<div dir="rtl">

# لَمْح · LAMH

مساعد صوتي عربي لويندوز. يعيش في نوتش صغير أعلى الشاشة: تفتحه فيسمعك، ويبدأ التنفيذ وأنت تتكلم.

![حالات النوتش](docs/images/notch-states-preview.png)

**[تنزيل آخر إصدار](https://github.com/omar506322-dot/lamh/releases/latest)** · [طريقة التثبيت](INSTALLATION.md) · [ما الجديد](CHANGELOG.md)

> إصدار مبكر (0.4.0). ما جُرّب فعلاً وما لم يُجرَّب بعد مكتوب في [TESTING.md](TESTING.md).

## ماذا يفعل

- **ينفّذ أثناء الكلام.** كل جزء يبدأ لحظة فهمه، والتصحيح يعدّل العمل الجاري بدل إعادته.
- **يعمل في متصفحك وبحسابك.** «افتح يوتيوب» و«شغل أغنية فيروز على يوتيوب» تفتحان في متصفحك المعتاد.
- **يجد برامجك.** يبحث في قائمة ابدأ وشريط المهام وسطح المكتب، ويعرف الاسم من صوته حتى لو كُتب خطأً.
- **يملأ الخانات مباشرة.** «حط الارتفاع 275 والعرض 90» تُنفَّذ في النافذة التي أمامك من دون انتظار النموذج.
- **موسوعة ماينكرافت.** 666 نوع بناء و67 ستايلاً بالاسم، و«غيّر ستايل البيت»، دون أن يأخذ من ذاكرة اللعبة.
- **يبني في برامج التصميم والألعاب.** خزائن برفوفها وأبوابها في PolyBoard، وإنسان واقعي أو غرفة كاملة في Blender، وبيوت وقلاع في Unreal وماينكرافت، وينقل ما صممه في Blender إلى مشهد Unreal.
- **يعرض عمله.** كل خطوة تظهر في النوتش، والفأرة تتحرك فعلاً إلى مكان العمل بلون لَمْح.
- **مجاني افتراضياً.** السمع والذكاء يعملان على جهازك، ويُرفض أي طلب مدفوع ما دام خيار «مجاني 100%» مفعّلاً.
- **يستأذن.** الحذف والإرسال والشراء والنشر والتثبيت وتشغيل الأكواد لا تتم إلا بموافقتك. و`Ctrl + Alt + Space` يوقف كل شيء من أي مكان.

يفهم الفصحى واللهجات، ويجيب بالفصحى.

## المتطلبات

- Windows 11
- بطاقة NVIDIA بذاكرة 8 جيجا موصى بها. من دونها يعمل السمع جيداً على المعالج، ويبطؤ الذكاء كثيراً.
- نحو 8 جيجا من المساحة الفارغة: ينزّل لَمْح محرك السمع والصوت (نحو 0.8 جيجا) ثم نموذج الذكاء (4.2 جيجا) عند أول تشغيل. وعلى بطاقات NVIDIA بذاكرة 8 جيجا ينزّل بعدها نحو 2.1 جيجا لسمع أدق وذكاء أسرع.

## التشغيل من الكود

يحتاج إلى Node.js 24 و‎.NET SDK 10.

```powershell
npm install
npm run host:build
npm run build
npx electron .
```

الاختبارات: `npm test`، وفحص الأنواع: `npm run typecheck`.

## الوثائق

| الملف | المحتوى |
| --- | --- |
| [TESTING.md](TESTING.md) | ما جُرّب، والأرقام المقيسة |
| [SYSTEM-ARCHITECTURE.md](SYSTEM-ARCHITECTURE.md) | تصميم النظام |
| [AUDIO-ENGINE.md](AUDIO-ENGINE.md) | السمع والصوت |
| [ARABIC-LANGUAGE.md](ARABIC-LANGUAGE.md) | فهم العربية ولهجاتها |
| [COMPUTER-CONTROL.md](COMPUTER-CONTROL.md) | التحكم بويندوز |
| [BLENDER-UNREAL.md](BLENDER-UNREAL.md) | العمل داخل Blender وUnreal |
| [MINECRAFT.md](MINECRAFT.md) | البناء في ماينكرافت |
| [SECURITY.md](SECURITY.md) | الأذونات والأمان والخصوصية |
| [TECH-STACK.md](TECH-STACK.md) | التقنيات والبدائل |
| [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) | المكونات الخارجية ورخصها |

## حدود معروفة

- يخطئ السمع في نحو 3 من كل 10 كلمات في المحادثات العفوية السريعة باللهجة. الأوامر القصيرة الواضحة أدق بكثير.
- النموذج المحلي أضعف من النماذج السحابية الكبيرة في المهام الطويلة.
- ملف التثبيت غير موقّع بشهادة مدفوعة، فقد يعرض ويندوز تحذير SmartScreen.

</div>

---

**English:** LAMH is an Arabic-first voice assistant for Windows that lives in a notch at the top of the screen and acts while you are still speaking. It runs on local, free models by default, and works in your own browser and programs. Early release: see [TESTING.md](TESTING.md) for what has and has not been tried.
