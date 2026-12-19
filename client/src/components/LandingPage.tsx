import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Volume2, VolumeX } from 'lucide-react';

interface Props {
  onComplete: () => void;
}

// Matches the video's own background so the clip melts into the page.
const STAGE_BG = 'var(--page-background)';
const EXIT_MS = 700;
const END_HOLD_MS = 450;

type Phase = 'loading' | 'playing' | 'exiting';

export const LandingPage: React.FC<Props> = ({ onComplete }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const finishedRef = useRef(false);
  const [phase, setPhase] = useState<Phase>('loading');
  const [muted, setMuted] = useState(true);

  const finishIntro = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setPhase('exiting');
    window.setTimeout(onComplete, EXIT_MS);
  }, [onComplete]);

  // Smooth 60fps progress bar (timeupdate only fires ~4x/sec and looks steppy)
  const tick = useCallback(() => {
    const v = videoRef.current;
    if (v && v.duration && barRef.current) {
      barRef.current.style.transform = `scaleX(${Math.min(1, v.currentTime / v.duration)})`;
    }
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      const t = window.setTimeout(finishIntro, 400);
      return () => window.clearTimeout(t);
    }

    const v = videoRef.current;
    if (!v) return;
    v.currentTime = 0;
    v.play().catch(() => {
      // Autoplay blocked: don't leave the visitor on a frozen frame
      window.setTimeout(finishIntro, 1200);
    });

    const reveal = window.setTimeout(
      () => setPhase((p) => (p === 'loading' ? 'playing' : p)),
      2500
    );

    // Only a safety net for stalled network – starts generously, not 8s from mount
    const safety = window.setTimeout(finishIntro, 15000);

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      window.clearTimeout(safety);
      window.clearTimeout(reveal);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [finishIntro, tick]);

  // Keyboard: Esc / Enter / Space skips
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['Escape', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        finishIntro();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finishIntro]);

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  };

  const exiting = phase === 'exiting';
  const ready = phase !== 'loading';

  return (
    <div
      role="dialog"
      aria-label="CampusProof IQ introduction"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden"
      style={{
        background: STAGE_BG,
        opacity: exiting ? 0 : 1,
        transform: exiting ? 'scale(1.04)' : 'scale(1)',
        filter: exiting ? 'blur(10px)' : 'blur(0)',
        transition: `opacity ${EXIT_MS}ms cubic-bezier(.4,0,.2,1), transform ${EXIT_MS}ms cubic-bezier(.4,0,.2,1), filter ${EXIT_MS}ms cubic-bezier(.4,0,.2,1)`,
        pointerEvents: exiting ? 'none' : 'auto',
      }}
    >
      {/* Soft ambient glow behind the video */}
      <div
        aria-hidden
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(60% 50% at 50% 48%, color-mix(in srgb, var(--brand) 8%, transparent), transparent 70%)',
        }}
      />

      {/* Video stage – edges are feathered so there is no visible "box" */}
      <div
        className="relative w-full"
        style={{
          maxWidth: 'min(100vw, 177vh)',
          aspectRatio: '1280 / 576',
          opacity: ready ? 1 : 0,
          transform: ready ? 'scale(1)' : 'scale(0.985)',
          transition: 'opacity 900ms ease-out, transform 1400ms cubic-bezier(.2,.7,.2,1)',
          WebkitMaskImage:
            'radial-gradient(ellipse 72% 80% at 50% 50%, #000 62%, transparent 100%)',
          maskImage:
            'radial-gradient(ellipse 72% 80% at 50% 50%, #000 62%, transparent 100%)',
        }}
      >
        <video
          ref={videoRef}
          poster="/landing-poster.jpg"
          autoPlay
          muted={muted}
          playsInline
          preload="auto"
          disablePictureInPicture
          onPlaying={() => setPhase((p) => (p === 'loading' ? 'playing' : p))}
          onLoadedData={() => setPhase((p) => (p === 'loading' ? 'playing' : p))}
          onEnded={() => window.setTimeout(finishIntro, END_HOLD_MS)}
          className="absolute inset-0 w-full h-full object-cover object-top"
        >
          {/* New cropped file first; falls back to the original clip if it is missing */}
          <source src="/landing-hero-v2.mp4" type="video/mp4" />
          <source
            src="/landing-hero.mp4"
            type="video/mp4"
            onError={() => {
              console.error('Intro video failed to load');
              finishIntro();
            }}
          />
        </video>
      </div>

      {/* Top bar: wordmark + controls */}
      <div
        className="absolute top-0 left-0 right-0 flex items-center justify-between px-5 sm:px-8 pt-5"
        style={{
          opacity: ready ? 1 : 0,
          transform: ready ? 'translateY(0)' : 'translateY(-8px)',
          transition: 'opacity 700ms ease-out 500ms, transform 700ms ease-out 500ms',
        }}
      >
        <span className="text-[11px] tracking-[0.22em] uppercase font-semibold text-[#4A433C]/70">
          CampusProof <span className="text-brand">IQ</span>
        </span>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute' : 'Mute'}
            title={muted ? 'Unmute' : 'Mute'}
            className="p-2.5 rounded-full bg-white/70 hover:bg-[var(--surface-elevated)] backdrop-blur border border-[#DFD7C8] text-[#17151B] shadow-sm transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer"
          >
            {muted ? (
              <VolumeX className="w-4 h-4" />
            ) : (
              <Volume2 className="w-4 h-4 text-brand" />
            )}
          </button>
          <button
            type="button"
            onClick={finishIntro}
            className="button-secondary group px-4 py-2 rounded-full text-xs font-semibold flex items-center gap-1.5 shadow-md transition-colors duration-200 cursor-pointer"
          >
            Skip
            <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
          </button>
        </div>
      </div>

      {/* Bottom hint + smooth progress line */}
      <div
        className="absolute bottom-6 left-0 right-0 text-center text-[11px] text-[#4A433C]/50 hidden sm:block"
        style={{
          opacity: ready ? 1 : 0,
          transition: 'opacity 700ms ease-out 900ms',
        }}
      >
        Press <kbd className="px-1.5 py-0.5 rounded border border-[#DFD7C8] bg-white/60 font-sans">Esc</kbd> to skip
      </div>

      <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-[#DFD7C8]/50">
        <div
          ref={barRef}
          className="h-full origin-left bg-gradient-to-r from-brand to-brand/60"
          style={{ transform: 'scaleX(0)', willChange: 'transform' }}
        />
      </div>
    </div>
  );
};
