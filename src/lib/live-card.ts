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

const ORDINALS: string[][] = [
  ["a", "1", "bir", "birinchi", "birinçi", "first", "один", "первый", "первая", "а"],
  ["b", "2", "ikki", "ikkinchi", "ikkinçi", "second", "два", "второй", "вторая", "б"],
  ["c", "3", "uch", "uchinchi", "uçinçi", "third", "три", "третий", "третья", "в"],
  ["d", "4", "to'rt", "tört", "to'rtinchi", "törtinçi", "fourth", "четыре", "четвертый", "четвёртый", "г"],
  ["e", "5", "besh", "beş", "beshinchi", "beşinçi", "fifth", "пять", "пятый", "д"],
];

/** Lower case, apostrophes folded, punctuation dropped (for matching spoken answers). */
const fold = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’ʻʼ`´]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Which quiz option a spoken answer names: by its letter / number ("B", "ikkinchi",
 * "variant 3") or by its words. -1 when it is not clear.
 */
export function matchOption(heard: string, options: string[]): number {
  const h = fold(heard);
  if (!h) return -1;
  const words = h.split(" ");
  // The option's own words: the one whose words are most present (and clearly so).
  let best = -1;
  let bestScore = 0;
  let second = 0;
  options.forEach((o, i) => {
    const ow = fold(o)
      .split(" ")
      .filter((w) => w.length > 2);
    if (!ow.length) return;
    const hit = ow.filter((w) => h.includes(w)).length / ow.length;
    if (hit > bestScore) [best, bestScore, second] = [i, hit, bestScore];
    else if (hit > second) second = hit;
  });
  // Half of an option's words, and clearly more than any other option's.
  if (bestScore >= 0.5 && bestScore > second) return best;
  // A letter or a number said on its own (a short answer).
  if (words.length <= 4)
    for (let i = 0; i < Math.min(options.length, ORDINALS.length); i++)
      if (words.some((w) => ORDINALS[i].includes(w))) return i;
  return -1;
}
