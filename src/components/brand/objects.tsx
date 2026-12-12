import type { ReactNode } from "react";

// Original illustrations, drawn here by hand from basic shapes. Generic everyday objects only:
// no brand marks, no product designs, no game artwork. Rendered as dithered dots like the drift
// stubs: three dot tones (dim, mid, bright) on a square grid, and dotted outlines.
// Coordinates are in a 160 x 100 box.

import { CATALOGUE, type Category } from "@/lib/catalogue";

export type ObjectKind = "controller" | "tv" | "phone" | "parcel" | "play" | "disc" | "bag" | "cup" | "suitcase" | "ticket";

/** Which object stands for which catalogue item. Items not listed use their category's object. */
export const ITEM_OBJECT: Record<string, ObjectKind> = {
  "gta-6": "controller",
  netflix: "tv",
  apple: "phone",
  amazon: "parcel",
  "google-play": "play",
  "amc-theatres": "ticket",
};

/** The object for each category, for items without one of their own. */
const CATEGORY_OBJECT: Record<Category, ObjectKind> = {
  Gaming: "controller",
  Streaming: "tv",
  Shopping: "bag",
  "Food and drink": "cup",
  Travel: "suitcase",
  Other: "play",
};

/** The object drawn for a catalogue item: its own, else its category's, else the play button. */
export function objectFor(itemId: string): ObjectKind {
  const own = ITEM_OBJECT[itemId];
  if (own) return own;
  const item = CATALOGUE.find((i) => i.id === itemId);
  return item ? CATEGORY_OBJECT[item.category] : "play";
}

/** The floating objects: the same set, except GTA 6 floats as a plain game disc. */
export const FLOAT_OBJECT: Record<string, ObjectKind> = { ...ITEM_OBJECT, "gta-6": "disc" };

/** Dot paints for one drawing: fills for the three tones and the dotted outline stroke. */
export type Paint = {
  dim: string;
  mid: string;
  bright: string;
  line: { stroke: string; strokeWidth: number; strokeDasharray: string; strokeLinecap: "round"; strokeLinejoin: "round"; fill: "none" };
};

type Drawing = {
  /** Shapes that make the outline of the object (the ripple stays inside them). */
  silhouette: ReactNode;
  art: (p: Paint) => ReactNode;
};

const CONTROLLER_BODY =
  "M44 34C52 28 70 30 80 30C90 30 108 28 116 34C126 41 134 62 132 74C130 84 120 86 113 78C108 72 104 66 96 66L64 66C56 66 52 72 47 78C40 86 30 84 28 74C26 62 34 41 44 34Z";

