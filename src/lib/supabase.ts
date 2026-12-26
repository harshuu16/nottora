import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { 
  DbCollege,
  DbBranch,
  DbSemester,
  DbClass, 
  DbSubject, 
  DbMaterial, 
  Subject, 
  Material, 
  MaterialCategory,
  CreateSubjectInput,
  CreateMaterialInput
} from '../types';
import { 
  SUBJECTS as FALLBACK_SUBJECTS, 
  ALL_MATERIALS as FALLBACK_MATERIALS, 
  ACADEMIC_SESSION_DISPLAY,
  CANONICAL_SEMESTER_1_MAP,
  MASTER_SUBJECTS,
  getCurriculumSubjects,
  getCanonicalMasterSubject,
  resolveSubjectIdentifier,
  getCanonicalSubject,
  materialBelongsToSubject
} from '../data/academicData';

// Validate standard UUID strings (PostgreSQL uuid type)
export function isValidUuid(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
}

// Escape characters that break PostgREST filter syntax inside .or() expressions
function sanitizePostgrestValue(val: string): string {
  return val.replace(/[,()*%\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Clean and normalize environment variable values
function cleanEnvString(val: unknown): string {
  if (typeof val !== 'string') return '';
  let trimmed = val.trim();
  // Strip outer quotes if wrapped
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  // If the secret value contains a leading env assignment (e.g., "VARIABLE_NAME=actual_key"), extract the actual key
  const envAssignMatch = trimmed.match(/^[A-Z][A-Z0-9_]*=(.+)$/);
  if (envAssignMatch) {
    trimmed = envAssignMatch[1].trim();
  }
  return trimmed;
}

// Safely access environment variable across Vite client and Node/test environments
function getEnvValue(key: string): string {
  try {
    if (typeof import.meta !== 'undefined' && (import.meta as any)?.env && (import.meta as any).env[key]) {
      return (import.meta as any).env[key];
    }
  } catch {
    // ignore
  }
  try {
    if (typeof process !== 'undefined' && process.env && process.env[key]) {
      return process.env[key];
    }
  } catch {
    // ignore
  }
  return '';
}

// 1. Supabase Project URL (primary: VITE_SUPABASE_URL)
const rawSupabaseUrl = 
  getEnvValue('VITE_SUPABASE_URL') || 
  getEnvValue('NEXT_PUBLIC_SUPABASE_URL') || 
  getEnvValue('SUPABASE_URL') || 
  '';

export const supabaseUrl: string = cleanEnvString(rawSupabaseUrl);

// 2. Supabase Anon / Publishable Key (primary: VITE_SUPABASE_ANON_KEY)
// Normalizes across VITE_SUPABASE_ANON_KEY, VITE_SUPABASE_PUBLISHABLE_KEY, and NEXT_PUBLIC_ aliases
const rawSupabaseAnonKey = 
  getEnvValue('VITE_SUPABASE_ANON_KEY') || 
  getEnvValue('VITE_SUPABASE_PUBLISHABLE_KEY') || 
  getEnvValue('NEXT_PUBLIC_SUPABASE_ANON_KEY') || 
  getEnvValue('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') || 
  getEnvValue('SUPABASE_ANON_KEY') || 
  '';

export const supabaseAnonKey: string = cleanEnvString(rawSupabaseAnonKey);

/**
 * Check whether Supabase environment variables are properly configured.
 * Validates that the public key is actually present (not a variable name or placeholder).
 */
export const isSupabaseConfigured = (): boolean => {
  if (!supabaseUrl || !supabaseAnonKey) {
    return false;
  }

  // Must not be a placeholder or variable name
  if (
    supabaseUrl.includes('YOUR_') || 
    supabaseAnonKey.includes('YOUR_') ||
    supabaseAnonKey.startsWith('NEXT_PUBLIC_') ||
    supabaseAnonKey.startsWith('VITE_') ||
    supabaseAnonKey.endsWith('=')
  ) {
    return false;
  }

  // Valid Supabase public keys are either modern publishable keys (sb_publishable_... / sb_...)
  // or standard JWT anon keys (eyJ...)
  const isPublishableKey = supabaseAnonKey.startsWith('sb_publishable_') || supabaseAnonKey.startsWith('sb_');
  const isJwtAnonKey = supabaseAnonKey.startsWith('eyJ') && supabaseAnonKey.includes('.');
  const isGenericValidKey = supabaseAnonKey.length >= 25 && !supabaseAnonKey.includes(' ');

  const isValidKey = isPublishableKey || isJwtAnonKey || isGenericValidKey;
  const isValidUrl = supabaseUrl.startsWith('https://') && supabaseUrl.includes('.supabase.co');

  return Boolean(isValidUrl && isValidKey);
};

// Singleton Supabase client (only created if configured with valid key)
let supabaseInstance: SupabaseClient | null = null;
let hasReportedInvalidKey = false;

function handleSupabaseApiError(context: string, errMessage?: string): void {
  if (!errMessage) return;
  if (errMessage.toLowerCase().includes('invalid api key') || errMessage.toLowerCase().includes('jwt')) {
    if (!hasReportedInvalidKey) {
      console.warn(`[Supabase Config Notice] VITE_SUPABASE_ANON_KEY is not an active public/anon key. Gracefully serving default academic curriculum.`);
      hasReportedInvalidKey = true;
    }
    supabaseInstance = null;
  } else {
    console.warn(`[Supabase ${context}]`, errMessage);
  }
}

export const getSupabase = (): SupabaseClient | null => {
  if (!isSupabaseConfigured()) {
    return null;
  }
  if (!supabaseInstance && supabaseUrl && supabaseAnonKey) {
    try {
      supabaseInstance = createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
        },
      });
    } catch (e) {
      console.warn('[Supabase client init error]', e);
      return null;
    }
  }
  return supabaseInstance;
};

// Storage Bucket constant for PDF academic files
export const MATERIALS_STORAGE_BUCKET = 'materials';

// ==============================================================================
// STORAGE UTILITIES (Upload, Retrieve, Download)
// ==============================================================================

/**
 * Upload a PDF file to the Supabase Storage 'materials' bucket.
 * Returns public URL and saved file name.
 */
