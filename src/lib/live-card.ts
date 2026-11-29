/** Said "look at the screen", or asked / gave a quiz: a card belongs to this answer. */
export function wantsCard(heard: string, reply: string) {
  const said = `${heard}\n${reply}`.toLowerCase();
  return /ekran|экран|screen|ko['‘’ʻ`]?r(ing|ib)|кўр|қара|qara(ng|b)|test|savol-?javob|quiz|викторин|вопрос|variant|вариант|jadval|taqqosla|bosqich|sana(lar)?\b|timeline/.test(
    said,
  );
}
