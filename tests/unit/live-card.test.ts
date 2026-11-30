import { describe, expect, it } from "vitest";
import { matchOption, wantsCard } from "@/lib/live-card";

describe("a card belongs to a live answer", () => {
  it("when the voice points at the screen, shows another example or a quiz runs", () => {
    expect(wantsCard("savol-javob qil", "Mana savol: ilm nima? Ekranga qarang.")).toBe(true);
    expect(wantsCard("quiz me", "Look at the screen.")).toBe(true);
    expect(wantsCard("", "Вот вопрос, посмотрите на экран.")).toBe(true);
    expect(wantsCard("Amir Temur sanalari", "1336-yilda tug'ilgan, ekranda ko'ring.")).toBe(true);
    expect(wantsCard("sarlavha siljishi qanaqa?", "Bu yozuvning sekin sirg'alishi. Mana yana bir ko'rinishi.")).toBe(true);
    expect(wantsCard("animatsiyalar ko'rsat", "Masalan, tugmalar kattalashishi mumkin.")).toBe(true);
  });
  it("not for small talk", () => {
    expect(wantsCard("Salom", "Va alaykum assalom. Kutaman.")).toBe(false);
    expect(wantsCard("nima yangiliklar?", "Kutubxonangizda o'sish bor.")).toBe(false);
  });
});

describe("a spoken quiz answer picks its option", () => {
  const opts = ["Farz", "Sunnat", "Nafl", "Mustahab"];
  it("by letter, number or ordinal word", () => {
    expect(matchOption("B", opts)).toBe(1);
    expect(matchOption("ikkinchi variant", opts)).toBe(1);
    expect(matchOption("uchinchisi", ["x", "y", "z"])).toBe(-1);
    expect(matchOption("3", opts)).toBe(2);
    expect(matchOption("первый", opts)).toBe(0);
  });
  it("by the option's own words", () => {
    expect(matchOption("menimcha bu farz", opts)).toBe(0);
    expect(
      matchOption("vaqtning bebaholigi deb o'ylayman", [
        "Imlo va g'urur",
        "Vaqtning bebaholigi va unumli foydalanish",
        "Muloqot san'ati",
      ]),
    ).toBe(1);
  });
  it("not when unclear", () => {
    expect(matchOption("bilmadim, qiyin savol ekan", opts)).toBe(-1);
    expect(matchOption("", opts)).toBe(-1);
  });
});
