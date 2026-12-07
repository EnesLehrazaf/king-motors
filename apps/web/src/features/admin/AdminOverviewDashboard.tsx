"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Activity,
  Banknote,
  CarFront,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  ShieldAlert,
  UsersRound,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { StateBadge } from "@/features/admin/AdminPage";
import styles from "./AdminOverviewDashboard.module.css";

export type Overview = {
  generatedAt: string;
  counts: {
    applications: number;
    valuations: number;
    newApplications: number;
    reviewPending: number;
    reviewCompleted: number;
    offersRecorded: number;
    offerAcceptanceTracking: string;
    purchased: number;
    rejectedApplications: number;
    conversionRate: number | null;
  };
  dailyApplications: { date: string; count: number }[];
  brandModels: { brand: string; model: string; count: number }[];
  dataQuality: { sourceVerifiedListings: number; listingsPendingVerification: number };
  commercialReadiness: { status: string; reasons: string[]; percentage: number | null };
};

type Metric = { label: string; value: number | null; hint: string; icon: LucideIcon; percent?: boolean };

function RadialGauge({ value, ratio, label, icon: Icon, reducedMotion, trend }: { value: number | null; ratio: number | null; label: string; icon: LucideIcon; reducedMotion: boolean | null; trend?: number[] }) {
  const size = 92;
  const center = size / 2;
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const boundedRatio = ratio === null ? null : Math.max(0, Math.min(100, ratio));
  const points = trend?.length ? trend.map((amount, index) => {
    const x = trend.length === 1 ? 4 : 4 + (index / (trend.length - 1)) * 64;
    const maximum = Math.max(...trend, 1);
    const y = 18 - (amount / maximum) * 14;
    return `${x},${y}`;
  }).join(" ") : "";
  return <article className={`admin-card ${styles.gaugeCard}`}>
    <div className={styles.gaugeHead}><span>{label}</span><Icon size={17} aria-hidden="true" /></div>
    <div className={styles.gaugeVisual}>
      <svg viewBox={`0 0 ${size} ${size}`} className={styles.gaugeSvg} aria-hidden="true">
        {Array.from({ length: 36 }, (_, index) => {
          const angle = (index / 36) * Math.PI * 2 - Math.PI / 2;
          const major = index % 3 === 0;
          const inner = major ? 41 : 42.5;
          const outer = 45;
          const stable = (coordinate: number) => coordinate.toFixed(3);
          return <line key={index} x1={stable(center + Math.cos(angle) * inner)} y1={stable(center + Math.sin(angle) * inner)} x2={stable(center + Math.cos(angle) * outer)} y2={stable(center + Math.sin(angle) * outer)} className={major ? styles.gaugeMajorTick : styles.gaugeTick} />;
        })}
        <circle cx={center} cy={center} r={radius} className={styles.gaugeTrack} />
        {boundedRatio !== null && <motion.circle cx={center} cy={center} r={radius} className={styles.gaugeProgress} strokeDasharray={circumference} initial={reducedMotion ? false : { strokeDashoffset: circumference }} animate={{ strokeDashoffset: circumference * (1 - boundedRatio / 100) }} transition={{ duration: reducedMotion ? 0 : 1, ease: [0.22, 1, 0.36, 1] }} />}
      </svg>
      <div className={styles.gaugeValue}><strong>{value === null ? "—" : <CountUp value={value} percent={label === "Satış dönüşümü"} />}</strong>{boundedRatio !== null && label !== "Satış dönüşümü" && <small>%{Math.round(boundedRatio)}</small>}</div>
    </div>
    <div className={styles.gaugeFoot}><span>{ratio === null ? "Gerçek kayıt adedi" : label === "Satış dönüşümü" ? "Satın alınan / toplam başvuru" : "Toplam başvuru içindeki pay"}</span>{points && <svg className={styles.sparkline} viewBox="0 0 72 20" role="img" aria-label="Son 7 gün gerçek günlük başvuru trendi"><polyline points={points} /></svg>}</div>
  </article>;
}

