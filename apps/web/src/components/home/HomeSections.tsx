"use client";

import Image from "next/image";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  BadgeCheck,
  CarFront,
  ChevronDown,
  ClipboardCheck,
  MapPin,
  MessageCircle,
  SearchCheck,
  ShieldCheck,
  Sparkles,
  UserRoundCheck,
} from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import styles from "./HomeSections.module.css";

const whatsappHref = `https://wa.me/905476673737?text=${encodeURIComponent(
  "Merhaba KING MOTORS, aracım hakkında bilgi almak istiyorum."
)}`;

const trustItems = [
  { icon: ShieldCheck, title: "Güvenli İşlem", copy: "Başvurunuz kontrollü ve kayıtlı bir süreçte ilerler." },
  { icon: Sparkles, title: "Akıllı Değerleme", copy: "Araç bilgileri destekli bir ön değerlendirmede ele alınır." },
  { icon: SearchCheck, title: "Uzman İncelemesi", copy: "Araç durumu uzman incelemesiyle netleştirilir." },
  { icon: BadgeCheck, title: "Şeffaf Satış", copy: "Değerleme ve satış adımları açık biçimde paylaşılır." },
];

const processSteps = [
  "Araç bilgilerinizi girin.",
  "Ön değerlemenizi alın.",
  "Uzman ekibimizle görüşün.",
  "Satışınızı tamamlayın.",
];

const questions = [
  {
    question: "Araç değerleme işlemi nasıl yapılıyor?",
    answer:
      "Marka, model, teknik bilgiler, kilometre ve araç geçmişi bilgilerinizi formda paylaşırsınız. Sistem, mevcut verilerle desteklenebilen araçlar için bir ön değer aralığı sunar; süreç uzman incelemesiyle devam eder.",
  },
  {
    question: "Gösterilen fiyat kesin alım fiyatı mı?",
    answer:
      "Hayır. Ekrandaki değer bir ön değerlemedir ve kesin satın alma teklifi değildir. Kesin alım fiyatı, araç ve beyan edilen bilgilerin uzman incelemesinden sonra belirlenir.",
  },
  {
    question: "Hasarlı aracımı değerlendirebilir miyim?",
    answer:
      "Evet. Hasar ve tramer bilgilerinizi başvuruda paylaşabilirsiniz. Araç için yeterli veri veya teknik destek yoksa otomatik değer aralığı oluşturulmayabilir; değerlendirme uzman incelemesine yönlendirilir.",
  },
  {
    question: "Değerleme başvurusu satış zorunluluğu oluşturur mu?",
    answer:
      "Hayır. Başvuru, aracınız için ön değerlendirme ve iletişim sürecini başlatır; tek başına satış yükümlülüğü oluşturmaz.",
  },
  {
    question: "KING MOTORS nerede bulunuyor?",
    answer: "İstoç Oto Ticaret Merkezi L2 Blok No:44, İstanbul adresinde bulunuyoruz.",
  },
];

