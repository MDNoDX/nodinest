import { describe, expect, it } from "vitest";
import { wantsCard } from "@/lib/live-card";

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
