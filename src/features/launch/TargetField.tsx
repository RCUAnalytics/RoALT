import { Fragment, useEffect, useRef, useState, type CSSProperties, type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type GameInfo } from "../../api";
import { qk, useFavourites, useGame } from "../../data";
import { fmtNum, t, tx } from "../../i18n";
import { Input } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { useListbox } from "../../ui/listbox";
import { Collapse, Swap } from "../../ui/motion";
import { recentPlaces } from "./RecentGames";
import { isBareWord, localMatches } from "./suggest";
import { draftFor, draftForUser, placeOf, readDraft, targetPlace, targetText, type Draft, type Tone } from "./target";
import "./launch.css";

const MARK: Record<Tone, CSSProperties> = {
  ok: { background: "var(--ok)", borderRadius: "50%" },
  info: { background: "var(--info)", borderRadius: 2 },
  bad: { background: "var(--attention)", transform: "rotate(45deg) scale(.85)" },
};

type Group = "favourites" | "recent" | "games" | "players";
type Suggestion = { key: string; group: Group; draft: Draft; body: ReactNode };

function useSuggestions(text: string, open: boolean): { rows: Suggestion[]; status: string | null } {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [open, text]);
  const search = useQuery({
    queryKey: ["gameSearch", q.toLowerCase()],
    queryFn: () => api.gamesSearch(q),
    enabled: open && isBareWord(q),
    staleTime: 10 * 60_000,
    retry: false,
    placeholderData: keepPreviousData,
  });
  const favourites = useFavourites().data ?? [];
  const playtime = useQuery({ queryKey: ["playtime"], queryFn: api.playtimeList, staleTime: 60_000, enabled: open }).data ?? [];
  if (!open) return { rows: [], status: null };
  const recent = recentPlaces(playtime, 20).flatMap((placeId) => {
    const name = qc.getQueryData<GameInfo>(qk.game(placeId))?.name;
    return name ? [{ placeId, name }] : [];
  });
  const local = localMatches(text, favourites, recent);
  const shown = new Set(local.recent.map((r) => r.placeId));
  const rows: Suggestion[] = [
    ...local.favourites.map((f) => ({
      key: `f${f.id}`,
      group: "favourites" as const,
      draft: draftFor(f.target, f.id, f.name),
      body: <><Icon name="star" size={14} fill /><span className="flex-1 min-w-0 truncate">{f.name}</span></>,
    })),
    ...local.recent.map((r) => ({
      key: `r${r.placeId}`,
      group: "recent" as const,
      draft: draftFor({ kind: "place", placeId: r.placeId, launchData: null }),
      body: <><Icon name="clock" size={14} /><span className="flex-1 min-w-0 truncate">{r.name}</span></>,
    })),
    ...(search.data?.games ?? []).filter((g) => !shown.has(g.rootPlaceId)).map((g) => ({
      key: `g${g.universeId}`,
      group: "games" as const,
      draft: draftFor({ kind: "place", placeId: g.rootPlaceId, launchData: null }),
      body: (
        <>
          {g.iconUrl ? <img src={g.iconUrl} alt="" width={20} height={20} className="fav-icon" loading="lazy" /> : <Icon name="play" size={14} />}
          <span className="flex-1 min-w-0 truncate">{g.name}</span>
          <span className="flex-none text-xs text-fg-2">
            {tx("servers.playing", { count: g.playing, num: <span className="mono">{fmtNum(g.playing)}</span> }, { dim: (s) => <span className="text-fg-3">{s}</span> })}
          </span>
        </>
      ),
    })),
    ...(search.data?.players ?? []).map((p) => ({
      key: `p${p.userId}`,
      group: "players" as const,
      draft: draftForUser(p),
      body: (
        <>
          <Icon name="accounts" size={14} />
          <span className="mono truncate">@{p.username}</span>
          {p.displayName && p.displayName !== p.username && <span className="min-w-0 truncate text-fg-2">{p.displayName}</span>}
        </>
      ),
    })),
  ];
  const status = search.isError
    ? t("launch.search.failed")
    : search.isFetching && !search.data
      ? t("launch.search.searching")
      : !rows.length && search.isSuccess && !search.isPlaceholderData
        ? t("launch.search.none")
        : null;
  return { rows, status };
}