// ---------- the disc: ellipse geometry ----------
const DISC = { cx: 80, cy: 50, rx: 50, ry: 40, tilt: -16 };
const ell = (rx: number, ry: number, cy = DISC.cy) =>
  `M${DISC.cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
/** A band of the disc between two radii (as fractions) and two angles (degrees). */
function discSector(r1: number, r2: number, a1: number, a2: number): string {
  const p = (r: number, a: number) => {
    const t = (a * Math.PI) / 180;
    return `${(DISC.cx + DISC.rx * r * Math.cos(t)).toFixed(2)} ${(DISC.cy + DISC.ry * r * Math.sin(t)).toFixed(2)}`;
  };
  return `M${p(r2, a1)}A${DISC.rx * r2} ${DISC.ry * r2} 0 0 1 ${p(r2, a2)}L${p(r1, a2)}A${DISC.rx * r1} ${DISC.ry * r1} 0 0 0 ${p(r1, a1)}Z`;
}
const DISC_TURN = `rotate(${DISC.tilt} ${DISC.cx} ${DISC.cy})`;

const DRAWINGS: Record<ObjectKind, Drawing> = {
  // A plain game disc seen at a slight angle: centre hole, hub ring, a soft dotted shine.
  // No label, artwork, text or marks of any kind.
  disc: {
    silhouette: <path d={ell(DISC.rx, DISC.ry)} transform={DISC_TURN} />,
    art: (p) => (
      <g transform={DISC_TURN}>
        <path d={ell(DISC.rx, DISC.ry, DISC.cy + 4)} fill={p.dim} />
        <path d={`${ell(DISC.rx, DISC.ry)}${ell(6, 4.8)}`} fillRule="evenodd" fill={p.mid} />
        <path d={`${ell(16, 12.8)}${ell(9, 7.2)}`} fillRule="evenodd" fill={p.bright} />
        <path d={discSector(0.36, 0.93, 196, 244)} fill={p.bright} opacity="0.75" />
        <path d={discSector(0.5, 0.9, 18, 46)} fill={p.bright} opacity="0.4" />
        <path d={ell(30, 24)} {...p.line} opacity="0.45" />
        <path d={ell(DISC.rx, DISC.ry)} {...p.line} />
        <path d={ell(6, 4.8)} {...p.line} />
      </g>
    ),
  },
  // A generic two-grip game controller: d-pad, four face buttons, two sticks.
  controller: {
    silhouette: <path d={CONTROLLER_BODY} />,
    art: (p) => (
      <>
        <path d={CONTROLLER_BODY} fill={p.mid} />
        <path d={CONTROLLER_BODY} {...p.line} />
        <rect x="51" y="39" width="7" height="17" rx="1.5" fill={p.bright} />
        <rect x="46" y="44" width="17" height="7" rx="1.5" fill={p.bright} />
        {[
          [106, 39],
          [113, 46],
          [106, 53],
          [99, 46],
        ].map(([cx, cy]) => (
          <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="3.6" fill={p.bright} />
        ))}
        <circle cx="68" cy="58" r="6.5" fill={p.dim} />
        <circle cx="68" cy="58" r="6.5" {...p.line} />
        <circle cx="92" cy="58" r="6.5" fill={p.dim} />
        <circle cx="92" cy="58" r="6.5" {...p.line} />
        <rect x="74" y="42" width="5" height="3" rx="1.5" fill={p.bright} />
        <rect x="81" y="42" width="5" height="3" rx="1.5" fill={p.bright} />
      </>
    ),
  },
  // A retro television: antennas, rounded screen, two knobs, a speaker grille and legs.
  tv: {
    silhouette: (
      <>
        <rect x="40" y="24" width="80" height="58" rx="8" />
        <path d="M80 24L65 8L67 7L80 22L95 9L97 10Z" />
      </>
    ),
    art: (p) => (
      <>
        <path d="M80 24L66 8M80 24L95 9" {...p.line} />
        <circle cx="80" cy="24" r="2.6" fill={p.bright} />
        <rect x="40" y="24" width="80" height="58" rx="8" fill={p.dim} />
        <rect x="40" y="24" width="80" height="58" rx="8" {...p.line} />
        <rect x="47" y="31" width="52" height="44" rx="9" fill={p.mid} />
        <path d="M53 44C53 38 56 36 62 36" {...p.line} />
        <circle cx="110" cy="38" r="4.2" fill={p.bright} />
        <circle cx="110" cy="51" r="4.2" fill={p.bright} />
        <path d="M105 62H115M105 67H115M105 72H115" {...p.line} />
        <path d="M52 82L48 91M108 82L112 91" {...p.line} />
      </>
    ),
  },
  // A phone with a grid of app squares. No notch, no camera bump: just a rounded slab.
  phone: {
    silhouette: <rect x="58" y="7" width="44" height="86" rx="8" />,
    art: (p) => (
      <>
        <rect x="58" y="7" width="44" height="86" rx="8" fill={p.dim} />
        <rect x="58" y="7" width="44" height="86" rx="8" {...p.line} />
        <path d="M76 11.5H84" {...p.line} />
        {[0, 1, 2, 3].flatMap((row) =>
          [0, 1, 2].map((col) => (
            <rect
              key={`${row}-${col}`}
              x={63.5 + col * 11.5}
              y={19 + row * 11.5}
              width="8"
              height="8"
              rx="2.2"
              fill={(row + col) % 3 === 1 ? p.mid : p.bright}
            />
          )),
        )}
        {[0, 1, 2].map((col) => (
          <rect key={col} x={63.5 + col * 11.5} y="71" width="8" height="8" rx="2.2" fill={p.mid} />
        ))}
        <path d="M73 87.5H87" {...p.line} />
      </>
    ),
  },
  // A parcel box seen from above, with a strip of tape over the top.
  parcel: {
    silhouette: <path d="M80 18L124 34V74L80 90L36 74V34Z" />,
    art: (p) => (
      <>
        <path d="M36 34L80 50V90L36 74Z" fill={p.mid} />
        <path d="M80 50L124 34V74L80 90Z" fill={p.dim} />
        <path d="M61.8 24.6L80 18L124 34L105.8 40.6Z" fill={p.bright} />
        <path d="M36 34L54.2 27.4L98.2 43.4L80 50Z" fill={p.bright} />
        <path d="M54.2 27.4L61.8 24.6L105.8 40.6L98.2 43.4Z" fill={p.dim} />
        <path d="M98.2 43.4L105.8 40.6V53L98.2 55.8Z" fill={p.bright} />
        <path d="M80 18L124 34V74L80 90L36 74V34Z" {...p.line} />
        <path d="M36 34L80 50L124 34M80 50V90" {...p.line} />
        <path d="M44 66L56 70.4M44 70.5L52 73.4" {...p.line} />
      </>
    ),
  },
  // A round play button: a ring with a rounded triangle, and a faint outer ring.
  play: {
    silhouette: <circle cx="80" cy="50" r="40" />,
    art: (p) => (
      <>
        <circle cx="80" cy="50" r="40" {...p.line} opacity="0.45" />
        <circle cx="80" cy="50" r="33" fill={p.dim} />
        <circle cx="80" cy="50" r="33" {...p.line} />
        <path d="M72 36L72 64L96 50Z" fill={p.bright} stroke={p.bright} strokeWidth="7" strokeLinejoin="round" />
      </>
    ),
  },
  // A paper shopping bag: a slightly tapered body, a folded top edge, two rope handles.
  bag: {
    silhouette: (
      <>
        <path d="M50 34H110L116 90H44Z" />
        <path d="M64 34C64 20 70 14 80 14C90 14 96 20 96 34H92C92 22 88 18 80 18C72 18 68 22 68 34Z" />
      </>
    ),
    art: (p) => (
      <>
        <path d="M64 36C64 20 70 14 80 14C90 14 96 20 96 36" {...p.line} />
        <path d="M50 34H110L116 90H44Z" fill={p.mid} />
        <path d="M50 34H110L111.2 45H48.8Z" fill={p.bright} />
        <path d="M100 34H110L116 90H106Z" fill={p.dim} />
        <path d="M50 34H110L116 90H44Z" {...p.line} />
        <circle cx="64" cy="40" r="2.2" fill={p.dim} />
        <circle cx="96" cy="40" r="2.2" fill={p.dim} />
        <path d="M58 76H86" {...p.line} opacity="0.5" />
      </>
    ),
  },
  // A takeaway cup: a lid, a tapered body, a sleeve band, and steam above.
  cup: {
    silhouette: (
      <>
        <rect x="52" y="20" width="56" height="10" rx="4" />
        <path d="M55 30H105L98 92H62Z" />
      </>
    ),
    art: (p) => (
      <>
        <path d="M72 14C70 10 74 7 72 3M86 14C84 10 88 7 86 3" {...p.line} opacity="0.55" />
        <path d="M55 30H105L98 92H62Z" fill={p.dim} />
        <path d="M57.3 48H102.7L100.2 70H59.8Z" fill={p.mid} />
        <rect x="52" y="20" width="56" height="10" rx="4" fill={p.bright} />
        <rect x="52" y="20" width="56" height="10" rx="4" {...p.line} />
        <path d="M55 30H105L98 92H62Z" {...p.line} />
        <path d="M57.3 48H102.7M59.8 70H100.2" {...p.line} />
      </>
    ),
  },
  // A hard-shell suitcase on two wheels: a carry handle, ribbed shell, corner wheels.
  suitcase: {
    silhouette: (
      <>
        <rect x="42" y="28" width="76" height="58" rx="9" />
        <path d="M66 28V18C66 15 68 13 71 13H89C92 13 94 15 94 18V28H89V19H71V28Z" />
      </>
    ),
    art: (p) => (
      <>
        <path d="M68 28V18C68 16 69.5 15 71.5 15H88.5C90.5 15 92 16 92 18V28" {...p.line} />
        <rect x="42" y="28" width="76" height="58" rx="9" fill={p.mid} />
        <rect x="42" y="28" width="22" height="58" rx="9" fill={p.dim} />
        <rect x="96" y="28" width="22" height="58" rx="9" fill={p.bright} opacity="0.85" />
        <rect x="42" y="28" width="76" height="58" rx="9" {...p.line} />
        <path d="M64 32V82M80 32V82M96 32V82" {...p.line} opacity="0.55" />
        <circle cx="54" cy="91" r="4" fill={p.bright} />
        <circle cx="106" cy="91" r="4" fill={p.bright} />
      </>
    ),
  },
  // An admission ticket with notched sides and a perforated stub. No text or marks.
  ticket: {
    silhouette: <path d="M30 28H130V44A6 6 0 0 0 130 56V72H30V56A6 6 0 0 0 30 44Z" transform="rotate(-8 80 50)" />,
    art: (p) => (
      <g transform="rotate(-8 80 50)">
        <path d="M30 28H104V72H30V56A6 6 0 0 0 30 44Z" fill={p.mid} />
        <path d="M104 28H130V44A6 6 0 0 0 130 56V72H104Z" fill={p.dim} />
        <path d="M30 28H130V44A6 6 0 0 0 130 56V72H30V56A6 6 0 0 0 30 44Z" {...p.line} />
        <path d="M104 31V69" {...p.line} />
        <rect x="44" y="38" width="44" height="6" rx="3" fill={p.bright} />
        <rect x="44" y="50" width="30" height="5" rx="2.5" fill={p.bright} opacity="0.7" />
        <circle cx="117" cy="50" r="5" fill={p.bright} />
      </g>
    ),
  },
};

/** Dot patterns and the outline stroke for one instance (ids must be unique on the page). */
export function ObjectDefs({ uid, grid }: { uid: string; grid: number }) {
  const g = grid;
  const dot = (cx: number, cy: number, r: number) => <circle cx={cx} cy={cy} r={r} fill="currentColor" />;
  return (
    <>
      <pattern id={`${uid}-dim`} width={g} height={g} patternUnits="userSpaceOnUse">
        <g opacity="0.5">{dot(g / 4, g / 4, g * 0.19)}</g>
      </pattern>
      <pattern id={`${uid}-mid`} width={g} height={g} patternUnits="userSpaceOnUse">
        <g opacity="0.78">
          {dot(g / 4, g / 4, g * 0.2)}
          {dot((3 * g) / 4, (3 * g) / 4, g * 0.2)}
        </g>
      </pattern>
      <pattern id={`${uid}-bright`} width={g} height={g} patternUnits="userSpaceOnUse">
        {dot(g / 4, g / 4, g * 0.21)}
        {dot((3 * g) / 4, (3 * g) / 4, g * 0.21)}
        {dot((3 * g) / 4, g / 4, g * 0.21)}
        {dot(g / 4, (3 * g) / 4, g * 0.21)}
      </pattern>
    </>
  );
}

export function paintFor(uid: string, grid: number): Paint {
  return {
    dim: `url(#${uid}-dim)`,
    mid: `url(#${uid}-mid)`,
    bright: `url(#${uid}-bright)`,
    line: {
      stroke: "currentColor",
      strokeWidth: grid * 0.42,
      strokeDasharray: `0 ${grid * 0.8}`,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      fill: "none",
    },
  };
}

export function ObjectArt({ kind, paint }: { kind: ObjectKind; paint: Paint }) {
  return <>{DRAWINGS[kind].art(paint)}</>;
}

export function ObjectSilhouette({ kind }: { kind: ObjectKind }) {
  return <>{DRAWINGS[kind].silhouette}</>;
}
