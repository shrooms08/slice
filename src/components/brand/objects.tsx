import type { ReactNode } from "react";

// Original illustrations, drawn here by hand from basic shapes. Generic everyday objects only:
// no brand marks, no product designs, no game artwork. Rendered as dithered dots like the drift
// stubs: three dot tones (dim, mid, bright) on a square grid, and dotted outlines.
// Coordinates are in a 160 x 100 box.

export type ObjectKind = "controller" | "tv" | "phone" | "parcel" | "play";

/** Which object stands for which catalogue item. */
export const ITEM_OBJECT: Record<string, ObjectKind> = {
  "gta-6": "controller",
  netflix: "tv",
  apple: "phone",
  amazon: "parcel",
  "google-play": "play",
};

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

const DRAWINGS: Record<ObjectKind, Drawing> = {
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
