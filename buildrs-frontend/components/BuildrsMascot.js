import { useEffect, useId, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from 'framer-motion';

const DEFAULT_QUIPS = {
  companion: [
    'Standing by on your workspace.',
    'Nothing touches main without you ✓',
    'Specs, diffs, deploys — all in sync.',
  ],
  welcome: [
    'Hey! Ready to ship something?',
    'Spec → Branch → Your approval ✓',
  ],
  selfheal: [
    'Reading logs & patching the build…',
    'Auto-heal active — hold tight ⚡',
  ],
  approval: [
    'Fix verified & ready for sign-off ✓',
    'All checks green!',
  ],
  deploy: [
    'Building & shipping live… 🚀',
    'Spinning up your container…',
  ],
  lost: [
    'Hmm… this route is unplugged.',
    '404 — not in the spec!',
  ],
};

/**
 * Interactive, transparent SVG BuildrsHQ mascot built with Framer Motion.
 * Features cursor-tracking eyes, organic blinking, pivoted arm waving,
 * state-driven animated props (wrench/sparks, checkmark shield, thruster,
 * unplugged cable), peeking-hand mode, and click/hover speech bubbles.
 */
export default function BuildrsMascot({
  variant = 'companion',
  size = 84,
  interactive = true,
  peeking = false,
  showSpeech = false,
  speechText = null,
  speechAlign = 'center',
  className = '',
  onClick,
}) {
  const uid = useId().replace(/:/g, '');
  const rootRef = useRef(null);
  const prefersReducedMotion = useReducedMotion();

  const [isBlinking, setIsBlinking] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isWaving, setIsWaving] = useState(variant === 'welcome');
  const [quipIndex, setQuipIndex] = useState(0);
  const [bubbleOpen, setBubbleOpen] = useState(Boolean(showSpeech));

  // Cursor-tracking motion values (normalized -1..1 relative to mascot center)
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const eyeX = useSpring(rawX, { stiffness: 180, damping: 18 });
  const eyeY = useSpring(rawY, { stiffness: 180, damping: 18 });
  const headX = useSpring(rawX, { stiffness: 120, damping: 20 });
  const headY = useSpring(rawY, { stiffness: 120, damping: 20 });

  useEffect(() => {
    setBubbleOpen(Boolean(showSpeech));
  }, [showSpeech]);

  // Organic randomized blinking
  useEffect(() => {
    if (prefersReducedMotion) return undefined;
    let timeoutId;
    let alive = true;
    const scheduleBlink = () => {
      const nextMs = 2600 + Math.random() * 2800;
      timeoutId = setTimeout(() => {
        if (!alive) return;
        setIsBlinking(true);
        setTimeout(() => {
          if (!alive) return;
          setIsBlinking(false);
          scheduleBlink();
        }, 130);
      }, nextMs);
    };
    scheduleBlink();
    return () => {
      alive = false;
      clearTimeout(timeoutId);
    };
  }, [prefersReducedMotion]);

  // Initial welcome wave
  useEffect(() => {
    if (variant !== 'welcome') return undefined;
    const t = setTimeout(() => setIsWaving(false), 1800);
    return () => clearTimeout(t);
  }, [variant]);

  // Cursor tracking relative to the mascot's own position on screen
  useEffect(() => {
    if (!interactive || prefersReducedMotion || typeof window === 'undefined') return undefined;
    let rafId = null;
    const handleMove = (e) => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const el = rootRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = (e.clientX - cx) / Math.max(window.innerWidth * 0.4, 240);
        const dy = (e.clientY - cy) / Math.max(window.innerHeight * 0.4, 240);
        rawX.set(Math.max(-1, Math.min(1, dx)) * 4.5);
        rawY.set(Math.max(-1, Math.min(1, dy)) * 3.2);
      });
    };
    window.addEventListener('mousemove', handleMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', handleMove);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [interactive, prefersReducedMotion, rawX, rawY]);

  const handleClick = (e) => {
    if (interactive) {
      setIsWaving(true);
      setQuipIndex((i) => i + 1);
      setBubbleOpen(true);
      setTimeout(() => setIsWaving(false), 1400);
      if (!showSpeech) {
        setTimeout(() => setBubbleOpen(false), 3200);
      }
    }
    onClick?.(e);
  };

  const quips = DEFAULT_QUIPS[variant] || DEFAULT_QUIPS.companion;
  const activeMessage = speechText || quips[quipIndex % quips.length];

  const isSelfHeal = variant === 'selfheal';
  const isApproval = variant === 'approval';
  const isDeploy = variant === 'deploy';
  const isLost = variant === 'lost';
  const wavingNow = isWaving || isHovered;

  return (
    <div
      ref={rootRef}
      className={`relative inline-flex select-none items-center justify-center ${className}`}
      style={{ width: size, height: peeking ? Math.round(size * 0.72) : size }}
      onMouseEnter={() => interactive && setIsHovered(true)}
      onMouseLeave={() => interactive && setIsHovered(false)}
      onClick={handleClick}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label="Buildrs Bot"
      onKeyDown={(e) => {
        if (interactive && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          handleClick(e);
        }
      }}
    >
      {/* Contextual Speech Bubble */}
      <AnimatePresence>
        {bubbleOpen && activeMessage && (
          <motion.div
            initial={{ opacity: 0, scale: 0.86, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.86, y: 6 }}
            transition={{ type: 'spring', stiffness: 440, damping: 24 }}
            style={{ bottom: peeking ? 'calc(100% - 6px)' : 'calc(100% - 12px)' }}
            className={`pointer-events-none absolute z-30 whitespace-nowrap rounded-2xl border border-[#12dce5]/40 bg-[#0c1424]/95 px-3 py-1.5 text-[11.5px] font-medium text-white shadow-[0_10px_28px_-6px_rgba(18,220,229,0.4)] backdrop-blur-md ${
              speechAlign === 'right'
                ? 'right-0'
                : speechAlign === 'left'
                  ? 'left-0'
                  : 'left-1/2 -translate-x-1/2'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[#12dce5] shadow-[0_0_6px_#12dce5]" />
              {activeMessage}
            </span>
            <span
              className={`absolute -bottom-1.5 h-2.5 w-2.5 rotate-45 border-r border-b border-[#12dce5]/40 bg-[#0c1424] ${
                speechAlign === 'right'
                  ? 'right-5'
                  : speechAlign === 'left'
                    ? 'left-5'
                    : 'left-1/2 -translate-x-1/2'
              }`}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Transparent Animated SVG Character */}
      <motion.div
        className={`relative h-full w-full ${interactive ? 'cursor-pointer' : ''}`}
        whileHover={interactive && !prefersReducedMotion ? { scale: 1.07 } : undefined}
        whileTap={interactive && !prefersReducedMotion ? { scale: 0.94 } : undefined}
        animate={
          prefersReducedMotion
            ? undefined
            : isDeploy
              ? { y: [0, -6, 0] }
              : { y: [0, -4, 0] }
        }
        transition={
          prefersReducedMotion
            ? undefined
            : { y: { repeat: Infinity, duration: isDeploy ? 1.4 : 3.2, ease: 'easeInOut' } }
        }
      >
        <svg
          viewBox={peeking ? '0 0 140 100' : '0 0 140 140'}
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="h-full w-full overflow-visible"
        >
          <defs>
            <linearGradient id={`${uid}-cyan`} x1="22" y1="22" x2="72" y2="76" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#2afaf0" />
              <stop offset="100%" stopColor="#12dce5" />
            </linearGradient>
            <linearGradient id={`${uid}-teal`} x1="56" y1="22" x2="96" y2="76" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#0ec2db" />
              <stop offset="100%" stopColor="#089bc2" />
            </linearGradient>
            <linearGradient id={`${uid}-navy`} x1="76" y1="36" x2="118" y2="76" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#0a468a" />
              <stop offset="100%" stopColor="#051f52" />
            </linearGradient>
            <linearGradient id={`${uid}-visor`} x1="36" y1="36" x2="104" y2="68" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#0b1322" />
              <stop offset="100%" stopColor="#050912" />
            </linearGradient>
            <radialGradient id={`${uid}-glow`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#12dce5" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#12dce5" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Soft ambient cyan aura */}
          <ellipse cx="70" cy={peeking ? 66 : 122} rx={peeking ? 48 : 34} ry={peeking ? 22 : 8} fill={`url(#${uid}-glow)`} />

          {/* Deploy thruster flame */}
          {isDeploy && !peeking && (
            <motion.path
              d="M58 112 L70 135 L82 112 Z"
              fill="#12dce5"
              animate={prefersReducedMotion ? undefined : { scaleY: [0.85, 1.2, 0.9], opacity: [0.7, 1, 0.75] }}
              transition={{ repeat: Infinity, duration: 0.45 }}
              style={{ transformOrigin: '70px 112px' }}
            />
          )}

          {/* Body (hidden in peeking mode) */}
          {!peeking && (
            <g>
              {/* Legs */}
              <rect x="52" y="102" width="12" height="14" rx="5" fill="#06316e" />
              <rect x="76" y="102" width="12" height="14" rx="5" fill="#052158" />
              {/* Modular stepped torso */}
              <rect x="44" y="74" width="52" height="32" rx="11" fill={`url(#${uid}-navy)`} stroke="#12dce5" strokeOpacity="0.25" strokeWidth="1.2" />
              <rect x="48" y="78" width="22" height="12" rx="4" fill="#0c9bb8" opacity="0.7" />
              {/* Chest glowing core */}
              <motion.circle
                cx="81"
                cy="90"
                r="4.5"
                fill="#12dce5"
                animate={prefersReducedMotion ? undefined : { opacity: [0.65, 1, 0.65] }}
                transition={{ repeat: Infinity, duration: 2 }}
              />
            </g>
          )}

          {/* Left Arm */}
          {!peeking && (
            <motion.g
              style={{ transformOrigin: '42px 84px' }}
              animate={
                isLost && !prefersReducedMotion
                  ? { rotate: [-6, 6, -6] }
                  : { rotate: 0 }
              }
              transition={{ repeat: Infinity, duration: 2.6, ease: 'easeInOut' }}
            >
              <rect x="26" y="78" width="16" height="11" rx="5.5" fill="#0a548d" />
              <circle cx="26" cy="83.5" r="5" fill="#12dce5" opacity="0.85" />
              {/* Dangling unplugged cable in 404 mode */}
              {isLost && (
                <path
                  d="M24 88 C18 98, 28 106, 20 116"
                  stroke="#12dce5"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray="3 3"
                />
              )}
            </motion.g>
          )}

          {/* Right Arm (Waves on hover/click, or holds wrench/shield) */}
          {!peeking && (
            <motion.g
              style={{ transformOrigin: '98px 84px' }}
              animate={
                prefersReducedMotion
                  ? { rotate: 0 }
                  : isSelfHeal
                    ? { rotate: [0, -28, -8, -28, 0] }
                    : wavingNow
                      ? { rotate: [0, -34, 10, -30, 0] }
                      : { rotate: 0 }
              }
              transition={{
                duration: isSelfHeal ? 1.1 : 0.75,
                repeat: isSelfHeal ? Infinity : wavingNow ? 1 : 0,
                ease: 'easeInOut',
              }}
            >
              <rect x="98" y="78" width="16" height="11" rx="5.5" fill="#08729e" />
              <circle cx="114" cy="83.5" r="5" fill="#12dce5" />

              {/* Self-heal wrench */}
              {isSelfHeal && (
                <g transform="translate(111, 63) rotate(22)">
                  <rect x="0" y="6" width="5" height="18" rx="2.5" fill="#2afaf0" />
                  <circle cx="2.5" cy="5" r="5.5" fill="#12dce5" />
                  <circle cx="2.5" cy="3.5" r="2.5" fill="#0f131c" />
                </g>
              )}

              {/* Approval checkmark shield */}
              {isApproval && (
                <g transform="translate(108, 56)">
                  <path
                    d="M12 0 L24 5 V13 C24 20 18.5 25.5 12 28 C5.5 25.5 0 20 0 13 V5 Z"
                    fill="#0d1b2e"
                    stroke="#12dce5"
                    strokeWidth="2"
                  />
                  <path
                    d="M7 14 L10.5 17.5 L17.5 10"
                    stroke="#12dce5"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              )}
            </motion.g>
          )}

          {/* Head (Built directly from BuildrsHQ's rounded-pill + stepped-block logo!) */}
          <motion.g
            style={{
              x: interactive && !prefersReducedMotion ? headX : 0,
              y: interactive && !prefersReducedMotion ? headY : 0,
              transformOrigin: '70px 50px',
            }}
            animate={isLost ? { rotate: -9 } : { rotate: 0 }}
            transition={{ type: 'spring', stiffness: 200, damping: 16 }}
          >
            {/* 3D bottom extrusion shadow */}
            <path
              d="M22 48 L22 57 C22 70.255 32.745 81 46 81 L94 81 C107.255 81 118 70.255 118 57 L118 48 Z"
              fill="#031238"
            />
            {/* Left cyan pill */}
            <path
              d="M46 22 L62 22 L62 74 L46 74 C32.745 74 22 63.255 22 50 L22 46 C22 32.745 32.745 22 46 22 Z"
              fill={`url(#${uid}-cyan)`}
            />
            {/* Middle teal block */}
            <rect x="62" y="22" width="28" height="52" fill={`url(#${uid}-teal)`} />
            {/* Stepped upper-right navy block */}
            <rect x="90" y="22" width="16" height="20" fill="#062666" />
            {/* Lower-right rounded navy bar */}
            <path
              d="M80 38 L118 38 L118 50 C118 63.255 107.255 74 94 74 L80 74 Z"
              fill={`url(#${uid}-navy)`}
            />

            {/* Dark Glossy Visor */}
            <rect
              x="36"
              y="33"
              width="68"
              height="34"
              rx="15"
              fill={`url(#${uid}-visor)`}
              stroke="#12dce5"
              strokeOpacity="0.4"
              strokeWidth="1.3"
            />
            {/* Visor top specular reflection */}
            <path
              d="M48 37 H92"
              stroke="#ffffff"
              strokeOpacity="0.18"
              strokeWidth="2"
              strokeLinecap="round"
            />

            {/* Cursor-tracking Eyes + Mouth */}
            <motion.g
              style={{
                x: interactive && !prefersReducedMotion ? eyeX : 0,
                y: interactive && !prefersReducedMotion ? eyeY : 0,
              }}
            >
              {/* Left Eye */}
              <motion.ellipse
                cx="56"
                cy="49"
                rx="4.6"
                ry={isBlinking ? 0.6 : 6.2}
                fill="#2afaf0"
                transition={{ duration: 0.08 }}
              />
              {/* Right Eye */}
              <motion.ellipse
                cx="84"
                cy="49"
                rx="4.6"
                ry={isBlinking ? 0.6 : isLost ? 4.4 : 6.2}
                fill="#2afaf0"
                transition={{ duration: 0.08 }}
              />
              {/* Subtle happy smile / puzzled mouth */}
              {isLost ? (
                <circle cx="70" cy="58" r="2.2" fill="#12dce5" opacity="0.85" />
              ) : (
                <path
                  d="M63 56 Q70 61 77 56"
                  stroke="#12dce5"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  fill="none"
                />
              )}
            </motion.g>

            {/* Self-heal welding sparks */}
            {isSelfHeal && !prefersReducedMotion && (
              <motion.g
                animate={{ opacity: [0, 1, 0], scale: [0.7, 1.15, 0.7] }}
                transition={{ repeat: Infinity, duration: 0.7 }}
                style={{ transformOrigin: '116px 46px' }}
              >
                <path d="M116 38 L118 44 L124 46 L118 48 L116 54 L114 48 L108 46 L114 44 Z" fill="#2afaf0" />
              </motion.g>
            )}

            {/* 404 Floating Question Mark */}
            {isLost && !prefersReducedMotion && (
              <motion.text
                x="114"
                y="26"
                fill="#12dce5"
                fontSize="16"
                fontWeight="700"
                fontFamily="monospace"
                animate={{ y: [26, 20, 26], opacity: [0.6, 1, 0.6] }}
                transition={{ repeat: Infinity, duration: 1.8 }}
              >
                ?
              </motion.text>
            )}
          </motion.g>

          {/* Peeking hands gripping the bottom edge */}
          {peeking && (
            <g>
              <rect x="34" y="78" width="16" height="11" rx="5.5" fill="#12dce5" />
              <rect x="90" y="78" width="16" height="11" rx="5.5" fill="#0ea5c6" />
            </g>
          )}
        </svg>
      </motion.div>
    </div>
  );
}
