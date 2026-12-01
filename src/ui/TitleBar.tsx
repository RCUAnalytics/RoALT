import { useEffect, useMemo, useState, type ReactNode } from "react";
import { getCurrentWindow, type Window } from "@tauri-apps/api/window";
import { CaptionGlyph } from "./Icon";
import { t } from "../i18n";

/** The custom title bar (window decorations are off): the app menu, the island in the middle
 * (`islandSlot` receives the element it is portalled into), the tools, and Windows' caption keys.
 * Empty space drags the window and a double click maximizes. Left to right in every language: the
 * window keys stay where Windows has them. */
export function TitleBar({ start, tools, islandSlot }: { start: ReactNode; tools: ReactNode; islandSlot: (el: HTMLDivElement | null) => void }) {
  const win = useMemo(() => getCurrentWindow(), []);
  const maximized = useMaximized(win);

  return (
    <header className="titlebar" dir="ltr" data-tauri-drag-region="deep">
      <div className="titlebar-start">{start}</div>
      <div className="titlebar-center" ref={islandSlot} />
      <div className="titlebar-end">
        {tools}
        <button type="button" className="caption-btn" aria-label={t("ui.minimize")} onClick={() => win.minimize()}>
          <CaptionGlyph name="minimize" />
        </button>
        <button type="button" className="caption-btn" aria-label={maximized ? t("ui.restore") : t("ui.maximize")} onClick={() => win.toggleMaximize()}>
          <CaptionGlyph name={maximized ? "restore" : "maximize"} />
        </button>
        <button type="button" className="caption-btn caption-close" aria-label={t("ui.closeWindow")} onClick={() => win.close()}>
          <CaptionGlyph name="close" />
        </button>
      </div>
    </header>
  );
}

/** Whether `win` is maximized, asked again once a resize settles. */
export function useMaximized(win: Window) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    // Resize fires every frame of a drag or the start-up grow: ask once it settles.
    let timer = 0;
    const ask = () => void win.isMaximized().then(setMaximized, () => {});
    const sync = () => {
      clearTimeout(timer);
      timer = window.setTimeout(ask, 100);
    };
    ask();
    const un = win.onResized(sync);
    return () => {
      clearTimeout(timer);
      void un.then((f) => f());
    };
  }, [win]);

  return maximized;
}

/** The window's 1px edge: the accent while RoALT has the focus, a faint line when it hasn't, none
 * when maximized. Above everything, the splash included. */
export function WindowEdge() {
  const maximized = useMaximized(useMemo(() => getCurrentWindow(), []));
  const [focused, setFocused] = useState(() => document.hasFocus());

  useEffect(() => {
    const onFocus = () => setFocused(true);
    const onBlur = () => setFocused(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  if (maximized) return null;
  return <div className={`window-edge ${focused ? "focused" : ""}`} aria-hidden="true" />;
}
