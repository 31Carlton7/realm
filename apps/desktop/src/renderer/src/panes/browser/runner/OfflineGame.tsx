import { useEffect, useRef, useState } from "react";
import { readStore, writeStore, type ArcadeView, type GameShown, type GameState, type PointerKind } from "./arcade";
import { ClimberView } from "./climber-view";
import { formatScore, gameName, LAST_GAME_KEY, nextGame, type GameId } from "./games";
import { RallyView } from "./rally-view";
import { RunnerView } from "./runner-view";

const VIEWS: Record<GameId, new (canvas: HTMLCanvasElement, opts: ConstructorParameters<typeof RunnerView>[1]) => ArcadeView> = {
  runner: RunnerView,
  climber: ClimberView,
  rally: RallyView,
};

/** Every key some game plays with. */
const GAME_KEYS = new Set([" ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d", "W", "A", "S", "D"]);

const PLAY_LABEL: Record<GameState, string> = { idle: "Play", running: "Pause", paused: "Resume", over: "Play again" };
/** What each game is played with, for whoever cannot see the canvas say it. */
const CONTROLS: Record<GameId, string> = {
  runner: "Space to jump.",
  climber: "Left and right arrows to steer.",
  rally: "Up and down arrows to move your leaf.",
};
const NOTE: Record<GameId, Partial<Record<GameState, string>>> = {
  runner: { idle: "Space or click to run. Hold to jump higher." },
  climber: { idle: "Space or click to climb. Arrows or the pointer steer." },
  rally: { idle: "Space or click to rally. Arrows or the pointer move your leaf." },
};
const RESTING: Partial<Record<GameState, string>> = { paused: "Paused. Space to carry on.", over: "Space to play again." };

/**
 * A game to pass the time while a server comes up, under the error page's Reload. Each page that
 * cannot load offers the next of the three in turn (Runner, Climber, Rally), and Next game switches
 * on the spot; each keeps its own best. It is a guest on the page: it takes keys only while it has
 * focus, so typing in the address bar never plays, and it holds still until someone presses Play.
 */
export function OfflineGame({ seed }: { seed: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<ArcadeView | null>(null);
  const [game, setGame] = useState<GameId>(() => nextGame(readStore(LAST_GAME_KEY)));
  const [shown, setShown] = useState<GameShown>({ state: "idle", score: 0, best: 0, sound: false });

  // The game shown is the one the next page counts on from; writing it again is harmless.
  useEffect(() => writeStore(LAST_GAME_KEY, game), [game]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    // One canvas for every game, so switching keeps focus where it was.
    const v = new VIEWS[game](el, { seed, onChange: setShown });
    view.current = v;
    return () => { v.destroy(); view.current = null; };
  }, [game, seed]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.key === "Escape" || e.key === "p" || e.key === "P") && shown.state === "running") {
      e.preventDefault();
      view.current?.pause();
      return;
    }
    // A held key repeats; the game already has it. Still keep it from scrolling the page.
    if (e.repeat) { if (GAME_KEYS.has(e.key)) e.preventDefault(); return; }
    if (view.current?.key(e.key, true)) e.preventDefault();
  };
  const onKeyUp = (e: React.KeyboardEvent) => { view.current?.key(e.key, false); };
  const onPointer = (type: PointerKind) => (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (type === "down") {
      e.currentTarget.focus();
      // Keep a drag across the court or the column the game's, past the canvas's edge.
      if (game !== "runner") e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    view.current?.pointer(type, e.clientX, e.clientY);
  };

  const name = gameName(game);
  const next = nextGame(game);
  const note = NOTE[game][shown.state] ?? RESTING[shown.state];
  return (
    <section className="browser-runner" aria-label={`${name} game`}>
      <div className="browser-runner-stage" data-state={shown.state} data-game={game}>
        <canvas
          ref={canvas}
          className="browser-runner-canvas"
          tabIndex={0}
          aria-label={`${name} game. Score ${shown.score}, best ${shown.best}. ${CONTROLS[game]}`}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onPointerDown={onPointer("down")}
          onPointerMove={onPointer("move")}
          onPointerUp={onPointer("up")}
          onPointerLeave={onPointer("leave")}
          onPointerCancel={onPointer("leave")}
        />
        {/* The canvas draws the same words; this is for whoever cannot see it. */}
        {note && <p className="visually-hidden" aria-live="polite">{note}</p>}
      </div>
      <div className="browser-runner-bar">
        <button
          type="button"
          className="btn browser-runner-play"
          // Keep focus on the game, so pressing Pause does not blur it (which already pauses).
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { view.current?.toggle(); canvas.current?.focus(); }}
        >
          {PLAY_LABEL[shown.state]}
        </button>
        <p className="browser-runner-score">
          <span>{formatScore(shown.score)}</span>
          <span className="browser-runner-best">Best {formatScore(shown.best)}</span>
        </p>
        <button
          type="button"
          className="btn ghost browser-runner-next"
          title={`Play ${gameName(next)} instead`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setGame(next)}
        >
          Next game
        </button>
        <button
          type="button"
          className="btn browser-runner-sound"
          aria-pressed={shown.sound}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => view.current?.setSound(!shown.sound)}
        >
          {shown.sound ? "Sound on" : "Sound off"}
        </button>
      </div>
    </section>
  );
}
