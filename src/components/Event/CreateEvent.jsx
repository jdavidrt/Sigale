import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useEvent } from "../../context/EventContext";
import { useLanguage } from "../../context/LanguageContext";
import { useDialog } from "../../context/DialogContext";
import { isSuperAdmin } from "../../api/admin";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faFloppyDisk, faWandMagicSparkles, faTrash, faPlus } from "@fortawesome/free-solid-svg-icons";
import { sanitizeSlugInput, isSlugFormatValid } from "../../utils/slug";
import { parseLocalDate, formatTo12Hour, formatCurrency } from "../../utils/timeFormat";
import s from "./CreateEvent.module.css";

// Stage colours — the stage card stripe and its capacity-meter segment share one.
const STAGE_COLORS = ["var(--am-purple-2)", "var(--am-yellow)", "var(--am-orange-soft)", "var(--am-blue)", "var(--am-green)"];
const COMBO_COLOR = "var(--am-lilac-deep)";
const stageColor = (i) => STAGE_COLORS[i % STAGE_COLORS.length];

// datetime-local wants 'YYYY-MM-DDTHH:mm'; the API returns 'YYYY-MM-DD HH:mm:ss'.
const toInputDateTime = (v) => (v ? String(v).replace(" ", "T").slice(0, 16) : "");

const emptyStage = () => ({
  id: null, name: "", price: 0, totalQuantity: 0, activatesAt: "", scheduled: false, walkInEnabled: false, status: null,
});

// The promo row (ticket_stages.kind = 'promo') edited as a "combo": the form
// works in combo price / combo count, the API in price per seat / seats.
const emptyCombo = () => ({ id: null, name: "", packSize: 2, packPrice: 0, packs: 10, maxPacksPerOrder: 5 });
const comboSeats = (c) => (c ? (Number(c.packs) || 0) * (Number(c.packSize) || 0) : 0);
const comboFromPromo = (p) =>
  p && {
    id: p.id ?? null,
    name: p.name || "",
    packSize: p.packSize,
    packPrice: Number(p.price) * p.packSize,
    packs: Math.floor(Number(p.totalQuantity) / p.packSize),
    maxPacksPerOrder: p.maxPacksPerOrder,
  };

/** One settings-list row: summary shows the current value, tap to edit. */
const Row = ({ label, value, open, error, children }) => (
  <details className={`${s.row} ${error ? s.rowError : ""}`} open={open}>
    <summary>
      <span className={s.rowLabel}>{label}</span>
      <span className={s.rowValue}>{value}</span>
    </summary>
    <div className={s.rowBody}>{children}</div>
  </details>
);

/** Switch row (Publicado, Ventas, Debug). */
const SwitchRow = ({ label, hint, checked, onChange }) => (
  <label className={s.switchRow}>
    <span className={s.switchText}>
      <b>{label}</b>
      {hint && <small>{hint}</small>}
    </span>
    <input type="checkbox" className={s.switch} checked={checked} onChange={(e) => onChange(e.target.checked)} />
  </label>
);

/** Stacked capacity bar: one segment per stage (+ the combo). */
const Bar = ({ segs, scale }) => (
  <div className={s.track}>
    {segs.map((seg) => (
      <i
        key={seg.key}
        className={seg.striped ? s.striped : undefined}
        style={{ width: `${(seg.q / scale) * 100}%`, background: seg.striped ? undefined : seg.color }}
        title={`${seg.name}: ${seg.q}`}
      />
    ))}
  </div>
);

