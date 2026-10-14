"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { assetSrc } from "@/lib/admin";
import {
  adminAccounts,
  type Audience,
  type CampaignInput,
  type CampaignView,
  type EmailTemplateView,
  type OutboxRowView,
  type RenderedEmail,
  type TemplateDraft,
} from "@/lib/admin-accounts";
import { AssetPicker } from "../_components/AssetPicker";
import { useAdmin } from "../_components/AdminShell";
import { EmptyState, ErrorNote, Label, PageHeader, SearchField, Segmented, Spinner, Unavailable, fmtTime, timeAgo, useAdminData, useDebounced } from "../_components/ui";

import { palette } from "@/lib/palette";
type Tab = "templates" | "update" | "log";

const STATUS_COLOR: Record<string, string> = { Sent: palette.greenGlow, Pending: palette.yellow, Sending: "#5aa9ff", Failed: palette.coral, Cancelled: palette.muted };

export default function EmailsPage() {
  const [tab, setTab] = useState<Tab>("templates");
  const status = useAdminData(() => adminAccounts.emailStatus(), "email-status");
  const s = status.data;
  return (
    <div>
      <PageHeader
        eyebrow="Emails"
        title="Branded email"
        sub="Every email the game sends: welcome and codes, password and security, suspensions, and the feature updates you write here."
        right={
          s && (
            <span className={`chip !py-1.5 ${s.transport === "smtp" ? "text-green-glow" : "text-yellow"}`} title={s.smtpHost ?? "No SMTP server: emails go to the server log"}>
              <span className={`h-2 w-2 rounded-full ${s.transport === "smtp" ? "bg-green-glow" : "bg-yellow"}`} />
              {s.transport === "smtp" ? `SMTP · ${s.smtpHost}` : "Log only (no SMTP_HOST)"}
            </span>
          )
        }
      />
      {s && (
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(["Sent", "Pending", "Failed"] as const).map((k) => (
            <div key={k} className="rounded-2xl bg-ink-deep/60 px-3 py-2 shadow-[inset_0_2px_6px_rgba(0,0,0,.4)]">
              <div className="text-[10px] font-black uppercase tracking-widest text-muted">{k} · 24h</div>
              <div className="digits text-2xl" style={{ color: STATUS_COLOR[k] }}>
                {(s.last24h[k] ?? 0) + (k === "Pending" ? (s.last24h.Sending ?? 0) : 0)}
              </div>
            </div>
          ))}
          <div className="col-span-2 rounded-2xl bg-ink-deep/60 px-3 py-2 sm:col-span-1">
            <div className="text-[10px] font-black uppercase tracking-widest text-muted">From</div>
            <div className="truncate text-xs font-bold text-cream" title={s.from}>
              {s.from}
            </div>
          </div>
        </div>
      )}
      <div className="mb-4 max-w-lg">
        <Segmented<Tab>
          label="Section"
          value={tab}
          onChange={setTab}
          options={[
            { value: "templates", label: "Templates" },
            { value: "update", label: "Feature update" },
            { value: "log", label: "Delivery log" },
          ]}
        />
      </div>
      {tab === "templates" && <Templates />}
      {tab === "update" && <FeatureUpdate />}
      {tab === "log" && <DeliveryLog />}
    </div>
  );
}

/* ---------- Preview ---------- */