export async function uploadMaterialPdf(
  file: File | Blob, 
  options?: string | {
    collegeSlug?: string;
    branchSlug?: string;
    yearSlug?: string;
    semesterSlug?: string;
    subjectSlug?: string;
    category?: MaterialCategory;
    desiredFileName?: string;
  }
): Promise<{ fileUrl: string; fileName: string; filePath: string }> {
  const client = getSupabase();
  const optionsObj = typeof options === 'string' ? { desiredFileName: options } : options;
  const rawName = optionsObj?.desiredFileName || (file instanceof File ? file.name : `material_${Date.now()}.pdf`);
  const sanitizedName = rawName.replace(/[^a-zA-Z0-9_.-]/g, '_');
  
  // Structured hierarchical storage path:
  // college/branch/year/semester/subject/category/file.ext
  const collegeSlug = optionsObj?.collegeSlug || 'poornima-college-of-engineering';
  const branchSlug = optionsObj?.branchSlug || 'btech-cse';
  const yearSlug = optionsObj?.yearSlug || '1st-year';
  const semesterSlug = optionsObj?.semesterSlug || 'sem-1';
  const subjectSlug = optionsObj?.subjectSlug || 'general';
  const category = optionsObj?.category || 'notes';

  const ext = sanitizedName.split('.').pop()?.toLowerCase() || 'pdf';
  const contentType = file instanceof File && file.type 
    ? file.type 
    : ext === 'pdf' 
      ? 'application/pdf' 
      : ext === 'docx' 
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' 
        : ext === 'zip' 
          ? 'application/zip' 
          : 'application/octet-stream';

  const filePath = `colleges/${collegeSlug}/${branchSlug}/${yearSlug}/${semesterSlug}/${subjectSlug}/${category}/${Date.now()}_${sanitizedName}`;

  if (!client) {
    // Graceful offline/local mode: create an object URL
    console.info('[Supabase Storage] Supabase credentials not configured, creating local object URL');
    const localUrl = URL.createObjectURL(file);
    return { fileUrl: localUrl, fileName: sanitizedName, filePath };
  }

  const { data, error } = await client.storage
    .from(MATERIALS_STORAGE_BUCKET)
    .upload(filePath, file, {
      contentType,
      upsert: true,
    });

  if (error) {
    console.error('[Supabase Storage Upload Error]', error);
    throw error;
  }

  // Because the storage bucket is private, use a signed URL (never getPublicUrl)
  const { data: signedData, error: signedErr } = await client.storage
    .from(MATERIALS_STORAGE_BUCKET)
    .createSignedUrl(data.path, 60 * 60 * 24 * 7); // 7-day initial signed URL

  if (signedErr) {
    console.warn('[Supabase createSignedUrl upload notice]:', signedErr.message);
  }

  return {
    fileUrl: signedData?.signedUrl || data.path,
    fileName: sanitizedName,
    filePath: data.path,
  };
}

export const uploadMaterialFile = uploadMaterialPdf;

/**
 * Checks whether a signed Supabase storage URL has an expired token.
 */
export function isTokenExpired(urlStr?: string): boolean {
  if (!urlStr || !urlStr.includes('token=')) return false;
  try {
    const tokenPart = urlStr.split('token=')[1].split('&')[0];
    const parts = tokenPart.split('.');
    if (parts.length < 2) return true;
    let base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) {
      base64 += '=';
    }
    const jsonStr = typeof atob !== 'undefined' 
      ? atob(base64) 
      : Buffer.from(base64, 'base64').toString('utf-8');
    const payload = JSON.parse(jsonStr);
    const now = Math.floor(Date.now() / 1000);
    return typeof payload.exp === 'number' && payload.exp <= now + 60;
  } catch {
    return true;
  }
}

/**
 * Creates a temporary signed URL to download or open a file from the private 'materials' bucket.
 * Conforms strictly to private bucket security (never calls getPublicUrl).
 */
export async function getMaterialSignedUrl(
  filePathOrUrl: string, 
  expiresIn = 3600, 
  forceRefresh = false
): Promise<string> {
  const client = getSupabase();
  if (!client || !filePathOrUrl) {
    return filePathOrUrl || '';
  }

  // If already a blob/data URL, return as-is
  if (filePathOrUrl.startsWith('blob:') || filePathOrUrl.startsWith('data:')) {
    return filePathOrUrl;
  }

  const isFullHttpUrl = filePathOrUrl.startsWith('http://') || filePathOrUrl.startsWith('https://');

  // If URL has a signed token that is still fresh and valid and not forced to refresh, reuse it
  if (!forceRefresh && isFullHttpUrl && filePathOrUrl.includes('token=') && !isTokenExpired(filePathOrUrl)) {
    return filePathOrUrl;
  }

  // Extract clean storage path without query params or bucket prefix
  let path = filePathOrUrl.split('?')[0];
  if (path.includes('/storage/v1/object/')) {
    const parts = path.split('/storage/v1/object/');
    const afterObject = parts[1] || '';
    const subParts = afterObject.split('/');
    if (['public', 'authenticated', 'sign'].includes(subParts[0])) {
      subParts.shift();
    }
    if (subParts[0] === MATERIALS_STORAGE_BUCKET) {
      subParts.shift();
    }
    path = subParts.join('/');
  }
  path = path.replace(/^\/+/, '');

  try {
    const { data, error } = await client.storage
      .from(MATERIALS_STORAGE_BUCKET)
      .createSignedUrl(path, expiresIn);

    if (error || !data?.signedUrl) {
      console.warn('[Supabase Signed URL Notice]:', error?.message);
      return filePathOrUrl;
    }

    return data.signedUrl;
  } catch (err) {
    console.error('[Supabase getMaterialSignedUrl Exception]', err);
    return filePathOrUrl;
  }
}

/**
 * Retrieve signed download URL from Supabase storage (replaces insecure publicUrl).
 */
export async function getMaterialPublicUrl(filePath: string): Promise<string> {
  return getMaterialSignedUrl(filePath);
}

/**
 * Safe download helper for academic files using temporary signed URLs.
 */
