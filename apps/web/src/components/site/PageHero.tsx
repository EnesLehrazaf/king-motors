"use client";

import Link from "next/link";
import Image from "next/image";
import { motion } from "framer-motion";
import type { CSSProperties } from "react";

type PageHeroProps = {
  title: string;
  description: string;
  imageSrc: string;
  imagePosition?: string;
  mobileImagePosition?: string;
};

export function PageHero({ title, description, imageSrc, imagePosition = "center", mobileImagePosition = imagePosition }: PageHeroProps) {
  return (
    <section className="relative flex min-h-[220px] items-end overflow-hidden bg-[#17201f] text-white md:min-h-[320px]" aria-labelledby="page-hero-title">
      <Image
        src={imageSrc}
        alt=""
        fill
        priority
        sizes="100vw"
        className="page-hero-image object-cover"
        style={{ "--hero-image-position": imagePosition, "--hero-image-position-mobile": mobileImagePosition } as CSSProperties}
      />
      <div className="page-hero-overlay absolute inset-0" aria-hidden="true" />
      <div className="relative z-10 mx-auto w-full max-w-7xl px-5 pb-8 pt-10 sm:px-8 md:pb-11 lg:px-10">
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: "easeOut" }} className="max-w-3xl">
          <nav aria-label="Breadcrumb" className="mb-4 text-xs font-medium tracking-wide text-white/65">
            <Link href="/" className="transition-colors hover:text-white">Ana Sayfa</Link>
            <span className="mx-2 text-[#8bc996]" aria-hidden="true">/</span>
            <span aria-current="page" className="text-white">{title}</span>
          </nav>
          <span className="mb-4 block h-[2px] w-11 bg-[#65b878]" aria-hidden="true" />
          <h1 id="page-hero-title" className="text-4xl font-semibold tracking-tight sm:text-[2.75rem] md:text-5xl">{title}</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-white/76 sm:text-base sm:leading-7">{description}</p>
        </motion.div>
      </div>
    </section>
  );
}