export function TargetField({ draft, setDraft, id = "launch-target", autoFocus, disabled, action }: {
  draft: Draft;
  setDraft: Dispatch<SetStateAction<Draft>>;
  id?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  action?: ReactNode;
}) {
  const field = useRef<HTMLInputElement>(null);
  const pasted = useRef(false);
  const { text } = draft;
  const known = draft.parsed?.text === text && draft.parsed.value.kind === "target" ? draft.parsed.value.target : null;
  const targetPlaceId = known ? targetPlace(known) : draft.parsed?.value.kind === "jobIdOnly" ? placeOf(draft.place) : null;
  const game = useGame(targetPlaceId).data ?? null;
  const { parsed, place, look: now } = readDraft(draft, game?.name);
  const kept = useRef(now);
  if (now) kept.current = now;
  const look = now ?? (text.trim() ? null : kept.current);
  const masked = known?.kind === "privateAccess" && targetText(known) !== text;
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const unread = draft.parsed?.text !== text || draft.parsed.value.kind === "invalid";
  const open = focused && !disabled && unread && dismissed !== text && isBareWord(text);
  const { rows, status } = useSuggestions(text, open);
  const box = useListbox(rows.length, (i) => setDraft(rows[i].draft));
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    pasted.current = false;
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      setDismissed(text);
    } else if (!e.ctrlKey && !e.metaKey) box.onKeyDown(e);
  };

  useEffect(() => {
    if (autoFocus && !text.trim()) field.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!text.trim() || draft.parsed?.text === text) return;
    const timer = setTimeout(() => {
      api.targetParse(text).then(
        (value) => setDraft((d) => (d.text === text ? { ...d, parsed: { text, value } } : d)),
        () => {},
      );
    }, 150);
    return () => clearTimeout(timer);
  }, [text]);

  const mark: Tone | undefined = open ? "info" : look?.tone;
  const tone = mark ?? "reading";
  return (
    <div className="flex flex-col gap-2">
      <label className="label" htmlFor={id}>{t("launch.targetLabel")}</label>
      <Input
        ref={field}
        id={id}
        mono
        placeholder={t("launch.targetPlaceholder")}
        autoComplete="off"
        disabled={disabled}
        value={text}
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? box.listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open ? box.activeId : undefined}
        onPaste={() => void (pasted.current = true)}
        onKeyDown={onKeyDown}
        onBlur={() => setFocused(false)}
        onFocus={(e) => {
          setFocused(true);
          if (masked) e.currentTarget.select();
        }}
        // Else the click that focused it puts the caret back.
        onMouseUp={(e) => masked && e.preventDefault()}
        onChange={(e) => {
          const v = e.target.value;
          setDraft((d) => ({ ...d, text: v, favId: null, note: null }));
          box.reset();
        }}
      />
      {open && (
        <div className="launch-suggest" onMouseDown={(e) => e.preventDefault()}>
          <ul id={box.listId} role="listbox" aria-label={t("launch.targetLabel")} className="scroll relative flex flex-col max-h-[300px]">
            {rows.map((r, i) => (
              <Fragment key={r.key}>
                {r.group !== rows[i - 1]?.group && <li role="presentation" className="label text-fg-2 px-2.5 pt-2 pb-1">{t(`launch.search.${r.group}`)}</li>}
                <li {...box.option(i)} className="menu-item launch-option">{r.body}</li>
              </Fragment>
            ))}
          </ul>
          {status && <p role="status" className="px-2.5 py-2 text-[13px] text-fg-2">{status}</p>}
        </div>
      )}
      <Collapse open={!!text.trim()}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-h-11">
          <span aria-hidden="true" className="launch-mark">
            <Swap k={tone} variant="blur">
              <span className="launch-mark-shape" data-tone={tone} style={mark ? MARK[mark] : undefined} />
            </Swap>
          </span>
          <span className="flex items-baseline gap-3 min-w-0 flex-1" aria-live="polite">
            {open ? (
              <span className="text-fg-2">{t("launch.search.pick")}</span>
            ) : look ? (
              <>
                <span className="font-semibold flex-none">{look.kind}</span>
                <span className={`mono text-[13px] truncate ${look.tone === "bad" ? "text-attention" : "text-fg-2"}`} title={look.detail}>
                  {look.detail}
                </span>
              </>
            ) : (
              <span className="text-fg-2">{t("launch.reading")}</span>
            )}
          </span>
          {draft.note && <span className="tag flex-none max-w-[30%] truncate">{draft.note}</span>}
          {action}
        </div>
      </Collapse>
      <Collapse open={parsed?.kind === "jobIdOnly"}>
        <div className="flex flex-col gap-1.5 pt-2 max-w-[320px]">
          <label className="label" htmlFor={`${id}-place`}>{t("launch.placeId")}</label>
          <Input
            id={`${id}-place`}
            ref={(el) => {
              if (el && pasted.current) {
                pasted.current = false;
                el.focus();
              }
            }}
            mono
            inputMode="numeric"
            placeholder={t("launch.placeIdPlaceholder")}
            disabled={disabled}
            value={draft.place}
            invalid={draft.place.trim() !== "" && place === null}
            onChange={(e) => {
              const v = e.target.value;
              setDraft((d) => ({ ...d, place: v, favId: null, note: null }));
            }}
          />
        </div>
      </Collapse>
    </div>
  );
}
