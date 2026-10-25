"use client";

import { useEffect, useState } from "react";
import { admin, type AdminTournament, type CatalogItemView, type GbeduSettings, type TournamentDaily } from "@/lib/admin";
import { useAdmin } from "../_components/AdminShell";
import { Coins, EmptyState, Label, PageHeader, Spinner, Toggle, Unavailable, fmtTime, useAdminData } from "../_components/ui";

const STATUS_TONE: Record<AdminTournament["status"], string> = {
  Scheduled: "text-sky",
  Running: "text-green-glow",
  Finishing: "text-yellow",
  Finished: "text-muted",
  Cancelled: "text-coral",
};

/** A datetime-local value for an hour from now, on the admin's own clock. */
function inAnHour(): string {
  const d = new Date(Date.now() + 60 * 60_000);
  d.setSeconds(0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/**
 * Lagos Life tournaments: the daily one the server makes (its settings are set here) and any scheduled here. One at a time; a
 * tournament can be changed until it starts; cancelling refunds every entry fee.
 */
export default function TournamentsPage() {
  const { toast, confirm } = useAdmin();
  const list = useAdminData(() => admin.tournaments(), "tournaments");
  const [characters, setCharacters] = useState<CatalogItemView[]>([]);
  const [name, setName] = useState("Lagos Arena");
  const [startsAt, setStartsAt] = useState(inAnHour);
  const [minutes, setMinutes] = useState(20);
  const [fee, setFee] = useState(100);
  const [minPlayers, setMinPlayers] = useState(4);
  const [prize, setPrize] = useState("");
  const [bonus, setBonus] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    admin
      .catalog("Character")
      .then((c) => setCharacters(c))
      .catch(() => undefined);
  }, []);

  async function create() {
    setBusy(true);
    try {
      const t = await admin.createTournament({ name, startsAt: new Date(startsAt).toISOString(), minutes, entryFee: fee, prizeCharacterId: prize || null, minPlayers, bonusPrize: bonus });
      toast(`${t.name} is scheduled. Entries open ${fmtTime(t.opensAt)}.`);
      list.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't schedule it.", false);
    } finally {
      setBusy(false);
    }
  }

  async function cancel(t: AdminTournament) {
    const reason = await confirm({
      title: `Call off ${t.name}?`,
      body: `Every entry fee (${t.entrants} entr${t.entrants === 1 ? "y" : "ies"}) is refunded and the entrants are told.`,
      confirmLabel: "Call it off",
      tone: "coral",
      reason: { label: "Reason shown to players", placeholder: "We had to move it to tomorrow." },
    });
    if (reason === null) return;
    try {
      list.setData(await admin.cancelTournament(t.id, reason));
      toast("Called off. Entry fees refunded.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't call it off.", false);
    }
  }

  const prizeName = (id?: string | null) => characters.find((c) => c.id === id)?.name ?? id ?? "None";

  return (
    <div>
      <PageHeader
        eyebrow="Lagos Life"
        title="Tournaments"
        sub="Arena tournaments for Lagos Life players: random 1v1s for the set minutes, 3 points a win, 1 a draw. The top three share the pot (50/30/20) and get Round Points; the winner gets the prize character. Set the daily one below, or schedule extra ones (they can't overlap)."
      />

      <DailyPanel characters={characters} onSaved={list.reload} />
      <GbeduPanel />

      <h2 className="eyebrow mb-2">Schedule an extra tournament</h2>
      <section className="panel mb-5 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Schedule a tournament">
        <div>
          <Label htmlFor="t-name">Name</Label>
          <input id="t-name" className="field w-full" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="t-start" hint="your local time">
            Starts
          </Label>
          <input id="t-start" type="datetime-local" className="field w-full" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="t-minutes" hint="5–120">
            Minutes
          </Label>
          <input id="t-minutes" type="number" min={5} max={120} className="field w-full" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="t-fee" hint="Game Coins, 0 for free">
            Entry fee
          </Label>
          <input id="t-fee" type="number" min={0} className="field w-full" value={fee} onChange={(e) => setFee(Number(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="t-min" hint="fewer at the start: called off, refunded">
            Minimum players
          </Label>
          <input id="t-min" type="number" min={2} max={64} className="field w-full" value={minPlayers} onChange={(e) => setMinPlayers(Number(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="t-prize" hint="the winner's character">
            Prize character
          </Label>
          <select id="t-prize" className="field w-full" value={prize} onChange={(e) => setPrize(e.target.value)}>
            <option value="">None</option>
            {characters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.powers?.length ? " (powers)" : ""}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="t-bonus" hint="coins you add to the pot">
            Bonus prize
          </Label>
          <input id="t-bonus" type="number" min={0} className="field w-full" value={bonus} onChange={(e) => setBonus(Number(e.target.value))} />
        </div>
        <div className="sm:col-span-2 lg:col-span-3">
          <button className="btn3d" disabled={busy || !name.trim() || !startsAt} aria-busy={busy} onClick={() => void create()}>
            Schedule tournament
          </button>
        </div>
      </section>

      {list.error !== undefined && !list.data ? (
        <Unavailable error={list.error} what="Tournaments" onRetry={list.reload} />
      ) : !list.data ? (
        <Spinner />
      ) : list.data.length === 0 ? (
        <EmptyState icon="trophy" title="No tournaments yet">
          The daily one appears here once the server has made it.
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {list.data.map((t) => (
            <li key={t.id} className="panel flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <div className="truncate font-black">
                  {t.name} {t.auto && <span className="chip !py-0 text-[10px]">daily</span>}
                </div>
                <div className="text-xs text-muted">
                  {fmtTime(t.startsAt)} → {fmtTime(t.endsAt)} · fee <Coins value={t.entryFee} size={12} /> · {t.entrants} entrants · pot <Coins value={t.pot} size={12} />
                  {t.bonusPrize > 0 ? <> (incl. <Coins value={t.bonusPrize} size={12} /> bonus)</> : null} · prize {prizeName(t.prizeCharacterId)}
                </div>
                {t.cancelReason && <div className="text-xs text-coral">{t.cancelReason}</div>}
              </div>
              <span className={`text-xs font-black ${STATUS_TONE[t.status]}`}>{t.status}</span>
              {(t.status === "Scheduled" || t.status === "Running") && <EditTournament t={t} characters={characters} onSaved={list.reload} />}
              {(t.status === "Scheduled" || t.status === "Running") && (
                <button className="btn3d sm coral" onClick={() => void cancel(t)}>
                  Call off
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The daily tournament's settings: the server makes the next daily from them (remade at once if nobody has entered it yet). */
function DailyPanel({ characters, onSaved }: { characters: CatalogItemView[]; onSaved: () => void }) {
  const { toast } = useAdmin();
  const daily = useAdminData(() => admin.tournamentDaily(), "tournament-daily");
  const [draft, setDraft] = useState<TournamentDaily | null>(null);
  const [busy, setBusy] = useState(false);
  const d = draft ?? daily.data ?? null;
  if (!d) return daily.error !== undefined ? <Unavailable error={daily.error} what="The daily tournament settings" onRetry={daily.reload} /> : <Spinner />;
  const set = (patch: Partial<TournamentDaily>) => setDraft({ ...d, ...patch });

  async function save() {
    if (!d) return;
    setBusy(true);
    try {
      const saved = await admin.setTournamentDaily({ ...d, prizeCharacterId: d.prizeCharacterId || null });
      daily.setData(saved);
      setDraft(null);
      toast(saved.enabled ? `Daily tournament: ${saved.startLagos} Lagos time, ${saved.minutes} min, ${saved.entryFee} coins.` : "The daily tournament is off.");
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save.", false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mb-5 p-4" aria-label="Daily tournament">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="font-black">Daily tournament</h2>
          <p className="text-xs text-muted">Runs every day by itself. Changes apply to the next one (if people already entered it, only its prize changes).</p>
        </div>
        <Toggle on={d.enabled} onChange={(on) => set({ enabled: on })} label="Daily tournament on" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <div>
          <Label htmlFor="d-bonus" hint="coins you add">
            Bonus prize
          </Label>
          <input id="d-bonus" type="number" min={0} className="field w-full" value={d.bonusPrize ?? 0} onChange={(e) => set({ bonusPrize: Number(e.target.value) })} />
        </div>
        <div>
          <Label htmlFor="d-start" hint="Lagos time">
            Starts at
          </Label>
          <input id="d-start" type="time" className="field w-full" value={d.startLagos} onChange={(e) => set({ startLagos: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="d-minutes" hint="5–120">
            Minutes
          </Label>
          <input id="d-minutes" type="number" min={5} max={120} className="field w-full" value={d.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })} />
        </div>
        <div>
          <Label htmlFor="d-fee" hint="Game Coins">
            Entry fee
          </Label>
          <input id="d-fee" type="number" min={0} className="field w-full" value={d.entryFee} onChange={(e) => set({ entryFee: Number(e.target.value) })} />
        </div>
        <div>
          <Label htmlFor="d-min">Minimum players</Label>
          <input id="d-min" type="number" min={2} max={64} className="field w-full" value={d.minPlayers} onChange={(e) => set({ minPlayers: Number(e.target.value) })} />
        </div>
        <div>
          <Label htmlFor="d-prize" hint="the winner's character">
            Prize character
          </Label>
          <select id="d-prize" className="field w-full" value={d.prizeCharacterId ?? ""} onChange={(e) => set({ prizeCharacterId: e.target.value })}>
            <option value="">None</option>
            {characters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.powers?.length ? " (powers)" : ""}
              </option>
            ))}
          </select>
        </div>
      </div>
      <button className="btn3d mt-3" disabled={busy || !draft} aria-busy={busy} onClick={() => void save()}>
        Save daily settings
      </button>
    </section>
  );
}

/** Gbedu Hour: Lagos Life's daily happy hour, when games against people pay extra Round Points (backend Game/GbeduHour.cs). */
function GbeduPanel() {
  const { toast } = useAdmin();
  const settings = useAdminData(() => admin.gbedu(), "gbedu");
  const [draft, setDraft] = useState<GbeduSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const g = draft ?? settings.data ?? null;
  if (!g) return settings.error !== undefined ? <Unavailable error={settings.error} what="The Gbedu Hour settings" onRetry={settings.reload} /> : <Spinner />;
  const set = (patch: Partial<GbeduSettings>) => setDraft({ ...g, ...patch });

  async function save() {
    if (!g) return;
    setBusy(true);
    try {
      const saved = await admin.setGbedu(g);
      settings.setData(saved);
      setDraft(null);
      toast(saved.enabled ? `Gbedu Hour: ${saved.startLagos} Lagos time for ${saved.minutes} min, ×${saved.multiplier} Round Points.` : "Gbedu Hour is off.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save.", false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mb-5 p-4" aria-label="Gbedu Hour">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="font-black">Gbedu Hour 🥁</h2>
          <p className="text-xs text-muted">
            Every day at this time, Round Points from games against people (rooms, quick matches, challenges) are multiplied. Not computer games or tournaments. Players get a countdown on the home page and an alert when it starts.
          </p>
        </div>
        <Toggle on={g.enabled} onChange={(on) => set({ enabled: on })} label="Gbedu Hour on" />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="g-start" hint="Lagos time">
            Starts at
          </Label>
          <input id="g-start" type="time" className="field w-full" value={g.startLagos} onChange={(e) => set({ startLagos: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="g-minutes" hint="15–180">
            Minutes
          </Label>
          <input id="g-minutes" type="number" min={15} max={180} className="field w-full" value={g.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })} />
        </div>
        <div>
          <Label htmlFor="g-mult">Round Points</Label>
          <select id="g-mult" className="field w-full" value={g.multiplier} onChange={(e) => set({ multiplier: Number(e.target.value) })}>
            <option value={2}>Double (×2)</option>
            <option value={3}>Triple (×3)</option>
          </select>
        </div>
      </div>
      <button className="btn3d mt-3" disabled={busy || !draft} aria-busy={busy} onClick={() => void save()}>
        Save Gbedu Hour
      </button>
    </section>
  );
}

/** A datetime-local value for a moment, on the admin's own clock. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/**
 * Change a tournament. Before it starts: everything (its start, length and fee only while nobody has entered). While it runs: the name,
 * the prize character, and the bonus prize upwards.
 */
function EditTournament({ t, characters, onSaved }: { t: AdminTournament; characters: CatalogItemView[]; onSaved: () => void }) {
  const { toast } = useAdmin();
  const running = t.status === "Running";
  const locked = running || t.entrants > 0; // start, length and fee
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(t.name);
  const [prize, setPrize] = useState(t.prizeCharacterId ?? "");
  const [fee, setFee] = useState(t.entryFee);
  const [bonus, setBonus] = useState(t.bonusPrize ?? 0);
  const [startsAt, setStartsAt] = useState(() => toLocalInput(t.startsAt));
  const [minutes, setMinutes] = useState(() => Math.round((Date.parse(t.endsAt) - Date.parse(t.startsAt)) / 60_000));
  const [minPlayers, setMinPlayers] = useState(t.minPlayers);
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <button className="btn3d sm dark" onClick={() => setOpen(true)}>
        {running ? "Edit / add to pot" : "Edit"}
      </button>
    );

  async function save() {
    setBusy(true);
    try {
      await admin.updateTournament(t.id, {
        name,
        prizeCharacterId: prize,
        bonusPrize: bonus,
        ...(running ? {} : { minPlayers }),
        ...(locked ? {} : { entryFee: fee, minutes, startsAt: new Date(startsAt).toISOString() }),
      });
      toast(`${name} updated.${bonus > (t.bonusPrize ?? 0) ? ` Pot +${(bonus - (t.bonusPrize ?? 0)).toLocaleString()} coins.` : ""}`);
      setOpen(false);
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save.", false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid w-full gap-2 rounded-2xl bg-ink-deep/60 p-3 sm:grid-cols-2 lg:grid-cols-4">
      <div>
        <Label htmlFor={`e-name-${t.id}`}>Name</Label>
        <input id={`e-name-${t.id}`} className="field w-full" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </div>
      <div>
        <Label htmlFor={`e-prize-${t.id}`}>Prize character</Label>
        <select id={`e-prize-${t.id}`} className="field w-full" value={prize} onChange={(e) => setPrize(e.target.value)}>
          <option value="">None</option>
          {characters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.powers?.length ? " (powers)" : ""}
            </option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor={`e-bonus-${t.id}`} hint={running ? "can only go up now" : "coins added to the pot"}>
          Bonus prize
        </Label>
        <input id={`e-bonus-${t.id}`} type="number" min={running ? t.bonusPrize : 0} className="field w-full" value={bonus} onChange={(e) => setBonus(Number(e.target.value))} />
      </div>
      <div>
        <Label htmlFor={`e-min-${t.id}`}>Minimum players</Label>
        <input id={`e-min-${t.id}`} type="number" min={2} max={64} className="field w-full" value={minPlayers} disabled={running} onChange={(e) => setMinPlayers(Number(e.target.value))} />
      </div>
      <div>
        <Label htmlFor={`e-start-${t.id}`} hint={locked ? "fixed: people have entered" : "your local time"}>
          Starts
        </Label>
        <input id={`e-start-${t.id}`} type="datetime-local" className="field w-full" value={startsAt} disabled={locked} onChange={(e) => setStartsAt(e.target.value)} />
      </div>
      <div>
        <Label htmlFor={`e-minutes-${t.id}`}>Minutes</Label>
        <input id={`e-minutes-${t.id}`} type="number" min={5} max={120} className="field w-full" value={minutes} disabled={locked} onChange={(e) => setMinutes(Number(e.target.value))} />
      </div>
      <div>
        <Label htmlFor={`e-fee-${t.id}`}>Entry fee</Label>
        <input id={`e-fee-${t.id}`} type="number" min={0} className="field w-full" value={fee} disabled={locked} onChange={(e) => setFee(Number(e.target.value))} />
      </div>
      <div className="flex items-end gap-2">
        <button className="btn3d sm" disabled={busy || !name.trim()} aria-busy={busy} onClick={() => void save()}>
          Save
        </button>
        <button className="btn btn-ghost sm" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
    </div>
  );
}
