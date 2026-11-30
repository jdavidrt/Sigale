/*
 * LandingPage — /evento/:id  (public, cold-arrival first impression)
 * All parallax thresholds normalized to t = scrollTop / maxScroll (0-1)
 * so animations complete regardless of viewport or content height.
 * Body: single column mobile, two-column grid (lineup | tickets+venue) desktop.
 */
import { useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useEvent } from '../context/EventContext';
import { useLanguage } from '../context/LanguageContext';
import { useEventSkin, getSkinStarDecor } from '../hooks/useEventSkin';
import { StarField } from '../components/ui/StarField';
import { Ic } from '../components/ui/Ic';
import { resolveActiveStage, stageCupos, promoPacksLeft } from '../utils/stages';
import { formatCurrency, formatTo12Hour, parseLocalDate } from '../utils/timeFormat';
import { whatsappInfoLink } from '../api/purchases';
import flyerImg from '../assets/flyer.png';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Format Colombian numbers: "573212619103" -> "(+57)321 261 9103"
function formatPhone(raw) {
  const s = String(raw).replace(/\D/g, '');
  if (s.startsWith('57') && s.length === 12) {
    const local = s.slice(2);
    return `(+57)${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
  }
  return raw;
}

const ARTIST_COLORS = [
  'var(--cream)',
  'var(--yellow)',
  'var(--lilac)',
  'var(--orange-soft)',
  'var(--purple-2)',
];

const FLOATS = [
  { left: '8%', top: 60, color: 'var(--yellow)', size: 12, icon: 'sparkle', speed: 0.07 },
  { left: '82%', top: 30, color: 'var(--lilac)', size: 16, icon: 'star', speed: -0.05 },
  { left: '68%', top: 150, color: 'var(--orange-soft)', size: 10, icon: 'sparkle', speed: 0.1 },
  { left: '16%', top: 210, color: 'var(--purple-2)', size: 14, icon: 'star', speed: -0.07 },
  { left: '46%', top: 6, color: 'var(--lilac-deep)', size: 9, icon: 'sparkle', speed: 0.05 },
];

export function LandingPage() {
  const navigate = useNavigate();
  const { slug } = useParams();
  const { event: ctxEvent, eventLoading, loadEventBySlug } = useEvent();
  const { t } = useLanguage();

  // Per-event skin (e.g. ROCK EN VIVO's gold/marble look) keyed on the route
  // slug, not the fetched event — so it applies from first paint instead of
  // flashing the default skin while the event loads.
  useEventSkin(slug);
  // Bespoke layout branches (stage-row pills, date badge, foil lineup text)
  // gated on this — keep in sync with useEventSkin.js's EVENT_SKINS map.
  const isRock = slug === 'rock-en-vivo';
  // StarField's gold-dust look for rock; {} (StarField's own white default)
  // for every other event.
  const starDecor = getSkinStarDecor(slug);

  // Fresh fetch by slug every time the user lands here so they never see a
  // stale stage or accidentally try to buy a sold-out ticket. A slug that
  // doesn't resolve (404) bounces to the /eventos grid rather than stranding
  // the visitor on a dead URL — not to '/', which redirects back to an event
  // landing and would loop if that event ever stops resolving.
  useEffect(() => {
    let cancelled = false;
    loadEventBySlug(slug).then((e) => {
      if (!cancelled && !e) navigate('/eventos', { replace: true });
    });
    return () => {
      cancelled = true;
    };
  }, [slug, loadEventBySlug, navigate]);

  // All hooks must run on every render — declare BEFORE any conditional return.
  // (Violating this triggers React error #310 when `eventLoading` flips.)
  const scrollRef = useRef(null);
  const lheadRef = useRef(null);
  const heroFlyerRef = useRef(null);
  const overlayRef = useRef(null);
  const hintRef = useRef(null);
  const sbRef = useRef(null);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return undefined;

    const reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
    const heroFlyer = heroFlyerRef.current;
    const overlay = overlayRef.current;
    const hint = hintRef.current;
    const lhead = lheadRef.current;
    const sb = sbRef.current;
    const floatEls = Array.from(scroll.querySelectorAll('.floatel'));

    function onScroll() {
      const y = scroll.scrollTop;
      const maxY = scroll.scrollHeight - scroll.clientHeight;
      const t = maxY > 0 ? y / maxY : 0;

      if (reduceMQ.matches) {
        if (lhead) lhead.style.opacity = t > 0.5 ? 1 : 0;
        return;
      }
      if (overlay) overlay.style.opacity = clamp(t * 0.74, 0, 0.74);
      if (heroFlyer) {
        heroFlyer.style.transform =
          `translateY(${y * 0.32}px) scale(${1 - clamp(y, 0, 900) / 7000})`;
        heroFlyer.style.opacity = 1 - clamp((t - 0.3) / 0.55, 0, 0.6);
      }
      if (sb) sb.style.opacity = 1 - clamp(t / 0.3, 0, 1);
      if (hint) hint.style.opacity = 1 - clamp(t / 0.2, 0, 1);
      if (lhead) {
        const headOp = clamp((t - 0.5) / 0.35, 0, 1);
        lhead.style.opacity = headOp;
        lhead.style.pointerEvents = headOp > 0.6 ? 'auto' : 'none';
      }
      for (let i = 0; i < floatEls.length; i++) {
        const speed = Number(floatEls[i].dataset.speed);
        floatEls[i].style.transform = `translateY(${y * speed}px)`;
      }
    }

    scroll.addEventListener('scroll', onScroll, { passive: true });
    reduceMQ.addEventListener?.('change', onScroll);
    onScroll();

    return () => {
      scroll.removeEventListener('scroll', onScroll);
      reduceMQ.removeEventListener?.('change', onScroll);
    };
  }, [ctxEvent]);

  // Show the full-screen spinner only on the very first load (no data yet).
  // Background refreshes on return visits update silently — no flash.
  if (eventLoading && !ctxEvent) {
    return (
      <div style={{ height: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)' }}>
        <StarField seed={2} density={34} w={430} h={880} {...starDecor} />
        <p className="muted" style={{ position: 'relative', zIndex: 1 }}>Cargando…</p>
      </div>
    );
  }

  // No active event — show a "coming soon" placeholder instead of sample data.
  if (!ctxEvent) return <NoEventScreen />;

  const event = ctxEvent;
  const active = resolveActiveStage(event); // null when no 'active' stage
  const upcoming = (event.stages || []).filter((s) => s.status === 'upcoming');
  // Only truly sold out when no active AND no upcoming stages remain.
  // If upcoming stages still have inventory, show them as "Próximamente" with no buy button.
  // The promo (event.promo, ticket_stages.kind = 'promo') sells on its own,
  // so the event is only sold out once it has no packs left either.
  const promo = event.promo || null;
  const promoPacks = promoPacksLeft(promo);
  const isSoldOut = !active && upcoming.length === 0 && promoPacks === 0
    && (event.stages || []).some((s) => s.status === 'sold_out' || s.status === 'closed');
  const flyerSrc = event.flyerImageUrl || flyerImg;
  // Per-event online-sales switch. The demo always shows the buy flow (its wizard simulates the purchase
  // locally) regardless of its own salesOpen value.
  const salesOpenForBuyer = event.salesOpen || event.isDemo;

  // ?tipo preselects that ticket type in the wizard (one type per order).
  const goBuy = (tipo) => navigate(`/${event.slug}/compra?tipo=${tipo}`);

  const dateLabel = event.date
    ? `${parseLocalDate(event.date)?.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' })} \xB7 ${formatTo12Hour(event.entranceTime || '00:00')}`
    : '';

  // Flyer's stacked "SÁBADO / 03 / OCTUBRE" hero corner — rock only.
  const rockDate = (() => {
    if (!isRock || !event.date) return null;
    const d = parseLocalDate(event.date);
    if (!d) return null;
    return {
      weekday: d.toLocaleDateString('es-CO', { weekday: 'long' }),
      day: d.toLocaleDateString('es-CO', { day: '2-digit' }),
      month: d.toLocaleDateString('es-CO', { month: 'long' }),
    };
  })();

  return (
    <div className="scr" style={{ height: '100dvh' }}>
      <div className="lscroll" ref={scrollRef}>

        <div className="lhead" ref={lheadRef} style={{ opacity: 0 }}>
          <img src={flyerSrc} alt="" className="lhead-img" />
          <div className="lhead-grad" />
          <div className="lhead-txt">
            <div className="serif" style={{ fontSize: 30, color: 'var(--cream)', lineHeight: 0.95 }}>
              {event.name}
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 7, marginTop: 3 }}>
              <span className="label" style={{ color: 'var(--cream-dim)' }}>{dateLabel}</span>
            </div>
          </div>
        </div>

        <section className="lhero">
          <StarField seed={2} density={42} w={430} h={880} {...starDecor} />
          <div className="lhero-overlay" ref={overlayRef} style={{ opacity: 0 }} />
          {rockDate && (
            <div className="lhero-date">
              <span className="lhero-date-w">{rockDate.weekday}</span>
              <span className="lhero-date-d">{rockDate.day}</span>
              <span className="lhero-date-m">{rockDate.month}</span>
            </div>
          )}
          <div className="lhero-sb" ref={sbRef}>
            <span className="kicker">Bogotá, CO</span>
          </div>
          <div className="lhero-flyer" ref={heroFlyerRef}>
            <img src={flyerSrc} alt={event.name} />
          </div>
          <div className="lhero-hint" ref={hintRef}>
            <span className="label" style={{ color: 'var(--cream-dim)' }}>Desliza</span>
            <Ic n="chevD" s={20} />
          </div>
        </section>

        <section className="lbody">
          <StarField seed={9} density={34} w={430} h={1500} {...starDecor} />
          <div className="lbody-inner">

            <div className="lbody-col lbody-col--lineup">
              {Array.isArray(event.artists) && event.artists.length > 0 && (
                <div className="lineupx">
                  {FLOATS.map((f, i) => (
                    <span
                      key={i}
                      className="floatel"
                      data-speed={f.speed}
                      style={{ left: f.left, top: f.top, color: f.color, animationDelay: `${i * 0.6}s` }}
                    >
                      <Ic n={f.icon} s={f.size} fill />
                    </span>
                  ))}
                  <div style={{ position: 'relative', zIndex: 2 }}>
                    <div className="label" style={{ color: 'var(--orange-soft)', textAlign: 'center', marginBottom: 18 }}>Line-up</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, textAlign: 'center' }}>
                      {event.artists.map((a, i) => (
                        <div
                          key={i}
                          className={`serif actbig${isRock ? ' rock-artist' : ''}`}
                          style={{ fontSize: 32, lineHeight: 1.04, ...(isRock ? {} : { color: ARTIST_COLORS[i % ARTIST_COLORS.length] }) }}
                        >
                          {a}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="lbody-col lbody-col--tickets">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {isRock ? (
                  <RockStageBlock event={event} active={active} salesOpenForBuyer={salesOpenForBuyer} />
                ) : (
                  <>
                    {active && (
                      <div className="tile purple stub" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <div className="chip" style={{ background: 'rgba(255,255,255,0.16)', borderColor: 'rgba(255,255,255,0.24)', color: '#fff', marginBottom: 8 }}>Etapa activa</div>
                          <div className="label" style={{ color: 'rgba(255,255,255,0.8)', whiteSpace: 'nowrap' }}>{active.name}</div>
                          <div className="serif" style={{ fontSize: 38, color: 'var(--yellow)', lineHeight: 1, marginTop: 3 }}>{formatCurrency(active.price)}</div>
                          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--yellow)', letterSpacing: '0.5px', marginTop: 6 }}>✦ Toda entrada incluye pola</div>
                        </div>
                        {/* Cupos count only means something while online sales are open.
                            With box-office-only sales it would read a misleading "0 cupos". */}
                        {salesOpenForBuyer && (
                          <div style={{ textAlign: 'center' }}>
                            <div className="serif" style={{ fontSize: 36, color: '#fff' }}>{stageCupos(active)}</div>
                            <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'rgba(255,255,255,0.75)' }}>{stageCupos(active) === 1 ? 'cupo' : 'cupos'}</div>
                          </div>
                        )}
                      </div>
                    )}
                    {upcoming.length > 0 && (
                      <div style={{ display: 'grid', gridTemplateColumns: upcoming.length === 1 ? '1fr' : '1fr 1fr', gap: 12 }}>
                        {upcoming.slice(0, 2).map((s, i) => (
                          <div className={`tile ${i === 0 ? 'yellow' : 'orange'}`} key={i}>
                            <div className="label" style={i === 0 ? undefined : { color: 'rgba(255,255,255,0.85)' }}>{s.name}</div>
                            <div className="serif" style={{ fontSize: 26, color: i === 0 ? undefined : '#fff' }}>{formatCurrency(s.price)}</div>
                            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase' }}>Próximamente</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
                {promo && (
                  <div className="tile orange stub" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div className="chip" style={{ background: 'rgba(255,255,255,0.16)', borderColor: 'rgba(255,255,255,0.24)', color: '#fff', marginBottom: 8 }}>{t('promoTag')}</div>
                      <div className="label" style={{ color: 'rgba(255,255,255,0.85)', whiteSpace: 'nowrap' }}>{promo.name}</div>
                      <div className="serif" style={{ fontSize: 38, color: '#fff', lineHeight: 1, marginTop: 3 }}>
                        {formatCurrency(promo.price * promo.packSize)} <span style={{ fontSize: 14 }}>{t('promoPerPackPrice')}</span>
                      </div>
                      <div style={{ fontSize: 16, fontWeight: 700, color: '#fff', marginTop: 6 }}>{t('promoPerPack').replace('{n}', promo.packSize)}</div>
                    </div>
                    {salesOpenForBuyer && (
                      <div style={{ textAlign: 'center' }}>
                        {promoPacks > 0 ? (
                          <>
                            <div className="serif" style={{ fontSize: 36, color: '#fff' }}>{promoPacks}</div>
                            <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'rgba(255,255,255,0.8)' }}>{promoPacks === 1 ? t('promoPackUnit') : t('promoPacksUnit')}</div>
                          </>
                        ) : (
                          <div className="serif" style={{ fontSize: 22, color: '#fff' }}>{t('promoSoldOut')}</div>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {salesOpenForBuyer && promoPacks > 0 && (
                  <button className="btn btn-buy" onClick={() => goBuy('promo')}><Ic n="ticket" s={20} /> {t('promoBuy')}</button>
                )}
                {salesOpenForBuyer ? (
                  active ? (
                    <button className="btn btn-buy" onClick={() => goBuy('etapa')}><Ic n="ticket" s={20} /> Comprar boleta</button>
                  ) : isSoldOut ? (
                    <button className="btn btn-buy" disabled style={{ opacity: 0.55, cursor: 'not-allowed' }}><Ic n="x" s={20} /> ¡Agotado!</button>
                  ) : null
                ) : (
                  <div className="tile yellow" role="status" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '18px 20px' }}>
                    <Ic n="ticket" s={26} />
                    <div>
                      <div style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.12 }}>Adquiere tu entrada en taquilla</div>
                      <div style={{ fontSize: 13, fontWeight: 600, marginTop: 3, opacity: 0.72 }}>Venta únicamente en la puerta.</div>
                    </div>
                  </div>
                )}
                <div className="card" style={{ padding: 16 }}>
                  <div style={{ display: 'flex', gap: 14 }}>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flex: 1 }}>
                      <span style={{ color: 'var(--lilac)' }}><Ic n="pin" s={20} /></span>
                      <div>
                        <div style={{ fontWeight: 600 }}>{event.venue}</div>
                        <div className="muted" style={{ fontSize: 13 }}>{event.address}</div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flex: 1 }}>
                      <span style={{ color: 'var(--lilac)' }}><Ic n="clock" s={20} /></span>
                      <div>
                        <div style={{ fontWeight: 600 }}>Puertas</div>
                        <div className="muted" style={{ fontSize: 13 }}>{formatTo12Hour(event.entranceTime || '00:00')}</div>
                      </div>
                    </div>
                  </div>
                  {event.whatsappNumber && (
                    <>
                      <div className="divider" style={{ margin: '16px 0' }} />
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <div className="label" style={{ color: 'var(--cream-dim)' }}>Info y reservas</div>
                          <div style={{ fontWeight: 600 }}>{formatPhone(event.whatsappNumber)}</div>
                        </div>
                        <a className="chip green" href={whatsappInfoLink(event.whatsappNumber, event.name)} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
                          <Ic n="wa" s={14} fill /> WhatsApp
                        </a>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>

          </div>
        </section>
      </div>
    </div>
  );
}

// ── ROCK EN VIVO bespoke stage list ─────────────────────────────────────────────
// Mirrors the flyer's own "1era Etapa ———— ($30K)" price-pill rows — every
// stage shown at once (not just active + 2 upcoming), sorted by sortOrder.
// Rendered only when isRock (see LandingPage above); the astromelias tile
// grid it replaces is untouched for every other event. Styling lives in
// skins/rock.skin.css (.rock-stagelist and friends) — nothing here reaches
// into astromelias.css.
function RockStageBlock({ event, active, salesOpenForBuyer }) {
  const stages = [...(event.stages || [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  if (stages.length === 0) return null;
  return (
    <div className="rock-stagelist">
      {stages.map((s) => {
        const isActive = s.status === 'active';
        const isDone = s.status === 'closed' || s.status === 'sold_out';
        return (
          <div className={`rock-stage-row${isActive ? ' is-active' : ''}${isDone ? ' is-done' : ''}`} key={s.id ?? s.name}>
            <span className="rock-stage-name">{s.name}</span>
            <span className="rock-stage-rule" />
            <span className="rock-stage-price">{formatCurrency(s.price)}</span>
          </div>
        );
      })}
      {active && salesOpenForBuyer && (
        <div className="rock-cupos">
          <span className="serif">{stageCupos(active)}</span>
          {stageCupos(active) === 1 ? ' cupo disponible' : ' cupos disponibles'} · {active.name}
        </div>
      )}
      <div className="rock-perk">✦ Toda entrada incluye pola</div>
    </div>
  );
}

// ── No-event placeholder ───────────────────────────────────────────────────────
function NoEventScreen() {
  return (
    <div className="scr" style={{ height: '100dvh' }}>
      <div className="lscroll" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 20, textAlign: 'center', padding: '0 24px' }}>
        <StarField seed={5} density={28} w={430} h={880} />
        <div style={{ position: 'relative', zIndex: 1 }}>
          <div className="serif" style={{ fontSize: 48, color: 'var(--yellow)', lineHeight: 1 }}>✦</div>
          <div className="serif" style={{ fontSize: 32, color: 'var(--cream)', marginTop: 16 }}>
            No hay eventos activos
          </div>
          <p className="muted" style={{ fontSize: 15, marginTop: 10, maxWidth: 280, lineHeight: 1.6 }}>
            Por el momento no hay ningún evento publicado.<br />¡Vuelve pronto!
          </p>
        </div>
      </div>
    </div>
  );
}

export default LandingPage;