export async function triggerFileDownload(
  fileUrl: string, 
  fileName: string,
  filePath?: string
): Promise<void> {
  try {
    let resolvedUrl = fileUrl;
    if (filePath) {
      resolvedUrl = await getMaterialSignedUrl(filePath, 3600);
    } else if (fileUrl && fileUrl.includes(MATERIALS_STORAGE_BUCKET)) {
      resolvedUrl = await getMaterialSignedUrl(fileUrl, 3600);
    }

    // If it's a blob/object URL or data URL
    if (resolvedUrl.startsWith('blob:') || resolvedUrl.startsWith('data:')) {
      const link = document.createElement('a');
      link.href = resolvedUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return;
    }

    // Try fetching the file with the signed URL for clean inline download
    const response = await fetch(resolvedUrl);
    if (response.ok) {
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } else {
      // Fallback: direct window download trigger with signed link
      const link = document.createElement('a');
      link.href = resolvedUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  } catch (err) {
    console.warn('[Download fallback] Direct link navigation:', err);
    window.open(fileUrl, '_blank', 'noopener,noreferrer');
  }
}

// ==============================================================================
// DATABASE CONVERTERS (Supabase DB rows -> Frontend Models)
// ==============================================================================

// Academic Hierarchy filter interface for strictly scoped queries
export interface HierarchyFilter {
  collegeCode?: string;
  collegeName?: string;
  college?: string;
  collegeShort?: string;
  branchCode?: string;
  branchName?: string;
  branch?: string;
  year?: number;
  semester?: number;
}

/**
 * Checks if the specified academic context corresponds to B.Tech CSE Year 1 Semester 1.
 * Only the default curriculum is permitted to use fallback seed subjects if offline.
 */
export function isCseYear1Sem1(hierarchy?: HierarchyFilter): boolean {
  if (!hierarchy) return true;
  const isCse = hierarchy.branchCode === 'B.Tech CSE' || hierarchy.branchName === 'Computer Science & Engineering' || hierarchy.branch === 'Computer Science & Engineering';
  const isYear1 = hierarchy.year === 1 || hierarchy.year === undefined;
  const isSem1 = hierarchy.semester === 1 || hierarchy.semester === undefined;
  return Boolean(isCse && isYear1 && isSem1);
}

/**
 * Maps a Supabase `subjects` row into the frontend Subject interface,
 * hydrating units, canonical codes, and metadata appropriately.
 */
export function mapDbSubjectToSubject(dbSubject: any, totalMaterialsCount = 0): Subject {
  const master = getCanonicalMasterSubject(
    dbSubject.code || dbSubject.id || dbSubject.slug || dbSubject.name
  );

  const resolvedCode =
    resolveSubjectIdentifier(dbSubject.code) ||
    resolveSubjectIdentifier(dbSubject.id) ||
    resolveSubjectIdentifier(dbSubject.slug) ||
    resolveSubjectIdentifier(dbSubject.name);

  const fallback = master || (resolvedCode ? getCanonicalSubject(resolvedCode) : null) ||
    FALLBACK_SUBJECTS.find(
      s => s.id === dbSubject.id || 
           s.code === dbSubject.code ||
           s.slug === (dbSubject.slug || '') || 
           s.name.toLowerCase() === (dbSubject.name || '').toLowerCase()
    );

  const semObj = dbSubject.semesters;
  const branchObj = semObj?.branches;
  const collegeObj = branchObj?.colleges;

  const semesterNum = semObj?.semester_number || (typeof dbSubject.semester === 'number' 
    ? dbSubject.semester 
    : (parseInt(String(dbSubject.semester || '1').replace(/\D/g, ''), 10) || 1));

  const yearNum = semObj?.year_number || (typeof dbSubject.year === 'number'
    ? dbSubject.year
    : (parseInt(String(dbSubject.year || '1').replace(/\D/g, ''), 10) || 1));

  const finalCode = dbSubject.code || master?.defaultCode || (fallback as any)?.code || '';
  const finalId = finalCode || dbSubject.id || fallback?.id;
  const finalShortName = master?.shortName || (fallback as any)?.shortName || dbSubject.short_name || (
    master?.name === 'Design Thinking' || dbSubject.name === 'Design Thinking' ? 'DT' :
    master?.name === 'Non-Syllabus Project' || dbSubject.name === 'Non-Syllabus Project' ? 'NSP' :
    undefined
  );
  const finalUuid = isValidUuid(dbSubject.id)
    ? dbSubject.id
    : (master?.knownUuids?.[0] || (fallback as any)?.uuid || CANONICAL_SEMESTER_1_MAP.find(m => m.code === finalCode)?.knownUuids?.[0]);

  const finalCredits = typeof dbSubject.credits === 'number'
    ? dbSubject.credits
    : (master?.credits !== undefined ? master.credits : ((fallback as any)?.credits ?? 3));

  const finalUnits = master?.units || (fallback as any)?.units || [
    { unitNumber: 1, title: 'Unit 1 Fundamentals', keyTopics: ['Core Theory', 'Key Definitions'] },
    { unitNumber: 2, title: 'Unit 2 Advanced Concepts', keyTopics: ['Formulations', 'Derivations'] },
    { unitNumber: 3, title: 'Unit 3 Applied Principles', keyTopics: ['Analysis', 'Problem Solving'] },
    { unitNumber: 4, title: 'Unit 4 Core Topics', keyTopics: ['System Design', 'Implementations'] },
    { unitNumber: 5, title: 'Unit 5 Advanced Applications', keyTopics: ['Case Studies', 'Recent Developments'] },
  ];

  return {
    id: finalId,
    code: finalCode,
    shortName: finalShortName,
    uuid: finalUuid,
    slug: master?.slug || (fallback as any)?.slug || dbSubject.slug || dbSubject.id,
    name: master?.name || (fallback as any)?.name || dbSubject.name,
    semester: semesterNum,
    year: yearNum,
    branch: branchObj?.code || branchObj?.name || dbSubject.branch || (fallback as any)?.branch || 'B.Tech CSE',
    college: collegeObj?.name || (fallback as any)?.college || 'Poornima College of Engineering',
    shortDescription: master?.shortDescription || (fallback as any)?.shortDescription || dbSubject.description || `${dbSubject.name} curriculum`,
    iconName: master?.iconName || (fallback as any)?.iconName || dbSubject.icon_name || 'BookOpen',
    credits: finalCredits,
    totalMaterials: typeof totalMaterialsCount === 'number' ? totalMaterialsCount : 0,
    units: finalUnits,
  };
}

/**
 * Maps a Supabase `materials` row or `materials_view` row into the frontend Material interface.
 * Associates the material with canonical subject code/ID (e.g., '261CR104' for BEEE)
 * and preserves the raw database UUID and joined subject fields.
 */
export function mapDbMaterialToMaterial(dbMaterial: any, subjectName?: string): Material {
  const codeCandidate = dbMaterial.subject_code || dbMaterial.subjects?.code;
  const slugCandidate = dbMaterial.subject_slug || dbMaterial.subjects?.slug;
  const nameCandidate = subjectName || dbMaterial.subject_name || dbMaterial.subjects?.name;

  // Resolve canonical subject code (e.g. '261CR104' for BEEE)
  const resolvedCode =
    resolveSubjectIdentifier(codeCandidate) ||
    resolveSubjectIdentifier(dbMaterial.subject_id) ||
    resolveSubjectIdentifier(slugCandidate) ||
    resolveSubjectIdentifier(nameCandidate) ||
    resolveSubjectIdentifier(dbMaterial.subjects?.id);

  const canonicalSubject = resolvedCode ? getCanonicalSubject(resolvedCode) : null;
  const resolvedSubjectName =
    canonicalSubject?.name ||
    nameCandidate ||
    'Course Study Material';
  const resolvedSubjectCode = canonicalSubject?.code || resolvedCode || codeCandidate || dbMaterial.subject_id;
  const resolvedSubjectSlug = canonicalSubject?.slug || slugCandidate || 'subject';
  const resolvedSubjectUuid = isValidUuid(dbMaterial.subject_id) 
    ? dbMaterial.subject_id 
    : (isValidUuid(dbMaterial.subjects?.id) 
        ? dbMaterial.subjects?.id 
        : canonicalSubject?.uuid || CANONICAL_SEMESTER_1_MAP.find(m => m.code === resolvedSubjectCode)?.knownUuids?.[0]);

  return {
    id: dbMaterial.id,
    title: dbMaterial.title,
    // Canonical subject identifier for this material (e.g. "261CR104" for BEEE)
    subjectId: resolvedSubjectCode,
    subjectCode: resolvedSubjectCode,
    subjectUuid: resolvedSubjectUuid,
    subjectSlug: resolvedSubjectSlug,
    subjectName: resolvedSubjectName,
    category: dbMaterial.category as MaterialCategory,
    unitNumber: dbMaterial.unit || undefined,
    topic: dbMaterial.topic || `${resolvedSubjectName} Study Material`,
    description: dbMaterial.description || 'Verified academic study document.',
    fileType: (dbMaterial.file_type as any) || 'pdf',
    fileName: dbMaterial.file_name,
    fileUrl: dbMaterial.file_url,
    filePath: dbMaterial.file_path || undefined,
    fileSize: dbMaterial.file_size || '1.4 MB',
    createdAt: dbMaterial.created_at,
    updatedAt: dbMaterial.updated_at,
    academicYear: ACADEMIC_SESSION_DISPLAY,
    downloadCount: dbMaterial.download_count || 0,
  };
}

// ==============================================================================
// PUBLIC DATABASE QUERIES (Hierarchical Navigation)
// ==============================================================================

/**
 * Fetch all colleges from Supabase.
 */
export async function fetchColleges(): Promise<DbCollege[]> {
  const client = getSupabase();
  if (!client) {
    return [
      {
        id: 'c1000000-0000-0000-0000-000000000001',
        name: 'Poornima College of Engineering',
        code: 'PCE',
        slug: 'poornima-college-of-engineering',
        city: 'Jaipur',
        state: 'Rajasthan',
        created_at: new Date().toISOString(),
      },
    ];
  }

  try {
    const { data, error } = await client
      .from('colleges')
      .select('*')
      .order('name', { ascending: true });

    if (error || !data || data.length === 0) {
      if (error) handleSupabaseApiError('fetchColleges', error.message);
      return [
        {
          id: 'c1000000-0000-0000-0000-000000000001',
          name: 'Poornima College of Engineering',
          code: 'PCE',
          slug: 'poornima-college-of-engineering',
          city: 'Jaipur',
          state: 'Rajasthan',
          created_at: new Date().toISOString(),
        },
      ];
    }

    // Filter out RTU or PIET if legacy rows exist in DB, keeping PCE and any future colleges
    const filtered = (data as DbCollege[]).filter((c) => {
      const lower = (c.name || '').toLowerCase();
      return !lower.includes('rajasthan technical university') && !lower.includes('poornima institute');
    });

    return filtered.length > 0 ? filtered : (data as DbCollege[]);
  } catch (err) {
    console.error('[Supabase fetchColleges Exception]', err);
    return [];
  }
}

/**
 * Fetch branches from Supabase, optionally filtered by college.
 */
export async function fetchBranches(collegeId?: string): Promise<DbBranch[]> {
  const client = getSupabase();
  if (!client) {
    return [
      {
        id: 'b1000000-0000-0000-0000-000000000001',
        college_id: collegeId || 'c1000000-0000-0000-0000-000000000001',
        name: 'Computer Science & Engineering',
        code: 'B.Tech CSE',
        slug: 'btech-cse',
        degree: 'B.Tech',
        created_at: new Date().toISOString(),
      },
    ];
  }

  try {
    let query = client.from('branches').select('*').order('name', { ascending: true });
    if (collegeId) {
      query = query.eq('college_id', collegeId);
    }

    const { data, error } = await query;
    if (error || !data || data.length === 0) {
      if (error) handleSupabaseApiError('fetchBranches', error.message);
      return [
        {
          id: 'b1000000-0000-0000-0000-000000000001',
          college_id: collegeId || 'c1000000-0000-0000-0000-000000000001',
          name: 'Computer Science & Engineering',
          code: 'B.Tech CSE',
          slug: 'btech-cse',
          degree: 'B.Tech',
          created_at: new Date().toISOString(),
        },
      ];
    }

    return data as DbBranch[];
  } catch (err) {
    console.error('[Supabase fetchBranches Exception]', err);
    return [];
  }
}

/**
 * Fetch semesters from Supabase, optionally filtered by branch.
 */
export async function fetchSemesters(branchId?: string): Promise<DbSemester[]> {
  const client = getSupabase();
  if (!client) {
    return [
      {
        id: 's1000000-0000-0000-0000-000000000001',
        branch_id: branchId || 'b1000000-0000-0000-0000-000000000001',
        year_number: 1,
        year_name: '1st Year',
        semester_number: 1,
        name: 'Semester 1',
        slug: 'sem-1',
        created_at: new Date().toISOString(),
      },
    ];
  }

  try {
    let query = client.from('semesters').select('*').order('semester_number', { ascending: true });
    if (branchId) {
      query = query.eq('branch_id', branchId);
    }

    const { data, error } = await query;
    if (error || !data || data.length === 0) {
      if (error) handleSupabaseApiError('fetchSemesters', error.message);
      return [
        {
          id: 's1000000-0000-0000-0000-000000000001',
          branch_id: branchId || 'b1000000-0000-0000-0000-000000000001',
          year_number: 1,
          year_name: '1st Year',
          semester_number: 1,
          name: 'Semester 1',
          slug: 'sem-1',
          created_at: new Date().toISOString(),
        },
      ];
    }

    return data as DbSemester[];
  } catch (err) {
    console.error('[Supabase fetchSemesters Exception]', err);
    return [];
  }
}

/**
 * Fetch the active academic hierarchy (College -> Branch -> Semester).
 */
export async function fetchAcademicHierarchy(): Promise<{
  college: DbCollege;
  branch: DbBranch;
  semester: DbSemester;
} | null> {
  const client = getSupabase();
  if (!client) return null;

  try {
    const colleges = await fetchColleges();
    if (colleges.length === 0) return null;
    const currentCollege = colleges[0];

    const branches = await fetchBranches(currentCollege.id);
    if (branches.length === 0) return null;
    const currentBranch = branches[0];

    const semesters = await fetchSemesters(currentBranch.id);
    if (semesters.length === 0) return null;
    const currentSemester = semesters[0];

    return {
      college: currentCollege,
      branch: currentBranch,
      semester: currentSemester,
    };
  } catch (err) {
    console.warn('[Supabase hierarchy query notice]', err);
    return null;
  }
}

/**
 * Fetch classes from Supabase (backward compatibility helper).
 */
export async function fetchClasses(): Promise<DbClass[]> {
  const client = getSupabase();
  if (!client) {
    return [
      {
        id: 'a0000000-0000-0000-0000-000000000001',
        college: 'Poornima College of Engineering',
        branch: 'B.Tech CSE',
        year: '1st Year',
        semester: 'Semester 1',
        created_at: new Date().toISOString(),
      },
    ];
  }

  try {
    const { data, error } = await client
      .from('classes')
      .select('*')
      .order('created_at', { ascending: true });

    if (error || !data || data.length === 0) {
      return [
        {
          id: 'a0000000-0000-0000-0000-000000000001',
          college: 'Poornima College of Engineering',
          branch: 'B.Tech CSE',
          year: '1st Year',
          semester: 'Semester 1',
          created_at: new Date().toISOString(),
        },
      ];
    }

    return data as DbClass[];
  } catch {
    return [];
  }
}

/**
 * Fetch all subjects from Supabase filtered by academic hierarchy,
 * or fall back strictly to curriculum-mapped subjects for that exact hierarchy.
 * Returns empty array if no curriculum mapping exists (e.g. Year 2+),
 * strictly preventing any fallback or leakage across branches or semesters.
 */
export async function fetchSubjects(hierarchy?: HierarchyFilter): Promise<Subject[]> {
  const curriculumSubs = getCurriculumSubjects(hierarchy);
  const client = getSupabase();
  if (!client) {
    return curriculumSubs;
  }

  try {
    let query = client
      .from('subjects')
      .select(`
        *,
        semesters!inner (
          id,
          semester_number,
          year_number,
          year_name,
          name,
          branches!inner (
            id,
            name,
            code,
            colleges!inner (
              id,
              name,
              code
            )
          )
        )
      `)
      .order('name', { ascending: true });

    if (hierarchy?.semester !== undefined) {
      query = query.eq('semesters.semester_number', hierarchy.semester);
    }
    if (hierarchy?.year !== undefined) {
      query = query.eq('semesters.year_number', hierarchy.year);
    }
    if (hierarchy?.branchCode) {
      query = query.eq('semesters.branches.code', hierarchy.branchCode);
    } else if (hierarchy?.branchName || hierarchy?.branch) {
      query = query.eq('semesters.branches.name', hierarchy.branchName || hierarchy.branch);
    }
    if (hierarchy?.collegeCode || hierarchy?.collegeShort) {
      query = query.eq('semesters.branches.colleges.code', hierarchy?.collegeCode || hierarchy?.collegeShort);
    } else if (hierarchy?.collegeName || hierarchy?.college) {
      query = query.eq('semesters.branches.colleges.name', hierarchy?.collegeName || hierarchy?.college);
    }

    const { data: dbSubjects, error: subjectsErr } = await query;

    if (subjectsErr) {
      handleSupabaseApiError('fetchSubjects', subjectsErr.message);
      return curriculumSubs;
    }

    if (!dbSubjects || dbSubjects.length === 0) {
      // If the selected hierarchy has no subjects in DB, use curriculum mapping
      // (which returns [] for Year 2+, and mapped subjects for Year 1)
      return curriculumSubs;
    }

    // Also fetch material counts per subject
    const { data: materialsData } = await client
      .from('materials')
      .select('subject_id')
      .eq('published', true);

    const countsMap: Record<string, number> = {};
    if (materialsData) {
      for (const item of materialsData) {
        countsMap[item.subject_id] = (countsMap[item.subject_id] || 0) + 1;
      }
    }

    const mappedList = dbSubjects.map((row: any) => {
      const semObj = row.semesters;
      const branchObj = semObj?.branches;
      const collegeObj = branchObj?.colleges;

      const mapped = mapDbSubjectToSubject(row, countsMap[row.id] || 0);
      if (semObj) {
        mapped.semester = semObj.semester_number || mapped.semester;
        mapped.year = semObj.year_number || mapped.year;
      }
      if (branchObj) {
        mapped.branch = branchObj.code || branchObj.name || mapped.branch;
      }
      if (collegeObj) {
        mapped.college = collegeObj.name || mapped.college;
      }
      return mapped;
    });

    // Filter DB subjects strictly to those that belong to the curriculum for this hierarchy
    const curriculumMasterIds = new Set(
      curriculumSubs.map(s => getCanonicalMasterSubject(s.slug || s.code || s.id)?.id).filter(Boolean)
    );

    const validDbSubjects = mappedList.filter(s => {
      const master = getCanonicalMasterSubject(s.slug || s.code || s.id);
      return master ? curriculumMasterIds.has(master.id) : false;
    });

    // Merge with curriculum-mapped subjects for this hierarchy if any are missing in DB
    const existingMasterIds = new Set(
      validDbSubjects.map(s => getCanonicalMasterSubject(s.slug || s.code || s.id)?.id).filter(Boolean)
    );
    const mergedList = [...validDbSubjects];

    for (const cSub of curriculumSubs) {
      const cMaster = getCanonicalMasterSubject(cSub.slug || cSub.code || cSub.id);
      if (cMaster && !existingMasterIds.has(cMaster.id)) {
        mergedList.push(cSub);
      }
    }

    // Order according to curriculum order
    const curriculumOrder = curriculumSubs.map(s => getCanonicalMasterSubject(s.slug || s.code || s.id)?.id);
    mergedList.sort((a, b) => {
      const masterA = getCanonicalMasterSubject(a.slug || a.code || a.id)?.id;
      const masterB = getCanonicalMasterSubject(b.slug || b.code || b.id)?.id;
      const idxA = masterA ? curriculumOrder.indexOf(masterA) : -1;
      const idxB = masterB ? curriculumOrder.indexOf(masterB) : -1;
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.name.localeCompare(b.name);
    });

    return mergedList;
  } catch (err) {
    console.error('[Supabase fetchSubjects Exception]', err);
    return curriculumSubs;
  }
}

/**
 * Ensures the "Design Thinking" subject entry exists in the Supabase database
 * using the same database structure as the other Semester 1 subjects, without creating
 * duplicates, without inserting fake materials, and leaving the code field empty
 * so the user can easily update it later when official code is available.
 */
export async function syncDesignThinkingSubject(): Promise<void> {
  const client = getSupabase();
  if (!client) return;

  try {
    const { data: existing, error: checkError } = await client
      .from('subjects')
      .select('id, name, slug, code, semester_id')
      .or('id.eq.design-thinking,slug.eq.design-thinking,name.ilike.Design Thinking')
      .limit(1);

    if (checkError || (existing && existing.length > 0)) {
      return;
    }

    let semesterId: string | null = null;
    try {
      const { data: sems } = await client
        .from('semesters')
        .select('id')
        .eq('semester_number', 1)
        .limit(1);
      if (sems && sems.length > 0) {
        semesterId = sems[0].id;
      }
    } catch {
      // ignore
    }

    await client
      .from('subjects')
      .insert([{
        name: 'Design Thinking',
        code: '', // Subject code left empty/unavailable for now
        slug: 'design-thinking',
        semester_id: semesterId,
        description: 'Human-Centered Design, Empathy Mapping, Problem Definition, Ideation & Iterative Prototyping',
        credits: 2,
        icon_name: 'Lightbulb',
      }]);
  } catch (err) {
    // Graceful error handling (e.g., if unauthenticated or RLS blocks insert)
  }
}

/**
 * Ensures the "Non-Syllabus Project" subject entry exists in the Supabase database
 * using the same database structure as the other Semester 1 subjects, without creating
 * duplicates, without inserting fake materials, without fake units or credits, and leaving the code field empty/null
 * so the user can easily update it later when official code is available.
 */
export async function syncNonSyllabusProjectSubject(): Promise<void> {
  const client = getSupabase();
  if (!client) return;

  try {
    const { data: existing, error: checkError } = await client
      .from('subjects')
      .select('id, name, slug, code, semester_id')
      .or('id.eq.non-syllabus-project,slug.eq.non-syllabus-project,name.ilike.Non-Syllabus Project,name.ilike.Non Syllabus Project')
      .limit(1);

    if (checkError || (existing && existing.length > 0)) {
      return;
    }

    let semesterId: string | null = null;
    try {
      const { data: sems } = await client
        .from('semesters')
        .select('id')
        .eq('semester_number', 1)
        .limit(1);
      if (sems && sems.length > 0) {
        semesterId = sems[0].id;
      }
    } catch {
      // ignore
    }

    await client
      .from('subjects')
      .insert([{
        name: 'Non-Syllabus Project',
        code: '', // Subject code left empty/null for now
        slug: 'non-syllabus-project',
        semester_id: semesterId,
        description: 'Hands-on Project Work, Technical Implementation & Practical Innovation',
        credits: null, // No invented credits
        icon_name: 'FolderKanban',
      }]);
  } catch (err) {
    // Graceful error handling (e.g., if unauthenticated or RLS blocks insert)
  }
}

/**
 * Fetch materials from Supabase with flexible filters (subject, category, unit, hierarchy).
 * When hierarchy is specified, only returns materials belonging to that exact college/branch/year/semester.
 */
export async function fetchMaterials(options?: {
  subjectId?: string;
  category?: MaterialCategory | 'all';
  unit?: number;
  hierarchy?: HierarchyFilter;
}): Promise<Material[]> {
  const client = getSupabase();
  if (!client) {
    return isCseYear1Sem1(options?.hierarchy) ? FALLBACK_MATERIALS : [];
  }

  const h = options?.hierarchy;

  try {
    // 1. Primary query: use materials_view which contains joined academic hierarchy fields
    let viewQuery = client
      .from('materials_view')
      .select('*')
      .eq('published', true)
      .order('created_at', { ascending: false });

    if (h) {
      if (h.semester !== undefined) {
        viewQuery = viewQuery.eq('semester_number', h.semester);
      }
      if (h.year !== undefined) {
        viewQuery = viewQuery.eq('year_number', h.year);
      }
      if (h.branchCode) {
        viewQuery = viewQuery.eq('branch_code', h.branchCode);
      } else if (h.branchName || h.branch) {
        viewQuery = viewQuery.eq('branch_name', h.branchName || h.branch);
      }
      if (h.collegeName || h.college) {
        viewQuery = viewQuery.eq('college_name', h.collegeName || h.college);
      }
    }

    if (options?.category && options.category !== 'all') {
      viewQuery = viewQuery.eq('category', options.category);
    }

    if (options?.unit !== undefined && options?.unit !== null) {
      viewQuery = viewQuery.eq('unit', options.unit);
    }

    if (options?.subjectId) {
      if (isValidUuid(options.subjectId)) {
        viewQuery = viewQuery.eq('subject_id', options.subjectId);
      } else {
        const resolvedCode = resolveSubjectIdentifier(options.subjectId);
        const mapEntry = CANONICAL_SEMESTER_1_MAP.find(m => m.code === resolvedCode);
        const knownUuid = mapEntry?.knownUuids?.[0];
        if (knownUuid && isValidUuid(knownUuid)) {
          viewQuery = viewQuery.eq('subject_id', knownUuid);
        } else {
          const safeSubjectId = sanitizePostgrestValue(options.subjectId);
          if (safeSubjectId) {
            viewQuery = viewQuery.or(`subject_code.eq.${safeSubjectId},subject_slug.eq.${safeSubjectId}`);
          }
        }
      }
    }

    const { data: viewData, error: viewError } = await viewQuery;

    if (!viewError && viewData) {
      const mapped = viewData.map((row: any) =>
        mapDbMaterialToMaterial(row, row.subject_name)
      );

      if (options?.subjectId) {
        return mapped.filter(m => materialBelongsToSubject(m, { id: options.subjectId! }));
      }
      return mapped;
    }

    // 2. Fallback query: join directly on materials -> subjects -> semesters -> branches
    if (viewError) {
      handleSupabaseApiError('fetchMaterials view fallback', viewError.message);
      let query = client
        .from('materials')
        .select(`
          *,
          subjects:subject_id!inner (
            id,
            name,
            code,
            slug,
            semesters:semester_id!inner (
              semester_number,
              year_number,
              branches:branch_id!inner (
                code,
                name
              )
            )
          )
        `)
        .eq('published', true)
        .order('created_at', { ascending: false });

      if (h) {
        if (h.semester !== undefined) {
          query = query.eq('subjects.semesters.semester_number', h.semester);
        }
        if (h.year !== undefined) {
          query = query.eq('subjects.semesters.year_number', h.year);
        }
        if (h.branchCode) {
          query = query.eq('subjects.semesters.branches.code', h.branchCode);
        }
      }

      if (options?.subjectId) {
        if (isValidUuid(options.subjectId)) {
          query = query.eq('subject_id', options.subjectId);
        } else {
          const resolvedCode = resolveSubjectIdentifier(options.subjectId);
          const mapEntry = CANONICAL_SEMESTER_1_MAP.find(m => m.code === resolvedCode);
          const knownUuid = mapEntry?.knownUuids?.[0];
          if (knownUuid && isValidUuid(knownUuid)) {
            query = query.eq('subject_id', knownUuid);
          }
        }
      }

      if (options?.category && options.category !== 'all') {
        query = query.eq('category', options.category);
      }

      if (options?.unit !== undefined && options?.unit !== null) {
        query = query.eq('unit', options.unit);
      }

      const { data, error } = await query;
      if (error || !data) {
        return [];
      }

      const mapped = (data as any[]).map(row => {
        const subjectName = row.subjects?.name;
        return mapDbMaterialToMaterial(row as DbMaterial, subjectName);
      });

      if (options?.subjectId) {
        return mapped.filter(m => materialBelongsToSubject(m, { id: options.subjectId! }));
      }

      return mapped;
    }

    return [];
  } catch (err) {
    console.error('[Supabase fetchMaterials Exception]', err);
    return [];
  }
}

/**
 * Search across materials table scoped strictly to the current academic hierarchy.
 * Returns only materials matching both search keywords and the active hierarchy.
 */
export async function searchMaterialsDb(
  searchQuery: string,
  category?: MaterialCategory | 'all',
  subjectId?: string,
  hierarchy?: HierarchyFilter
): Promise<Material[]> {
  const trimmed = searchQuery.trim();
  if (!trimmed) return [];

  const client = getSupabase();
  if (!client) {
    return [];
  }

  try {
    let query = client
      .from('materials_view')
      .select('*')
      .eq('published', true);

    if (hierarchy) {
      if (hierarchy.semester !== undefined) {
        query = query.eq('semester_number', hierarchy.semester);
      }
      if (hierarchy.year !== undefined) {
        query = query.eq('year_number', hierarchy.year);
      }
      if (hierarchy.collegeName || hierarchy.college) {
        query = query.eq('college_name', hierarchy.collegeName || hierarchy.college);
      }
      if (hierarchy.branchCode) {
        query = query.eq('branch_code', hierarchy.branchCode);
      }
    }

    if (category && category !== 'all') {
      query = query.eq('category', category);
    }

    if (subjectId) {
      if (isValidUuid(subjectId)) {
        query = query.eq('subject_id', subjectId);
      } else {
        const safeSubjectId = sanitizePostgrestValue(subjectId);
        if (safeSubjectId) {
          query = query.or(`subject_code.eq.${safeSubjectId},subject_slug.eq.${safeSubjectId}`);
        }
      }
    }

    // ILIKE search on title, topic, description, subject_name, subject_code (sanitized for PostgREST filter syntax)
    const safeTrimmed = sanitizePostgrestValue(trimmed);
    if (!safeTrimmed) return [];
    query = query.or(
      `title.ilike.%${safeTrimmed}%,topic.ilike.%${safeTrimmed}%,description.ilike.%${safeTrimmed}%,subject_name.ilike.%${safeTrimmed}%,subject_code.ilike.%${safeTrimmed}%`
    );

    const { data, error } = await query;
    if (error) {
      handleSupabaseApiError('searchMaterialsDb', error.message);
      throw new Error(error.message);
    }
    if (!data || data.length === 0) {
      return [];
    }

    const mapped = (data as any[]).map(row =>
      mapDbMaterialToMaterial(row as DbMaterial, row.subject_name)
    );

    return subjectId ? mapped.filter(m => materialBelongsToSubject(m, { id: subjectId })) : mapped;
  } catch (err) {
    console.error('[Supabase searchMaterialsDb Exception]', err);
    throw err;
  }
}

// ==============================================================================
// ADMINISTRATIVE FOUNDATION (Auth-Gated, No service_role key exposed on client)
// ==============================================================================

/**
 * Creates a new subject (requires authenticated admin session).
 */
export async function adminCreateSubject(input: CreateSubjectInput): Promise<Subject | null> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase client not initialized.');

  const { data, error } = await client
    .from('subjects')
    .insert([{
      name: input.name,
      code: input.code,
      slug: input.slug || input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      semester_id: input.semester_id,
      description: input.description || null,
      credits: input.credits || 3,
      icon_name: input.icon_name || 'BookOpen',
    }])
    .select()
    .single();

  if (error) throw error;
  return mapDbSubjectToSubject(data as DbSubject);
}

