/**
 * Does a live answer need a card on the screen? Yes when the voice points at
 * the screen, shows / gives an example or another view ("mana yana bir
 * ko'rinishi"), or a quiz runs. The words of Uzbek (Latin and Cyrillic),
 * Russian and English are matched; a false yes only costs a check (the
 * server returns no card when one would not help).
 */
const SHOW =
  /ekran|экран|screen|ko['‘’ʻ`]?r(in|ib|ing|sat|amiz|asiz)|кўр|қара|qara(ng|b|sangiz)|\bmana\b|мана|\bana\b|misol|мисол|пример|смотрите|покаж|look|here is|example|test|savol|quiz|викторин|вопрос|variant|вариант|jadval|taqqosla|bosqich|qadam|sana(lar)?\b|timeline|diagramma|grafik|animats|анимац/;

export function wantsCard(heard: string, reply: string) {
  return SHOW.test(`${heard}\n${reply}`.toLowerCase());
}
