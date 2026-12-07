import Image from "next/image";

type BrandEmblemProps = {
  tone: "onLight" | "onDark";
  width: number;
  height: number;
  className?: string;
  priority?: boolean;
};

export function BrandEmblem({ tone, width, height, className, priority = false }: BrandEmblemProps) {
  const src = tone === "onLight"
    ? "/images/king-motors-emblem-black.png"
    : "/images/king-motors-emblem-white.png";

  return (
    <Image
      src={src}
      alt="KING MOTORS taçlı aslan amblemi"
      width={width}
      height={height}
      className={`shrink-0 object-contain ${className ?? ""}`}
      priority={priority}
    />
  );
}
