import type { AssistantState, BrainLevel, BrainProviderId, BusEvents, Lang, MetricName, Settings, StepStatus, TaskStatus, VoiceProviderId } from '@shared/contracts'

const ar = {
  name: 'لَمْح',
  states: { idle: 'جاهز', listening: 'يستمع', analyzing: 'يحلل', thinking: 'يفكر', executing: 'ينفذ', speaking: 'يتحدث', awaiting_approval: 'ينتظر موافقتك', stopped: 'متوقف', error: 'حدث خطأ' } satisfies Record<AssistantState, string>,
  levels: { fast: 'سريع', medium: 'متوسط', strong: 'قوي', pro: 'احترافي' } satisfies Record<BrainLevel, string>,
  levelHints: { fast: 'أوامر بسيطة', medium: 'مهام يومية', strong: 'مهام متعددة الخطوات', pro: 'برمجة وتصميم ومشاريع' } satisfies Record<BrainLevel, string>,
  steps: { pending: 'بالانتظار', awaiting_approval: 'ينتظر موافقتك', running: 'يعمل الآن', done: 'تم', failed: 'لم ينجح', cancelled: 'أُلغي', skipped: 'تم تخطيه' } satisfies Record<StepStatus, string>,
  tasks: { active: 'جارية', paused: 'متوقفة مؤقتاً', done: 'مكتملة', failed: 'لم تنجح', cancelled: 'ملغاة' } satisfies Record<TaskStatus, string>,
  voices: { local: 'محلي على جهازك (مجاني)', 'openai-realtime': 'OpenAI Realtime (مدفوع)', 'gemini-live': 'Gemini Live (له حصة مجانية)' } satisfies Record<VoiceProviderId, string>,
  metrics: { 'voice.first_partial_ms': 'أول نص مسموع', 'voice.stt_ms': 'التعرف على الكلام', 'voice.barge_in_ms': 'التوقف عند المقاطعة', 'voice.reply_start_ms': 'بدء الرد الصوتي', 'intent.ms': 'فهم الأمر', 'action.start_ms': 'بدء التنفيذ', 'action.duration_ms': 'مدة التنفيذ', 'brain.first_token_ms': 'أول رد من النموذج', 'action.ok': 'إجراءات ناجحة', 'action.fail': 'إجراءات فاشلة' } satisfies Record<MetricName, string>,
  start: 'اسمعني', hearing: 'أسمعك. قل ما تريد، وسأبدأ وأنت تتكلم.', asleep: 'لا أسمعك الآن. اضغط «اسمعني».', warming: 'لحظة، أجهّز السمع',
  fetching: { hearing: 'أنزّل محرك السمع، مرة واحدة فقط', speech: 'أنزّل صوت الردود', brain: 'أنزّل نموذج الذكاء، وأنا أسمعك' },
  mute: 'كتم الميكروفون', muted: 'الميكروفون مكتوم', unmute: 'شغّل الميكروفون', resume: 'أكمل', newSession: 'جلسة جديدة',
  stopHint: 'للإيقاف قل «وقف»، أو اضغط Ctrl + Alt + Space من أي مكان.',
  type: 'اكتب أمراً، أو تكلّم مباشرة', send: 'إرسال',
 
  screen: 'الشاشة', screenOff: 'الرؤية متوقفة. شغّلها من الإعدادات.', screenWait: 'تظهر الشاشة هنا عند بدء الجلسة.', tasksTitle: 'المهام', noTasks: 'لا مهام بعد. أول أمر تقوله يظهر هنا خطوة بخطوة.', log: 'سجل الإجراءات', noLog: 'كل إجراء يُسجل هنا بوقته ونتيجته.', verified: 'تم التحقق',
  approve: 'موافق، نفّذ', reject: 'لا تنفّذ', approvalTitle: 'يحتاج موافقتك', sayYes: 'قل «موافق»، أو اضغط الزر.', answerTaken: 'وصلني جوابك', answerAgain: 'لم تصلني الضغطة، اضغط مرة أخرى.', answerOver: 'انتهى هذا الطلب. قله مرة أخرى إن أردته.', expires: 'ينتهي الطلب خلال', seconds: 'ث',
  updateReady: 'نسخة جديدة جاهزة', updateReadyHint: 'يستغرق أقل من دقيقة، ثم أفتح من جديد تلقائياً.', updateNow: 'حدّث الآن', updateLater: 'لاحقاً', updated: 'اكتمل التحديث. لديك الآن النسخة', whatsNew: 'ما الجديد', version: 'النسخة', updateCheck: 'ابحث عن تحديث', updateAuto: 'تحديث تلقائي', updateAutoHint: 'يُنزَّل الجديد تلقائياً، ويُثبَّت حين توافق أو حين تغلق لَمْح.',
  updatePhases: { off: 'التحديث يعمل في النسخة المثبّتة فقط.', idle: '', checking: 'أبحث', latest: 'لديك أحدث نسخة.', downloading: 'أنزّل النسخة', ready: 'جاهزة للتثبيت: النسخة', failed: '' } satisfies Record<BusEvents['update']['phase'], string>,
  settings: 'الإعدادات', close: 'إغلاق', save: 'حفظ', remove: 'حذف', edit: 'تعديل', cancel: 'إلغاء',
  sections: { activity: 'المهام والسجل', voice: 'الصوت', brain: 'الذكاء', keys: 'مفاتيح الخدمات', privacy: 'الرؤية والخصوصية', memory: 'الذاكرة', cost: 'التكلفة', tools: 'الأدوات وMCP', updates: 'التحديثات', debug: 'التشخيص' },
  voiceProvider: 'محرك الصوت', mic: 'الميكروفون', speaker: 'مخرج الصوت', sensitivity: 'الحساسية', sensitivityHint: 'ارفعها إذا كان لا يسمعك، وخفّضها إذا كانت الضوضاء تفعّله.', hearingBy: 'من يكتب كلامك', hearingHint: 'على جهازك: لا يخرج منه شيء. مع Gemini: يصحّح الجملة بعد اكتمالها، ويُرسَل تسجيلها إلى Google.', hearings: { local: 'جهازك فقط', gemini: 'جهازك، ويصحّح Gemini' } satisfies Record<Settings['voice']['hearing'], string>, ignorePc: 'تجاهل صوت الجهاز', ignorePcHint: 'لا يستمع إلى الفيديوهات والأغاني والألعاب، ويبقى يسمعك أنت.', noise: 'تقليل ضوضاء الخلفية', echo: 'إلغاء صدى السماعات', speed: 'سرعة الكلام', voice: 'صوت المساعد', speak: 'الرد بالصوت', language: 'لغة الواجهة', systemDefault: 'الافتراضي في Windows',
  keyMissing: 'يحتاج مفتاحاً من قسم «مفاتيح الخدمات».', geminiFreeNote: 'في الحصة المجانية قد تستخدم Google المحتوى لتحسين منتجاتها.',
  runtimeTitle: 'محرك الصوت المحلي', runtimeMissing: 'الصوت المحلي يحتاج تنزيل نحو 0.9 جيجابايت مرة واحدة. مجاني ويعمل من دون إنترنت.', runtimeInstall: 'نزّل محرك الصوت', runtimeReady: 'محرك الصوت المحلي جاهز.',
  level: 'مستوى الذكاء', provider: 'المزوّد', model: 'النموذج', localModel: 'ملف النموذج المحلي (GGUF)', defaultValue: 'الافتراضي',
  keysHint: 'المفتاح يُشفَّر بحساب Windows ولا يظهر مرة أخرى في الواجهة.', keySaved: 'محفوظ', keyNone: 'غير مضاف', keyPlaceholder: 'الصق المفتاح هنا',
  vision: 'السماح برؤية الشاشة', visionHint: 'التحليل يجري على جهازك.', cloudVision: 'السماح بإرسال لقطات للنموذج السحابي', cloudVisionHint: 'عند الحاجة فقط، ولا تُرسل أبداً وهذا الخيار مغلق.',
  memoryOn: 'تذكّر تفضيلاتي ومشاريعي', memoryEmpty: 'لا شيء محفوظ.', memoryClear: 'امسح الذاكرة كلها', memoryKinds: { preference: 'تفضيل', fact: 'معلومة', project: 'مشروع' },
  freeOnly: 'مجاني 100%', freeOnlyHint: 'يعمل بمحركات جهازك وحصة Gemini المجانية فقط، ويُرفض أي طلب مدفوع قبل إرساله.',
  today: 'اليوم', month: 'هذا الشهر', session: 'هذه الجلسة', budget: 'الحد الشهري (دولار)', budgetHint: 'عند بلوغه تتوقف الطلبات المدفوعة، ويستمر العمل المحلي.', unpriced: 'طلبات لنماذج غير موجودة في جدول الأسعار', noUsage: 'لا استخدام مدفوع بعد.', calls: 'طلب', unknownPrice: 'السعر غير معروف',
  mcpHint: 'كل أداة خارجية لا تُعلن أنها للقراءة فقط تحتاج موافقتك.', address: 'العنوان', enabled: 'مفعّل',
  debugMode: 'وضع المطور', median: 'الوسيط', p95: 'أبطأ 5%', count: 'العدد', auditOk: 'سجل التدقيق سليم', auditBad: 'سجل التدقيق معدَّل أو تالف', memoryUse: 'ذاكرة التطبيق', cpu: 'المعالج', gpu: 'بطاقة الرسوم',
  offline: 'انقطع الاتصال، أحاول من جديد', failed: 'تعذّر تنفيذ ذلك'
}
export type Dict = typeof ar