function Preview({ rendered, loading, error }: { rendered?: RenderedEmail | null; loading?: boolean; error?: unknown }) {
  const [width, setWidth] = useState<"phone" | "desktop">("phone");
  const [plain, setPlain] = useState(false);
  return (
    <div className="panel flat p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] font-black uppercase tracking-widest text-muted">Subject</div>
          <div className="truncate text-sm font-black text-cream">{rendered?.subject ?? "…"}</div>
        </div>
        <div className="flex gap-1">
          <Segmented<"phone" | "desktop">
            label="Preview width"
            value={width}
            onChange={setWidth}
            options={[
              { value: "phone", label: "390" },
              { value: "desktop", label: "Wide" },
            ]}
          />
          <button className={`btn3d sm ${plain ? "yellow" : "dark"}`} onClick={() => setPlain((v) => !v)} title="Plain-text version">
            Txt
          </button>
        </div>
      </div>
      {error !== undefined && <ErrorNote error={error} />}
      <div className="relative flex justify-center overflow-hidden rounded-2xl bg-[#05081a] p-2 shadow-[inset_0_2px_10px_rgba(0,0,0,.6)]">
        {loading && <div className="absolute right-3 top-3 h-5 w-5 animate-spin rounded-full border-2 border-white/10 border-t-yellow" aria-label="Rendering" />}
        {plain ? (
          <pre className="max-h-[720px] w-full overflow-auto whitespace-pre-wrap p-3 text-xs text-cream/90">{rendered?.text}</pre>
        ) : (
          <iframe
            title="Email preview"
            sandbox=""
            srcDoc={rendered?.html ?? ""}
            className="block h-[720px] rounded-xl border-0 bg-ink-deep"
            style={{ width: width === "phone" ? 390 : "100%", maxWidth: "100%" }}
          />
        )}
      </div>
    </div>
  );
}

