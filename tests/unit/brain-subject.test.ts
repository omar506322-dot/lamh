import { describe, expect, it } from 'vitest'
import { subjectOf } from '../../src/main/brain/subject'

describe('something real is looked up, something imagined is built at once', () => {
  it.each([
    ['ابني برج ايفل', 'Eiffel Tower'],
    ['ابنيلي برج إيفل بماينكرافت وحط جنبه شجرة', 'Eiffel Tower'],
    ['اعملي سيارة مرسيدس ببلندر', 'Mercedes-Benz S-Class'],
    ['صمملي بيت ياباني حلو', 'traditional Japanese house'],
    ['بدي تعمل قلعة حلب', 'Citadel of Aleppo'],
    ['ابني قصر مغربي كبير بماينكرافت', 'traditional Moroccan palace'],
    ['ارسملي أسد', 'Lion'],
    ['اعمل تمثال لسبايدرمان', 'Spider-Man'],
    ['ابني قلعة بودروم', 'قلعة بودروم'],
    ['ابني ملعب ويمبلي بماينكرافت', 'ملعب ويمبلي'],
    ['خلي البيت زي البيت الأبيض', 'White House'],
    ['build the Eiffel Tower in minecraft', 'Eiffel Tower'],
    ['ابني البتراء وخليها كبيرة', 'Al-Khazneh']
  ])('%s → %s', (text, subject) => expect(subjectOf(text)).toEqual({ kind: 'real', subject }))

  it.each([
    'اعملي طاولة خشب', 'اعمل طاولة خشب بني غامق وخلي أرجلها سودا', 'ابني قلعة من خيالي طايرة فيها شلال', 'ابني برج عالي', 'ابني قلعة كبيرة فيها شلال', 'اعمل بيت خشب بماينكرافت وخلي السقف أحمر',
    'ابني شي حلو من عندك', 'ابني برج ايفل بس على ذوقك من خيالك', 'خلي الإضاءة زي وقت الغروب', 'افتح ماينكرافت', 'كيفك اليوم؟', 'اعمل مجلد جديد اسمه مرسيدس', 'اعمل رندر واقعي للمشهد', 'شو ارتفاع برج ايفل؟', 'ضيف كرة حمرا بالمشهد',
    'اعمل كرسي أزرق وبعدين صور المشهد رندر سريع', 'ابني سيارة حمرا', 'ابني قلعة طايرة فيها شلال', 'build a small wooden house'
  ])('%s → at once', (text) => expect(subjectOf(text)).toEqual({ kind: 'plain' }))

  it.each([['ابني كبسولة الزمن', 'كبسولة الزمن'], ['اعملي مجسم للكنافة', 'كنافة'], ['ابني لي مكنسة كبيرة', 'مكنسة'], ['سوي غسالة وخلي الإضاءة ليلية', 'غسالة']])('%s → left to the model, looked up as %s', (text, subject) => expect(subjectOf(text)).toEqual({ kind: 'open', subject }))
  it('another word of the sentence is not the thing', () => expect(subjectOf('اعمل طاولة ببلندر وخلي الإضاءة ليلية')).toEqual({ kind: 'open' }))
})