function Reveal({
  children,
  className,
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduceMotion ? false : { opacity: 0, y: 22 }}
      whileInView={reduceMotion ? undefined : { opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.18 }}
      transition={{ duration: 0.58, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

export function HomeSections() {
  const [openQuestion, setOpenQuestion] = useState<number | null>(null);
  const reduceMotion = useReducedMotion();

  return (
    <div className={styles.homeSections}>
      <section className={styles.trust} aria-label="Hizmet yaklaşımımız">
        <div className={styles.trustGrid}>
          {trustItems.map(({ icon: Icon, title, copy }, index) => (
            <Reveal key={title} className={styles.trustItem} delay={index * 0.06}>
              <Icon aria-hidden="true" className={styles.trustIcon} strokeWidth={1.55} />
              <div>
                <h2>{title}</h2>
                <p>{copy}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      <section className={styles.intro}>
        <div className={styles.introGrid}>
          <Reveal className={`${styles.imageFrame} ${styles.introImage}`}>
            <Image
              src="/images/homepage/vehicle-inspection.webp"
              alt="Servis ortamında lift üzerindeki bir aracın incelenmesi"
              fill
              loading="lazy"
              sizes="(max-width: 760px) 100vw, 50vw"
              className={styles.editorialImage}
            />
            <span className={styles.imageCaption}>Araç incelemesi · Temsili görsel</span>
          </Reveal>
          <Reveal className={styles.introCopy} delay={0.08}>
            <p className={styles.eyebrow}>AKILLI ARAÇ DEĞERLEME</p>
            <h2>Aracınızın değerini bilerek karar verin.</h2>
            <p className={styles.lead}>
              Araç bilgilerinizi, kilometreyi, teknik özellikleri ve hasar durumunu dikkate alan yapay zekâ destekli ön değerleme sistemiyle satış sürecinize başlayın.
            </p>
            <ul className={styles.advantageList}>
              <li><CarFront aria-hidden="true" /> Araç özelliklerine dayalı analiz</li>
              <li><ClipboardCheck aria-hidden="true" /> Hasar ve tramer değerlendirmesi</li>
              <li><UserRoundCheck aria-hidden="true" /> Uzman ekip incelemesi</li>
            </ul>
            <Link href="/arac-degerleme" className={styles.textLink}>
              Aracımın Değerini Öğren <ArrowRight aria-hidden="true" />
            </Link>
          </Reveal>
        </div>
      </section>

      <section className={styles.process}>
        <div className={styles.contentWidth}>
          <Reveal className={styles.sectionHeading}>
            <p className={styles.eyebrow}>SATIŞ YOLCULUĞU</p>
            <h2>Değerlemeden satışa.</h2>
            <p>Her adımda şeffaf ve profesyonel yaklaşım.</p>
          </Reveal>
          <div className={styles.steps}>
            <motion.div
              aria-hidden="true"
              className={styles.stepProgress}
              initial={reduceMotion ? false : { scaleX: 0 }}
              whileInView={reduceMotion ? undefined : { scaleX: 1 }}
              viewport={{ once: true, amount: 0.4 }}
              transition={{ duration: 1.1, ease: "easeInOut" }}
            />
            {processSteps.map((label, index) => (
              <Reveal className={styles.step} key={label} delay={index * 0.11}>
                <span className={styles.stepNumber}>0{index + 1}</span>
                <p>{label}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className={styles.why}>
        <div className={styles.whyGrid}>
          <Reveal className={`${styles.imageFrame} ${styles.whyImage}`}>
            <Image
              src="/images/homepage/premium-showroom.webp"
              alt="Kapalı otomotiv alanında sergilenen siyah Mercedes SUV"
              fill
              loading="lazy"
              sizes="(max-width: 760px) 100vw, 54vw"
              className={styles.editorialImage}
            />
            <span className={styles.imageCaption}>Otomotiv dünyasından · Temsili görsel</span>
          </Reveal>
          <Reveal className={styles.whyCopy} delay={0.1}>
            <p className={styles.eyebrow}>KING MOTORS</p>
            <h2>Otomotivde güven, değerlemede şeffaflık.</h2>
            <p className={styles.lead}>
              Teknoloji destekli değerleme yaklaşımını profesyonel araç incelemesi ve müşteri odaklı satış süreciyle bir araya getiriyoruz.
            </p>
            <ul className={styles.principles}>
              <li>Güven odaklı hizmet</li>
              <li>Teknoloji destekli değerlendirme</li>
              <li>Profesyonel iletişim</li>
            </ul>
            <Link href="/hakkimizda" className={styles.textLinkLight}>
              KING MOTORS&apos;u Tanıyın <ArrowRight aria-hidden="true" />
            </Link>
          </Reveal>
        </div>
      </section>

      <section className={styles.faq}>
        <div className={styles.faqGrid}>
          <Reveal className={styles.faqIntro}>
            <p className={styles.eyebrow}>MERAK EDİLENLER</p>
            <h2>Sıkça sorulan sorular</h2>
            <p>Değerleme ve satış süreciyle ilgili temel bilgiler.</p>
          </Reveal>
          <div className={styles.questions}>
            {questions.map(({ question, answer }, index) => {
              const isOpen = openQuestion === index;
              const panelId = `home-faq-answer-${index}`;
              return (
                <Reveal key={question} delay={index * 0.035}>
                  <div className={styles.question}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenQuestion(isOpen ? null : index)}
                    >
                      <span>{question}</span>
                      <ChevronDown aria-hidden="true" className={isOpen ? styles.chevronOpen : ""} />
                    </button>
                    <AnimatePresence initial={false}>
                      {isOpen && (
                        <motion.div
                          id={panelId}
                          role="region"
                          aria-label={question}
                          initial={reduceMotion ? false : { height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={reduceMotion ? undefined : { height: 0, opacity: 0 }}
                          transition={{ duration: reduceMotion ? 0 : 0.22, ease: "easeOut" }}
                          className={styles.answerClip}
                        >
                          <p>{answer}</p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      <section className={styles.cta}>
        <Image
          src="/images/homepage/automotive-detail.webp"
          alt="Yağmur damlaları üzerinde görünen otomobil farı ve kaporta detayı"
          fill
          loading="lazy"
          sizes="100vw"
          className={styles.ctaImage}
        />
        <div className={styles.ctaOverlay} />
        <Reveal className={styles.ctaContent}>
          <p className={styles.eyebrow}>KING MOTORS · İSTANBUL</p>
          <h2>Aracınızın değerini keşfedin.</h2>
          <p>Ön değerleme başvurunuzu başlatın, satış sürecinizi KING MOTORS ile planlayın.</p>
          <div className={styles.ctaActions}>
            <Link href="/arac-degerleme" className={styles.ctaPrimary}>
              Aracımın Değerini Öğren <ArrowRight aria-hidden="true" />
            </Link>
            <a href={whatsappHref} target="_blank" rel="noreferrer" className={styles.ctaSecondary}>
              <MessageCircle aria-hidden="true" /> WhatsApp ile İletişim
            </a>
          </div>
          <span className={styles.ctaAddress}><MapPin aria-hidden="true" /> İstoç Oto Ticaret Merkezi, İstanbul</span>
        </Reveal>
      </section>
    </div>
  );
}
