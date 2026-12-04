import React, { useRef, useState } from 'react';
import {
  ShieldCheck,
  ArrowRight,
  UserPlus,
  LogIn,
  GitBranch,
  FileCheck2,
  Mic,
  Sparkles,
  Building2,
  ClipboardCheck,
  CheckCircle2,
  Play,
  Pause,
  RotateCcw,
} from 'lucide-react';

interface Props {
  onGetStarted: (mode: 'login' | 'register') => void;
}

export const LandingPage: React.FC<Props> = ({ onGetStarted }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [paused, setPaused] = useState(false);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play();
      setPaused(false);
    } else {
      v.pause();
      setPaused(true);
    }
  };

  const replayVideo = () => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = 0;
    v.play();
    setPaused(false);
  };

  return (
    <div className="min-h-screen bg-[#F3EFE7] text-[#17151B] flex flex-col">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 bg-[#FFFAF4]/95 backdrop-blur border-b border-[#DFD7C8]">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#F05A28] flex items-center justify-center shadow-sm">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="text-base font-extrabold tracking-tight text-[#17151B]">
                CampusProof <span className="text-[#F05A28]">IQ</span>
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#BF3B0B]">
                From Claim to Proof
              </div>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-xs font-semibold text-[#4A433C]">
            <a href="#proof-flow" className="hover:text-[#BF3B0B] transition">
              Proof Engine
            </a>
            <a href="#capabilities" className="hover:text-[#BF3B0B] transition">
              AI &amp; GitHub Verification
            </a>
            <a href="#portals" className="hover:text-[#BF3B0B] transition">
              8 Role Portals
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onGetStarted('register')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F3EFE7] hover:bg-[#EAE3D5] border border-[#CFC4B2] text-xs font-semibold text-[#17151B] transition cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5 text-[#BF3B0B]" />
              Student Register
            </button>
            <button
              type="button"
              onClick={() => onGetStarted('login')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F05A28] hover:bg-[#D94A1A] text-white text-xs font-semibold shadow-sm transition cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              Sign In
            </button>
          </div>
        </div>
      </header>

      {/* Main Hero with scene 11.mp4 */}
      <main className="flex-1">
        <section className="max-w-7xl mx-auto px-4 sm:px-8 pt-8 pb-12 lg:pt-12 lg:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            {/* Hero Video Showcase */}
            <div className="lg:col-span-7">
              <div className="relative rounded-3xl overflow-hidden bg-[#FFFAF4] border border-[#DFD7C8] shadow-xl">
                <video
                  ref={videoRef}
                  src="/landing-hero.mp4"
                  autoPlay
                  loop
                  muted
                  playsInline
                  className="w-full h-auto block object-cover"
                />
                <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={togglePlay}
                    title={paused ? 'Play animation' : 'Pause animation'}
                    className="px-2.5 py-1.5 rounded-lg bg-[#17151B]/80 hover:bg-[#17151B] text-[#FFFAF4] text-[11px] font-medium flex items-center gap-1 backdrop-blur cursor-pointer"
                  >
                    {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                    {paused ? 'Play' : 'Pause'}
                  </button>
                  <button
                    type="button"
                    onClick={replayVideo}
                    title="Replay"
                    className="p-1.5 rounded-lg bg-[#17151B]/80 hover:bg-[#17151B] text-[#FFFAF4] backdrop-blur cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Hero Editorial Copy + Primary Actions */}
            <div className="lg:col-span-5 space-y-5">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#1F7A4D]/12 border border-[#1F7A4D]/35 text-[#1F7A4D] text-xs font-semibold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Verified Campus Placement Intelligence
              </div>

              <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-extrabold tracking-tight text-[#17151B] leading-[1.12]">
                Connecting Students, Colleges &amp; Recruiters{' '}
                <span className="text-[#F05A28]">From Claim to Proof.</span>
              </h1>

              <p className="text-sm sm:text-base text-[#4A433C] leading-relaxed">
                Replace unverified resume buzzwords with evidence-backed skill ledgers, live GitHub{' '}
                <code className="px-1.5 py-0.5 rounded bg-[#FFFAF4] border border-[#DFD7C8] text-[#BF3B0B] text-xs">
                  main
                </code>{' '}
                branch verification, mock drives, document verification, Groq AI resumes, and a Deepgram voice consultant.
              </p>

              <div className="flex flex-wrap gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onGetStarted('login')}
                  className="px-6 py-3 rounded-xl bg-[#F05A28] hover:bg-[#D94A1A] text-white text-sm font-bold flex items-center gap-2 shadow-sm transition cursor-pointer"
                >
                  Enter Platform (All 8 Roles)
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onGetStarted('register')}
                  className="px-5 py-3 rounded-xl bg-[#FFFAF4] hover:bg-[#EAE3D5] border border-[#CFC4B2] text-[#17151B] text-sm font-semibold flex items-center gap-2 transition cursor-pointer"
                >
                  <UserPlus className="w-4 h-4 text-[#BF3B0B]" />
                  Student Self-Register
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2.5 pt-3 border-t border-[#DFD7C8] text-xs">
                <div className="p-3 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8]">
                  <div className="text-lg font-extrabold text-[#1F7A4D]">8 Portals</div>
                  <div className="text-[#6A6158] text-[11px]">Role &amp; tenant scoped</div>
                </div>
                <div className="p-3 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8]">
                  <div className="text-lg font-extrabold text-[#F05A28]">GitHub Live</div>
                  <div className="text-[#6A6158] text-[11px]">Commits &amp; languages</div>
                </div>
                <div className="p-3 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8]">
                  <div className="text-lg font-extrabold text-[#17151B]">Groq + Voice</div>
                  <div className="text-[#6A6158] text-[11px]">ATS &amp; Deepgram AI</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Proof Lifecycle Strip */}
        <section id="proof-flow" className="bg-[#17151B] text-[#FFFAF4] py-10 border-y border-[#2E2A34]">
          <div className="max-w-7xl mx-auto px-4 sm:px-8 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-[#F05A28]">
                  Evidence-Gated Skill Ledger
                </div>
                <h2 className="text-xl font-extrabold text-[#FFFAF4]">
                  Zero Unverified Claims Across Campus Hiring
                </h2>
              </div>
              <span className="px-3 py-1 rounded-full bg-[#1F7A4D]/25 border border-[#1F7A4D]/50 text-[#7EE2AD] text-xs font-semibold">
                India DPDP Act 2023 • ESCO / O*NET / NSQF
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              {[
                ['1. Claimed', 'Resume or student self-entry'],
                ['2. Observed', 'Code, lab, or mock round telemetry'],
                ['3. Evidence-Linked', 'Certificates, PDFs & GitHub URLs'],
                ['4. Verified', 'Approved by T&P / College Admin / Mentor'],
                ['5. Audited', 'Immutable verification trail & NAAC PDF'],
              ].map(([stage, desc], idx) => (
                <div
                  key={stage}
                  className={`p-3.5 rounded-2xl border ${
                    idx === 3
                      ? 'bg-[#1F7A4D]/20 border-[#1F7A4D]/60'
                      : 'bg-[#211E26] border-[#342F3B]'
                  }`}
                >
                  <div className={`font-bold ${idx === 3 ? 'text-[#7EE2AD]' : 'text-[#F05A28]'}`}>
                    {stage}
                  </div>
                  <div className="text-[#C7BFB5] mt-1">{desc}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Core Capabilities */}
        <section id="capabilities" className="max-w-7xl mx-auto px-4 sm:px-8 py-12 space-y-6">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-[#BF3B0B]">
              Platform Capabilities
            </div>
            <h2 className="text-2xl font-extrabold text-[#17151B]">
              Built for Placements, Accreditation &amp; Auditable Hiring
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                icon: GitBranch,
                color: 'text-[#1F7A4D]',
                bg: 'bg-[#1F7A4D]/10 border-[#1F7A4D]/30',
                title: 'GitHub Live Verification',
                desc: 'Inspects repository contributors, language breakdown %, name-wise commits, and top main-branch committer.',
              },
              {
                icon: FileCheck2,
                color: 'text-[#BF3B0B]',
                bg: 'bg-[#F05A28]/10 border-[#F05A28]/30',
                title: 'Document & Cert Review',
                desc: 'Students upload resumes, certificates & marksheets; College Admin and T&P Office preview and verify or reject.',
              },
              {
                icon: ClipboardCheck,
                color: 'text-[#1F7A4D]',
                bg: 'bg-[#1F7A4D]/10 border-[#1F7A4D]/30',
                title: 'Configurable Mock Drives',
                desc: 'College Administrators configure 1–8 rounds per mock drive and students register directly from their portal.',
              },
              {
                icon: Mic,
                color: 'text-[#BF3B0B]',
                bg: 'bg-[#F05A28]/10 border-[#F05A28]/30',
                title: 'Groq AI + Deepgram Voice',
                desc: 'Dual Groq API keys power ATS Resume Enhancement & Study Chatbot alongside the Deepgram Voice Consultant.',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2.5"
                >
                  <div className={`w-9 h-9 rounded-xl border flex items-center justify-center ${item.bg}`}>
                    <Icon className={`w-4 h-4 ${item.color}`} />
                  </div>
                  <div className="text-sm font-bold text-[#17151B]">{item.title}</div>
                  <p className="text-xs text-[#524B44] leading-relaxed">{item.desc}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* 8 Role Portals */}
        <section id="portals" className="max-w-7xl mx-auto px-4 sm:px-8 pb-14 space-y-5">
          <div className="p-6 rounded-3xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-[#BF3B0B] flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5" /> Multi-Tenant Role Architecture
                </div>
                <h3 className="text-xl font-extrabold text-[#17151B]">
                  8 Role-Specific Portals With Strict College Isolation
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onGetStarted('login')}
                className="px-4 py-2 rounded-xl bg-[#1F7A4D] hover:bg-[#17613C] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" /> Try 1-Click Demo Accounts
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              {[
                ['Student', 'Profile, Groq ATS Resume, Evidence Upload, Mock Drives & Voice AI'],
                ['T&P Officer', 'Verification Queue, AI Overrides, Eligibility Rules & Bulk Mail'],
                ['College Admin', 'Mock Drive Round Builder, Document Verification & Account Control'],
                ['University Admin', 'Cross-College Placed vs Unplaced Graphs & Tap-to-Drill KPIs'],
                ['Dept Coordinator', 'Branch Skill Heatmaps, Drive Participation & At-Risk Support'],
                ['Mentor / Assessor', 'GitHub Commit Walkthroughs & Competency Rubric Attestation'],
                ['Recruiter', 'Proof-Verified Candidate Search, Shortlisting & Drive Scheduling'],
                ['Main Admin', 'Platform Health, Neon PostgreSQL Status, Connectors & Audit Trail'],
              ].map(([role, summary]) => (
                <div key={role} className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                  <div className="font-bold text-[#17151B]">{role}</div>
                  <div className="text-[#6A6158] text-[11px] mt-1">{summary}</div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="bg-[#FFFAF4] border-t border-[#DFD7C8] py-5">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 flex flex-wrap items-center justify-between gap-3 text-xs text-[#6A6158]">
          <span>
            <strong className="text-[#17151B]">CampusProof IQ</strong> — From Claim to Proof.
          </span>
          <button
            type="button"
            onClick={() => onGetStarted('login')}
            className="text-[#BF3B0B] font-semibold hover:underline cursor-pointer"
          >
            Go to Portal Sign In →
          </button>
        </div>
      </footer>
    </div>
  );
};