/** Renders a draft on the server (debounced) for the preview. */
function useRendered(load: () => Promise<RenderedEmail>, key: string) {
  const debounced = useDebounced(key, 450);
  const [state, setState] = useState<{ key: string; data?: RenderedEmail; error?: unknown }>({ key: "" });
  useEffect(() => {
    let live = true;
    load().then(
      (data) => live && setState({ key: debounced, data }),
      (error) => live && setState((s) => ({ key: debounced, data: s.data, error })),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  return { rendered: state.data, error: state.key === debounced ? state.error : undefined, loading: state.key !== key };
}

/* ---------- Templates ---------- */

function Templates() {
  const list = useAdminData(() => adminAccounts.templates(), "email-templates");
  const [selected, setSelected] = useState<string>("welcome");
  if (list.error !== undefined && !list.data) return <Unavailable error={list.error} what="Email templates" onRetry={list.reload} />;
  if (!list.data) return <Spinner />;
  const current = list.data.find((t) => t.key === selected) ?? list.data[0];
  return (
    <div className="grid gap-4 xl:grid-cols-[17rem_minmax(0,1fr)]">
      <ul className="scrollbar-none flex gap-2 overflow-x-auto xl:flex-col xl:overflow-visible">
        {list.data.map((t) => (
          <li key={t.key} className="shrink-0 xl:shrink">
            <button
              onClick={() => setSelected(t.key)}
              className={`w-56 rounded-2xl p-3 text-left transition xl:w-full ${t.key === current.key ? "bg-gradient-to-b from-[#1d2558] to-ink-deep shadow-[inset_0_0_0_2px_var(--color-yellow)]" : "bg-ink-deep/60 hover:bg-ink-deep"}`}
            >
              <span className="flex items-center gap-2">
                <span className="heading truncate text-[15px] leading-tight">{t.name}</span>
              </span>
              <span className="mt-1 flex flex-wrap gap-1">
                <span className={`rounded-full px-1.5 py-px text-[10px] font-black uppercase tracking-wider ${t.category === "marketing" ? "bg-coral text-ink" : "bg-white/10 text-muted"}`}>{t.category}</span>
                {t.hasCode && <span className="rounded-full bg-yellow px-1.5 py-px text-[10px] font-black uppercase tracking-wider text-ink">code</span>}
                {t.customized && <span className="rounded-full bg-green px-1.5 py-px text-[10px] font-black uppercase tracking-wider text-ink">edited</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <TemplateEditor key={current.key + (current.updatedAt ?? "")} t={current} onSaved={(v) => list.setData((prev) => (prev ?? []).map((x) => (x.key === v.key ? v : x)))} />
    </div>
  );
}

function TemplateEditor({ t, onSaved }: { t: EmailTemplateView; onSaved: (v: EmailTemplateView) => void }) {
  const { toast, confirm } = useAdmin();
  const [draft, setDraft] = useState<TemplateDraft>({ subject: t.subject, preheader: t.preheader, heading: t.heading, body: t.body, buttonLabel: t.buttonLabel ?? undefined });
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(draft);
  const preview = useRendered(() => adminAccounts.previewTemplate(t.key, draft), `${t.key}:${key}`);
  const dirty = draft.subject !== t.subject || draft.preheader !== t.preheader || draft.heading !== t.heading || draft.body !== t.body || (t.hasButton && (draft.buttonLabel ?? "") !== (t.buttonLabel ?? ""));
  const set = (k: keyof TemplateDraft) => (v: string) => setDraft((d) => ({ ...d, [k]: v }));

  async function save() {
    setBusy(true);
    try {
      onSaved(await adminAccounts.saveTemplate(t.key, draft));
      toast("Template saved. New emails use it now.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save.", false);
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    const ok = await confirm({ title: "Back to the default copy?", body: "Your edits to this template are removed.", confirmLabel: "Reset", tone: "coral" });
    if (ok === null) return;
    try {
      onSaved(await adminAccounts.resetTemplate(t.key));
      toast("Default copy restored.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't reset.", false);
    }
  }

  async function test() {
    try {
      const r = await adminAccounts.testTemplate(t.key, draft);
      toast(`Test sent to ${r.sentTo}.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't send the test.", false);
    }
  }

  return (
    <div className="grid gap-4 2xl:grid-cols-2">
      <section className="panel flat space-y-3 p-4">
        <div>
          <h2 className="title-3d text-2xl">{t.name}</h2>
          <p className="text-xs font-bold text-muted">{t.description}</p>
          {t.customized && <p className="mt-1 text-[11px] font-bold text-green-glow">Edited {timeAgo(t.updatedAt)} by {t.updatedBy}</p>}
        </div>
        <Field label="Subject" value={draft.subject ?? ""} onChange={set("subject")} max={300} />
        <Field label="Preview text" hint="Shown after the subject in the inbox" value={draft.preheader ?? ""} onChange={set("preheader")} max={300} />
        <Field label="Heading" value={draft.heading ?? ""} onChange={set("heading")} max={200} />
        <div>
          <Label htmlFor="tpl-body" hint="Blank line = paragraph · - bullet · **bold** · [link](https://…)">
            Body
          </Label>
          <textarea id="tpl-body" className="field !h-auto min-h-[220px] py-3 font-mono !text-[13px] leading-relaxed" value={draft.body ?? ""} onChange={(e) => set("body")(e.target.value)} maxLength={8000} />
        </div>
        {t.hasButton && <Field label="Button" value={draft.buttonLabel ?? ""} onChange={set("buttonLabel")} max={64} />}
        <div>
          <div className="mb-1 text-[10px] font-black uppercase tracking-widest text-muted">Placeholders</div>
          <div className="flex flex-wrap gap-1">
            {t.placeholders.map((p) => (
              <code key={p} className="rounded-lg bg-ink-deep px-1.5 py-0.5 text-[11px] font-black text-yellow" title={`e.g. ${t.defaults.sample[p] ?? ""}`}>
                {`{${p}}`}
              </code>
            ))}
          </div>
          {t.hasCode && <p className="mt-1 text-[11px] text-muted">A line with just {"{code}"} places the code box; without it the box goes after the body.</p>}
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <button className="btn3d sm" disabled={!dirty || busy} onClick={save}>
            <Icon name="check" size={16} /> {busy ? "Saving…" : "Save"}
          </button>
          <button className="btn3d dark sm" onClick={test}>
            <Icon name="send" size={16} /> Send test to me
          </button>
          {t.customized && (
            <button className="btn3d coral sm" onClick={reset}>
              <Icon name="refresh" size={16} /> Reset to default
            </button>
          )}
        </div>
      </section>
      <Preview rendered={preview.rendered} loading={preview.loading} error={preview.error} />
    </div>
  );
}

function Field({ label, hint, value, onChange, max, placeholder, id }: { label: string; hint?: string; value: string; onChange: (v: string) => void; max: number; placeholder?: string; id?: string }) {
  const fid = id ?? `f-${label.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <div>
      <Label htmlFor={fid} hint={hint}>
        {label}
      </Label>
      <input id={fid} className="field !h-11" value={value} maxLength={max} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/* ---------- Feature update ---------- */

const EMPTY: CampaignInput = {
  title: "",
  body: "Hi {name},\n\nWe just shipped something new:\n\n- **New thing one**\n- **New thing two**\n\nSee you at the table!",
  audience: "all",
  activeDays: 30,
};

function FeatureUpdate() {
  const { toast, confirm } = useAdmin();
  const [c, setC] = useState<CampaignInput>(EMPTY);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const history = useAdminData(() => adminAccounts.campaigns(), "campaigns");
  const set = <K extends keyof CampaignInput>(k: K) => (v: CampaignInput[K]) => setC((x) => ({ ...x, [k]: v }));
  const ready = c.title.trim().length > 0 && c.body.trim().length > 0;
  const forServer = useMemo(() => ({ ...c, title: c.title.trim() || "Your title here" }), [c]);
  const key = JSON.stringify(forServer);
  const preview = useRendered(() => adminAccounts.previewCampaign(forServer), `cmp:${key}`);
  const audienceKey = JSON.stringify({ a: c.audience, d: c.activeDays, e: c.singleEmail });
  const audience = useAdminData(() => adminAccounts.audience({ ...forServer }), `aud:${useDebounced(audienceKey, 400)}`);

  // Refresh the history while a send is still going out.
  const going = history.data?.some((h) => h.status === "queuing" || h.pending > 0);
  useEffect(() => {
    if (!going) return;
    const id = setInterval(history.reload, 3000);
    return () => clearInterval(id);
  }, [going, history.reload]);

  async function test() {
    try {
      const r = await adminAccounts.testCampaign(forServer);
      toast(`Test sent to ${r.sentTo}.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't send the test.", false);
    }
  }

  async function send() {
    const n = audience.data?.recipients ?? 0;
    const ok = await confirm({
      title: `Send to ${n.toLocaleString("en-NG")} player${n === 1 ? "" : "s"}?`,
      body: (
        <span>
          <b className="text-yellow">{c.title}</b> goes to {audience.data?.description.toLowerCase()} It can&apos;t be unsent. Every email carries an unsubscribe link.
        </span>
      ),
      confirmLabel: "Send it",
      tone: "green",
    });
    if (ok === null) return;
    setBusy(true);
    try {
      const sent = await adminAccounts.sendCampaign(forServer);
      toast(`Queued for ${sent.recipients.toLocaleString("en-NG")} player(s).`);
      history.setData((h) => [sent, ...(h ?? [])]);
      setC(EMPTY);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't send.", false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 2xl:grid-cols-2">
        <section className="panel flat space-y-3 p-4">
          <h2 className="title-3d text-2xl">Compose</h2>
          <Field label="Title" hint="Also the subject, unless you set one" value={c.title} onChange={set("title")} max={120} placeholder="Story Mode chapter 2 is here" />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Subject (optional)" value={c.subject ?? ""} onChange={set("subject")} max={300} />
            <Field label="Preview text (optional)" value={c.preheader ?? ""} onChange={set("preheader")} max={300} />
          </div>
          <div>
            <Label htmlFor="cmp-body" hint="Markdown: - bullets, **bold**, ## heading, [link](https://…), {name}">
              Body
            </Label>
            <textarea id="cmp-body" className="field !h-auto min-h-[200px] py-3 font-mono !text-[13px] leading-relaxed" value={c.body} onChange={(e) => set("body")(e.target.value)} maxLength={20000} />
          </div>
          <div>
            <Label>Image (optional)</Label>
            <div className="flex items-center gap-2">
              {c.imageUrl ? (
                <img src={assetSrc(c.imageUrl)} alt="" className="h-14 w-24 rounded-lg object-cover" />
              ) : (
                <span className="flex h-14 w-24 items-center justify-center rounded-lg bg-ink-deep/70 text-muted">
                  <Icon name="sparkle" size={20} />
                </span>
              )}
              <button className="btn3d dark sm" onClick={() => setPicker(true)}>
                Pick from uploads
              </button>
              {c.imageUrl && (
                <button className="text-xs font-bold text-coral underline" onClick={() => set("imageUrl")(undefined)}>
                  Remove
                </button>
              )}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Button label" value={c.buttonLabel ?? ""} onChange={set("buttonLabel")} max={64} placeholder="Play chapter 2" />
            <Field label="Button link" value={c.buttonUrl ?? ""} onChange={set("buttonUrl")} max={512} placeholder="https://…" />
          </div>
          <div>
            <Label>Audience</Label>
            <Segmented<Audience>
              label="Audience"
              value={c.audience}
              onChange={set("audience")}
              options={[
                { value: "all", label: "All verified" },
                { value: "active", label: "Active recently" },
                { value: "single", label: "One email" },
              ]}
            />
            {c.audience === "active" && (
              <label className="mt-2 flex items-center gap-2 text-sm font-bold">
                Seen in the last
                <input className="field !h-10 !w-20 text-center" type="number" min={1} max={365} value={c.activeDays ?? 30} onChange={(e) => set("activeDays")(Number(e.target.value) || 30)} />
                days
              </label>
            )}
            {c.audience === "single" && (
              <input className="field !h-11 mt-2" type="email" placeholder="player@email.com" value={c.singleEmail ?? ""} onChange={(e) => set("singleEmail")(e.target.value)} />
            )}
            <p className="mt-2 rounded-xl bg-ink-deep/60 px-3 py-2 text-sm font-bold">
              {audience.data ? (
                <>
                  <span className="digits text-lg text-yellow">{audience.data.recipients.toLocaleString("en-NG")}</span> recipient{audience.data.recipients === 1 ? "" : "s"} · <span className="text-muted">{audience.data.description}</span>
                </>
              ) : audience.error ? (
                <span className="text-coral">{audience.error instanceof Error ? audience.error.message : "Check the audience."}</span>
              ) : (
                <span className="text-muted">Counting…</span>
              )}
            </p>
            <p className="mt-1 text-[11px] text-muted">Only verified accounts that haven&apos;t unsubscribed (and aren&apos;t suspended) get feature updates.</p>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button className="btn3d dark sm" disabled={!ready} onClick={test}>
              <Icon name="send" size={16} /> Send test to me
            </button>
            <button className="btn3d sm" disabled={!ready || busy || !audience.data?.recipients} onClick={send}>
              <Icon name="send" size={16} /> {busy ? "Sending…" : `Send to ${(audience.data?.recipients ?? 0).toLocaleString("en-NG")}`}
            </button>
          </div>
        </section>
        <Preview rendered={preview.rendered} loading={preview.loading} error={preview.error} />
      </div>

      <section className="panel flat p-4">
        <h2 className="title-3d text-2xl">Sent updates</h2>
        {!history.data ? (
          history.error !== undefined ? <ErrorNote error={history.error} onRetry={history.reload} /> : <Spinner />
        ) : history.data.length === 0 ? (
          <EmptyState icon="send" title="Nothing sent yet">Your first feature update will show here with its delivery counts.</EmptyState>
        ) : (
          <ul className="mt-2 space-y-2">
            {history.data.map((h) => (
              <CampaignRow key={h.id} c={h} />
            ))}
          </ul>
        )}
      </section>
      <AssetPicker
        open={picker}
        kind="image"
        onClose={() => setPicker(false)}
        onPick={(url) => {
          set("imageUrl")(url);
          setPicker(false);
        }}
      />
    </div>
  );
}

function CampaignRow({ c }: { c: CampaignView }) {
  const done = c.sent + c.failed;
  const pct = c.recipients ? Math.round((done / c.recipients) * 100) : 0;
  return (
    <li className="rounded-2xl bg-ink-deep/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="heading truncate text-lg">{c.title}</div>
          <div className="text-xs font-bold text-muted">
            {fmtTime(c.createdAt)} · {c.createdBy} · {c.audience === "active" ? `active ${c.activeDays}d` : c.audience === "single" ? c.singleEmail : "all verified"}
          </div>
        </div>
        <div className="flex gap-3 text-xs font-black">
          <span style={{ color: STATUS_COLOR.Sent }}>{c.sent} sent</span>
          {c.pending > 0 && <span style={{ color: STATUS_COLOR.Pending }}>{c.pending} pending</span>}
          {c.failed > 0 && <span style={{ color: STATUS_COLOR.Failed }}>{c.failed} failed</span>}
          <span className="text-muted">of {c.recipients}</span>
        </div>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-gradient-to-r from-green to-green-glow transition-[width]" style={{ width: `${pct}%` }} />
      </div>
    </li>
  );
}

/* ---------- Delivery log ---------- */

function DeliveryLog() {
  const { toast } = useAdmin();
  const [status, setStatus] = useState<string>("");
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 300);
  const log = useAdminData(() => adminAccounts.log({ status: status || undefined, q: dq || undefined, take: 200 }), `log:${status}:${dq}`);
  const [open, setOpen] = useState<OutboxRowView | null>(null);

  async function show(id: string) {
    try {
      setOpen(await adminAccounts.logEntry(id));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't open it.", false);
    }
  }

  async function retry(id: string) {
    try {
      await adminAccounts.retry(id);
      toast("Queued again.");
      setOpen(null);
      log.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't retry.", false);
    }
  }

  return (
    <section className="panel flat p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchField value={q} onChange={setQ} placeholder="Search email or subject" />
        <div className="w-full sm:w-auto">
          <Segmented<string>
            label="Status"
            value={status}
            onChange={setStatus}
            color={(v) => STATUS_COLOR[v] ?? palette.greenGlow}
            options={[
              { value: "", label: "All" },
              { value: "Sent", label: "Sent" },
              { value: "Pending", label: "Pending" },
              { value: "Failed", label: "Failed" },
            ]}
          />
        </div>
        <button className="btn3d dark sm" onClick={log.reload}>
          <Icon name="refresh" size={16} /> Refresh
        </button>
      </div>
      {!log.data ? (
        log.error !== undefined ? <Unavailable error={log.error} what="Delivery log" onRetry={log.reload} /> : <Spinner />
      ) : log.data.length === 0 ? (
        <EmptyState icon="send" title="No emails here">Nothing matches.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="text-[10px] font-black uppercase tracking-widest text-muted">
              <tr>
                <th className="py-2 pr-3">When</th>
                <th className="py-2 pr-3">To</th>
                <th className="py-2 pr-3">Email</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Tries</th>
                <th className="py-2">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {log.data.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-white/5" onClick={() => show(r.id)}>
                  <td className="whitespace-nowrap py-2 pr-3 text-xs text-muted">{fmtTime(r.createdAt)}</td>
                  <td className="max-w-[14rem] truncate py-2 pr-3 font-bold">{r.to}</td>
                  <td className="max-w-[18rem] py-2 pr-3">
                    <div className="truncate font-bold">{r.subject}</div>
                    <div className="text-[11px] text-muted">{r.template}</div>
                  </td>
                  <td className="py-2 pr-3">
                    <span className="rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-ink" style={{ background: STATUS_COLOR[r.status] ?? palette.muted }}>
                      {r.status}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-center font-black">{r.attempts}</td>
                  <td className="max-w-[16rem] truncate py-2 text-xs text-muted" title={r.lastError ?? undefined}>
                    {r.status === "Pending" && r.attempts > 0 ? `retry ${timeAgo(r.nextAttemptAt).replace(" ago", "")}` : r.lastError ?? (r.sentAt ? `sent ${timeAgo(r.sentAt)}` : "")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal open={open !== null} onClose={() => setOpen(null)} title={<h2 className="title-3d text-2xl leading-tight">{open?.subject}</h2>}>
        {open && (
          <div className="space-y-2 text-sm">
            <p className="text-xs font-bold text-muted">
              To {open.to} · {open.template} · {open.status} after {open.attempts} attempt(s) {open.sentAt ? `· sent ${fmtTime(open.sentAt)}` : ""}
            </p>
            {open.lastError && <ErrorNote error={new Error(open.lastError)} />}
            {open.redacted ? (
              <p className="rounded-xl bg-ink-deep/70 p-3 text-xs font-bold text-muted">This email carried a one-time code, so its body was wiped after sending.</p>
            ) : (
              <iframe title="Sent email" sandbox="" srcDoc={open.html ?? ""} className="h-[420px] w-full rounded-xl border-0 bg-ink-deep" />
            )}
            {(open.status === "Failed" || open.status === "Cancelled") && !open.redacted && (
              <button className="btn3d w-full" onClick={() => retry(open.id)}>
                <Icon name="refresh" size={18} /> Try again
              </button>
            )}
          </div>
        )}
      </Modal>
    </section>
  );
}
