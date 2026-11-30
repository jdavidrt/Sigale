/*
 * PurchaseFlow — the public 6-step purchase flow (the heart of 2.0).
 * Wired to the real backend via src/api/purchases.js (no localStorage).
 *
 * Steps: 1 Selección · 2 Datos · 3 Confirmar (orden) · 4 Pago · 5 WhatsApp
 *        · 6 ¡Listo! (terminal success screen — buyer is told tickets will be
 *        delivered to their chosen contact and routed back to the landing).
 *
 * The server-side reservation is created when leaving step 2 — i.e. AFTER the
 * buyer's holder + delivery data is captured — so every reserved order carries
 * that data from the moment it exists. On success a modal explains how to
 * finish (pay via QR/Llave, send the receipt via WhatsApp).
 *
 * Back is locked from step 3 onward: once the order is reserved, buyers cannot
 * rewind to change quantity or holder data.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useEvent } from '../../context/EventContext';
import { useEventSkin, getSkinStarDecor } from '../../hooks/useEventSkin';
import { useDialog } from '../../context/DialogContext';
import { useLanguage } from '../../context/LanguageContext';
import { Ic } from '../ui/Ic';
import { FlowShell } from './FlowShell';
import { purchases, whatsappLink } from '../../api/purchases';
import { Screen } from '../ui/Screen';
import { resolveActiveStage, stageCupos, promoPacksLeft } from '../../utils/stages';
import { formatCurrency } from '../../utils/timeFormat';

const MAX_QTY = 6;
const COUNTDOWN_SECONDS = 20 * 60; // cosmetic only (real hold is 24h server-side)
// Demo mode never calls the server — this fake order number matches the real
// seeded demo order: five confirmed "Invitado Demo 1–5" tickets on the demo
// event's Etapa 3. The organizer shares any of their QRs from /tickets when a
// visitor sends the WhatsApp hand-off below.
const DEMO_ORDER_NUMBER = 165;

// ── Field validators (regex-driven) ─────────────────────────────────────────────
const RE_NUMERIC = /^[0-9]+$/;
const RE_NAME = /^[A-Za-zÀ-ÖØ-öø-ÿñÑ' -]+$/; // letters (incl. accented + ñ), spaces, hyphen, apostrophe
const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const validators = {
  idNumber: (v) => RE_NUMERIC.test(String(v).trim()),
  name: (v) => RE_NAME.test(String(v).trim()) && String(v).trim().length >= 2,
  phone: (v) => RE_NUMERIC.test(String(v).replace(/[\s+-]/g, '').trim()) && String(v).replace(/[\s+-]/g, '').length >= 10,
  email: (v) => RE_EMAIL.test(String(v).trim()),
};

// Sanitizers that strip invalid characters as the user types
const sanitize = {
  numeric: (v) => String(v).replace(/[^0-9]/g, ''),
  name: (v) => String(v).replace(/[^A-Za-zÀ-ÖØ-öø-ÿñÑ' -]/g, ''),
  phone: (v) => String(v).replace(/[^0-9+\s-]/g, ''),
  // email: don't sanitize (let user type freely; validate on submit)
};

function mmss(total) {
  const m = String(Math.floor(total / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function PurchaseFlow() {
  const navigate = useNavigate();
  const { slug } = useParams();
  const { event: ctxEvent, eventLoading, loadEventBySlug } = useEvent();
  const { openCustom, confirm } = useDialog();
  // ?tipo=etapa|promo (landing CTAs) preselects one unit of that type.
  const [searchParams] = useSearchParams();
  const tipoParam = searchParams.get('tipo');
  const { t } = useLanguage();

  // Per-event skin (e.g. ROCK EN VIVO's gold/marble look), keyed on the
  // route slug so it's applied from first paint. Modal/Toast portal into
  // document.body, so this also themes step 4's payment-info modal and any
  // toast raised during the flow.
  useEventSkin(slug);
  // StarField's per-event look (e.g. gold dust instead of white stars) is a
  // component prop, not a stylesheet rule — {} for every non-rock event, so
  // every <Screen>/<FlowShell> below is an exact no-op unless spread here.
  const starDecor = getSkinStarDecor(slug);

  // All hooks first — they must run on every render in the same order.
  const [step, setStep] = useState(1);
  // One ticket type per order: 'stage' (the active etapa) or 'promo'.
  // `units` = people for a stage, packs for the promo. Starts at 0 unless a
  // landing CTA preselected a type.
  const [ticketKind, setTicketKind] = useState(() => (tipoParam === 'promo' ? 'promo' : tipoParam === 'etapa' ? 'stage' : null));
  const [units, setUnits] = useState(() => (tipoParam === 'promo' || tipoParam === 'etapa' ? 1 : 0));
  // Sparse holder data, indexed by seat; holderRows (below) sizes it to qty.
  const [holders, setHolders] = useState([]);
  // Buyer's chosen act (tickets.preferredArtist) — required whenever the
  // event has a line-up; captured on step 1 alongside quantity.
  const [preferredArtist, setPreferredArtist] = useState('');
  const [delivery, setDelivery] = useState({ method: 'whatsapp', contact: '' });
  const [orderId, setOrderId] = useState(null);
  const [reserving, setReserving] = useState(false);
  const [reserveError, setReserveError] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(COUNTDOWN_SECONDS);
  const [keyCopied, setKeyCopied] = useState(false);

  // A refresh or deep link straight to /:slug/compra must resolve the event
  // itself rather than assuming LandingPage already loaded it.
  useEffect(() => {
    loadEventBySlug(slug);
  }, [slug, loadEventBySlug]);

  // Derived state (no hooks). `event` may be null before the fetch resolves —
  // resolveActiveStage/stageCupos both tolerate that — the guards below block
  // the flow's real UI until hasRealEvent is true.
  const event = ctxEvent;
  const stage = resolveActiveStage(event);
  const cupos = stageCupos(stage);

  const hasRealEvent = !!ctxEvent && Number.isFinite(Number(ctxEvent.id));
  const hasRealStage = !!stage && Number.isFinite(Number(stage.id));
  const artists = Array.isArray(event?.artists) ? event.artists : [];
  const artistRequired = artists.length > 0;
  // Per-event online-sales switch. The demo always allows walking the wizard
  // (it's simulated) regardless of its own salesOpen value.
  const isDemo = !!ctxEvent?.isDemo;
  const salesOpenForBuyer = !!ctxEvent && (ctxEvent.salesOpen || isDemo);

  // The demo is always a single-ticket purchase: it hands off to one seeded
  // "Invitado Demo" ticket (order DEMO_ORDER_NUMBER) that the organizer shares
  // back, so a simulated order of 2+ would promise boletas that don't exist.
  const maxStageUnits = hasRealStage ? (isDemo ? 1 : Math.max(0, Math.min(MAX_QTY, cupos))) : 0;

  // Promo (ticket_stages.kind = 'promo'): sold in packs of packSize people,
  // independent of the stage chain. The server enforces the same limits.
  const promo = event?.promo || null;
  const packSize = promo?.packSize || 1;
  const promoPacks = promoPacksLeft(promo);
  const maxPromoUnits = Math.min(promo?.maxPacksPerOrder || 0, promoPacks);

  const isPromo = ticketKind === 'promo';
  const maxUnits = isPromo ? maxPromoUnits : ticketKind === 'stage' ? maxStageUnits : 0;
  // Clamped so a deep link to a type that is unavailable reads as 0.
  const unitCount = Math.min(units, maxUnits);
  const qty = isPromo ? unitCount * packSize : unitCount; // seats = ticket rows
  const selected = isPromo ? promo : stage;
  const total = (Number(selected?.price) || 0) * qty;
  const holderRows = Array.from({ length: qty }, (_, i) => holders[i] || { name: '', idNumber: '' });
  const summaryLabel = isPromo
    ? `${promo?.name} × ${unitCount} ${unitCount === 1 ? t('promoPackUnit') : t('promoPacksUnit')} (${t('promoPeopleCount').replace('{n}', qty)})`
    : `${stage?.name} × ${qty}`;

  // Bre-B "Llave" = the organizer's phone, same account as the WhatsApp
  // contact. Stored as "57XXXXXXXXXX"; the key is the 10-digit local number.
  const paymentKey = String(event?.whatsappNumber || '').replace(/[^\d]/g, '').replace(/^57(?=\d{10}$)/, '');

  const handleCopyKey = async () => {
    try {
      await navigator.clipboard.writeText(paymentKey);
      setKeyCopied(true);
      setTimeout(() => setKeyCopied(false), 2000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = paymentKey;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setKeyCopied(true);
      setTimeout(() => setKeyCopied(false), 2000);
    }
  };

  // Stepper handler for either card. Picking the other type while one is
  // already selected asks first; confirming switches type (1 unit) and
  // clears the selection, cancelling keeps it.
  const changeUnits = async (kind, next) => {
    if (ticketKind && ticketKind !== kind && unitCount > 0) {
      const ok = await confirm({
        title: t('ticketTypeSwitchTitle'),
        message: t('ticketTypeSwitchMessage').replace('{name}', (kind === 'promo' ? promo?.name : stage?.name) || ''),
        confirmLabel: t('ticketTypeSwitchConfirm'),
        cancelLabel: t('ticketTypeSwitchCancel'),
      });
      if (!ok) return;
      setTicketKind(kind);
      setUnits(1);
      setHolders([]);
      return;
    }
    const max = kind === 'promo' ? maxPromoUnits : maxStageUnits;
    setTicketKind(kind);
    setUnits(Math.max(0, Math.min(max, next)));
  };

  // Cosmetic countdown on the payment step.
  useEffect(() => {
    if (step !== 4) return undefined;
    const id = setInterval(() => setSecondsLeft((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => clearInterval(id);
  }, [step]);

  // Preselect the sole artist on a single-act line-up — matches
  // TicketForm's walk-in dropdown behavior. A multi-act line-up starts
  // unselected so the buyer makes an explicit choice.
  useEffect(() => {
    if (artists.length === 1 && !preferredArtist) setPreferredArtist(artists[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artists.length]);

  const reserve = async () => {
    if (orderId || reserving) return;
    // Demo mode never touches the server — the wizard is a simulation. The
    // fake order number is hardcoded (DEMO_ORDER_NUMBER above) to match the
    // real seeded "Invitado Demo" ticket, so the WhatsApp handoff on the
    // terminal screen references an order the organizer can actually share
    // back from /tickets.
    if (isDemo) {
      setReserving(true);
      setReserveError('');
      await new Promise((r) => setTimeout(r, 400)); // mirrors real reservation latency
      setOrderId(DEMO_ORDER_NUMBER);
      setReserving(false);
      return;
    }
    // Defensive guard — by this point the event and the chosen ticket type
    // are loaded, but a stale state could still slip a non-numeric id through.
    const numericEventId = Number(event.id);
    const numericStageId = Number(selected?.id);
    if (!Number.isFinite(numericEventId) || !Number.isFinite(numericStageId)) {
      setReserveError('No se pudo identificar el evento o la etapa. Recarga la página.');
      throw new Error('Invalid event/stage id');
    }
    setReserving(true);
    setReserveError('');
    try {
      const res = await purchases.create({
        eventId: numericEventId,
        stageId: numericStageId,
        stageName: selected?.name ?? '',
        quantity: qty,
        totalAmount: total,
        // Contact + holders are deferred to the submit step; we send what we
        // have today (an empty contact is accepted by the server).
        deliveryMethod: delivery.method,
        deliveryContact: delivery.contact,
        holders: holderRows,
        preferredArtist: artistRequired ? preferredArtist : undefined,
      });
      setOrderId(res.orderId);
    } catch (err) {
      setReserveError(err?.message || 'No fue posible reservar tu cupo');
      throw err;
    } finally {
      setReserving(false);
    }
  };

  const next = async () => {
    if (step === 2) {
      try {
        await reserve(); // reserve only after the buyer's data is captured
      } catch {
        return; // stop advancing — keep step 2 and show the error
      }
      // Order is now created. Surface the "how to finish" modal, then fall
      // through to setStep(3) so it overlays the "Orden reservada" screen.
      // Don't await a custom-modal promise here — a backdrop close would never
      // resolve it and would strand the wizard with the order already reserved.
      openCustom((close) => <PaymentInfoModal onOk={close} />);
    }
    if (step === 5 && orderId && !isDemo) {
      // Mark the payment as submitted and patch the contact info captured
      // in step 3 so the organizer sees the buyer's real method/contact +
      // holder names alongside the order.
      try {
        await purchases.submit(orderId, {
          deliveryMethod: delivery.method,
          deliveryContact: delivery.contact,
          holders: holderRows,
        });
      } catch { /* surface gently on next page */ }
    }
    if (step < 6) setStep((s) => s + 1);
  };
  // Back is intentionally locked from step 3 onward — once the order is
  // reserved (on leaving step 2) we don't let them rewind through the wizard.
  // Returning null tells FlowShell to hide the back chevron entirely.
  const back = step >= 3
    ? null
    : () => {
      if (step > 1) setStep((s) => s - 1);
      else navigate(`/${slug}`);
    };

  // ── Step 3 validation ────────────────────────────────────────────────────────
  // Every holder needs a valid name and ID. Delivery contact must match its
  // chosen method (WhatsApp = numeric phone; Email = valid email address).
  const datosValid = useMemo(() => {
    const holdersOk = holders.length >= qty && holders.slice(0, qty).every(
      (h) => h && validators.name(h.name) && validators.idNumber(h.idNumber),
    );
    const contactOk = delivery.method === 'email'
      ? validators.email(delivery.contact)
      : validators.phone(delivery.contact);
    return qty > 0 && holdersOk && contactOk;
  }, [holders, qty, delivery]);

  // Early returns AFTER all hooks (rules of hooks). Block the flow until the
  // real event finishes loading; show a friendly message if none exists.
  if (eventLoading) {
    return (
      <Screen seed={42} {...starDecor}>
        <div className="scr-body pad" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1 }}>
          <p className="muted">Cargando evento…</p>
        </div>
      </Screen>
    );
  }
  if (!hasRealEvent) {
    return (
      <Screen seed={42} {...starDecor}>
        <div className="scr-body pad" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 12, zIndex: 1 }}>
          <div className="charly" style={{ width: 64, height: 64, fontSize: 28 }}>✦</div>
          <div className="serif" style={{ fontSize: 22 }}>Aún no hay boletas disponibles</div>
          <p className="muted" style={{ maxWidth: 280 }}>No hay un evento publicado todavía. Vuelve más tarde.</p>
          <button className="btn ghost sm" onClick={() => navigate(`/${slug}`)}>Volver al inicio</button>
        </div>
      </Screen>
    );
  }
  // Online sales are closed for this event — tickets are box-office only.
  // The demo bypasses this (salesOpenForBuyer is true whenever isDemo is).
  if (!salesOpenForBuyer) {
    return (
      <Screen seed={42} {...starDecor}>
        <div className="scr-body pad" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 12, zIndex: 1 }}>
          <div className="charly" style={{ width: 64, height: 64, fontSize: 28 }}>✦</div>
          <div className="serif" style={{ fontSize: 22 }}>Adquiere tu entrada en taquilla</div>
          <p className="muted" style={{ maxWidth: 280 }}>
            La venta en línea está cerrada. Las entradas se adquieren únicamente en la puerta del evento.
          </p>
          <button className="btn ghost sm" onClick={() => navigate(`/${slug}`)}>Volver al inicio</button>
        </div>
      </Screen>
    );
  }
  // Nothing to sell: no active stage AND no promo pack left. The promo sells
  // on its own even between or after stages.
  if (!hasRealStage && promoPacks === 0) {
    return (
      <Screen seed={42} {...starDecor}>
        <div className="scr-body pad" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 12, zIndex: 1 }}>
          <div className="charly" style={{ width: 64, height: 64, fontSize: 28 }}>✦</div>
          <div className="serif" style={{ fontSize: 22 }}>Aún no hay boletas disponibles</div>
          <p className="muted" style={{ maxWidth: 280 }}>Ninguna etapa está activa en este momento. Vuelve más tarde.</p>
          <button className="btn ghost sm" onClick={() => navigate(`/${slug}`)}>Volver al inicio</button>
        </div>
      </Screen>
    );
  }

  // ── Step 1 · Selección ────────────────────────────────────────────────────────
  if (step === 1) {
    return (
      <FlowShell {...starDecor} step={1} kicker="Selección" title="Elige tu boleta" onNext={next} onBack={back}
        cta="Continuar" ctaIcon={<Ic n="chevR" s={20} />} ctaDisabled={qty === 0 || (artistRequired && !preferredArtist)}>
        {hasRealStage && (
          <>
            <div className="tile purple" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div className="chip" style={{ background: 'rgba(255,255,255,0.16)', borderColor: 'rgba(255,255,255,0.24)', color: '#fff', marginBottom: 8 }}>Etapa activa</div>
                <div className="label" style={{ color: 'rgba(255,255,255,0.8)', whiteSpace: 'nowrap' }}>{stage?.name || 'Etapa'}</div>
                <div className="serif" style={{ fontSize: 32, color: 'var(--yellow)', lineHeight: 1, marginTop: 3 }}>{formatCurrency(stage?.price || 0)}</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--yellow)', letterSpacing: '0.5px', marginTop: 6 }}>✦ Toda entrada incluye pola</div>
              </div>
              <div style={{ textAlign: 'center' }}>
                <div className="serif" style={{ fontSize: 30, color: '#fff' }}>{cupos}</div>
                <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'rgba(255,255,255,0.75)' }}>{cupos === 1 ? 'cupo' : 'cupos'}</div>
              </div>
            </div>
            <UnitStepper
              label={t('stagePeopleLabel')}
              hint={`Máx. ${maxStageUnits} por persona`}
              value={ticketKind === 'stage' ? unitCount : 0}
              max={maxStageUnits}
              onChange={(n) => changeUnits('stage', n)}
            />
          </>
        )}

        {promo && (
          <>
            <div className="tile orange" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: hasRealStage ? 18 : 0 }}>
              <div>
                <div className="chip" style={{ background: 'rgba(255,255,255,0.16)', borderColor: 'rgba(255,255,255,0.24)', color: '#fff', marginBottom: 8 }}>{t('promoTag')}</div>
                <div className="label" style={{ color: 'rgba(255,255,255,0.85)', whiteSpace: 'nowrap' }}>{promo.name}</div>
                <div className="serif" style={{ fontSize: 32, color: '#fff', lineHeight: 1, marginTop: 3 }}>
                  {formatCurrency(Number(promo.price) * packSize)} <span style={{ fontSize: 14 }}>{t('promoPerPackPrice')}</span>
                </div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#fff', marginTop: 6 }}>{t('promoPerPack').replace('{n}', packSize)}</div>
              </div>
              <div style={{ textAlign: 'center' }}>
                {promoPacks > 0 ? (
                  <>
                    <div className="serif" style={{ fontSize: 30, color: '#fff' }}>{promoPacks}</div>
                    <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'rgba(255,255,255,0.8)' }}>{promoPacks === 1 ? t('promoPackUnit') : t('promoPacksUnit')}</div>
                  </>
                ) : (
                  <div className="serif" style={{ fontSize: 20, color: '#fff' }}>{t('promoSoldOut')}</div>
                )}
              </div>
            </div>
            {promoPacks > 0 && (
              <UnitStepper
                label={t('promoPacksLabel')}
                hint={t('promoMaxPerOrder').replace('{n}', promo.maxPacksPerOrder)}
                value={isPromo ? unitCount : 0}
                max={maxPromoUnits}
                onChange={(n) => changeUnits('promo', n)}
              />
            )}
          </>
        )}

        {artistRequired && (
          <div className="card" style={{ padding: 16, marginTop: 14 }}>
            <div className="label" style={{ color: 'var(--cream-dim)', marginBottom: 10 }}>¿A qué artista vienes a ver?</div>
            <select
              className="input"
              value={preferredArtist}
              onChange={(e) => setPreferredArtist(e.target.value)}
            >
              <option value="" disabled>Selecciona un artista</option>
              {artists.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>
        )}

        <div className="card" style={{ padding: 16, marginTop: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderColor: 'rgba(var(--yellow-rgb), 0.25)' }}>
          <div className="label" style={{ color: 'var(--cream-dim)' }}>Total</div>
          <div className="serif" style={{ fontSize: 28, color: 'var(--yellow)' }}>{formatCurrency(total)}</div>
        </div>
      </FlowShell>
    );
  }

  // ── Step 2 · Datos ──────────────────────────────────────────────────────────────
  if (step === 2) {
    const contactPlaceholder = delivery.method === 'whatsapp'
      ? '+57 · número de WhatsApp'
      : 'tu@correo.com';

    const onHolderChange = (i, field, raw) => {
      const cleaned = field === 'idNumber' ? sanitize.numeric(raw) : sanitize.name(raw);
      setHolders((prev) => {
        const out = holderRows.map((h, j) => prev[j] || h);
        out[i] = { ...out[i], [field]: cleaned };
        return out;
      });
    };
    const onContactChange = (raw) => {
      const cleaned = delivery.method === 'whatsapp' ? sanitize.phone(raw) : raw;
      setDelivery((d) => ({ ...d, contact: cleaned }));
    };

    const contactInvalid = delivery.method === 'email'
      ? delivery.contact.includes('@') && !validators.email(delivery.contact)
      : delivery.contact.length > 0 && !validators.phone(delivery.contact);

    return (
      <FlowShell {...starDecor} step={2} kicker="Datos de boletas" title="¿Para quién son?" onNext={next} onBack={back}
        cta={reserving ? 'Reservando…' : 'Continuar'} ctaIcon={<Ic n="chevR" s={20} />} ctaDisabled={!datosValid || reserving}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {holderRows.map((h, i) => {
            const nameInvalid = h.name.length >= 4 && !validators.name(h.name);
            const idInvalid = h.idNumber.length > 0 && !validators.idNumber(h.idNumber);
            return (
              <div className="card" key={i} style={{ padding: 14 }}>
                <div className="label" style={{ marginBottom: 12, color: 'var(--orange-soft)' }}>
                  {isPromo
                    ? t('promoPersonLabel').replace('{p}', Math.floor(i / packSize) + 1).replace('{n}', (i % packSize) + 1)
                    : `Boleta ${i + 1}`}
                </div>
                <div className="field" style={{ marginBottom: 10 }}>
                  <div className="flabel"><span style={{ color: 'var(--lilac)' }}><Ic n="user" s={16} /></span><span className="label" style={{ color: 'var(--cream-dim)' }}>Nombre</span></div>
                  <input
                    className="input"
                    type="text"
                    autoComplete="name"
                    placeholder="Nombre completo"
                    value={h.name}
                    onChange={(e) => onHolderChange(i, 'name', e.target.value)}
                  />
                  {nameInvalid && <p style={{ margin: '4px 2px 0', color: 'var(--red, #f87171)', fontSize: 12 }}>Solo letras y espacios.</p>}
                </div>
                <div className="field">
                  <div className="flabel"><span style={{ color: 'var(--lilac)' }}><Ic n="id" s={16} /></span><span className="label" style={{ color: 'var(--cream-dim)' }}>Documento</span></div>
                  <input
                    className="input"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="off"
                    placeholder="N.º de cédula"
                    value={h.idNumber}
                    onChange={(e) => onHolderChange(i, 'idNumber', e.target.value)}
                  />
                  {idInvalid && <p style={{ margin: '4px 2px 0', color: 'var(--red, #f87171)', fontSize: 12 }}>Solo números.</p>}
                </div>
              </div>
            );
          })}
          <div className="card" style={{ padding: 14 }}>
            <div className="label" style={{ marginBottom: 10, color: 'var(--cream-dim)' }}>¿Cómo te enviamos las boletas?</div>
            <div className="seg">
              <div className={`opt ${delivery.method === 'whatsapp' ? 'on' : ''}`} onClick={() => setDelivery((d) => ({ ...d, method: 'whatsapp', contact: '' }))} role="button" tabIndex={0}>
                <Ic n="wa" s={16} fill /> WhatsApp
              </div>
              <div className={`opt ${delivery.method === 'email' ? 'on' : ''}`} onClick={() => setDelivery((d) => ({ ...d, method: 'email', contact: '' }))} role="button" tabIndex={0}>
                <Ic n="share" s={16} /> Email
              </div>
            </div>
            <input
              className="input"
              style={{ marginTop: 10 }}
              type={delivery.method === 'email' ? 'email' : 'tel'}
              inputMode={delivery.method === 'email' ? 'email' : 'tel'}
              autoComplete={delivery.method === 'email' ? 'email' : 'tel'}
              placeholder={contactPlaceholder}
              value={delivery.contact}
              onChange={(e) => onContactChange(e.target.value)}
            />
            {contactInvalid && (
              <p style={{ margin: '4px 2px 0', color: 'var(--red, #f87171)', fontSize: 12 }}>
                {delivery.method === 'email' ? 'Correo no válido.' : 'Solo números'}
              </p>
            )}
          </div>
          {reserveError && (
            <div className="card" style={{ padding: 12, borderColor: 'rgba(248,113,113,0.4)' }}>
              <p style={{ margin: 0, color: 'var(--red, #f87171)', fontSize: 14 }}>{reserveError}</p>
            </div>
          )}
        </div>
      </FlowShell>
    );
  }

  // ── Step 3 · Confirmar → reserved (orden) ──────────────────────────────────────
  if (step === 3) {
    return (
      <FlowShell {...starDecor} step={3} kicker="Confirmar compra" title="Tu cupo está reservado" onNext={next} onBack={back}
        cta="Ir a pagar" ctaIcon={<Ic n="chevR" s={20} />}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', marginTop: 8 }}>
          <div className="charly" style={{ width: 76, height: 76, fontSize: 34 }}>✦</div>
          <div className="serif" style={{ fontSize: 22, color: 'var(--cream)', marginTop: 16 }}>Apartamos {qty} boleta{qty > 1 ? 's' : ''} para ti</div>
          <p className="muted" style={{ fontSize: 15, marginTop: 6, maxWidth: 270 }}>
            Guardamos tu lugar mientras completas el pago. Este es tu número de orden:
          </p>
          <div className="tile" style={{ background: 'linear-gradient(150deg,var(--purple),var(--purple-deep))', padding: '18px 30px', marginTop: 16, textAlign: 'center' }}>
            <div className="label" style={{ color: 'rgba(255,255,255,0.7)' }}>Orden</div>
            <div className="orden" style={{ fontSize: 38, color: 'var(--yellow)' }}>#{orderId}</div>
          </div>
          <div className="chip lilac" style={{ marginTop: 18 }}><Ic n="lock" s={14} /> Guárdala, no la compartas</div>
        </div>

        <div className="card" style={{ padding: 16, marginTop: 22 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <div>
              <div className="label" style={{ color: 'var(--cream-dim)' }}>{summaryLabel}</div>
            </div>
            <div className="serif" style={{ fontSize: 26, color: 'var(--yellow)' }}>{formatCurrency(total)}</div>
          </div>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--yellow)', letterSpacing: '0.5px', marginTop: 10, textAlign: 'center' }}>✦ Toda entrada incluye pola</div>
        </div>
      </FlowShell>
    );
  }

  // ── Step 4 · Pago (emotional center) ──────────────────────────────────────────
  if (step === 4) {
    return (
      <FlowShell {...starDecor} step={4} kicker="Realiza el pago" title="Transfiere y guarda el pantallazo" onNext={next} onBack={back}
        cta="Ya transferí, continuar" ctaIcon={<Ic n="check" s={20} />}>
        <div className="tile" style={{ background: 'rgba(var(--yellow-rgb), 0.10)', border: '1px solid rgba(var(--yellow-rgb), 0.3)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px' }}>
          <div>
            <div className="label" style={{ color: 'var(--cream-dim)' }}>Tienes</div>
            <div className="count"><span className="t">{mmss(secondsLeft)}</span><span className="muted" style={{ fontSize: 14 }}>min</span></div>
          </div>
          <div style={{ textAlign: 'right', maxWidth: 150 }}>
            <div className="muted" style={{ fontSize: 13, lineHeight: 1.3 }}>Tranquilo, tu cupo está guardado mientras tanto</div>
          </div>
        </div>

        <div className="card" style={{ padding: 18, marginTop: 14, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div className="label" style={{ color: 'var(--cream-dim)', whiteSpace: 'nowrap' }}>Total a transferir</div>
          <div className="serif" style={{ fontSize: 40, color: 'var(--yellow)', lineHeight: 1 }}>{formatCurrency(total)}</div>
          {event.bankQrImageUrl
            ? <img src={event.bankQrImageUrl} alt="QR de pago" style={{ width: '100%', maxWidth: 350, height: 'auto', marginTop: 14, borderRadius: 'var(--r-md)', background: '#fff', padding: 10 }} />
            : <div className="qr" style={{ marginTop: 14 }} />}

          {paymentKey && (
            <button
              type="button"
              onClick={handleCopyKey}
              className={`copy-key-btn${keyCopied ? ' copied' : ''}`}
            >
              {keyCopied
                ? <><span className="copy-key-icon">✓</span> ¡Copiada!</>
                : <><span className="copy-key-icon">📋</span> Copiar Llave <span className="copy-key-number">{paymentKey}</span></>}
            </button>
          )}

          <div className="muted" style={{ fontSize: 13, marginTop: 10 }}>Transfiere y guarda el comprobante</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, padding: '8px 14px', borderRadius: 'var(--r-full)', background: 'var(--black-3)' }}>
            <span className="label" style={{ color: 'var(--cream-dim)' }}>Orden</span>
            <span className="orden" style={{ fontSize: 20, color: 'var(--yellow)' }}>#{orderId}</span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center', marginTop: 14 }} className="muted">
          <Ic n="bell" s={16} /><span style={{ fontSize: 13 }}>Guarda el pantallazo de la transferencia</span>
        </div>
      </FlowShell>
    );
  }

  // ── Step 5 · WhatsApp ───────────────────────────────────────────────────────────
  if (step === 5) {
    const link = whatsappLink(event.whatsappNumber, orderId);
    return (
      <FlowShell {...starDecor} step={5} kicker="Enviar comprobante" title="Envíanos tu pantallazo" onBack={back}
        footnote={
          <a
            className="btn"
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              textDecoration: 'none',
              marginBottom: 10,
              background: 'var(--green)',
              borderColor: 'var(--green)',
              color: '#fff',
              boxShadow: '0 4px 14px rgba(95,190,123,0.35)',
            }}
          >
            <Ic n="wa" s={20} fill /> Abrir WhatsApp
          </a>
        }
        cta="Ya lo envié" ctaClass="btn ghost" onNext={next}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', marginTop: 12 }}>
          <div style={{ width: 84, height: 84, borderRadius: '50%', background: 'rgba(95,190,123,0.14)', border: '1px solid rgba(95,190,123,0.4)', display: 'grid', placeItems: 'center', color: 'var(--green)' }}>
            <Ic n="wa" s={40} fill />
          </div>
          <div className="serif" style={{ fontSize: 22, color: 'var(--cream)', marginTop: 16, maxWidth: 280 }}>Confirma tu pago por WhatsApp</div>
          <p className="muted" style={{ fontSize: 15, marginTop: 6, maxWidth: 270 }}>Toca el botón y envíanos la imagen de tu transferencia. Ya dejamos el mensaje listo.</p>
        </div>
        <div className="card" style={{ padding: 16, marginTop: 22 }}>
          <div className="label" style={{ color: 'var(--cream-dim)', marginBottom: 8 }}>Mensaje</div>
          <div style={{ padding: '12px 14px', borderRadius: 'var(--r-md)', background: 'rgba(95,190,123,0.10)', border: '1px solid rgba(95,190,123,0.2)', fontSize: 15 }}>
            ¡Hola! Envío pantallazo de orden <b style={{ color: 'var(--yellow)' }}>#{orderId}</b>
          </div>
        </div>
      </FlowShell>
    );
  }

  // ── Step 6 · Terminal success screen ───────────────────────────────────────────
  // No more "Ver el estado de mi compra" page. The buyer is told that, as soon
  // as the team validates the payment, the ticket(s) will be sent to the
  // contact they picked in step 3 (WhatsApp or email). Only exit is the home.
  return (
    <Step6
      orderId={orderId}
      summaryLabel={summaryLabel}
      qty={qty}
      total={total}
      delivery={delivery}
      navigate={navigate}
      isDemo={isDemo}
      event={event}
      t={t}
      starDecor={starDecor}
    />
  );
}

