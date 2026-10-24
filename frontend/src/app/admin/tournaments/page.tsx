"use client";

import { useEffect, useState } from "react";
import { admin, type AdminTournament, type CatalogItemView, type TournamentDaily } from "@/lib/admin";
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
      const t = await admin.createTournament({ name, startsAt: new Date(startsAt).toISOString(), minutes, entryFee: fee, prizeCharacterId: prize || null, minPlayers });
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
                  {fmtTime(t.startsAt)} → {fmtTime(t.endsAt)} · fee <Coins value={t.entryFee} size={12} /> · {t.entrants} entrants · pot <Coins value={t.pot} size={12} /> · prize {prizeName(t.prizeCharacterId)}
                </div>
                {t.cancelReason && <div className="text-xs text-coral">{t.cancelReason}</div>}
              </div>
              <span className={`text-xs font-black ${STATUS_TONE[t.status]}`}>{t.status}</span>
              {t.status === "Scheduled" && <EditTournament t={t} characters={characters} onSaved={list.reload} />}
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
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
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

/** Name, prize and (while nobody has entered) the fee of a tournament that hasn't started. */
function EditTournament({ t, characters, onSaved }: { t: AdminTournament; characters: CatalogItemView[]; onSaved: () => void }) {
  const { toast } = useAdmin();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(t.name);
  const [prize, setPrize] = useState(t.prizeCharacterId ?? "");
  const [fee, setFee] = useState(t.entryFee);
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <button className="btn3d sm dark" onClick={() => setOpen(true)}>
        Edit
      </button>
    );

  async function save() {
    setBusy(true);
    try {
      await admin.updateTournament(t.id, { name, prizeCharacterId: prize, ...(t.entrants === 0 ? { entryFee: fee } : {}) });
      toast(`${name} updated.`);
      setOpen(false);
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save.", false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex w-full flex-wrap items-end gap-2">
      <input aria-label="Name" className="field min-w-40 flex-1" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      <select aria-label="Prize character" className="field min-w-40 flex-1" value={prize} onChange={(e) => setPrize(e.target.value)}>
        <option value="">No prize character</option>
        {characters.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <input
        aria-label="Entry fee"
        type="number"
        min={0}
        className="field w-28"
        value={fee}
        disabled={t.entrants > 0}
        title={t.entrants > 0 ? "People have entered at this fee" : undefined}
        onChange={(e) => setFee(Number(e.target.value))}
      />
      <button className="btn3d sm" disabled={busy || !name.trim()} aria-busy={busy} onClick={() => void save()}>
        Save
      </button>
      <button className="btn btn-ghost sm" onClick={() => setOpen(false)}>
        Close
      </button>
    </div>
  );
}