function CountUp({ value, percent = false }: { value: number; percent?: boolean }) {
  const reduceMotion = useReducedMotion();
  const [display, setDisplay] = useState(reduceMotion ? value : 0);

  useEffect(() => {
    if (reduceMotion) {
      setDisplay(value);
      return;
    }
    let frame = 0;
    const started = performance.now();
    const duration = 850;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - started) / duration);
      const eased = 1 - (1 - progress) ** 3;
      const precision = percent ? 10 : 1;
      setDisplay(Math.round(value * eased * precision) / precision);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [reduceMotion, value]);

  const formatted = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: percent ? 1 : 0 }).format(display);
  return <>{percent ? `%${formatted}` : formatted}</>;
}

function Donut({ counts }: { counts: Overview["counts"] }) {
  const reduceMotion = useReducedMotion();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const total = counts.applications;
  const closed = counts.purchased + counts.rejectedApplications;
  const consistent = total >= closed;
  const other = consistent ? total - closed : 0;
  const segments = [
    { label: "Satın alındı", value: counts.purchased, color: "#168b43" },
    { label: "Olumsuz", value: counts.rejectedApplications, color: "#c66b59" },
    { label: "Diğer durumlar", value: other, color: "#9ab4a3" },
  ];
  const activeSegment = activeIndex === null ? null : segments[activeIndex] ?? null;
  const circumference = 2 * Math.PI * 48;
  let consumed = 0;

  return (
    <section className={`admin-card ${styles.donutCard}`}>
      <div className="admin-section-head">
        <div><h2>Operasyon durumu</h2><p>Başvuru durum kayıtları</p></div>
        <Activity size={18} aria-hidden="true" className={styles.sectionIcon} />
      </div>
      {total > 0 && consistent ? (
        <div className={styles.donutBody}>
          <div className={styles.donutWrap}>
            <svg className={styles.donut} viewBox="0 0 120 120" role="group" aria-label={`Toplam ${total} başvuru durumu`}>
              <circle cx="60" cy="60" r="48" className={styles.donutTrack} />
              {segments.map((segment, index) => {
                const length = total ? (segment.value / total) * circumference : 0;
                const offset = consumed;
                consumed += length;
                if (!segment.value) return null;
                return <motion.circle key={segment.label} cx="60" cy="60" r="48" className={styles.donutSegment} style={{ stroke: segment.color }} strokeDasharray={`${length} ${circumference - length}`} strokeDashoffset={-offset} strokeWidth={9} opacity={1} initial={reduceMotion ? false : { strokeDasharray: `0 ${circumference}` }} animate={{ strokeDasharray: `${length} ${circumference - length}`, opacity: activeIndex === null || activeIndex === index ? 1 : .42, strokeWidth: activeIndex === index ? 11 : 9 }} transition={{ duration: reduceMotion ? 0 : 1, ease: [0.22, 1, 0.36, 1] }} onPointerEnter={() => setActiveIndex(index)} onPointerLeave={() => setActiveIndex(null)} onFocus={() => setActiveIndex(index)} onBlur={() => setActiveIndex(null)} tabIndex={0} role="button" aria-label={`${segment.label}: ${segment.value} (${total ? Math.round(segment.value / total * 100) : 0}%)`} />;
              })}
            </svg>
            <div className={styles.donutCenter}><strong>{new Intl.NumberFormat("tr-TR").format(activeSegment?.value ?? total)}</strong><span>{activeSegment?.label ?? "başvuru"}</span></div>
          </div>
          <ul className={styles.legend}>
            {segments.map(({ label, value, color }, index) => <li key={label} className={activeIndex === index ? styles.legendActive : ""} onPointerEnter={() => setActiveIndex(index)} onPointerLeave={() => setActiveIndex(null)} onFocus={() => setActiveIndex(index)} onBlur={() => setActiveIndex(null)} tabIndex={0}><span className={styles.legendLabel}><i style={{ backgroundColor: color }} />{label}</span><strong>{new Intl.NumberFormat("tr-TR").format(value)}</strong></li>)}
          </ul>
        </div>
      ) : (
        <div className="admin-empty">{total === 0 ? "Operasyon grafiği için başvuru kaydı yok." : "Durum sayıları tutarlı olmadığı için grafik gösterilmiyor."}</div>
      )}
    </section>
  );
}