/**
 * Updates an existing subject.
 */
export async function adminEditSubject(id: string, updates: Partial<CreateSubjectInput>): Promise<void> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase client not initialized.');

  const { error } = await client
    .from('subjects')
    .update({
      ...updates,
    })
    .eq('id', id);

  if (error) throw error;
}

/**
 * Deletes a subject and cascades to associated materials.
 */
export async function adminDeleteSubject(id: string): Promise<void> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase client not initialized.');

  const { error } = await client
    .from('subjects')
    .delete()
    .eq('id', id);

  if (error) throw error;
}

/**
 * Creates a material entry.
 */
export async function adminUploadMaterial(input: CreateMaterialInput): Promise<Material | null> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase client not initialized.');

  // If input.subject_id is not a raw UUID, resolve it to the database UUID
  let resolvedSubjectUuid = input.subject_id;
  if (!isValidUuid(resolvedSubjectUuid)) {
    const canonicalCode = resolveSubjectIdentifier(resolvedSubjectUuid);
    const mapEntry = CANONICAL_SEMESTER_1_MAP.find(m => m.code === canonicalCode);
    if (mapEntry?.knownUuids?.[0] && isValidUuid(mapEntry.knownUuids[0])) {
      resolvedSubjectUuid = mapEntry.knownUuids[0];
    }
  }

  const { data, error } = await client
    .from('materials')
    .insert([{
      title: input.title,
      subject_id: resolvedSubjectUuid,
      category: input.category,
      unit: input.unit ?? null,
      topic: input.topic || null,
      description: input.description || null,
      file_url: input.file_url,
      file_path: input.file_path || null,
      file_name: input.file_name,
      file_type: input.file_type || 'pdf',
      file_size: input.file_size || '1.4 MB',
      published: input.published ?? true,
    }])
    .select(`
      *,
      subjects:subject_id (
        id,
        name,
        code,
        slug
      )
    `)
    .single();

  if (error) throw error;
  return mapDbMaterialToMaterial(data as DbMaterial, (data as any).subjects?.name);
}