function Step6({ orderId, summaryLabel, qty, total, delivery, navigate, isDemo, event, t, banner, starDecor }) {
  // Submit was already marked from step 5 → 6; this is a no-op if so. Demo
  // orders never touched the server in the first place — nothing to submit.
  useEffect(() => {
    if (orderId && !isDemo) {
      purchases.submit(orderId).catch(() => { /* already submitted or transient */ });
    }
  }, [orderId, isDemo]);

  const methodLabel = delivery.method === 'email' ? 'correo' : 'WhatsApp';

  // Back to this event's own landing, with replace so the back button there
  // won't pop the wizard back onto the stack — Ir a pagar really is final.
  const goHome = () => navigate(`/${event.slug}`, { replace: true });

  // Demo-only: hands the visitor off to the organizer on WhatsApp so they can
  // reply with the real seeded "Invitado Demo" QR from /tickets — the demo's
  // order number is hardcoded (DEMO_ORDER_NUMBER) to match that seeded ticket.
  const demoWaLink = isDemo && event?.whatsappNumber
    ? `https://wa.me/${String(event.whatsappNumber).replace(/[^\d]/g, '')}?text=${encodeURIComponent(
      t('demoConfirmMessage').replace('{orderId}', orderId),
    )}`
    : null;

  return (
    <FlowShell
      {...starDecor}
      step={6}
      kicker="¡Listo!"
      title="Recibimos tu mensaje"
      onBack={null}
      cta="Volver al inicio"
      ctaIcon={<Ic n="home" s={20} />}
      onNext={goHome}
      banner={banner}
      footnote={demoWaLink ? (
        <a
          className="btn"
          href={demoWaLink}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            textDecoration: 'none',
            marginBottom: 10,
            background: 'var(--green)',
            borderColor: 'var(--green)',
            color: '#fff',
            boxShadow: '0 4px 14px rgba(95,190,123,0.35)',
          }}
        >
          <Ic n="wa" s={20} fill /> {t('demoConfirmWhatsApp')}
        </a>
      ) : undefined}
    >
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', marginTop: 12 }}>
        <div style={{ width: 84, height: 84, borderRadius: '50%', background: 'rgba(95,190,123,0.14)', border: '1px solid rgba(95,190,123,0.4)', display: 'grid', placeItems: 'center', color: 'var(--green)' }}>
          <Ic n="check" s={40} />
        </div>
        <span className="pill sent" style={{ marginTop: 18, height: 34 }}><span className="dot" /> Pago enviado</span>
        <p className="muted" style={{ fontSize: 24.5, marginTop: 16, maxWidth: 320, lineHeight: 1.45 }}>
          Tan pronto nuestro equipo valide tu pago te enviaremos {qty > 1 ? 'las boletas' : 'la boleta'} a{' '}
          <b style={{ color: 'var(--green)' }}>{methodLabel}</b>.
        </p>
      </div>
      <div className="card" style={{ padding: 16, marginTop: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div className="label" style={{ color: 'var(--cream-dim)' }}>Orden #{orderId} · {summaryLabel}</div>
          </div>
          <div className="serif" style={{ fontSize: 22, color: 'var(--yellow)' }}>{formatCurrency(total)}</div>
        </div>
      </div>
    </FlowShell>
  );
}

