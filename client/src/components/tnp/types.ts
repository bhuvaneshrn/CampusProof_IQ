export interface TnpWorkspace {
  college?: {
    id?: number;
    name?: string;
    code?: string;
    domain?: string;
  };
  kpis: Record<string, any>;
  namedKpis?: Array<{
    key: string;
    label: string;
    value: any;
    unit?: string;
    definition?: string;
    reason?: string;
  }>;
  branchBreakdown: Array<Record<string, any>>;
  placementFunnel?: {
    eligible: number;
    eligibleStudentIds?: number[];
    applied: number;
    shortlisted: number;
    interviewed: number;
    offered: number;
    joined: number;
  };
  evidenceSummary?: {
    total: number;
    pending: number;
    needsInfo: number;
    verified: number;
    rejected: number;
  };
  consentSummary?: {
    total: number;
    recruiterVisible: number;
    aiEnabled: number;
    withdrawnCount: number;
  };
  students: Array<Record<string, any>>;
  evidence: Array<Record<string, any>>;
  resumeNameFlags?: Array<Record<string, any>>;
  aiApprovals: Array<Record<string, any>>;
  policies: Array<Record<string, any>>;
  drives: Array<Record<string, any>>;
  appeals: Array<Record<string, any>>;
  mockDrives: Array<Record<string, any>>;
  mockInterviewTests: Array<Record<string, any>>;
  bulkMails: Array<Record<string, any>>;
  recruiters: Array<Record<string, any>>;
  applications: Array<Record<string, any>>;
  auditLogs: Array<Record<string, any>>;
  fairness: Record<string, any>;
  cohortHeatmap: Array<Record<string, any>>;
  supportSignals: Array<Record<string, any>>;
}

export interface TnpCommonProps {
  workspace: TnpWorkspace;
  onRefresh: () => void | Promise<void>;
  onNavigate: (tabId: string) => void;
  showToast: (msg: string, isError?: boolean) => void;
}
