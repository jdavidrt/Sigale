import { useState, useEffect, Fragment } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTickets } from "../../context/TicketContext";
import { admin } from "../../api/admin";
import { useEvent } from "../../context/EventContext";
import { useLanguage } from "../../context/LanguageContext";
import { useDialog } from "../../context/DialogContext";
import { formatCurrency } from "../../utils/timeFormat";
import { promoPacksLeft } from "../../utils/stages";
import { parseSingleNameAndId } from "../../utils/ticketPasteParser";
import { QRDisplay } from "./QRDisplay";
import { FieldLabel } from "../ui/FieldLabel";
import { EmptyStateCard } from "../ui/EmptyStateCard";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faTicketSimple, faPenToSquare, faUser, faIdCard, faChevronDown, faPlusCircle, faCheckCircle, faPaste, faLock } from "@fortawesome/free-solid-svg-icons";
import s from "./TicketForm.module.css";
import btn from "../Common/Button.module.css";

// "No phone" sentinel: TicketCard hides the phone line when the value is
// exactly "000", so a blank phone is kept locally as the sentinel.
const NO_PHONE = "000";
const MIN_FOR_ALERT = 4; // don't pop validation errors before this many chars

// Live validation rules. Same character set as the public PurchaseFlow so
// the front-door and back-office both reject the same junk input.
const RE_NAME = /^[A-Za-zÀ-ÖØ-öø-ÿñÑ' -]+$/;
const RE_ID = /^[0-9]+$/;

const isNameValid = (v) => RE_NAME.test(String(v).trim()) && String(v).trim().length >= 2;
const isIdValid = (v) => RE_ID.test(String(v).trim()) && String(v).trim().length >= 1;

export const TicketForm = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { updateTicket, refreshFromServer } = useTickets();
  const { event } = useEvent();
  const { t } = useLanguage();
  const { notify } = useDialog();

  const editTicket = location.state?.editTicket;
  const isEditMode = !!editTicket;
  // Required whenever the event has a line-up — the
  // server 400s a walk-in sale that omits it in that case. Sourced straight
  // from the event, same list the wizard's step 1 dropdown uses.
  const artists = Array.isArray(event?.artists) ? event.artists : [];
  const artistRequired = artists.length > 0;

  const [formData, setFormData] = useState({ buyerName: "", buyerId: "", buyerPhone: "", ticketType: "", preferredArtist: "" });
  // Seats 2…packSize of a promo pack (seat 1 is the buyer fields above).
  const [companions, setCompanions] = useState([]);
  const [createdTickets, setCreatedTickets] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // The promo (ticket_stages.kind = 'promo') is sold one whole pack per sale.
  const promo = event?.promo && promoPacksLeft(event.promo) > 0 ? event.promo : null;
  const promoType = promo ? String(promo.name).toLowerCase().trim() : null;
  const isPromo = !isEditMode && !!promo && formData.ticketType === promoType;
  const packSize = promo ? promo.packSize : 1;

  const selectType = (ticketType) => {
    setFormData({ ...formData, ticketType });
    const promoSelected = !!promo && ticketType === promoType;
    setCompanions(promoSelected ? Array.from({ length: packSize - 1 }, () => ({ name: "", id: "" })) : []);
  };
  const setCompanion = (i, patch) =>
    setCompanions((prev) => prev.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  useEffect(() => {
    if (editTicket) {
      setFormData({
        buyerName: editTicket.buyerName,
        buyerId: editTicket.buyerId,
        // Don't pre-fill the sentinel — show an empty field so the seller
        // doesn't have to clear "000" before typing the real number.
        buyerPhone: editTicket.buyerPhone === NO_PHONE ? "" : editTicket.buyerPhone,
        ticketType: editTicket.ticketType,
      });
    }
  }, [editTicket]);

  // Hold the inline-error visibility off until the user has clearly committed
  // to a value (4+ characters). Below that threshold the field stays neutral
  // even if the partial input technically fails the regex.
  const nameError = formData.buyerName.length >= MIN_FOR_ALERT && !isNameValid(formData.buyerName);
  const idError = formData.buyerId.length >= MIN_FOR_ALERT && !isIdValid(formData.buyerId);

  const handleSubmit = async (e) => {
    e.preventDefault();
    // Final, blocking check on submit — required fields must be valid.
    if (!isNameValid(formData.buyerName)) {
      notify({ message: t("nameInvalid"), tone: "error" });
      return;
    }
    if (!isIdValid(formData.buyerId)) {
      notify({ message: t("idInvalid"), tone: "error" });
      return;
    }
    if (companions.some((c) => !isNameValid(c.name))) {
      notify({ message: t("nameInvalid"), tone: "error" });
      return;
    }
    if (companions.some((c) => !isIdValid(c.id))) {
      notify({ message: t("idInvalid"), tone: "error" });
      return;
    }
    if (!isEditMode && artistRequired && !formData.preferredArtist) {
      notify({ message: t("artistRequired"), tone: "error" });
      return;
    }
    setIsSubmitting(true);
    const payload = {
      ...formData,
      // Phone is optional; collapse blank input to the sentinel that
      // TicketCard treats as "no phone on file".
      buyerPhone: formData.buyerPhone.trim() || NO_PHONE,
    };
    try {
      if (isEditMode) {
        await updateTicket(editTicket.ticketId, payload);
        notify({ message: t("ticketUpdatedFromForm"), tone: "success" });
        navigate("/tickets");
      } else {
        // Walk-in / door sale. Persisted through the server as a confirmed
        // order with a sequential orderId and a server-minted hash — never a
        // localStorage-only addTicket().
        const stage = [...(event.stages || []), promo].find(
          (st) => st && String(st.name).toLowerCase().trim() === formData.ticketType
        );
        if (!stage) {
          notify({ message: t("stageInvalid"), tone: "error" });
          return;
        }
        const holders = [
          {
            name: payload.buyerName.trim(),
            idNumber: payload.buyerId.trim(),
            // Send null (not the "000" sentinel) so the DB stays clean.
            phone: formData.buyerPhone.trim() || null,
          },
          ...companions.map((c) => ({ name: c.name.trim(), idNumber: c.id.trim(), phone: null })),
        ];
        const res = await admin.walkIn({
          eventId: event.id,
          stageId: stage.id,
          quantity: holders.length,
          preferredArtist: artistRequired ? formData.preferredArtist : undefined,
          holders,
        });
        // Shape the API response into the ticket objects QRDisplay expects.
        setCreatedTickets(holders.map((h, j) => {
          const minted = res?.tickets?.[j];
          return {
            ticketId: minted ? `t-${minted.id}` : `order-${res?.orderId}-${j}`,
            dbId: minted?.id ?? null,
            buyerName: h.name,
            buyerId: h.idNumber,
            buyerPhone: j === 0 ? payload.buyerPhone : NO_PHONE, // sentinel kept for display
            preferredArtist: artistRequired ? formData.preferredArtist : null,
            ticketType: formData.ticketType,
            validationHash: minted?.validationHash ?? null,
            orderId: res?.orderId ?? null,
            checkedIn: false,
            checkInTime: null,
          };
        }));
        // Keep the in-memory list in sync so /tickets reflects the new order.
        refreshFromServer('confirmed', event.id);
        setFormData({ buyerName: "", buyerId: "", buyerPhone: "", ticketType: "", preferredArtist: "" });
        setCompanions([]);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } catch (error) {
      console.error("Save error:", error);
      notify({ message: t("failedToCreateToast"), tone: "error" });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePasteInfo = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const { name, id } = parseSingleNameAndId(text);
      if (name && id) setFormData((prev) => ({ ...prev, buyerName: name, buyerId: id }));
    } catch { /* Clipboard access denied */ }
  };

  const handleNewTicket = () => setCreatedTickets(null);

  // Multi-event: `event` can be transiently null right after login/selector
  // mount, and the demo event never accepts walk-in sales server-side
  // (assertNotDemo) — hide the form outright rather than let the organizer
  // fill it out only to hit a 409 on submit.
  if (!event) {
    return (
      <div className={s.page}>
        <div className={s.container}>
          <EmptyStateCard icon={<FontAwesomeIcon icon={faTicketSimple} />} title={t("loadingEvent")} description="" />
        </div>
      </div>
    );
  }
  if (event.isDemo) {
    return (
      <div className={s.page}>
        <div className={s.container}>
          <EmptyStateCard icon={<FontAwesomeIcon icon={faLock} />} title={t("demoReadOnlyTitle")} description={t("demoReadOnlyDesc")} />
        </div>
      </div>
    );
  }

  return (
    <div className={s.page}>
      <div className={s.container}>
        <div className={`${s.mainCard} glass-elevated shadow-floating`}>
          {/* Header */}
          <div className={s.cardHeader}>
            <div className={s.cardHeaderRow}>
              <div className="icon-box">
                <FontAwesomeIcon icon={faTicketSimple} className="icon-box-icon" />
              </div>
              <h1 className={s.cardTitle}>
                {createdTickets ? t("ticketCreated") : (isEditMode ? t("updateTicket") : t("sellTicketsTitle"))}
              </h1>
            </div>
            <p className={s.cardSubtitle}>
              {createdTickets ? `${t("ticketFor")} ${createdTickets.map((tk) => tk.buyerName).join(", ")}` : t("manageTicketSales")}
            </p>
          </div>

          <div className={s.cardContent}>
            {createdTickets ? (
              <div className={s.successStack}>
                {/* Success indicator */}
                <div className={`glass-clean ${s.detailsSection} ${s.detailsSectionCenter}`}>
                  <div className={s.successCircle}>
                    <FontAwesomeIcon icon={faCheckCircle} size="2x" />
                  </div>
                  <p className={s.successHeading}>{t("readyToGo")}</p>
                  <p className={s.successSubtitle}>{t("ticketGenerated")}</p>
                  {createdTickets[0].orderId && (
                    <p className={s.successSubtitle}>
                      {t("orderNumber")} #{createdTickets[0].orderId}
                    </p>
                  )}
                </div>

                {/* One details + QR block per seat (a promo pack mints several). */}
                {createdTickets.map((createdTicket) => (
                <Fragment key={createdTicket.ticketId}>
                <div className={`glass-clean ${s.detailsSection}`}>
                  <div className={s.detailsGrid}>
                    <div>
                      <p className={s.detailKey}>{t("detailType")}</p>
                      <p className={s.detailValuePrimary}>{createdTicket.ticketType}</p>
                    </div>
                    <div className={s.detailsGridRight}>
                      <p className={s.detailKey}>{t("detailPrice")}</p>
                      <p className={s.detailValueHeading}>{formatCurrency(event.ticketTypes[createdTicket.ticketType])}</p>
                    </div>
                  </div>
                  <div className={s.detailsDivider} />
                  <div className={s.detailsGrid}>
                    <div>
                      <p className={s.detailKey}>{t("detailId")}</p>
                      <p className={s.detailValueMuted}>{createdTicket.buyerId}</p>
                    </div>
                    <div className={s.detailsGridRight}>
                      <p className={s.detailKey}>{t("preferredArtist")}</p>
                      <p className={s.detailValueMuted}>{createdTicket.preferredArtist || "—"}</p>
                    </div>
                  </div>
                </div>

                {/* QR */}
                <div className={`glass-clean ${s.qrSection}`}>
                  <QRDisplay ticket={createdTicket} event={event} />
                  <div className={s.qrMeta}>
                    <p className={s.qrEventName}>{event.name}</p>
                    <p className={s.qrTicketId}>ID: {createdTicket.ticketId}</p>
                  </div>
                </div>
                </Fragment>
                ))}

                <button onClick={handleNewTicket} className={`${btn.btn} ${btn.primary} ${btn.lg}`}>
                  <FontAwesomeIcon icon={faPlusCircle} />
                  <span>{t("createAnother")}</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className={s.formStack}>
                {/* Paste shortcut */}
                <button type="button" onClick={handlePasteInfo} className={`${btn.btn} ${btn.secondaryDashed} ${btn.md}`}>
                  <FontAwesomeIcon icon={faPaste} />
                  <span>{t("pasteNameAndId") || "Paste Name & ID"}</span>
                </button>

                <div className={`glass-clean ${s.fieldsSection}`}>
                  {/* Name */}
                  <div>
                    <FieldLabel icon={faUser} rowClass={s.fieldLabelRow} textClass={s.fieldLabelText}>
                      {isPromo ? `${t("promoPersonLabel").replace("{p}", 1).replace("{n}", 1)} · ${t("buyerName")}` : t("buyerName")}
                    </FieldLabel>
                    <input
                      type="text"
                      required
                      maxLength={100}
                      value={formData.buyerName}
                      onChange={(e) => setFormData({ ...formData, buyerName: e.target.value })}
                      placeholder={t("enterFullName")}
                    />
                    {nameError && (
                      <p className={s.fieldError}>{t("nameInvalid")}</p>
                    )}
                  </div>

                  {/* ID number */}
                  <div>
                    <FieldLabel icon={faIdCard} rowClass={s.fieldLabelRow} textClass={s.fieldLabelText}>
                      {t("idNumber")}
                    </FieldLabel>
                    <input
                      type="tel"
                      required
                      maxLength={30}
                      value={formData.buyerId}
                      onChange={(e) => setFormData({ ...formData, buyerId: e.target.value })}
                      placeholder="ID..."
                      className="text-mono"
                    />
                    {idError && (
                      <p className={s.fieldError}>{t("idInvalid")}</p>
                    )}
                  </div>

                  {/* Preferred artist — required whenever the event has a
                      line-up (migration 011); hidden for an event with none,
                      and not offered when editing an already-sold ticket. */}
                  {!isEditMode && artistRequired && (
                    <div className={s.selectWrapper}>
                      <FieldLabel icon={faUser} rowClass={s.fieldLabelRow} textClass={s.fieldLabelText}>
                        {t("preferredArtist")}
                      </FieldLabel>
                      <select
                        required
                        value={formData.preferredArtist}
                        onChange={(e) => setFormData({ ...formData, preferredArtist: e.target.value })}
                      >
                        <option value="">{t("selectArtist")}</option>
                        {artists.map((a) => (
                          <option key={a} value={a}>{a}</option>
                        ))}
                      </select>
                      <FontAwesomeIcon icon={faChevronDown} className={s.selectChevron} />
                    </div>
                  )}

                  {/* Ticket Type */}
                  <div className={s.selectWrapper}>
                    <FieldLabel icon={faTicketSimple} rowClass={s.fieldLabelRow} textClass={s.fieldLabelText}>
                      {t("ticketType")}
                    </FieldLabel>
                    <select required value={formData.ticketType} onChange={(e) => selectType(e.target.value)}>
                      <option value="">{t("selectTicketType")}</option>
                      {/* Only the currently active stage is sellable. Superseded
                          (closed / sold_out) or not-yet-open (upcoming) stages
                          must not be offered — the server rejects them anyway
                          (createWalkInSale requires status = 'active'). */}
                      {(event.stages || [])
                        .filter((st) => st.status === "active")
                        .map((st) => {
                          const type = String(st.name).toLowerCase().trim();
                          return (
                            <option key={st.id} value={type}>{type.toUpperCase()} - {formatCurrency(st.price)}</option>
                          );
                        })}
                      {/* Promo: one whole pack per walk-in sale. */}
                      {!isEditMode && promo && (
                        <option value={promoType}>
                          {promoType.toUpperCase()} - {t("promoPeopleCount").replace("{n}", packSize)} · {formatCurrency(promo.price * packSize)}
                        </option>
                      )}
                    </select>
                    <FontAwesomeIcon icon={faChevronDown} className={s.selectChevron} />
                  </div>

                  {/* Rest of the promo pack: a name + ID per extra person. */}
                  {companions.map((c, i) => {
                    const label = t("promoPersonLabel").replace("{p}", 1).replace("{n}", i + 2);
                    return (
                      <Fragment key={i}>
                        <div>
                          <FieldLabel icon={faUser} rowClass={s.fieldLabelRow} textClass={s.fieldLabelText}>
                            {label} · {t("buyerName")}
                          </FieldLabel>
                          <input
                            type="text"
                            required
                            maxLength={100}
                            value={c.name}
                            onChange={(e) => setCompanion(i, { name: e.target.value })}
                            placeholder={t("enterFullName")}
                          />
                          {c.name.length >= MIN_FOR_ALERT && !isNameValid(c.name) && (
                            <p className={s.fieldError}>{t("nameInvalid")}</p>
                          )}
                        </div>
                        <div>
                          <FieldLabel icon={faIdCard} rowClass={s.fieldLabelRow} textClass={s.fieldLabelText}>
                            {label} · {t("idNumber")}
                          </FieldLabel>
                          <input
                            type="tel"
                            required
                            maxLength={30}
                            value={c.id}
                            onChange={(e) => setCompanion(i, { id: e.target.value })}
                            placeholder="ID..."
                            className="text-mono"
                          />
                          {c.id.length >= MIN_FOR_ALERT && !isIdValid(c.id) && (
                            <p className={s.fieldError}>{t("idInvalid")}</p>
                          )}
                        </div>
                      </Fragment>
                    );
                  })}
                </div>

                <button type="submit" disabled={isSubmitting} className={`${btn.btn} ${btn.orange} ${btn.lg}`}>
                  <FontAwesomeIcon icon={isEditMode ? faPenToSquare : faPlusCircle} />
                  <span>{isSubmitting ? "..." : (isEditMode ? t("updateTicket") : t("createTicket"))}</span>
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