const en: Dict = {
  name: 'LAMH',
  states: { idle: 'Ready', listening: 'Listening', analyzing: 'Analysing', thinking: 'Thinking', executing: 'Working', speaking: 'Speaking', awaiting_approval: 'Needs your approval', stopped: 'Stopped', error: 'Error' },
  levels: { fast: 'Fast', medium: 'Medium', strong: 'Strong', pro: 'Pro' },
  levelHints: { fast: 'Simple commands', medium: 'Everyday tasks', strong: 'Multi-step tasks', pro: 'Code, design, projects' },
  steps: { pending: 'Waiting', awaiting_approval: 'Needs approval', running: 'Working', done: 'Done', failed: 'Failed', cancelled: 'Cancelled', skipped: 'Skipped' },
  tasks: { active: 'Active', paused: 'Paused', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' },
  voices: { local: 'Local, on this PC (free)', 'openai-realtime': 'OpenAI Realtime (paid)', 'gemini-live': 'Gemini Live (has a free tier)' },
  metrics: { 'voice.first_partial_ms': 'First words heard', 'voice.stt_ms': 'Speech recognition', 'voice.barge_in_ms': 'Stop on interruption', 'voice.reply_start_ms': 'Spoken reply starts', 'intent.ms': 'Understanding', 'action.start_ms': 'Action starts', 'action.duration_ms': 'Action duration', 'brain.first_token_ms': 'Model first reply', 'action.ok': 'Actions succeeded', 'action.fail': 'Actions failed' },
  start: 'Listen', hearing: 'I hear you. Say what you want; I start while you talk.', asleep: 'Not listening. Press “Listen”.', warming: 'One moment, getting ready to listen',
  fetching: { hearing: 'Getting the hearing, just this once', speech: 'Getting the reply voice', brain: 'Getting the mind; I can already hear you' },
  mute: 'Mute microphone', muted: 'Muted', unmute: 'Unmute microphone', resume: 'Continue', newSession: 'New session',
  stopHint: 'To stop, say "stop" or press Ctrl + Alt + Space anywhere.',
  type: 'Type a command, or just talk', send: 'Send',
 
  screen: 'Screen', screenOff: 'Vision is off. Turn it on in Settings.', screenWait: 'Your screen appears here when a session starts.', tasksTitle: 'Tasks', noTasks: 'No tasks yet. Your first command shows up here step by step.', log: 'Action log', noLog: 'Every action is recorded here with its time and result.', verified: 'Verified',
  approve: 'Yes, do it', reject: "Don't do it", approvalTitle: 'Needs your approval', sayYes: 'Say "yes", or press the button.', answerTaken: 'Got your answer', answerAgain: 'That click did not arrive. Press again.', answerOver: 'This request has ended. Say it again if you want it.', expires: 'Expires in', seconds: 's',
  updateReady: 'A new version is ready', updateReadyHint: 'Takes less than a minute and opens again by itself.', updateNow: 'Update now', updateLater: 'Later', updated: 'Updated. You now have version', whatsNew: "What's new", version: 'Version', updateCheck: 'Check for updates', updateAuto: 'Update automatically', updateAutoHint: 'New versions are fetched by themselves and installed when you agree or close LAMH.',
  updatePhases: { off: 'Updates work in the installed app only.', idle: '', checking: 'Checking', latest: 'You have the latest version.', downloading: 'Downloading version', ready: 'Ready to install: version', failed: '' },
  settings: 'Settings', close: 'Close', save: 'Save', remove: 'Delete', edit: 'Edit', cancel: 'Cancel',
  sections: { activity: 'Tasks and log', voice: 'Voice', brain: 'Intelligence', keys: 'Service keys', privacy: 'Vision and privacy', memory: 'Memory', cost: 'Cost', tools: 'Tools and MCP', updates: 'Updates', debug: 'Diagnostics' },
  voiceProvider: 'Voice engine', mic: 'Microphone', speaker: 'Audio output', sensitivity: 'Sensitivity', sensitivityHint: 'Raise it if you are not heard, lower it if noise triggers it.', hearingBy: 'Who writes down your words', hearingHint: 'This PC: nothing leaves it. With Gemini: it corrects the finished sentence, whose recording is sent to Google.', hearings: { local: 'This PC only', gemini: 'This PC, corrected by Gemini' }, ignorePc: 'Ignore what the PC plays', ignorePcHint: 'Does not listen to videos, music and games, and still hears you.', noise: 'Reduce background noise', echo: 'Cancel speaker echo', speed: 'Speaking speed', voice: 'Assistant voice', speak: 'Reply out loud', language: 'Interface language', systemDefault: 'Windows default',
  keyMissing: 'Needs a key from “Service keys”.', geminiFreeNote: 'On the free tier Google may use content to improve its products.',
  runtimeTitle: 'Local voice engine', runtimeMissing: 'Local voice needs a one-time download of about 0.9 GB. It is free and works offline.', runtimeInstall: 'Download voice engine', runtimeReady: 'The local voice engine is ready.',
  level: 'Intelligence level', provider: 'Provider', model: 'Model', localModel: 'Local model file (GGUF)', defaultValue: 'Default',
  keysHint: 'The key is encrypted with your Windows account and never shown again.', keySaved: 'Saved', keyNone: 'Not added', keyPlaceholder: 'Paste the key here',
  vision: 'Allow seeing the screen', visionHint: 'Analysis runs on your PC.', cloudVision: 'Allow sending captures to the cloud model', cloudVisionHint: 'Only when needed, and never while this is off.',
  memoryOn: 'Remember my preferences and projects', memoryEmpty: 'Nothing saved.', memoryClear: 'Clear all memory', memoryKinds: { preference: 'Preference', fact: 'Fact', project: 'Project' },
  freeOnly: '100% free', freeOnlyHint: 'Uses only the engines on this PC and the free tier of Gemini. Any paid request is refused before it is sent.',
  today: 'Today', month: 'This month', session: 'This session', budget: 'Monthly limit (USD)', budgetHint: 'Paid requests stop when it is reached; local work continues.', unpriced: 'Requests to models missing from the price table', noUsage: 'No paid usage yet.', calls: 'requests', unknownPrice: 'Price unknown',
  mcpHint: 'Any external tool that does not declare itself read-only needs your approval.', address: 'Address', enabled: 'Enabled',
  debugMode: 'Developer mode', median: 'Median', p95: 'Slowest 5%', count: 'Count', auditOk: 'Audit log intact', auditBad: 'Audit log altered or damaged', memoryUse: 'App memory', cpu: 'CPU', gpu: 'GPU',
  offline: 'Connection lost, trying again', failed: 'That did not work'
}

export const dict: Record<Lang, Dict> = { ar, en }
export const providerNames: Record<BrainProviderId, string> = { openai: 'OpenAI', gemini: 'Google Gemini', anthropic: 'Anthropic Claude', openrouter: 'OpenRouter', local: 'محلي / Local' }
