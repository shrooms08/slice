"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import type { ProductImage } from "@/lib/product-images";
import { BrandObject } from "@/components/brand/BrandObject";

/**
 * A licensed product photo in the ticket slot: fills it with rounded corners, keeps its aspect
 * ratio (cropped to fit), one monochrome treatment in CSS. If the file fails to load, the slot
 * falls back to the item's dotted object.
 */
export function ProductPhoto({ image, label, href }: { image: ProductImage; label: string; href?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <BrandObject itemId={image.itemId} label={label} href={href} className="thumb" />;
  const photo = (
    <Image src={`/products/${image.file}`} alt={image.alt} fill sizes="(min-width: 720px) 112px, 80px" className="product-photo" style={image.position ? { objectPosition: image.position } : undefined} onError={() => setFailed(true)} />
  );
  if (href) {
    return (
      <Link href={href} className="thumb thumb-photo" aria-label={`${label}: open checkout`}>
        {photo}
      </Link>
    );
  }
  return <span className="thumb thumb-photo">{photo}</span>;
}