export function AdminOverviewDashboard({ data, days }: { data: Overview; days: string }) {
  const metrics: Metric[] = [
    { label: "Toplam başvuru", value: data.counts.applications, hint: "Gerçek başvuru kayıtları", icon: ClipboardList },
    { label: "Araç değerleme", value: data.counts.valuations, hint: "Kaydedilmiş değerleme sonucu", icon: Banknote },
    { label: "Yeni başvuru", value: data.counts.newApplications, hint: "Durumu yeni olan kayıt", icon: UsersRound },
    { label: "İnceleme bekliyor", value: data.counts.reviewPending, hint: "Manuel inceleme gerekli", icon: ShieldAlert },
    { label: "İnceleme tamamlandı", value: data.counts.reviewCompleted, hint: "İnceleme kaydı mevcut", icon: CheckCircle2 },
    { label: "Kaydedilen teklif", value: data.counts.offersRecorded, hint: "Kabul/red takibi şemada yok", icon: FileCheck2 },
    { label: "Satın alınan", value: data.counts.purchased, hint: "Başvuru durumu satın alındı", icon: CarFront },
    { label: "Dönüşüm", value: data.counts.conversionRate, hint: "Satın alınan / toplam başvuru", icon: Activity, percent: true },
  ];
  const maxDaily = Math.max(0, ...data.dailyApplications.map((day) => day.count));
  const reduceMotion = useReducedMotion();
  const formatter = new Intl.NumberFormat("tr-TR");
  const updated = new Date(data.generatedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" });
  const valuationRatio = data.counts.applications > 0 && data.counts.valuations <= data.counts.applications ? data.counts.valuations / data.counts.applications * 100 : null;
  const reviewRatio = data.counts.applications > 0 && data.counts.reviewPending <= data.counts.applications ? data.counts.reviewPending / data.counts.applications * 100 : null;
  const conversionRatio = data.counts.conversionRate ?? (data.counts.applications > 0 ? data.counts.purchased / data.counts.applications * 100 : null);
  const gauges = [
    { label: "Toplam başvuru", value: data.counts.applications, ratio: null, icon: ClipboardList, trend: data.dailyApplications.slice(-7).map((day) => day.count) },
    { label: "Araç değerleme", value: data.counts.valuations, ratio: valuationRatio, icon: Banknote },
    { label: "İnceleme bekliyor", value: data.counts.reviewPending, ratio: reviewRatio, icon: ShieldAlert },
    { label: "Satış dönüşümü", value: conversionRatio, ratio: conversionRatio, icon: Activity, percent: true },
  ];

  return <div className={styles.dashboard}>
    <motion.section className={styles.hero} initial={reduceMotion ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.38, ease: "easeOut" }}>
      <div className={styles.heroCopy}>
      <p className={styles.eyebrow}>KING MOTORS · OPERASYON MERKEZİ</p>
        <h1>Yönetim özeti</h1>
        <p>Başvurular, değerlemeler ve operasyon durumu canlı kayıtlar üzerinden izlenir.</p>
      </div>
      <div className={styles.heroMeta}>
        <span>Görüntülenen dönem</span><strong>Son {days} gün</strong>
        <small>Güncelleme: {updated}</small>
      </div>
      <div className={styles.heroMark} aria-hidden="true"><Activity size={62} strokeWidth={1.1} /></div>
    </motion.section>

    <form action="/admin" method="get" className={`admin-range-filter ${styles.filter}`}>
      <label htmlFor="overview-days">Tarih aralığı</label>
      <select id="overview-days" name="days" defaultValue={days}>
        <option value="7">Son 7 gün</option><option value="30">Son 30 gün</option><option value="90">Son 90 gün</option><option value="365">Son 12 ay</option>
      </select>
      <button type="submit">Uygula</button>
    </form>

    <div className={styles.gaugeGrid}>
      {gauges.map(({ label, value, ratio, icon, trend }, index) => <motion.div key={label} initial={reduceMotion ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .35, delay: reduceMotion ? 0 : index * .06 }}><RadialGauge label={label} value={value} ratio={ratio} icon={icon} reducedMotion={reduceMotion} trend={trend} /></motion.div>)}
    </div>
    <div className={`admin-kpi-grid ${styles.compactGrid}`}>
      {metrics.filter((metric) => ["Yeni başvuru", "İnceleme tamamlandı", "Kaydedilen teklif", "Satın alınan"].includes(metric.label)).map(({ label, value, hint, icon: Icon }, index) => (
        <motion.article key={label} className={`admin-card admin-kpi ${styles.metric} ${styles.compactMetric}`} initial={reduceMotion ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .35, delay: reduceMotion ? 0 : index * .05 }}>
          <div className={styles.metricTop}><p>{label}</p><span className={styles.metricIcon}><Icon size={17} strokeWidth={1.8} aria-hidden="true" /></span></div>
          <strong>{value === null ? "—" : <CountUp value={value} />}</strong><small>{hint}</small>
        </motion.article>
      ))}
    </div>

    <div className={`admin-split mt-5 ${styles.primaryGrid}`}>
      <section className={`admin-card ${styles.chartCard}`}>
        <div className="admin-section-head"><div><h2>Başvuru hareketi</h2><p>Başvuru oluşturulma tarihi · son {days} gün</p></div><Link href="/admin/basvurular" className="admin-link">Başvurulara git →</Link></div>
        {maxDaily > 0 ? <><div className={`admin-chart ${styles.chart}`} role="img" aria-label={`Son ${days} gündeki başvuru sayıları`}>
          {data.dailyApplications.map((day, index) => {
            const dateLabel = new Date(`${day.date}T12:00:00Z`).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" });
            return <motion.div key={day.date} className={styles.barWrap} role="group" aria-label={`${dateLabel}: ${formatter.format(day.count)} başvuru`} tabIndex={0} initial={reduceMotion ? false : { scaleY: 0, opacity: 0 }} animate={{ scaleY: 1, opacity: 1 }} transition={{ duration: 0.45, delay: reduceMotion ? 0 : Math.min(index * 0.012, 0.32), ease: "easeOut" }}>
              <span className={styles.tooltip}>{dateLabel}<br /><strong>{formatter.format(day.count)} başvuru</strong></span>
              <span className={styles.bar} style={{ height: day.count === 0 ? "0%" : `${Math.max(3, day.count / maxDaily * 100)}%` }} />
            </motion.div>;
          })}
        </div><div className="admin-chart-labels"><span>{data.dailyApplications[0]?.date}</span><span>{data.dailyApplications.at(-1)?.date}</span></div></> : <div className="admin-empty">Bu tarih aralığında başvuru kaydı yok.</div>}
      </section>
      <Donut counts={data.counts} />
    </div>

    <div className={`admin-split mt-5 ${styles.secondaryGrid}`}>
      <section className="admin-card">
        <div className="admin-section-head"><div><h2>Ticari kullanıma hazırlık</h2><p>Bağımsız doğrulama gereksinimleri</p></div><StateBadge status={data.commercialReadiness.status} /></div>
        <p className="mt-4 text-sm text-slate-600">Hazır olma yüzdesi sunulmuyor; bağımsız doğrulanmış satış benchmark’ı ve ticari kalibrasyon henüz kanıtlanmış değil.</p>
        <ul className="admin-list mt-4">{data.commercialReadiness.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
      </section>
      <section className="admin-card">
        <div className="admin-section-head"><div><h2>Piyasa verisi</h2><p>İlan verisi, satış verisinden ayrı tutulur</p></div><Link href="/admin/piyasa" className="admin-link">Ayrıntı →</Link></div>
        <div className="admin-inline-stats"><div><strong>{formatter.format(data.dataQuality.sourceVerifiedListings)}</strong><span>Doğrulanmış ilan</span></div><div><strong>{formatter.format(data.dataQuality.listingsPendingVerification)}</strong><span>Doğrulama bekliyor</span></div></div>
        <p className="mt-4 text-xs text-slate-500">Teklif kabul/red istatistikleri mevcut şemada tutulmadığından gösterilmiyor.</p>
      </section>
    </div>

    <section className={`admin-card mt-5 ${styles.tableCard}`}>
      <div className="admin-section-head"><div><h2>Marka ve model dağılımı</h2><p>Başvurulardaki gerçek araç kombinasyonları</p></div></div>
      {data.brandModels.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Marka</th><th>Model</th><th>Kayıt</th></tr></thead><tbody>{data.brandModels.map((item) => <tr key={`${item.brand}-${item.model}`}><td>{item.brand}</td><td>{item.model}</td><td>{formatter.format(item.count)}</td></tr>)}</tbody></table></div> : <div className="admin-empty">Dağılım için araç kaydı bulunmuyor.</div>}
    </section>
  </div>;
}
