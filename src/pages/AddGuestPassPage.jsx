import { useState } from "react";
import { Link } from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faGuitar, faUser, faIdCard, faTag, faChevronDown, faPlusCircle, faCheckCircle, faPaste, faList } from "@fortawesome/free-solid-svg-icons";
import { useEvent } from "../context/EventContext";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import { guestPasses } from "../api/guestPasses";
import { parseSingleNameAndId } from "../utils/ticketPasteParser";
import { FieldLabel } from "../components/ui/FieldLabel";
import { EmptyStateCard } from "../components/ui/EmptyStateCard";
import s from "../components/Tickets/TicketForm.module.css";
import btn from "../components/Common/Button.module.css";

const TYPES = [
  ["artist", "guestPassTypeArtist"],
  ["crew", "guestPassTypeCrew"],
  ["courtesy", "guestPassTypeCourtesy"],
];

/** Full-page "add a guest pass" form — same look as /sell-tickets, but for
    the free-entry roster (no price, hash or QR). Band and type stick after a
    save so several members of one band can be entered back to back. */
export const AddGuestPassPage = () => {
  const { event } = useEvent();
  const { t } = useLanguage();
  const { notify } = useDialog();

  const artists = Array.isArray(event?.artists) ? event.artists : [];
  const [form, setForm] = useState({ band: "", holderName: "", holderIdNumber: "", type: "artist" });
  const [created, setCreated] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    const payload = {
      band: form.band.trim(),
      holderName: form.holderName.trim(),
      holderIdNumber: form.holderIdNumber.trim(),
      type: form.type,
    };
    if (!payload.band || !payload.holderName || !payload.holderIdNumber) {
      notify({ message: t("guestPassNameInvalid"), tone: "error" });
      return;
    }
    setSubmitting(true);
    try {
      await guestPasses.create({ eventId: event.id, ...payload });
      notify({ message: t("guestPassAdded"), tone: "success" });
      setCreated(payload);
      set({ holderName: "", holderIdNumber: "" });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      notify({ message: err.message || t("error"), tone: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePaste = async () => {
    try {
      const { name, id } = parseSingleNameAndId(await navigator.clipboard.readText());
      if (name && id) set({ holderName: name, holderIdNumber: id });
    } catch { /* Clipboard access denied */ }
  };

  if (!event) {
    return (
      <div className={s.page}>
        <div className={s.container}>
          <EmptyStateCard icon={<FontAwesomeIcon icon={faGuitar} />} title={t("loadingEvent")} description="" />
        </div>
      </div>
    );
  }

  const typeLabel = (v) => t(TYPES.find(([k]) => k === v)[1]);

  return (
    <div className={s.page}>
      <div className={s.container}>
        <div className={`${s.mainCard} glass-elevated shadow-floating`}>
          <div className={s.cardHeader}>
            <div className={s.cardHeaderRow}>
              <div className="icon-box">
                <FontAwesomeIcon icon={faGuitar} className="icon-box-icon" />
              </div>
              <h1 className={s.cardTitle}>{created ? t("guestPassAdded") : t("addArtistBtn")}</h1>
            </div>
            <p className={s.cardSubtitle}>
              {created ? `${created.holderName} · ${created.band}` : t("addGuestPassSubtitle")}
            </p>
          </div>

          <div className={s.cardContent}>
            {created ? (
              <div className={s.successStack}>
                <div className={`glass-clean ${s.detailsSection} ${s.detailsSectionCenter}`}>
                  <div className={s.successCircle}>
                    <FontAwesomeIcon icon={faCheckCircle} size="2x" />
                  </div>
                  <p className={s.successHeading}>{t("readyToGo")}</p>
                  <p className={s.successSubtitle}>{created.holderName}</p>
                </div>

                <div className={`glass-clean ${s.detailsSection}`}>
                  <div className={s.detailsGrid}>
                    <div>
                      <p className={s.detailKey}>{t("guestPassBand")}</p>
                      <p className={s.detailValuePrimary}>{created.band}</p>
                    </div>
                    <div className={s.detailsGridRight}>
                      <p className={s.detailKey}>{t("guestPassType")}</p>
                      <p className={s.detailValueMuted}>{typeLabel(created.type)}</p>
                    </div>
                  </div>
                  <div className={s.detailsDivider} />
                  <div>
                    <p className={s.detailKey}>{t("guestPassHolderId")}</p>
                    <p className={s.detailValueMuted}>{created.holderIdNumber}</p>
                  </div>
                </div>

                <button onClick={() => setCreated(null)} className={`${btn.btn} ${btn.primary} ${btn.lg}`}>
                  <FontAwesomeIcon icon={faPlusCircle} />
                  <span>{t("addAnotherGuestPass")}</span>
                </button>
                <Link to="/guest-passes" className={`${btn.btn} ${btn.secondary} ${btn.md}`}>
                  <FontAwesomeIcon icon={faList} />
                  <span>{t("viewGuestPassList")}</span>
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className={s.formStack}>
                <button type="button" onClick={handlePaste} className={`${btn.btn} ${btn.secondaryDashed} ${btn.md}`}>
                  <FontAwesomeIcon icon={faPaste} />
                  <span>{t("pasteNameAndId")}</span>
                </button>

                <div className={`glass-clean ${s.fieldsSection}`}>
                  {/* Band — picked from the event's line-up; free text if it has none. */}
                  {artists.length > 0 ? (
                    <div className={s.selectWrapper}>
                      <FieldLabel icon={faGuitar} rowClass={s.fieldLabelRow} textClass={s.fieldLabelText}>
                        {t("guestPassBand")}
                      </FieldLabel>
                      <select required value={form.band} onChange={(e) => set({ band: e.target.value })}>
                        <option value="">{t("selectArtist")}</option>
                        {artists.map((a) => <option key={a} value={a}>{a}</option>)}
                      </select>
                      <FontAwesomeIcon icon={faChevronDown} className={s.selectChevron} />
                    </div>
                  ) : (
                    <div>
                      <FieldLabel icon={faGuitar} rowClass={s.fieldLabelRow} textClass={s.fieldLabelText}>
                        {t("guestPassBand")}
                      </FieldLabel>
                      <input type="text" required maxLength={160} value={form.band} onChange={(e) => set({ band: e.target.value })} />
                    </div>
                  )}

                  <div>
                    <FieldLabel icon={faUser} rowClass={s.fieldLabelRow} textClass={s.fieldLabelText}>
                      {t("guestPassHolderName")}
                    </FieldLabel>
                    <input
                      type="text"
                      required
                      maxLength={160}
                      value={form.holderName}
                      onChange={(e) => set({ holderName: e.target.value })}
                      placeholder={t("enterFullName")}
                    />
                  </div>

                  <div>
                    <FieldLabel icon={faIdCard} rowClass={s.fieldLabelRow} textClass={s.fieldLabelText}>
                      {t("guestPassHolderId")}
                    </FieldLabel>
                    <input
                      type="text"
                      required
                      maxLength={40}
                      value={form.holderIdNumber}
                      onChange={(e) => set({ holderIdNumber: e.target.value })}
                      placeholder="ID..."
                      className="text-mono"
                    />
                  </div>

                  <div className={s.selectWrapper}>
                    <FieldLabel icon={faTag} rowClass={s.fieldLabelRow} textClass={s.fieldLabelText}>
                      {t("guestPassType")}
                    </FieldLabel>
                    <select value={form.type} onChange={(e) => set({ type: e.target.value })}>
                      {TYPES.map(([v, key]) => <option key={v} value={v}>{t(key)}</option>)}
                    </select>
                    <FontAwesomeIcon icon={faChevronDown} className={s.selectChevron} />
                  </div>
                </div>

                <button type="submit" disabled={submitting} className={`${btn.btn} ${btn.orange} ${btn.lg}`}>
                  <FontAwesomeIcon icon={faPlusCircle} />
                  <span>{submitting ? "..." : t("addArtistBtn")}</span>
                </button>
              </form>
            )}
          </div>
        </div>

        <div className={s.blobLeft} />
        <div className={s.blobRight} />
      </div>
    </div>
  );
};