/**
 * Updates an existing material.
 */
export async function adminEditMaterial(id: string, updates: Partial<CreateMaterialInput>): Promise<void> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase client not initialized.');

  const { error } = await client
    .from('materials')
    .update({
      ...updates,
    })
    .eq('id', id);

  if (error) throw error;
}

/**
 * Sets publication status (published/draft).
 */
export async function adminSetMaterialPublished(id: string, published: boolean): Promise<void> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase client not initialized.');

  const { error } = await client
    .from('materials')
    .update({ published })
    .eq('id', id);

  if (error) throw error;
}

/**
 * Deletes a material from the database.
 */
export async function adminDeleteMaterial(id: string): Promise<void> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase client not initialized.');

  const { error } = await client
    .from('materials')
    .delete()
    .eq('id', id);

  if (error) throw error;
}

/**
 * Submits a student problem report to Supabase (with graceful offline fallback).
 * Uses anon key with strict RLS (insert only for public).
 */
export async function submitProblemReport(input: {
  problemType: string;
  description: string;
  pageUrl?: string;
  route?: string;
  email?: string;
}): Promise<{ success: boolean; error?: string; savedOffline?: boolean }> {
  const client = getSupabase();

  const reportPayload: Record<string, any> = {
    problem_type: input.problemType,
    description: input.description.trim(),
    page_url: input.pageUrl || (typeof window !== 'undefined' ? window.location.href : null),
    route: input.route || (typeof window !== 'undefined' ? window.location.pathname + window.location.search : null),
    email: input.email && input.email.trim() ? input.email.trim() : null,
    status: 'open',
  };

  const saveOfflineReport = () => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const existing = JSON.parse(localStorage.getItem('nottora_problem_reports') || '[]');
        existing.push({
          id: 'offline_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
          ...reportPayload,
          created_at: new Date().toISOString(),
        });
        localStorage.setItem('nottora_problem_reports', JSON.stringify(existing));
      }
    } catch {
      // ignore localStorage errors
    }
  };

  if (!client) {
    saveOfflineReport();
    return { success: true, savedOffline: true };
  }

  try {
    // If authenticated user is present, attach user_id
    try {
      const { data: authData } = await client.auth.getUser();
      if (authData?.user?.id) {
        reportPayload.user_id = authData.user.id;
      }
    } catch {
      // anonymous student submission
    }

    const { error } = await client
      .from('problem_reports')
      .insert([reportPayload]);

    if (error) {
      console.warn('[Supabase Problem Report Notice]:', error.message);
      const isMissingTable =
        error.code === 'PGRST205' ||
        error.code === '42P01' ||
        error.message.toLowerCase().includes('schema cache') ||
        error.message.toLowerCase().includes('relation') ||
        error.message.toLowerCase().includes('does not exist');

      if (isMissingTable) {
        saveOfflineReport();
        return {
          success: false,
          error: "Table 'public.problem_reports' is not yet created in your Supabase database. Please run the SQL migration (supabase/fix_production_issues.sql) in your Supabase SQL Editor.",
          savedOffline: true,
        };
      }
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (err: any) {
    console.error('[Supabase Problem Report Exception]:', err);
    saveOfflineReport();
    return { success: false, error: err?.message || 'Failed to submit report. Please try again.' };
  }
}
