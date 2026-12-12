import type { ReactNode } from "react";
import Link from "next/link";
import { BrandObject } from "@/components/brand/BrandObject";
import { productImageFor } from "@/lib/product-images";
import { ProductPhoto } from "./ProductPhoto";

/**
 * The ticket's image slot: the item's licensed photo when its manifest entry is complete
 * (src/lib/product-images.ts), otherwise its dotted object (original artwork, no brand marks).
 * The brand name stays in text beside it. `href` makes the slot itself open the checkout,
 * for tickets that are not links.
 */
export function ProductThumb({ itemId, label, href }: { itemId: string; label: string; href?: string }) {
  const image = productImageFor(itemId);
  if (image) return <ProductPhoto image={image} label={label} href={href} />;
  return <BrandObject itemId={itemId} label={label} href={href} className="thumb" />;
}

type TicketProps = {
  /** Catalogue item id: picks the object in the image slot. */
  itemId: string;
  /** Accessible name of the object, e.g. "Xbox gift card". */
  label: string;
  /** Link for the object when the ticket itself is not a link. */
  objectHref?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  tag?: string;
  /** Extra content under the header (main part). */
  children?: ReactNode;
  /** Stub content (left side). */
  stub: ReactNode;
  barcode?: boolean;
  href?: string;
  className?: string;
  stubClassName?: string;
  stubProps?: React.HTMLAttributes<HTMLDivElement> & Record<string, unknown>;
};

/** The ticket: paper main part and grey stub, joined by notches and a dashed tear line. */
export function Ticket({ itemId, label, objectHref, title, subtitle, tag, children, stub, barcode = true, href, className = "", stubClassName = "", stubProps }: TicketProps) {
  const body = (
    <>
      <div className="ticket-main">
        <div className="flex items-center gap-[clamp(12px,4cqw,18px)]">
          <ProductThumb itemId={itemId} label={label} href={href ? undefined : objectHref} />
          <div className="min-w-0 flex-1">
            <div className="ticket-title">{title}</div>
            {subtitle && <div className="ticket-sub">{subtitle}</div>}
          </div>
          {tag && <span className="corner-tag">{tag}</span>}
        </div>
        {children}
      </div>
      <div className={`ticket-stub ${stubClassName}`} {...stubProps}>
        <span className="tear" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-wrap gap-x-[clamp(20px,7cqw,40px)] gap-y-3.5">{stub}</div>
        {barcode && <span className="barcode" aria-hidden />}
      </div>
    </>
  );
  if (href) {
    return (
      <Link href={href} className={`ticket ${className}`} data-tilt-root="" data-slide="">
        {body}
      </Link>
    );
  }
  return (
    <div className={`ticket ${className}`} data-tilt-root="" data-slide="">
      {body}
    </div>
  );
}

/** A labelled field on a ticket stub (DM Mono label, Host Grotesk value), with an optional icon. */
export function StubField({ label, icon, children }: { label: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="stub-label">{label}</span>
      {icon ? (
        <span className="stub-value flex items-start gap-2">
          <span className="stub-icon">{icon}</span>
          <span className="min-w-0">{children}</span>
        </span>
      ) : (
        <span className="stub-value">{children}</span>
      )}
    </div>
  );
}

/** Ticket price block: caption and the big number. */
export function TicketPrice({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <>
      <div className="ticket-caption">{caption}</div>
      <div className="ticket-price">{children}</div>
    </>
  );
}
