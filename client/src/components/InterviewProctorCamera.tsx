'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Camera, AlertTriangle, ShieldAlert, Activity } from 'lucide-react';

interface Props {
  active: boolean;
  testId: number;
  onWarning: (count: number, reason: string) => void;
  onAutoSubmitCopy: (count: number, reason: string, events: string[]) => void;
}

interface BaselineMetrics {
  cx: number;
  cy: number;
  skinRatio: number;
  centerBright: number;
  eyeSpan?: number;
}

function isLikelySkin(r: number, g: number, b: number): boolean {
  return (
    r > 70 &&
    g > 35 &&
    b > 18 &&
    r > g &&
    r > b &&
    Math.abs(r - g) > 10 &&
    r - b > 15
  );
}

/**
 * Tuned to be forgiving: a person sitting still in a normal room must never be warned. A warning needs a problem that
 * lasts several seconds in a row, not a single odd frame, and the thresholds only fire for clearly leaving the screen.
 */
const WARN_COOLDOWN_MS = 12000;      // at least this long between two warnings
const SUSTAIN_TICKS = 6;             // a head/face problem must last this many one-second checks in a row
const SUSTAIN_TICKS_URGENT = 3;      // covered camera or a second person
const BLUR_GRACE_MS = 4000;          // losing window focus only counts if it lasts this long
const CALIBRATION_TICKS = 4;         // settle time for webcam auto-exposure before judging anything