export const CreateEvent = ({ isEditing = false }) => {
  const navigate = useNavigate();
  const { createEvent, updateEvent, event, organizerEvents } = useEvent();
  const { t } = useLanguage();
  const { notify } = useDialog();

  // Form shape. On save EventContext maps it to the API payload
  // (toApiEventPayload in api/events.js).
  const [formData, setFormData] = useState({
    name: "",
    description: "",
    date: "",
    entranceTime: "",
    venue: "",
    address: "",
    venueCapacity: "",
    artists: "", // comma-separated in the input; split to array on save
    whatsappNumber: "",
    flyerImageUrl: "",
    bankQrImageUrl: "",
    slug: "",
    isPublished: false,
    salesOpen: false,
    scanKeyword: "",
    stages: [emptyStage()],
    combo: null,
  });
  const set = (field) => (e) => setFormData((f) => ({ ...f, [field]: e.target.value }));

  // The demo's slug/isDemo are permanently fixed server-side (see the
  // "on a demo row, ignore submitted slug/isDemo" carve-out in
  // events.controllers.js) — lock the slug field to match, so the organizer
  // isn't misled into thinking a copy-edit could change it.
  const isDemoEvent = isEditing && !!event?.isDemo;
  // Slug and isPublished are super_admin-only edits — the server
  // silently keeps the stored value for either field from a non-super_admin
  // caller, so lock them client-side too rather than let an event_admin
  // change a value that won't actually save.
  const canEditSlugAndPublish = isSuperAdmin();
  const slugLocked = isDemoEvent || !canEditSlugAndPublish;
  const [slugError, setSlugError] = useState("");
  const [isDebug, setIsDebug] = useState(() => localStorage.getItem("debug") === "1");

  useEffect(() => {
    if (isEditing && event) {
      // scanKeyword is served ONLY on GET /api/events/all (never on the
      // getById response CreateEvent's `event` comes from — a deliberate
      // security invariant, migration 013) — so it's read from the matching
      // organizerEvents entry instead.
      const listEntry = organizerEvents.find((e) => String(e.id) === String(event.id));
      const stages =
        Array.isArray(event.stages) && event.stages.length > 0
          ? event.stages.map((st) => ({
              id: st.id ?? null,
              name: st.name || "",
              price: st.price ?? 0,
              totalQuantity: st.totalQuantity ?? 0,
              activatesAt: toInputDateTime(st.activatesAt),
              scheduled: !!st.activatesAt,
              walkInEnabled: !!st.walkInEnabled,
              status: st.status || null,
            }))
          : [emptyStage()];
      setFormData({
        name: event.name || "",
        description: event.description || "",
        date: event.date || "",
        entranceTime: event.entranceTime || "",
        venue: event.venue || "",
        address: event.address || "",
        venueCapacity: event.venueCapacity || "",
        artists: Array.isArray(event.artists) ? event.artists.join(", ") : "",
        whatsappNumber: event.whatsappNumber || "",
        flyerImageUrl: event.flyerImageUrl || "",
        bankQrImageUrl: event.bankQrImageUrl || "",
        slug: event.slug || "",
        isPublished: !!event.isPublished,
        salesOpen: !!event.salesOpen,
        scanKeyword: listEntry?.scanKeyword || "",
        stages,
        combo: comboFromPromo(event.promo),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditing, event]);

  // ── Capacity meter — Σ stage quotas + combo seats vs aforo ────────────────────
  const { combo } = formData;
  const segs = formData.stages.map((st, i) => ({
    key: `s${i}`,
    name: st.name || `#${i + 1}`,
    q: Number(st.totalQuantity) || 0,
    color: stageColor(i),
  }));
  if (combo) segs.push({ key: "combo", name: combo.name || t("combosTitle"), q: comboSeats(combo), color: COMBO_COLOR, striped: true });
  const assignedCupos = segs.reduce((sum, seg) => sum + seg.q, 0);
  const capacity = Number(formData.venueCapacity) || 0;
  const overCapacity = capacity > 0 && assignedCupos > capacity;
  const scale = Math.max(capacity, assignedCupos) || 1;

  // ── Stage editor handlers ─────────────────────────────────────────────────────
  const addStage = () => setFormData((f) => ({ ...f, stages: [...f.stages, emptyStage()] }));

  const removeStage = (index) => {
    if (formData.stages.length <= 1) {
      notify({ message: t("mustHaveOneTicketType"), tone: "error" });
      return;
    }
    setFormData((f) => ({ ...f, stages: f.stages.filter((_, i) => i !== index) }));
  };

  const updateStage = (index, patch) => {
    setFormData((f) => ({
      ...f,
      stages: f.stages.map((st, i) => (i === index ? { ...st, ...patch } : st)),
    }));
  };

  const updateCombo = (patch) => setFormData((f) => ({ ...f, combo: { ...f.combo, ...patch } }));

  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();

    // Demo row (or a non-super_admin caller): slug is fixed server-side
    // regardless of what's submitted, so skip client-side slug validation
    // entirely for it (mirrors the backend carve-out). Every other event
    // requires a valid slug.
    if (!slugLocked) {
      if (!isSlugFormatValid(formData.slug)) {
        setSlugError(t("eventSlugInvalid"));
        return;
      }
      setSlugError("");
    }
    if (formData.scanKeyword && (formData.scanKeyword.trim().length < 6 || formData.scanKeyword.trim().length > 80)) {
      notify({ message: t("eventScanKeywordInvalid") || "La palabra clave debe tener entre 6 y 80 caracteres", tone: "error" });
      return;
    }

    const named = formData.stages.filter((st) => st.name.trim() !== "");
    if (named.length === 0) {
      notify({ message: t("atLeastOneTicketType"), tone: "error" });
      return;
    }
    const hasInvalidPrice = named.some((st) => st.price === "" || Number(st.price) < 0);
    if (hasInvalidPrice) {
      notify({ message: t("allTicketTypesMustHavePrice") || "Cada etapa necesita un precio válido (0 o mayor).", tone: "error" });
      return;
    }
    if (capacity <= 0) {
      notify({ message: t("setCapacityFirst"), tone: "error" });
      return;
    }
    if (overCapacity) {
      notify({ message: t("overCapacity"), tone: "error" });
      return;
    }

    let promo = null;
    if (combo) {
      const packSize = Number(combo.packSize);
      const maxPacks = Number(combo.maxPacksPerOrder);
      const packPrice = Number(combo.packPrice);
      const validCount = (n) => Number.isInteger(n) && n >= 1 && n <= 20;
      if (!combo.name.trim() || !validCount(packSize) || !validCount(maxPacks) || !(packPrice >= 0) || !(Number(combo.packs) >= 0)) {
        notify({ message: t("comboInvalid"), tone: "error" });
        return;
      }
      if (packPrice % packSize !== 0) {
        notify({ message: t("comboPriceNotDivisible"), tone: "error" });
        return;
      }
      promo = {
        id: combo.id || undefined,
        name: combo.name.trim(),
        price: packPrice / packSize,
        totalQuantity: comboSeats(combo),
        packSize,
        maxPacksPerOrder: maxPacks,
      };
    }

    const stages = named.map((st, i) => ({
      id: st.id || undefined,
      name: st.name.trim(),
      price: Number(st.price) || 0,
      totalQuantity: Number(st.totalQuantity) || 0,
      sortOrder: i,
      // Bogotá wall-clock 'YYYY-MM-DD HH:mm' for the API.
      activatesAt: st.scheduled && st.activatesAt ? st.activatesAt.replace("T", " ") : null,
      status: i === 0 ? "active" : "upcoming",
      walkInEnabled: !!st.walkInEnabled,
    }));

    const eventObj = {
      name: formData.name,
      description: formData.description,
      date: formData.date,
      entranceTime: formData.entranceTime,
      venue: formData.venue,
      address: formData.address,
      venueCapacity: capacity,
      artists: formData.artists.split(",").map((a) => a.trim()).filter(Boolean),
      whatsappNumber: formData.whatsappNumber,
      flyerImageUrl: formData.flyerImageUrl,
      bankQrImageUrl: formData.bankQrImageUrl,
      // Demo row: slug is ignored server-side no matter what's sent, so it's
      // harmless to include the (locked, unchanged) value here too.
      slug: formData.slug,
      isPublished: formData.isPublished,
      salesOpen: formData.salesOpen,
      // '' means "clear it" server-side; omitting the key entirely means
      // "keep whatever is stored" — see toApiEventPayload's scanKeyword
      // mapping (`undefined` only when the field is untouched).
      scanKeyword: formData.scanKeyword.trim(),
      stages,
      promo,
    };

    // The API (MySQL) is the source of truth. Await it so a failure (e.g. 409
    // over aforo, 401 session expired) surfaces a message instead of a silent
    // navigation to a stale Home.
    setSaving(true);
    try {
      if (isEditing) {
        await updateEvent(eventObj);
      } else {
        await createEvent(eventObj);
      }
      notify({ message: isEditing ? t("eventUpdated") || "Evento actualizado." : t("eventCreated") || "Evento creado.", tone: "success" });
      window.scrollTo({ top: 0, behavior: "smooth" });
      navigate("/admin");
    } catch (err) {
      notify({ message: err?.message || t("error"), tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const handleDebugToggle = (on) => {
    if (on) localStorage.setItem("debug", "1");
    else localStorage.removeItem("debug");
    setIsDebug(on);
    window.location.reload();
  };

  // ── Row summaries ─────────────────────────────────────────────────────────────
  // Create mode: every row starts open (nothing to summarise yet).
  const open = !isEditing;
  const empty = <span className={s.muted}>—</span>;
  const fileName = (url) => (url ? url.split("/").pop() : empty);
  const dateLabel = formData.date
    ? parseLocalDate(formData.date).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" })
    : "";
  const timeLabel = formatTo12Hour(formData.entranceTime);
  const stageChip = (st, i) => {
    const status = st.status || (i === 0 ? "active" : null);
    if (status === "active") return <span className={`${s.chip} ${s.chipLive}`}>{t("stageOnSale")}</span>;
    if (status === "sold_out") return <span className={s.chip}>{t("stageSoldOutChip")}</span>;
    if (status === "closed") return <span className={s.chip}>{t("stageClosedChip")}</span>;
    return null;
  };

  return (
    <form
      onSubmit={handleSubmit}
      // Native `required` can't focus a field inside a closed row — open it first.
      onInvalidCapture={(e) => e.target.closest("details")?.setAttribute("open", "")}
      className={s.form}
    >
      <h1 className={s.title}>{isEditing ? t("editEventTitle") : t("createNewEvent")}</h1>

      {/* Preview — the event at a glance */}
      <div className={s.preview}>
        {formData.flyerImageUrl && <img className={s.previewImg} src={formData.flyerImageUrl} alt="" />}
        <div className={s.previewBody}>
          <span className={s.eyebrow}>{t("previewLabel")}</span>
          <h2 className={s.previewName}>{formData.name || "—"}</h2>
          {(dateLabel || timeLabel) && <p className={s.previewMeta}>{[dateLabel, timeLabel].filter(Boolean).join(" · ")}</p>}
          {formData.venue && <p className={s.previewMeta}>{formData.venue}</p>}
          <div className={s.pills}>
            <span className={`${s.pill} ${formData.isPublished ? s.pillOn : ""}`}>
              {formData.isPublished ? t("statusPublished") : t("statusHidden")}
            </span>
            <span className={`${s.pill} ${formData.salesOpen ? s.pillOn : ""}`}>
              {formData.salesOpen ? t("statusSalesOpen") : t("statusSalesClosed")}
            </span>
          </div>
        </div>
      </div>

      {/* Estado */}
      <h3 className={s.groupTitle}>{t("groupStatus")}</h3>
      <div className={s.list}>
        {canEditSlugAndPublish && (
          <SwitchRow
            label={t("eventPublishedLabel")}
            hint={t("eventPublishedHint")}
            checked={formData.isPublished}
            onChange={(on) => setFormData((f) => ({ ...f, isPublished: on }))}
          />
        )}
        <SwitchRow
          label={t("eventSalesOpenLabel")}
          hint={t("eventSalesOpenHint")}
          checked={formData.salesOpen}
          onChange={(on) => setFormData((f) => ({ ...f, salesOpen: on }))}
        />
      </div>

      {/* Evento */}
      <h3 className={s.groupTitle}>{t("groupEvent")}</h3>
      <div className={s.list}>
        <Row label={t("eventName")} value={formData.name || empty} open={open}>
          <input type="text" required maxLength={160} value={formData.name} onChange={set("name")}
            placeholder={t("eventNamePlaceholder")} aria-label={t("eventName")} />
        </Row>
        <Row label={t("eventSlugLabel")} value={formData.slug ? `/${formData.slug}` : empty} open={open || !!slugError} error={!!slugError}>
          {slugLocked ? (
            <>
              <input type="text" value={formData.slug} disabled aria-label={t("eventSlugLabel")} />
              {isDemoEvent && <p className={s.hint}>{t("eventIsDemoNotice")}</p>}
            </>
          ) : (
            <>
              <div className={s.affix}>
                <span>{t("eventSlugHint")}</span>
                <input
                  type="text" required maxLength={80} value={formData.slug} placeholder="mi-evento" aria-label={t("eventSlugLabel")}
                  onChange={(e) => {
                    setFormData((f) => ({ ...f, slug: sanitizeSlugInput(e.target.value) }));
                    if (slugError) setSlugError("");
                  }}
                />
              </div>
              {slugError && <p className={s.error}>{slugError}</p>}
            </>
          )}
        </Row>
        <Row label={t("date")} value={dateLabel || empty} open={open}>
          <input type="date" required value={formData.date} onChange={set("date")} aria-label={t("date")} />
        </Row>
        <Row label={t("entranceTime")} value={timeLabel || empty} open={open}>
          <input type="time" required value={formData.entranceTime} onChange={set("entranceTime")} aria-label={t("entranceTime")} />
        </Row>
        <Row label={t("description")} value={formData.description || empty} open={open}>
          <textarea rows={3} maxLength={1000} value={formData.description} onChange={set("description")}
            placeholder={t("descriptionPlaceholder")} aria-label={t("description")} />
        </Row>
        <Row label={t("artists")} value={formData.artists || empty} open={open}>
          <input type="text" value={formData.artists} onChange={set("artists")} placeholder={t("artistsPlaceholder")} aria-label={t("artists")} />
        </Row>
      </div>

      {/* Lugar y aforo */}
      <h3 className={s.groupTitle}>{t("groupVenue")}</h3>
      <div className={s.list}>
        <Row label={t("venueName")} value={formData.venue || empty} open={open}>
          <input type="text" required maxLength={200} value={formData.venue} onChange={set("venue")}
            placeholder={t("venuePlaceholder")} aria-label={t("venueName")} />
        </Row>
        <Row label={t("fullAddress")} value={formData.address || empty} open={open}>
          <input type="text" required maxLength={200} value={formData.address} onChange={set("address")}
            placeholder={t("addressPlaceholder")} aria-label={t("fullAddress")} />
        </Row>
        <Row label={t("venueCapacity")} value={capacity ? t("promoPeopleCount").replace("{n}", capacity) : empty} open={open}>
          <input type="number" min={1} required value={formData.venueCapacity} onChange={set("venueCapacity")}
            placeholder={t("venueCapacityPlaceholder")} aria-label={t("venueCapacity")} inputMode="numeric" />
        </Row>
      </div>

      {/* Etapas + combos */}
      <h3 className={s.groupTitle}>
        {t("stages")}
        <small>{assignedCupos}{capacity > 0 ? `/${capacity}` : ""}</small>
      </h3>
      <div className={s.list}>
        <div className={`${s.meter} ${overCapacity ? s.over : ""}`}>
          <div className={s.meterHead}>
            <span>{t("capacityUsed")}</span>
            <span>
              <b>{assignedCupos}{capacity > 0 ? ` / ${capacity}` : ""}</b>
              {capacity > 0 && !overCapacity && <small> · {t("capacityLeft").replace("{n}", capacity - assignedCupos)}</small>}
            </span>
          </div>
          <Bar segs={segs} scale={scale} />
          <div className={s.legend}>
            {segs.map((seg) => (
              <span key={seg.key}>
                <i className={seg.striped ? s.striped : ""} style={{ background: seg.striped ? undefined : seg.color }} />
                {seg.name} {seg.q}
              </span>
            ))}
          </div>
          {overCapacity && <p className={s.error}>{t("overCapacityBy").replace("{n}", assignedCupos - capacity)}</p>}
          {capacity <= 0 && <p className={s.hint}>{t("setCapacityFirst")}</p>}
        </div>

        <div className={s.stageList}>
          {formData.stages.map((stage, i) => (
            <div key={i} className={s.stage} style={{ "--stage-c": stageColor(i) }}>
              <div className={s.stageHead}>
                <span className={s.stageNum}>{i + 1}</span>
                <input
                  type="text" className={s.stageName} value={stage.name} maxLength={80}
                  onChange={(e) => updateStage(i, { name: e.target.value })}
                  placeholder={t("stageName")} aria-label={t("stageName")}
                />
                <label className={s.walk} title={t("stageWalkInHint")}>
                  <span>{t("stageWalkInShort")}</span>
                  <input type="checkbox" className={s.switch} checked={!!stage.walkInEnabled}
                    onChange={(e) => updateStage(i, { walkInEnabled: e.target.checked })} aria-label={t("stageWalkInLabel")} />
                </label>
              </div>

              <div className={s.stageBody}>
                <label className={s.field}>
                  <span className={s.label}>{t("price")}</span>
                  <div className={s.affix}>
                    <span>$</span>
                    <input type="number" min={0} inputMode="numeric" value={stage.price} placeholder="0"
                      onChange={(e) => updateStage(i, { price: e.target.value })} />
                  </div>
                </label>
                <label className={s.field}>
                  <span className={s.label}>{t("quantity")}</span>
                  <input type="number" min={0} inputMode="numeric" value={stage.totalQuantity} placeholder="0"
                    onChange={(e) => updateStage(i, { totalQuantity: e.target.value })} />
                </label>
              </div>

              <div className={s.stageFoot}>
                <label className={s.check}>
                  <input type="checkbox" className={s.checkbox} checked={stage.scheduled}
                    onChange={(e) => updateStage(i, e.target.checked ? { scheduled: true } : { scheduled: false, activatesAt: "" })} />
                  <span>{t("stageSchedule")}</span>
                </label>
                {stage.scheduled && (
                  <input type="datetime-local" className={s.stageAt} value={stage.activatesAt} aria-label={t("activatesAt")}
                    onChange={(e) => updateStage(i, { activatesAt: e.target.value })} />
                )}
                <span className={s.push} />
                {stageChip(stage, i)}
                <button type="button" className={s.iconBtn} onClick={() => removeStage(i)} aria-label={t("removeType")}>
                  <FontAwesomeIcon icon={faTrash} />
                </button>
              </div>
            </div>
          ))}

          <p className={s.hint}>{t("stagesHint")}</p>
          <button type="button" onClick={addStage} className={s.addBtn}>
            <FontAwesomeIcon icon={faPlus} />
            <span>{t("addStage")}</span>
          </button>

          <h4 className={s.subTitle}>{t("combosTitle")}</h4>
          <p className={s.hint}>{t("combosHint")}</p>
          {combo ? (
            <div className={`${s.stage} ${s.combo}`} style={{ "--stage-c": COMBO_COLOR }}>
              <div className={s.stageHead}>
                <span className={`${s.stageNum} ${s.comboNum}`}>{combo.packSize}×</span>
                <input type="text" className={s.stageName} value={combo.name} maxLength={80}
                  onChange={(e) => updateCombo({ name: e.target.value })}
                  placeholder={t("comboNamePlaceholder")} aria-label={t("comboNamePlaceholder")} />
              </div>
              <div className={s.comboGrid}>
                <label className={s.field}>
                  <span className={s.label}>{t("comboPackSize")}</span>
                  <input type="number" min={1} max={20} inputMode="numeric" value={combo.packSize}
                    onChange={(e) => updateCombo({ packSize: e.target.value })} />
                </label>
                <label className={s.field}>
                  <span className={s.label}>{t("comboPackPrice")}</span>
                  <div className={s.affix}>
                    <span>$</span>
                    <input type="number" min={0} inputMode="numeric" value={combo.packPrice}
                      onChange={(e) => updateCombo({ packPrice: e.target.value })} />
                  </div>
                </label>
                <label className={s.field}>
                  <span className={s.label}>{t("comboPacks")}</span>
                  <input type="number" min={0} inputMode="numeric" value={combo.packs}
                    onChange={(e) => updateCombo({ packs: e.target.value })} />
                </label>
                <label className={s.field}>
                  <span className={s.label}>{t("comboMaxPerOrder")}</span>
                  <input type="number" min={1} max={20} inputMode="numeric" value={combo.maxPacksPerOrder}
                    onChange={(e) => updateCombo({ maxPacksPerOrder: e.target.value })} />
                </label>
              </div>
              <div className={s.stageFoot}>
                <span className={s.comboSum}>
                  {t("comboSummary")
                    .replace("{seats}", comboSeats(combo))
                    .replace("{price}", formatCurrency(Number(combo.packSize) > 0 ? Math.round(Number(combo.packPrice) / Number(combo.packSize)) : 0, "es-CO"))}
                </span>
                <button type="button" className={s.iconBtn} onClick={() => setFormData((f) => ({ ...f, combo: null }))} aria-label={t("removeCombo")}>
                  <FontAwesomeIcon icon={faTrash} />
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setFormData((f) => ({ ...f, combo: emptyCombo() }))} className={s.addBtn}>
              <FontAwesomeIcon icon={faPlus} />
              <span>{t("addCombo")}</span>
            </button>
          )}
        </div>
      </div>

      {/* Contacto y pago */}
      <h3 className={s.groupTitle}>{t("groupContact")}</h3>
      <div className={s.list}>
        <Row label={t("whatsappNumber")} value={formData.whatsappNumber || empty} open={open}>
          <input type="text" inputMode="tel" value={formData.whatsappNumber} onChange={set("whatsappNumber")}
            placeholder={t("whatsappPlaceholder")} aria-label={t("whatsappNumber")} />
        </Row>
        <Row label={t("flyerImageUrl")} value={fileName(formData.flyerImageUrl)} open={open}>
          <div className={s.imgField}>
            {formData.flyerImageUrl && <img src={formData.flyerImageUrl} alt="" />}
            <input type="url" value={formData.flyerImageUrl} onChange={set("flyerImageUrl")} placeholder="https://…" aria-label={t("flyerImageUrl")} />
          </div>
        </Row>
        <Row label={t("bankQrImageUrl")} value={fileName(formData.bankQrImageUrl)} open={open}>
          <div className={s.imgField}>
            {formData.bankQrImageUrl && <img src={formData.bankQrImageUrl} alt="" />}
            <input type="url" value={formData.bankQrImageUrl} onChange={set("bankQrImageUrl")} placeholder="https://…" aria-label={t("bankQrImageUrl")} />
          </div>
        </Row>
      </div>

      {/* Avanzado */}
      <h3 className={s.groupTitle}>{t("groupAdvanced")}</h3>
      <div className={s.list}>
        {/* Public scan keyword — never prefilled from the getById response
            (security invariant), only from the matching organizerEvents
            entry; see the effect above. */}
        <Row label={t("eventScanKeywordLabel")} value={formData.scanKeyword || <span className={s.muted}>{t("notSet")}</span>} open={open}>
          <input type="text" maxLength={80} value={formData.scanKeyword} onChange={set("scanKeyword")}
            placeholder={t("scanKeywordPlaceholder")} aria-label={t("eventScanKeywordLabel")} />
          <p className={s.hint}>{t("eventScanKeywordHint")}</p>
        </Row>
        {isEditing && (
          <SwitchRow label={t("debugModeLabel")} hint={t("debugModeHint")} checked={isDebug} onChange={handleDebugToggle} />
        )}
      </div>

      {/* Fixed save bar — capacity + submit always in reach */}
      <div className={s.saveBar}>
        <div className={s.saveInner}>
          <div className={`${s.saveMeter} ${overCapacity ? s.over : ""}`}>
            <div className={s.meterHead}>
              <span>{t("capacityShort")}</span>
              <b>{assignedCupos}{capacity > 0 ? ` / ${capacity}` : ""}</b>
            </div>
            <Bar segs={segs} scale={scale} />
          </div>
          <button type="submit" disabled={overCapacity || saving} className={`btn ${s.saveBtn}`}>
            <FontAwesomeIcon icon={isEditing ? faFloppyDisk : faWandMagicSparkles} />
            <span>{saving ? `${t("loading")}…` : isEditing ? t("saveChanges") : t("createEvent")}</span>
          </button>
        </div>
      </div>
    </form>
  );
};
