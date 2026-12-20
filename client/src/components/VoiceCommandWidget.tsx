'use client';

import { academicYearOf } from '../lib/dates';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Volume2, VolumeX, X } from 'lucide-react';
import { downloadFile, getToken } from '../lib/api';

interface NavItem {
  id: string;
  label: string;
}

interface Props {
  role: string;
  navItems: NavItem[];
  onNavigate: (pageId: string) => void;
  onSetDarkMode: (dark: boolean) => void;
  onToggleDarkMode: () => void;
  onOpenSupport: () => void;
  onOpenSettings: () => void;
  onToggleNotifications: () => void;
  onLogout: () => void;
}

const SYNONYMS: Record<string, string[]> = {
  dashboard: ['home', 'overview', 'main', 'dashboard'],
  directory: ['students', 'student directory', 'student list', 'directory'],
  verification: ['verify', 'verification', 'documents', 'certificates', 'evidence queue', 'resume verification'],
  support: ['support', 'interventions', 'student support', 'at risk'],
  mentors: ['mentor', 'mentors', 'mentor allocation', 'assign mentor'],
  ai_queue: ['ai queue', 'approval', 'override', 'ai approval'],
  rules: ['eligibility', 'rules', 'eligibility rules', 'policy'],
  appeals: ['appeal', 'appeals'],
  requirements: ['role requirements', 'requirements', 'jd'],
  drives: ['drives', 'placement drives', 'company drives', 'hierarchy', 'calendar'],
  mail: ['mail', 'bulk mail', 'email'],
  recruiters: ['recruiter', 'recruiters', 'recruiter access'],
  mock_setup: ['mock setup', 'mock drive setup', 'company mock drive', 'create mock'],
  mock: ['mock', 'mock drive', 'mock test'],
  mock_interviews: ['mock interview', 'mock interviews', 'ai interview'],
  analytics: ['analytics', 'placement analytics', 'charts', 'graphs'],
  leaderboards: ['leaderboard', 'leaderboards', 'rankings', 'top students'],
  heatmap: ['heatmap', 'cohort heatmap', 'skill gap', 'profiler'],
  fairness: ['fairness', 'fairness diagnostic', 'bias', 'impact ratio'],
  reports: ['reports', 'naac', 'nirf', 'my reports', 'exports'],
  audit: ['audit', 'audit log', 'flight recorder', 'logs'],
  profile: ['profile', 'my profile', 'resume', 'academic settings', 'cgpa', '12th'],
  evidence: ['evidence', 'evidence centre', 'upload certificate', 'google drive'],
  skills: ['skills', 'my skills'],
  gap: ['gap', 'target role', 'learning gaps'],
  learning: ['learning', 'learning path', 'tasks'],
  projects: ['projects', 'github', 'my projects'],
  privacy: ['privacy', 'consent'],
  chatbot: ['ed chat', 'chatbot', 'chat with ed', 'ask ed'],
  consultant: ['call ed', 'voice mentor', 'consultant'],
};

async function triggerReportDownload(url: string, filename: string) {
  const token = getToken();
  const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objUrl);
}

const NeonTpoLogo: React.FC<{ active?: boolean }> = ({ active }) => (
  <span
    className={`relative w-8 h-8 rounded-full flex items-center justify-center shrink-0 bg-[#070B14] border ${
      active
        ? 'border-cyan-400 shadow-[0_0_16px_rgba(91,155,243,0.85),0_0_28px_color-mix(in_srgb,var(--brand)_55%,transparent)]'
        : 'border-cyan-400/70 shadow-[0_0_10px_rgba(91,155,243,0.55)]'
    }`}
  >
    <svg viewBox="0 0 36 36" className="w-6 h-6">
      <defs>
        <linearGradient id="tpoNeonGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="var(--accent)" />
          <stop offset="50%" stopColor="var(--brand)" />
          <stop offset="100%" stopColor="#34D399" />
        </linearGradient>
      </defs>
      <circle cx="18" cy="18" r="15" fill="none" stroke="url(#tpoNeonGrad)" strokeWidth="2.2" />
      <text
        x="18"
        y="21.5"
        textAnchor="middle"
        fontSize="9.5"
        fontWeight="700"
        fill="url(#tpoNeonGrad)"
        fontFamily="Roboto, Arial, sans-serif"
        letterSpacing="0.5"
      >
        TPO
      </text>
    </svg>
  </span>
);

