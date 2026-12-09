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
    setWarnings(0);
    setLastAlert('');
    setCameraError('');
    setStatusLabel('Calibrating...');

    const triggerWarning = (reason: string) => {
      if (autoSubmittedRef.current || cancelled) return;
      const now = Date.now();
      if (now - lastWarnAtRef.current < 2600) return;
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
          video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 } },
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
        ? new FaceDetectorCtor({ fastMode: true, maxDetectedFaces: 2 })
        : null;

    const handleVisibility = () => {
      if (document.hidden && active && !autoSubmittedRef.current) {
        triggerWarning('Switched tab or left interview window');
      }
    };
    const handleBlur = () => {
      if (active && !autoSubmittedRef.current) {
        triggerWarning('Window lost focus during strict proctoring');
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);

    const interval = window.setInterval(async () => {
      if (cancelled || autoSubmittedRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;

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
              if (diff > 22) {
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

        // Wait 2 ticks (~1.4s) for webcam auto-exposure before setting baseline
        if (warmupTicksRef.current >= 2) {
          if (avgBright < 20 || centerBright < 18) {
            violationReason = 'Camera covered or too dark to detect face';
            urgentViolation = true;
          } else if (motionRatio > 0.28 || centerMotionRatio > 0.34) {
            violationReason = 'Excessive movement or sudden shift detected in frame';
            urgentViolation = true;
          } else if (roiSkinCount < 18) {
            violationReason = 'Face not centered or moved out of camera view';
          } else {
            const cx = sumX / roiSkinCount;
            const cy = sumY / roiSkinCount;
            if (!baselineRef.current) {
              baselineRef.current = { cx, cy, skinRatio: roiSkinRatio, centerBright };
              setStatusLabel('Monitoring');
            } else {
              const base = baselineRef.current;
              if (roiSkinRatio < base.skinRatio * 0.45) {
                violationReason = 'Face turned away or moved out of center frame';
              } else if (cy - base.cy > 0.085 || cy > 0.70) {
                violationReason = 'Looking down away from screen';
              } else if (Math.abs(cx - base.cx) > 0.11 || cx < 0.25 || cx > 0.75) {
                violationReason = 'Head turned sideways away from screen';
              }
            }
          }
        }
      }

      // Enhance with native FaceDetector when available
      if (faceDetector && warmupTicksRef.current >= 2 && !violationReason) {
        try {
          const faces = await faceDetector.detect(video);
          if (!faces || faces.length === 0) {
            violationReason = 'Face not visible or turned away from camera';
          } else if (faces.length > 1) {
            violationReason = 'Multiple faces detected in camera frame';
            urgentViolation = true;
          } else {
            const box = faces[0].boundingBox;
            const cx = (box.x + box.width / 2) / video.videoWidth;
            const cy = (box.y + box.height / 2) / video.videoHeight;
            if (cx < 0.25 || cx > 0.75) {
              violationReason = 'Face turned away from screen';
            } else if (cy > 0.68) {
              violationReason = 'Looking down away from screen';
            } else if (Array.isArray(faces[0].landmarks)) {
              const eyes = faces[0].landmarks.filter((l: any) => l.type === 'eye');
              if (eyes.length >= 2 && eyes[0].locations?.[0] && eyes[1].locations?.[0]) {
                const span = Math.abs(eyes[0].locations[0].x - eyes[1].locations[0].x) / video.videoWidth;
                if (baselineRef.current && !baselineRef.current.eyeSpan) {
                  baselineRef.current.eyeSpan = span;
                } else if (baselineRef.current?.eyeSpan && span < baselineRef.current.eyeSpan * 0.55) {
                  violationReason = 'Head turned sideways away from screen';
                }
              }
            }
          }
        } catch {
          // Canvas analysis above already handled detection
        }
      }

      if (violationReason) {
        consecutiveBadTicksRef.current += 1;
        if (urgentViolation || consecutiveBadTicksRef.current >= 2) {
          consecutiveBadTicksRef.current = 0;
          triggerWarning(violationReason);
        }
      } else {
        consecutiveBadTicksRef.current = 0;
        if (baselineRef.current && warningsRef.current === 0) {
          setStatusLabel('Monitoring');
        }
      }
    }, 700);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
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
          className={`px-2.5 py-1 rounded-full text-xs font-bold flex items-center gap-1 ${
            warnings >= 2
              ? 'bg-rose-600 text-white'
              : warnings === 1
              ? 'bg-amber-600 text-white'
              : 'bg-emerald-700/15 dark:bg-emerald-500/20 text-brand-accent-ink dark:text-emerald-300'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          Warnings: {warnings}/3
        </span>
      </div>
    </div>
  );
};
