import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';

const Recognition: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;

export const voiceSupported = Boolean(Recognition);

/**
 * Speech-to-text for an answer box. Spoken words are appended to the text through `onAppend`, so the student can mix
 * speaking and typing and correct the transcript by hand afterwards.
 */
export const VoiceInputButton: React.FC<{ onAppend: (text: string) => void; onInterim?: (text: string) => void; disabled?: boolean; lang?: string }> = ({
  onAppend,
  onInterim,
  disabled,
  lang = 'en-IN',
}) => {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const recRef = useRef<any>(null);
  const wantRef = useRef(false);
  const appendRef = useRef(onAppend);
  const interimRef = useRef(onInterim);
  appendRef.current = onAppend;
  interimRef.current = onInterim;

  const stop = () => {
    wantRef.current = false;
    recRef.current?.stop();
    setListening(false);
    interimRef.current?.('');
  };

  useEffect(() => () => {
    wantRef.current = false;
    recRef.current?.abort?.();
  }, []);

  useEffect(() => {
    if (disabled && listening) stop();
  }, [disabled]);

  const start = () => {
    if (!Recognition) return;
    setError('');
    const rec = new Recognition();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e: any) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const text = e.results[i][0].transcript;
        if (e.results[i].isFinal) appendRef.current(text.trim());
        else interim += text;
      }
      interimRef.current?.(interim);
    };
    rec.onerror = (e: any) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        setError('Microphone permission is blocked. Allow it in the browser to use voice.');
        wantRef.current = false;
        setListening(false);
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        setError('Voice input had a problem. You can keep typing.');
      }
    };
    rec.onend = () => {
      // The browser ends a session after a pause; restart while the student still wants to dictate.
      if (wantRef.current) {
        try {
          rec.start();
        } catch {
          setListening(false);
        }
      } else {
        setListening(false);
      }
    };
    recRef.current = rec;
    wantRef.current = true;
    try {
      rec.start();
      setListening(true);
    } catch {
      setError('Could not start voice input.');
    }
  };

  if (!Recognition) {
    return <span className="text-[10.5px] text-[#7E746A]">Voice typing needs Chrome or Edge. You can type your answer instead.</span>;
  }
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={disabled}
        onClick={listening ? stop : start}
        aria-pressed={listening}
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold disabled:opacity-50 ${
          listening ? 'bg-rose-600 text-white' : 'bg-[#EAE3D5] text-[#4A433C]'
        }`}
      >
        {listening ? <MicOff aria-hidden="true" className="h-3.5 w-3.5" /> : <Mic aria-hidden="true" className="h-3.5 w-3.5" />}
        {listening ? 'Stop voice' : 'Speak your answer'}
      </button>
      {listening && <span className="text-[10.5px] font-semibold text-rose-600">Listening…</span>}
      {error && <span className="text-[10.5px] text-rose-700">{error}</span>}
    </span>
  );
};