export const VoiceCommandWidget: React.FC<Props> = ({
  role,
  navItems,
  onNavigate,
  onSetDarkMode,
  onToggleDarkMode,
  onOpenSupport,
  onOpenSettings,
  onToggleNotifications,
  onLogout,
}) => {
  const [open, setOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [awake, setAwake] = useState(false); // true when active via click or "hey tp"
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(true);
  const [transcript, setTranscript] = useState('');
  const [feedback, setFeedback] = useState('Say "Hey TP" or click to start.');
  const [manualCmd, setManualCmd] = useState('');

  const recognitionRef = useRef<any>(null);
  const listeningRef = useRef(false);
  const awakeRef = useRef(false);
  const speakingUntilRef = useRef(0);

  awakeRef.current = awake;

  const speak = useCallback(
    (msg: string) => {
      setFeedback(msg);
      if (!voiceReplyEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        speakingUntilRef.current = Date.now() + Math.min(2200, Math.max(800, msg.length * 45));
        const utter = new SpeechSynthesisUtterance(msg);
        utter.rate = 1.08;
        utter.pitch = 1.0;
        utter.onend = () => {
          speakingUntilRef.current = Date.now() + 150;
        };
        window.speechSynthesis.speak(utter);
      } catch {
        // Ignore speech synthesis errors
      }
    },
    [voiceReplyEnabled]
  );

  const stopSession = useCallback(
    (sayBye = true) => {
      listeningRef.current = false;
      awakeRef.current = false;
      setListening(false);
      setAwake(false);
      setOpen(false);
      try {
        recognitionRef.current?.stop?.();
      } catch {}
      if (sayBye) {
        speak('Goodbye! Say Hey TP or click TPO Assistant whenever you need me.');
      }
    },
    [speak]
  );

  const executeCommand = useCallback(
    async (rawText: string) => {
      const cmd = rawText.trim().toLowerCase();
      if (!cmd) return;

      // Wake-word detection
      const isWake = /\b(hey\s*t\s*p\s*o?|hi\s*t\s*p\s*o?|hello\s*t\s*p\s*o?)\b/i.test(cmd);
      const isBye = /\b(bye\s*t\s*p\s*o?|goodbye\s*t\s*p\s*o?|stop\s*listening|close\s*assistant)\b/i.test(cmd);

      if (isBye) {
        setTranscript(rawText.trim());
        stopSession(true);
        return;
      }

      if (!awakeRef.current) {
        if (isWake) {
          awakeRef.current = true;
          setAwake(true);
          setOpen(true);
          setTranscript(rawText.trim());
          // Check if user also appended a command after "hey tp ..."
          const afterWake = cmd.replace(/^.*?\b(?:hey|hi|hello)\s*t\s*p\s*o?\b[,:\s]*/i, '').trim();
          if (!afterWake) {
            speak('Hello! How can I help you?');
            return;
          }
          // Fall through to execute the appended command
        } else {
          return; // Standby mode ignores background speech until "Hey TP"
        }
      }

      const effectiveCmd = cmd.replace(/^.*?\b(?:hey|hi|hello)\s*t\s*p\s*o?\b[,:\s]*/i, '').trim();
      if (!effectiveCmd) {
        speak('Hello! How can I help you?');
        return;
      }

      setTranscript(rawText.trim());

      // Helper to type dictated text into any focused React controlled <input> or <textarea>
      const typeIntoFocused = (textToType: string, append = true): boolean => {
        const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
        if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) return false;
        if (el.tagName === 'INPUT' && ['checkbox', 'radio', 'file', 'submit', 'button', 'date'].includes((el as HTMLInputElement).type)) {
          return false;
        }
        const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        const current = el.value || '';
        const nextVal = textToType === '' ? '' : append && current ? `${current} ${textToType}` : textToType;
        if (setter) {
          setter.call(el, nextVal);
        } else {
          el.value = nextVal;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      };

      // 0A. Voice Dictation into focused input/textarea
      const writeMatch = effectiveCmd.match(/^(?:write|type|dictate|enter|insert|fill)\s+(.+)$/i);
      if (writeMatch) {
        const rawDictated = rawText.trim().replace(/^.*?\b(?:write|type|dictate|enter|insert|fill)\s+/i, '').trim();
        if (typeIntoFocused(rawDictated, true)) {
          speak(`Typed ${rawDictated}`);
        } else {
          speak('Please click or focus an input box first, then say write followed by your text.');
        }
        return;
      }
      if (effectiveCmd === 'clear field' || effectiveCmd === 'clear input' || effectiveCmd === 'clear text') {
        if (typeIntoFocused('', false)) {
          speak('Cleared the focused field.');
        } else {
          speak('No input field is focused.');
        }
        return;
      }

      // 0B. Open Student Overview by student name / roll no / email
      const overviewMatch = effectiveCmd.match(
        /(?:open|show|see|view|check|get)\s+(?:the\s+)?(?:student\s+)?overview\s+(?:of|for)\s+(.+)$/i
      ) || effectiveCmd.match(/^(?:student\s+)?overview\s+(?:of|for)?\s*(.+)$/i);
      if (overviewMatch && overviewMatch[1]) {
        const stuQuery = overviewMatch[1].trim();
        onNavigate('directory');
        window.setTimeout(() => {
          window.dispatchEvent(new CustomEvent('cp-voice-action', { detail: { type: 'open_student_overview', query: stuQuery } }));
        }, 120);
        speak(`Opening student overview for ${stuQuery}.`);
        return;
      }

      // 1. Theme commands
      if (effectiveCmd.includes('dark mode') || effectiveCmd.includes('night mode')) {
        onSetDarkMode(true);
        speak('Dark mode enabled.');
        return;
      }
      if (effectiveCmd.includes('light mode') || effectiveCmd.includes('day mode')) {
        onSetDarkMode(false);
        speak('Light mode enabled.');
        return;
      }
      if (effectiveCmd.includes('toggle theme') || effectiveCmd.includes('switch theme')) {
        onToggleDarkMode();
        speak('Theme toggled.');
        return;
      }

      // 2. Global account / modal commands
      if (effectiveCmd.includes('sign out') || effectiveCmd.includes('log out') || effectiveCmd.includes('logout')) {
        speak('Signing you out now.');
        onLogout();
        return;
      }
      if (effectiveCmd.includes('portal settings') || effectiveCmd.includes('password') || effectiveCmd === 'settings') {
        onOpenSettings();
        speak('Opened portal settings.');
        return;
      }
      if (effectiveCmd.includes('notifications') || effectiveCmd.includes('alerts')) {
        onToggleNotifications();
        speak('Toggled notifications panel.');
        return;
      }
      if (effectiveCmd.includes('help') || effectiveCmd.includes('support ticket') || effectiveCmd.includes('ed assistant')) {
        onOpenSupport();
        speak('Opened Help and Support.');
        return;
      }

      // 3. Report & PDF/Excel download commands
      if (effectiveCmd.includes('download') || effectiveCmd.includes('export')) {
        try {
          if (effectiveCmd.includes('resume')) {
            await downloadFile('/api/student/resume/pdf', 'CampusProof_Resume.pdf');
            speak('Downloaded your resume PDF.');
            return;
          }
          if (effectiveCmd.includes('naac') || effectiveCmd.includes('nirf')) {
            await downloadFile('/api/reports/naac-pdf', 'NAAC_NIRF_Report.pdf');
            speak('Downloaded NAAC NIRF PDF report.');
            return;
          }
          if (effectiveCmd.includes('monthly') && (effectiveCmd.includes('excel') || effectiveCmd.includes('csv'))) {
            await triggerReportDownload(`/api/tnp/reports/consolidated?scope=monthly&academicYear=${academicYearOf()}&format=csv`, `Placement_Monthly_${academicYearOf()}.csv`);
            speak('Downloaded monthly placement Excel report.');
            return;
          }
          if (effectiveCmd.includes('monthly')) {
            await triggerReportDownload(`/api/tnp/reports/consolidated?scope=monthly&academicYear=${academicYearOf()}&format=pdf`, `Placement_Monthly_${academicYearOf()}.pdf`);
            speak('Downloaded monthly placement PDF report.');
            return;
          }
          if (effectiveCmd.includes('excel') || effectiveCmd.includes('csv')) {
            await triggerReportDownload(`/api/tnp/reports/consolidated?scope=annual&academicYear=${academicYearOf()}&format=csv`, `Placement_Annual_${academicYearOf()}.csv`);
            speak('Downloaded annual placement Excel report.');
            return;
          }
          await triggerReportDownload(`/api/tnp/reports/consolidated?scope=annual&academicYear=${academicYearOf()}&format=pdf`, `Placement_Annual_${academicYearOf()}.pdf`);
          speak('Downloaded annual placement PDF report.');
          return;
        } catch (err: any) {
          speak(err?.message || 'Could not download the requested report.');
          return;
        }
      }

      // 4. Refresh & in-page filter / action commands
      if (effectiveCmd === 'refresh' || effectiveCmd.includes('reload data') || effectiveCmd.includes('refresh data')) {
        window.dispatchEvent(new CustomEvent('cp-voice-action', { detail: { type: 'refresh' } }));
        speak('Data refreshed.');
        return;
      }
      if (effectiveCmd.includes('add student')) {
        onNavigate('directory');
        window.dispatchEvent(new CustomEvent('cp-voice-action', { detail: { type: 'open_add_student' } }));
        speak('Opened Student Directory and Add Student form.');
        return;
      }
      if (effectiveCmd.includes('filter') || effectiveCmd.includes('search ')) {
        const deptMatch = ['cse', 'it', 'aids', 'extc', 'all'].find((d) => new RegExp(`\\b${d}\\b`).test(effectiveCmd));
        const divMatch = effectiveCmd.match(/\bdiv(?:ision)?\s*([abc])\b/);
        const yearMatch = effectiveCmd.match(/\b(202[5-8])\b/);
        const searchMatch = effectiveCmd.match(/search\s+(.+)$/);
        if (effectiveCmd.includes('clear filter')) {
          window.dispatchEvent(new CustomEvent('cp-voice-action', { detail: { type: 'clear_filters' } }));
          speak('Cleared all student directory filters.');
          return;
        }
        onNavigate('directory');
        window.dispatchEvent(
          new CustomEvent('cp-voice-action', {
            detail: {
              type: 'filter_students',
              department: deptMatch ? (deptMatch === 'all' ? 'All' : deptMatch.toUpperCase()) : undefined,
              division: divMatch ? divMatch[1].toUpperCase() : undefined,
              year: yearMatch ? yearMatch[1] : undefined,
              search: searchMatch ? searchMatch[1].trim() : undefined,
            },
          })
        );
        speak('Applied student directory filter.');
        return;
      }

      // 5. Navigation matching
      const cleaned = effectiveCmd
        .replace(/^(please|can you|open|go to|show|navigate to|view|launch|start|switch to)\s+/i, '')
        .trim();

      let bestMatch: NavItem | null = null;
      let bestScore = 0;

      for (const item of navItems) {
        const lbl = item.label.toLowerCase();
        const id = item.id.toLowerCase().replace(/_/g, ' ');
        const syns = SYNONYMS[item.id] || [];

        if (lbl === cleaned || id === cleaned || syns.includes(cleaned)) {
          bestMatch = item;
          bestScore = 100;
          break;
        }
        if (
          lbl.includes(cleaned) ||
          cleaned.includes(lbl) ||
          id.includes(cleaned) ||
          syns.some((s) => cleaned.includes(s) || s.includes(cleaned))
        ) {
          if (70 > bestScore) {
            bestScore = 70;
            bestMatch = item;
          }
        } else {
          const words = cleaned.split(/\s+/).filter((w) => w.length > 2);
          const hits = words.filter((w) => lbl.includes(w) || id.includes(w) || syns.some((s) => s.includes(w))).length;
          if (hits > 0 && hits * 22 > bestScore) {
            bestScore = hits * 22;
            bestMatch = item;
          }
        }
      }

      if (bestMatch) {
        onNavigate(bestMatch.id);
        speak(`Opened ${bestMatch.label}.`);
        return;
      }

      // If user is currently focused inside an input/textarea (excluding the assistant's own input), dictate directly
      const activeEl = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') &&
        !activeEl.dataset.voiceWidgetInput &&
        typeIntoFocused(rawText.trim(), true)
      ) {
        speak(`Typed ${rawText.trim()}`);
        return;
      }

      speak(`I heard "${rawText.trim()}", but no matching action was found.`);
    },
    [navItems, onLogout, onNavigate, onOpenSettings, onOpenSupport, onSetDarkMode, onToggleDarkMode, onToggleNotifications, speak, stopSession]
  );

  const executeRef = useRef(executeCommand);
  executeRef.current = executeCommand;

  const startContinuousMic = useCallback(
    (activateImmediately: boolean) => {
      const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SpeechRec) {
        setOpen(true);
        setAwake(true);
        awakeRef.current = true;
        speak('Hello! How can I help you? Type any command below.');
        return;
      }

      if (activateImmediately) {
        setOpen(true);
        setAwake(true);
        awakeRef.current = true;
        speak('Hello! How can I help you?');
      }

      if (listeningRef.current) return;
      listeningRef.current = true;
      setListening(true);

      const rec = new SpeechRec();
      rec.lang = 'en-US';
      rec.continuous = true;
      rec.interimResults = false;
      rec.maxAlternatives = 1;

      rec.onresult = (event: any) => {
        if (Date.now() < speakingUntilRef.current) return; // Ignore assistant's own voice output
        const last = event.results?.[event.results.length - 1];
        if (!last || !last.isFinal) return;
        const text = last[0]?.transcript || '';
        if (text) void executeRef.current(text);
      };

      rec.onerror = (err: any) => {
        if (err?.error === 'not-allowed' || err?.error === 'service-not-allowed') {
          listeningRef.current = false;
          setListening(false);
          setFeedback('Microphone permission denied. Type a command below.');
        }
      };

      rec.onend = () => {
        // Keep listening continuously until explicitly closed or "bye tp"
        if (listeningRef.current) {
          window.setTimeout(() => {
            if (listeningRef.current) {
              try {
                rec.start();
              } catch {}
            }
          }, 250);
        } else {
          setListening(false);
        }
      };

      recognitionRef.current = rec;
      try {
        rec.start();
      } catch {}
    },
    [speak]
  );

  const handleToggleAssistant = () => {
    if (open && awake) {
      stopSession(false);
    } else {
      startContinuousMic(true);
    }
  };

  useEffect(() => {
    return () => {
      listeningRef.current = false;
      try {
        recognitionRef.current?.stop?.();
      } catch {}
    };
  }, []);

  const posClass = role === 'student' ? 'bottom-20 right-5' : 'bottom-5 right-5';

  return (
    <div className={`fixed ${posClass} z-50 flex flex-col items-end gap-2`}>
      {open && (
        <div className="w-80 rounded-2xl glass-card p-3.5 shadow-2xl space-y-2.5 border border-cyan-400/30">
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold text-[#17151B] flex items-center gap-2">
              <NeonTpoLogo active={listening && awake} />
              <div>
                <div>TPO Voice Assistant</div>
                <div className="text-[10px] font-normal text-[#6A6158]">
                  {listening ? 'Listening continuously • Say "Bye TP" to stop' : 'Ready'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setVoiceReplyEnabled((v) => !v)}
                aria-label={voiceReplyEnabled ? 'Mute voice replies' : 'Enable voice replies'}
                title={voiceReplyEnabled ? 'Mute voice replies' : 'Enable voice replies'}
                className="min-h-11 min-w-11 text-[#6A6158] hover:text-[#17151B] cursor-pointer"
              >
                {voiceReplyEnabled ? <Volume2 className="w-3.5 h-3.5 text-brand-accent-ink" /> : <VolumeX className="w-3.5 h-3.5" />}
              </button>
              <button onClick={() => stopSession(false)} aria-label="Close voice assistant" className="min-h-11 min-w-11 text-[#6A6158] hover:text-[#17151B] cursor-pointer">
                <X aria-hidden="true" className="w-4 h-4" />
              </button>
            </div>
          </div>

          {transcript && (
            <div aria-live="polite" aria-atomic="true" className="text-[11px] px-2.5 py-1.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] text-[#4A433C]">
              Heard: <strong>&ldquo;{transcript}&rdquo;</strong>
            </div>
          )}

          {feedback && (
            <div role="status" aria-live="polite" className="text-[11px] text-brand-accent-ink font-medium flex items-start gap-1.5">
              <Volume2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{feedback}</span>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              awakeRef.current = true;
              setAwake(true);
              void executeCommand(manualCmd);
              setManualCmd('');
            }}
            className="flex gap-1.5"
          >
            <input
              type="text"
              data-voice-widget-input="true"
              placeholder='Say or type command ("bye tp" to close)...'
              value={manualCmd}
              onChange={(e) => setManualCmd(e.target.value)}
              className="flex-1 px-2.5 py-1.5 rounded-xl text-xs border border-[#DFD7C8]"
            />
            <button
              type="submit"
              aria-label="Send voice command"
              className="px-2.5 py-1.5 rounded-xl bg-brand text-brand-on text-xs cursor-pointer"
            >
              <Send aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      )}

      {/* Single Unified Neon TPO Assistant Button */}
      <button
        onClick={handleToggleAssistant}
        title='Click to open TPO Assistant (or say "Hey TP" / "Bye TP")'
        className={`px-3.5 py-2 rounded-full shadow-2xl flex items-center gap-2.5 text-xs font-bold cursor-pointer transition border ${
          listening && awake
            ? 'bg-[#090F1D] text-cyan-200 border-cyan-400 shadow-[0_0_20px_rgba(91,155,243,0.45)]'
            : 'bg-[#17151B] dark:bg-[#0B1221] text-white border-cyan-400/40 hover:scale-105'
        }`}
      >
        <NeonTpoLogo active={listening && awake} />
        <span>{listening && awake ? 'Listening...' : 'TPO Assistant'}</span>
        {listening && awake ? <Mic className="w-3.5 h-3.5 text-cyan-400 animate-pulse" /> : <MicOff className="w-3.5 h-3.5 opacity-70" />}
      </button>
    </div>
  );
};
