export type UserRole =
  | 'student'
  | 'tnp_officer'
  | 'dept_coordinator'
  | 'college_admin'
  | 'university_admin'
  | 'mentor'
  | 'recruiter'
  | 'main_admin';

export interface CollegeInfo {
  id: number;
  name: string;
  code: string;
  city?: string;
  tier?: string;
}

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  collegeId: number | null;
  universityId: number | null;
  department: string | null;
  mfaEnabled?: boolean;
  college?: CollegeInfo | null;
}

export interface NotificationItem {
  id: number;
  title: string;
  message: string;
  category: string;
  is_read: boolean;
  created_at: string;
}

export interface GitHubAnalysis {
  live: boolean;
  fallbackReason?: string;
  repoUrl: string;
  fullName: string;
  ownerUsername: string;
  studentUsername: string;
  defaultBranch: string;
  description: string;
  stars: number;
  forks: number;
  totalMembers: number;
  languages: { name: string; bytes: number; percentage: number }[];
  studentLanguagesUsed: string[];
  nameWiseCommits: {
    name: string;
    username: string;
    avatarUrl?: string;
    totalCommits: number;
    mainBranchCommits: number;
  }[];
  topMainBranchCommitter: {
    name: string;
    username: string;
    mainBranchCommits: number;
    totalCommits: number;
  };
  studentContributionPercent: number;
  mappedSkills: string[];
  complexityRating: string;
  overview: string;
  analyzedAt: string;
}