export const InterviewProctorCamera: React.FC<Props> = ({
  active,
  testId,
  onWarning,
  onAutoSubmitCopy,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const baselineRef = useRef<BaselineMetrics | null>(null);
  const prevGrayRef = useRef<Float32Array | null>(null);
  const warmupTicksRef = useRef(0);
  const warningsRef = useRef(0);
  const eventsRef = useRef<string[]>([]);
  const lastWarnAtRef = useRef(0);
  const autoSubmittedRef = useRef(false);
  const consecutiveBadTicksRef = useRef(0);
  const faceVerdictRef = useRef<{ reason: string; urgent: boolean }>({ reason: '', urgent: false });

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [warnings, setWarnings] = useState(0);
  const [lastAlert, setLastAlert] = useState('');
  const [statusLabel, setStatusLabel] = useState('Calibrating...');

  const onWarningRef = useRef(onWarning);
  const onAutoSubmitRef = useRef(onAutoSubmitCopy);
  onWarningRef.current = onWarning;
  onAutoSubmitRef.current = onAutoSubmitCopy;

  useEffect(() => {
    if (!active) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((tr) => tr.stop());
        streamRef.current = null;
      }
      setCameraReady(false);
      return;
    }

    let cancelled = false;
    warningsRef.current = 0;
    eventsRef.current = [];
    baselineRef.current = null;
    prevGrayRef.current = null;
    warmupTicksRef.current = 0;
    lastWarnAtRef.current = 0;
    autoSubmittedRef.current = false;
    consecutiveBadTicksRef.current = 0;
    faceVerdictRef.current = { reason: '', urgent: false };
    setWarnings(0);
    setLastAlert('');
    setCameraError('');
    setStatusLabel('Calibrating...');

    const triggerWarning = (reason: string) => {
      if (autoSubmittedRef.current || cancelled) return;
      const now = Date.now();
      if (now - lastWarnAtRef.current < WARN_COOLDOWN_MS) return;
      lastWarnAtRef.current = now;

      const nextCount = warningsRef.current + 1;
      warningsRef.current = nextCount;
      const stamped = `${new Date().toLocaleTimeString()} — Warning ${nextCount}/3: ${reason}`;
      eventsRef.current = [...eventsRef.current, stamped];
      setWarnings(nextCount);
      setLastAlert(reason);
      setStatusLabel(`Warning ${nextCount}/3`);

      if (nextCount >= 3) {
        autoSubmittedRef.current = true;
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((tr) => tr.stop());
          streamRef.current = null;
        }
        onAutoSubmitRef.current(nextCount, reason, eventsRef.current);
      } else {
        onWarningRef.current(nextCount, reason);
      }
    };

    const startCamera = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setCameraError('Camera API unavailable in this browser.');
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 12, max: 15 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraReady(true);
      } catch (err: any) {
        setCameraError(
          err?.message || 'Camera permission denied. Enable webcam for proctored AI interview.'
        );
      }
    };

    void startCamera();

    const FaceDetectorCtor = (window as any).FaceDetector;
    const faceDetector =
      typeof FaceDetectorCtor === 'function'
        ? new FaceDetectorCtor({ fastMode: true, maxDetectedFaces: 2 })   // face boxes only: no eye/landmark work
        : null;

    const handleVisibility = () => {
      if (document.hidden && active && !autoSubmittedRef.current) {
        triggerWarning('Switched tab or left interview window');
      }
    };
    let blurTimer: number | undefined;
    const handleBlur = () => {
      window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        if (active && !autoSubmittedRef.current && !document.hasFocus()) {
          triggerWarning('Window lost focus during strict proctoring');
        }
      }, BLUR_GRACE_MS);
    };
    const handleFocus = () => window.clearTimeout(blurTimer);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);

    // Light on CPU: one cheap pixel pass per second, the native face detector only every FACE_EVERY ticks, and nothing at
    // all while the tab is hidden (the tab-switch rule already covers that case).
    const TICK_MS = 1000;
    const FACE_EVERY = 3;
    let busy = false;
    const interval = window.setInterval(async () => {
      if (cancelled || autoSubmittedRef.current || busy || document.hidden) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;

      busy = true;
      try {
      warmupTicksRef.current += 1;
      let violationReason = '';
      let urgentViolation = false;

      // Always run canvas pixel + motion + center-ROI analysis
      let canvas = canvasRef.current;
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = 96;
        canvas.height = 72;
        canvasRef.current = canvas;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(video, 0, 0, 96, 72);
        const { data } = ctx.getImageData(0, 0, 96, 72);
        const totalPixels = 96 * 72;
        const currGray = new Float32Array(totalPixels);

        let totalBright = 0;
        let centerBrightSum = 0;
        let centerPixels = 0;
        let roiSkinCount = 0;
        let sumX = 0;
        let sumY = 0;
        let motionCount = 0;
        let centerMotionCount = 0;

        // Center ROI: x in [20..76], y in [10..60]
        const prevGray = prevGrayRef.current;
        for (let y = 0; y < 72; y++) {
          for (let x = 0; x < 96; x++) {
            const pIdx = y * 96 + x;
            const idx = pIdx * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            currGray[pIdx] = lum;
            totalBright += lum;

            const inCenter = x >= 20 && x <= 76 && y >= 10 && y <= 60;
            if (inCenter) {
              centerBrightSum += lum;
              centerPixels++;
              if (isLikelySkin(r, g, b)) {
                roiSkinCount++;
                sumX += x / 96;
                sumY += y / 72;
              }
            }

            if (prevGray) {
              const diff = Math.abs(lum - prevGray[pIdx]);
              if (diff > 40) {
                motionCount++;
                if (inCenter) centerMotionCount++;
              }
            }
          }
        }
        prevGrayRef.current = currGray;

        const avgBright = totalBright / totalPixels;
        const centerBright = centerPixels ? centerBrightSum / centerPixels : avgBright;
        const roiSkinRatio = centerPixels ? roiSkinCount / centerPixels : 0;
        const motionRatio = motionCount / totalPixels;
        const centerMotionRatio = centerPixels ? centerMotionCount / centerPixels : 0;

        // Settle first so webcam auto-exposure cannot cause false alarms.
        if (warmupTicksRef.current >= CALIBRATION_TICKS) {
          if (avgBright < 14 || centerBright < 12) {
            violationReason = 'Camera covered or too dark to detect face';
            urgentViolation = true;
          } else if (motionRatio > 0.55 || centerMotionRatio > 0.65) {
            violationReason = 'Excessive movement detected in frame';
          } else {
            const cx = roiSkinCount > 0 ? sumX / roiSkinCount : 0.5;
            const cy = roiSkinCount > 0 ? sumY / roiSkinCount : 0.5;
            if (!baselineRef.current) {
              // Learn how this person looks in this room; everything below is relative to that, not to a fixed skin tone.
              if (roiSkinCount >= 8) {
                baselineRef.current = { cx, cy, skinRatio: roiSkinRatio, centerBright };
                setStatusLabel('Monitoring');
              }
            } else {
              const base = baselineRef.current;
              if (roiSkinRatio < base.skinRatio * 0.2) {
                violationReason = 'Face turned away or moved out of center frame';
              } else if (cy - base.cy > 0.2 || cy > 0.85) {
                violationReason = 'Looking down away from screen';
              } else if (Math.abs(cx - base.cx) > 0.25 || cx < 0.12 || cx > 0.88) {
                violationReason = 'Head turned sideways away from screen';
              } else {
                // Posture drifts slowly while sitting: follow it, so only a real change counts.
                base.cx += (cx - base.cx) * 0.05;
                base.cy += (cy - base.cy) * 0.05;
                base.skinRatio += (roiSkinRatio - base.skinRatio) * 0.05;
              }
            }
          }
        }
      }

      // Enhance with the native FaceDetector when available. It runs on every FACE_EVERY-th tick; its verdict is kept for the
      // ticks in between, so a lasting problem counts as sustained and a one-off miss never does.
      if (faceDetector && warmupTicksRef.current >= CALIBRATION_TICKS && warmupTicksRef.current % FACE_EVERY === 0) {
        let verdict = { reason: '', urgent: false };
        try {
          const faces = await faceDetector.detect(video);
          if (!faces || faces.length === 0) {
            verdict = { reason: 'Face not visible or turned away from camera', urgent: false };
          } else if (faces.length > 1) {
            verdict = { reason: 'Multiple faces detected in camera frame', urgent: true };
          } else {
            const box = faces[0].boundingBox;
            const cx = (box.x + box.width / 2) / video.videoWidth;
            const cy = (box.y + box.height / 2) / video.videoHeight;
            if (cx < 0.12 || cx > 0.88) verdict = { reason: 'Face turned away from screen', urgent: false };
            else if (cy > 0.85) verdict = { reason: 'Looking down away from screen', urgent: false };
          }
        } catch {
          // Canvas analysis above already handled detection
        }
        faceVerdictRef.current = verdict;
      }
      if (!violationReason && faceVerdictRef.current.reason) {
        violationReason = faceVerdictRef.current.reason;
        urgentViolation = faceVerdictRef.current.urgent;
      }

      if (violationReason) {
        consecutiveBadTicksRef.current += 1;
        if (consecutiveBadTicksRef.current >= (urgentViolation ? SUSTAIN_TICKS_URGENT : SUSTAIN_TICKS)) {
          consecutiveBadTicksRef.current = 0;
          triggerWarning(violationReason);
        }
      } else {
        consecutiveBadTicksRef.current = 0;
        if (baselineRef.current && warningsRef.current === 0) {
          setStatusLabel('Monitoring');
        }
      }
      } finally {
        busy = false;
      }
    }, TICK_MS);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      window.clearTimeout(blurTimer);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((tr) => tr.stop());
        streamRef.current = null;
      }
    };
  }, [active, testId]);

  if (!active) return null;

  return (
    <div
      className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 backdrop-blur-md transition-colors ${
        warnings >= 2
          ? 'bg-rose-500/15 border-rose-400/50 text-rose-900 dark:text-rose-200'
          : warnings === 1
          ? 'bg-amber-500/15 border-amber-400/50 text-amber-900 dark:text-amber-200'
          : 'bg-[#F3EFE7]/85 dark:bg-slate-900/70 border-[#DFD7C8] dark:border-slate-700/70'
      }`}
    >
      <div className="flex items-center gap-3">
        <div className="relative w-28 h-20 rounded-lg overflow-hidden bg-[#17151B] border border-[#CFC4B2] dark:border-slate-700 shrink-0">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover scale-x-[-1]"
          />
          {!cameraReady && (
            <div className="absolute inset-0 flex items-center justify-center text-[10px] text-white/80 text-center px-1">
              {cameraError ? 'Cam Blocked' : 'Starting Cam...'}
            </div>
          )}
        </div>
        <div className="space-y-1 text-xs">
          <div className="font-bold text-[#17151B] dark:text-slate-100 flex items-center gap-1.5">
            <Camera className="w-3.5 h-3.5 text-brand-accent-ink dark:text-emerald-400" />
            AI Camera Proctoring {cameraReady ? `(${statusLabel})` : ''}
            <Activity className="w-3 h-3 text-emerald-500 animate-pulse" />
          </div>
          <div className="text-[11px] text-[#6A6158] dark:text-slate-300">
            Keep your face centered and avoid sudden movement or tab switching. 3 warnings auto-submit &amp; mark as <strong>COPY</strong>.
          </div>
          {lastAlert && (
            <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-1">
              <AlertTriangle className="w-3 h-3 shrink-0" /> {lastAlert}
            </div>
          )}
          {cameraError && (
            <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">{cameraError}</div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span
          className={`semantic-status-label px-2.5 py-1 rounded-full text-xs font-bold flex items-center gap-1 ${
            warnings >= 2
              ? 'semantic-status-surface--error'
              : warnings === 1
              ? 'semantic-status-surface--warning'
              : 'semantic-status-surface--success'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          Warnings: {warnings}/3
        </span>
      </div>
    </div>
  );
};
