import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Volume2, VolumeX } from 'lucide-react';

interface Props {
  onComplete: () => void;
}

export const LandingPage: React.FC<Props> = ({ onComplete }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [fading, setFading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [muted, setMuted] = useState(true);
  const finishedRef = useRef(false);

  const finishIntro = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setFading(true);
    setTimeout(() => {
      onComplete();
    }, 450);
  };

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;

    v.currentTime = 0;
    const playPromise = v.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // Fallback if browser blocks autoplay completely
        setTimeout(finishIntro, 1800);
      });
    }

    // Safety timeout in case video metadata/ended never fires (max 8s)
    const safetyTimer = setTimeout(finishIntro, 8000);
    return () => clearTimeout(safetyTimer);
  }, []);

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v || !v.duration) return;
    setProgress(Math.min(100, (v.currentTime / v.duration) * 100));
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  };

  return (
    <div
      className={`fixed inset-0 z-50 bg-[#F4F4F5] flex flex-col items-center justify-center transition-opacity duration-500 ${
        fading ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Full-viewport centered video */}
      <video
        ref={videoRef}
        src="/landing-hero.mp4"
        autoPlay
        muted={muted}
        playsInline
        onTimeUpdate={handleTimeUpdate}
        onEnded={finishIntro}
        onError={finishIntro}
        className="w-full h-full object-contain max-h-screen"
      />

      {/* Top-right subtle audio & skip controls */}
      <div className="fixed top-5 right-5 flex items-center gap-2 z-10">
        <button
          type="button"
          onClick={toggleMute}
          title={muted ? 'Unmute' : 'Mute'}
          className="p-2.5 rounded-full bg-[#FFFAF4]/90 hover:bg-[#FFFAF4] border border-[#DFD7C8] text-[#17151B] shadow-sm transition cursor-pointer"
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-[#F05A28]" />}
        </button>
        <button
          type="button"
          onClick={finishIntro}
          className="px-4 py-2 rounded-full bg-[#17151B] hover:bg-[#F05A28] text-white text-xs font-semibold flex items-center gap-1.5 shadow-md transition cursor-pointer"
        >
          Skip Intro <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Subtle bottom progress bar */}
      <div className="fixed bottom-0 left-0 right-0 h-1 bg-[#DFD7C8]">
        <div
          className="h-full bg-[#F05A28] transition-all duration-100"
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
};
