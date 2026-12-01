/** Small stroke icons (24×24). Decorative unless a label is given. */
type Props = { size?: number; label?: string };

function Svg({ size = 22, label, children }: Props & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {children}
    </svg>
  );
}

export const PencilIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20z" />
    <path d="M13.5 7.5l3 3" />
  </Svg>
);

export const WalkIcon = (p: Props) => (
  <Svg {...p}>
    <circle cx="13" cy="4.5" r="1.8" />
    <path d="M10 21l2-6 3 3v3M9 11l3-3 3 2 3 1M12 8l-1 5" />
  </Svg>
);

export const BikeIcon = (p: Props) => (
  <Svg {...p}>
    <circle cx="5.5" cy="16.5" r="3.5" />
    <circle cx="18.5" cy="16.5" r="3.5" />
    <path d="M5.5 16.5L9 9h6l3.5 7.5M9 9l3.5 7.5L15 9M8 6h3" />
  </Svg>
);

export const CarIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M3 16v-3l2-5h14l2 5v3H3z" />
    <circle cx="7" cy="16.5" r="1.8" />
    <circle cx="17" cy="16.5" r="1.8" />
    <path d="M3 13h18" />
  </Svg>
);

export const GalleryIcon = (p: Props) => (
  <Svg {...p}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
  </Svg>
);

export const UndoIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
  </Svg>
);

export const TrashIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
  </Svg>
);

export const LocateIcon = (p: Props) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
  </Svg>
);

export const BackIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M15 18l-6-6 6-6" />
  </Svg>
);

export const ShareIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M12 15V3M7 8l5-5 5 5" />
    <path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
  </Svg>
);

export const InfoIcon = (p: Props) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v6M12 7.5v.01" />
  </Svg>
);

export const PenUpIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Svg>
);

export const PenDownIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </Svg>
);

/** Live tracking: a dot with signal rings. */
export const LiveIcon = (p: Props) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="2.5" />
    <path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14" />
  </Svg>
);

export const TargetIcon = (p: Props) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1" />
  </Svg>
);

export const TrophyIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M8 4h8v5a4 4 0 0 1-8 0V4z" />
    <path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 21h8M9 21l1-4h4l1 4" />
  </Svg>
);

export const HomeIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5" />
  </Svg>
);

export const PlusIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);

export const MinusIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M5 12h14" />
  </Svg>
);

export const RotateLeftIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M4 4v5h5" />
    <path d="M4.5 9A8 8 0 1 1 6 17.7" />
  </Svg>
);

export const RotateRightIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M20 4v5h-5" />
    <path d="M19.5 9A8 8 0 1 0 18 17.7" />
  </Svg>
);

export const CheckIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Svg>
);

/** Collected parts: scissors. */
export const ScissorsIcon = (p: Props) => (
  <Svg {...p}>
    <circle cx="6" cy="6.5" r="2.5" />
    <circle cx="6" cy="17.5" r="2.5" />
    <path d="M8 8l12 9M8 16L20 7" />
  </Svg>
);

export const PlayIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M8 5l11 7-11 7V5z" />
  </Svg>
);

/* Streaks and badges */

export const FlameIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M12 21a6 6 0 0 0 6-6c0-3.5-2.5-5.5-3.5-8.5-.4 1.6-1.3 2.7-2.4 3.2C12.5 7 11.5 4.6 9.5 3c.3 3-3.5 5.8-3.5 12a6 6 0 0 0 6 6z" />
    <path d="M12 21a2.5 2.5 0 0 0 2.5-2.5c0-1.6-1.2-2.4-2.5-4-1.3 1.6-2.5 2.4-2.5 4A2.5 2.5 0 0 0 12 21z" />
  </Svg>
);

export const HeartIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M12 20s-7.5-4.6-7.5-10.2A4.1 4.1 0 0 1 12 7.4a4.1 4.1 0 0 1 7.5 2.4C19.5 15.4 12 20 12 20z" />
  </Svg>
);

export const StarIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M12 3.5l2.3 5.8 6.3.4-4.9 4 1.6 6.1L12 16.4l-5.3 3.4 1.6-6.1-4.9-4 6.3-.4z" />
  </Svg>
);

/** The daily challenge shapes: four of them in a square. */
export const ShapesIcon = (p: Props) => (
  <Svg {...p}>
    <circle cx="7.5" cy="7.5" r="3.5" />
    <rect x="13" y="4" width="7" height="7" rx="1" />
    <path d="M7.5 13.5L11 20H4z" />
    <path d="M16.5 13l3.5 3.5-3.5 3.5-3.5-3.5z" />
  </Svg>
);

/** A route: from a start dot, winding to an end dot. */
export const RouteIcon = (p: Props) => (
  <Svg {...p}>
    <circle cx="5" cy="19" r="2" />
    <circle cx="19" cy="5" r="2" />
    <path d="M7 19h6.5a3 3 0 0 0 0-6h-3a3 3 0 0 1 0-6H17" />
  </Svg>
);

export const BellIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z" />
    <path d="M10 20.5a2 2 0 0 0 4 0" />
  </Svg>
);

export const CheckCircleIcon = (p: Props) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M8 12.5l3 3 5-6" />
  </Svg>
);

export const CalendarIcon = (p: Props) => (
  <Svg {...p}>
    <rect x="4" y="5" width="16" height="15" rx="2" />
    <path d="M4 10h16M9 3v4M15 3v4M9.5 15l2 2 3.5-3.5" />
  </Svg>
);

export const FlagIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M6 21V4M6 4h11l-2 4 2 4H6" />
  </Svg>
);

export const SunriseIcon = (p: Props) => (
  <Svg {...p}>
    <path d="M3 18h18M7 18a5 5 0 0 1 10 0M12 5v4M5.6 10.6l1.8 1.8M18.4 10.6l-1.8 1.8M4 21h16" />
  </Svg>
);
