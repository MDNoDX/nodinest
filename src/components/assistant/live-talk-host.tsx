"use client";
/**
 * The live talk lives here, above the pages: it can go to the background (a
 * small player at the bottom) and keep talking while the person moves around
 * the site. The chat starts it and, while it is open, receives its turns and
 * shows its proposal cards; elsewhere the turns are saved by the server.
 */
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { Visual } from "./visual-card";
import { primeLiveAudio, VoiceTalk, type TurnAction } from "./voice-talk";

export type LiveTurn = {
  heard: string;
  reply: string;
  conversationId: string;
  visuals: Visual[];
  actions: TurnAction[];
};

type Api = {
  /** Opens the talk (call it inside the tap: the audio must start there). */
  start: (conversationId: string | null) => void;
  /** The chat's handlers while it is on the screen (null when it leaves). */
  attach: (h: { onTurn: (t: LiveTurn) => void; cards: React.ReactNode } | null) => void;
  active: boolean;
};

const Ctx = createContext<Api | null>(null);
export const useLiveTalk = () => useContext(Ctx);

export function LiveTalkProvider({ children }: { children: React.ReactNode }) {
  const [talk, setTalk] = useState<{ conversationId: string | null; n: number } | null>(null);
  const [mini, setMini] = useState(false);
  const [cards, setCards] = useState<React.ReactNode>(null);
  const chat = useRef<((t: LiveTurn) => void) | null>(null);

  const open = useRef(false);
  const start = useCallback((conversationId: string | null) => {
    setMini(false);
    // Already talking: the tap only brings it back to the full screen.
    if (open.current) return;
    open.current = true;
    primeLiveAudio();
    setTalk({ conversationId, n: Date.now() });
  }, []);
  const attach = useCallback<Api["attach"]>((h) => {
    chat.current = h?.onTurn ?? null;
    setCards(h?.cards ?? null);
  }, []);
  const close = useCallback(() => {
    open.current = false;
    setTalk(null);
    setMini(false);
  }, []);

  // One value per open / closed: the chat's effect must not re-run on every render here.
  const active = !!talk;
  const value = useMemo(() => ({ start, attach, active }), [start, attach, active]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {talk && (
        <VoiceTalk
          key={talk.n}
          conversationId={talk.conversationId}
          minimized={mini}
          onMinimize={() => setMini(true)}
          onRestore={() => setMini(false)}
          onClose={close}
          cards={cards}
          onTurn={(t) => chat.current?.(t)}
        />
      )}
    </Ctx.Provider>
  );
}