// Quantity row for one ticket type (people for a stage, packs for the promo).
function UnitStepper({ label, hint, value, max, onChange }) {
  return (
    <div className="card" style={{ padding: 16, marginTop: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      <div>
        <div style={{ fontWeight: 600, fontSize: 16 }}>{label}</div>
        <div className="muted" style={{ fontSize: 13 }}>{hint}</div>
      </div>
      <div className="stepper">
        <button
          type="button"
          onClick={() => onChange(value - 1)}
          aria-label="Quitar"
          disabled={value <= 0}
          style={{ opacity: value <= 0 ? 0.4 : 1 }}
        >−</button>
        <span className="qv">{value}</span>
        <button
          type="button"
          onClick={() => onChange(value + 1)}
          aria-label="Agregar"
          disabled={value >= max}
          style={{ opacity: value >= max ? 0.4 : 1 }}
        >+</button>
      </div>
    </div>
  );
}

// Shown once the reservation is created (leaving step 2). Makes it explicit
// that the order isn't done until the buyer pays and sends the receipt — so we
// don't accumulate reserved orders the buyer thinks are already complete.
function PaymentInfoModal({ onOk }) {
  return (
    <div
      style={{
        textAlign: 'center',
        // Full-bleed orange panel (the modal body's own -space-6 padding gets
        // cancelled out, so this fills the card edge-to-edge and relies on
        // the card's own overflow:hidden + radius to keep the corners round)
        // to read as an unmissable "pay now" alert against the dark page.
        margin: 'calc(var(--space-6) * -1)',
        padding: '28px 20px',
        background: 'var(--orange)',
      }}
    >
      <div className="charly" style={{ width: 64, height: 64, fontSize: 28, margin: '0 auto' }}>✦</div>
      <div className="serif" style={{ fontSize: 22, color: '#fff', marginTop: 14, fontWeight: 700 }}>Completa tu pago</div>
      <p style={{ fontSize: 15, marginTop: 8, lineHeight: 1.5, color: 'rgba(255, 255, 255, 0.88)' }}>
        Para completar tu compra, realiza el pago con <b style={{ color: '#fff' }}>QR o Llave</b> y envíanos el
        comprobante por <b style={{ color: '#fff' }}>WhatsApp</b>. Tu cupo queda reservado mientras tanto.
      </p>
      <button
        className="btn"
        style={{ marginTop: 18, width: '100%', background: '#fff', color: 'var(--orange)', boxShadow: 'none' }}
        onClick={onOk}
      >
        <Ic n="wa" s={18} fill /> Entendido, ir a pagar
      </button>
    </div>
  );
}

export default PurchaseFlow;
