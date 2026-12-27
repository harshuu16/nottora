import { getSupabase, uploadMaterialFile, MATERIALS_STORAGE_BUCKET } from './supabase';
import { 
  CreateSubjectInput, 
  CreateMaterialInput, 
  DbSubject, 
  DbMaterial,
  MaterialCategory 
} from '../types';
import { resolveSubjectIdentifier, CANONICAL_SEMESTER_1_MAP } from '../data/academicData';

/**
 * ============================================================================
 * NOTTORA ADMIN SERVICE (SECURE MUTATION & MANAGEMENT LAYER)
 * ============================================================================
 * Handles all backend administrative workflows for Nottora:
 * - Real file uploads to private 'materials' bucket (PDF, DOCX, ZIP)
 * - Material CRUD and published status toggling
 * - Deletion from both Postgres 'materials' and Supabase Storage bucket
 * - Enforces app_metadata.is_admin via Supabase RLS
 */

export interface AdminUploadInput {
  college_id?: string;
  college_slug?: string;
  branch_id?: string;
  branch_slug?: string;
  semester_id?: string;
  semester_slug?: string;
  subject_id: string;
  subject_slug?: string;
  category: MaterialCategory;
  title: string;
  unit?: number | null;
  topic?: string | null;
  description?: string | null;
  published?: boolean;
}

export interface AdminMaterialRecord extends DbMaterial {
  subject_name?: string;
  subject_code?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(val?: string | null): boolean {
  if (!val || typeof val !== 'string') return false;
  return UUID_REGEX.test(val.trim());
}

// ----------------------------------------------------------------------------
// 1. MATERIAL ADMINISTRATION & REAL FILE UPLOADS
// ----------------------------------------------------------------------------

/**
 * Formats byte size into human readable string (e.g. '2.4 MB', '650 KB')
 */
function formatFileSize(bytes: number): string {
  if (!bytes || bytes === 0) return '1.0 MB';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

const CANONICAL_YEAR_1_DEFS = [
  {
    id: '261FY507',
    uuid: '83daf8a2-62a3-42a3-8149-2e9a5e10cd50',
    code: '261FY507',
    name: 'Communication Skills',
    slug: 'communication-skills',
    credits: 2,
    icon: 'MessagesSquare',
    desc: 'Technical Writing, Business Correspondence, Phonetics & Presentation',
    matchers: ['261fy507', '1fy1-05', '1fy1-04', 'communication-skills', 'communication skills'],
  },
  {
    id: '261FY101',
    uuid: 'f9e3096c-fb5c-428a-bf63-be6561d204ab',
    code: '261FY101',
    name: 'Chemistry',
    slug: 'chemistry',
    credits: 4,
    icon: 'Beaker',
    desc: 'Water Technology, Fuels, Polymers, Corrosion & Nanomaterials',
    matchers: ['261fy101', '1fy2-03', 'chemistry', 'engineering chemistry'],
  },
  {
    id: '261CR104',
    uuid: 'ea50315f-f2a7-4964-85c8-8eb8e526e51f',
    code: '261CR104',
    name: 'BEEE',
    slug: 'beee',
    credits: 3,
    icon: 'Zap',
    desc: 'Basic Electrical & Electronics Engineering — DC/AC Circuits, Transformers & Diodes',
    matchers: ['261cr104', '1fy3-07', 'beee', 'basic electrical & electronics engineering'],
  },
  {
    id: '261FY103',
    uuid: '7112bf1f-43a4-4ee0-8a90-303de1fb05bc',
    code: '261FY103',
    name: 'Engineering Mathematics',
    slug: 'engineering-mathematics',
    credits: 4,
    icon: 'Calculator',
    desc: 'Calculus, Matrices, Vector Calculus & Differential Equations',
    matchers: ['261fy103', '1fy2-01', 'mathematics', 'engineering mathematics', 'engineering-mathematics'],
  },
  {
    id: '261FY629',
    uuid: '2d6358b4-e5c5-47f3-bb7e-e6cf5097ed9f',
    code: '261FY629',
    name: 'MPWS',
    slug: 'mpws',
    credits: 2,
    icon: 'Wrench',
    desc: 'Manufacturing Practices Workshop — Fitting, Carpentry, Foundry & Welding',
    matchers: ['261fy629', '1fy4-21', '1fy3-20', 'mpws', 'manufacturing practices workshop'],
  },
  {
    id: '261FY106',
    uuid: '4d45360f-ab27-4a7b-a63f-89ce15aab471',
    code: '261FY106',
    name: 'C Programming',
    slug: 'c-programming',
    credits: 3,
    icon: 'Code2',
    desc: 'Syntax, Control Flow, Functions, Pointers, Arrays & File Handling',
    matchers: ['261fy106', '1fy3-06', 'c-programming', 'programming in c', 'programming-in-c'],
  },
  {
    id: '261CR124',
    uuid: '26100124-0000-4000-8000-000000000124',
    code: '261CR124',
    name: 'WPL',
    slug: 'wpl',
    credits: 2,
    icon: 'Globe',
    desc: 'Web Programming Lab — HTML5, CSS3, JavaScript Basics, Responsive Design & DOM',
    matchers: ['261cr124', 'wpl', 'web-programming-lab', 'web programming lab'],
  },
  {
    id: 'design-thinking',
    code: '',
    name: 'Design Thinking',
    slug: 'design-thinking',
    credits: 2,
    icon: 'Lightbulb',
    desc: 'Human-Centered Design, Empathy Mapping, Problem Definition, Ideation & Iterative Prototyping',
    matchers: ['design-thinking', 'design thinking', 'dt'],
  },
  {
    id: 'PC262FY1-02',
    uuid: '98ce7c13-b3ad-4112-9c93-96df0c42e91c',
    code: 'PC262FY1-02',
    name: 'Engineering Physics',
    slug: 'engineering-physics',
    credits: 3,
    icon: 'Atom',
    desc: 'Wave Optics, Quantum Mechanics, Lasers & Optical Fiber, Solid State Physics, Electrodynamics & Green Energy (includes Physics Lab)',
    matchers: ['pc262fy1-02', '1fy2-02', 'engineering-physics', 'engineering physics', 'physics'],
  },
  {
    id: 'PC262FY1-03',
    code: 'PC262FY1-03',
    name: 'Engineering Mathematics-II',
    slug: 'engineering-mathematics-ii',
    credits: 4,
    icon: 'Calculator',
    desc: 'Matrices, First & Higher Order ODEs, and First & Higher Order Partial Differential Equations',
    matchers: ['pc262fy1-03', 'engineering-mathematics-ii', 'engineering mathematics-ii', 'engineering mathematics ii', 'mathematics-ii', 'maths-ii'],
  },
  {
    id: 'PC262CR1-04',
    code: 'PC262CR1-04',
    name: 'Object Oriented Programming',
    slug: 'object-oriented-programming',
    credits: 3,
    icon: 'Boxes',
    desc: 'C++ Classes & Objects, Constructors, Inheritance, Polymorphism, Templates & File Handling (includes OOP Lab)',
    matchers: ['pc262cr1-04', 'object-oriented-programming', 'object oriented programming', 'oop', 'oops'],
  },
  {
    id: 'PC262CR1-05',
    code: 'PC262CR1-05',
    name: 'Foundations of AI Programming using Python',
    slug: 'ai-programming-python',
    credits: 2,
    icon: 'BrainCircuit',
    desc: 'Python Basics, Data Structures, Functions, OOP, Tkinter GUI, NumPy, Pandas, NLTK & Matplotlib (includes Python Lab)',
    matchers: ['pc262cr1-05', 'ai-programming-python', 'foundations-of-ai-programming-using-python', 'foundations of ai programming using python', 'ai python'],
  },
  {
    id: 'PC262FY4-06',
    code: 'PC262FY4-06',
    name: 'Human Values and Ethics',
    slug: 'human-values-and-ethics',
    credits: 2,
    icon: 'HeartHandshake',
    desc: 'Value Education, Family & Social Harmony, Nature Co-existence, Indian Knowledge System & Business Ethics',
    matchers: ['pc262fy4-06', 'human-values-and-ethics', 'human values and ethics', 'human values', 'hve', 'uhv'],
  },
  {
    id: 'PC262FY5-26',
    code: 'PC262FY5-26',
    name: 'Numerical and Verbal Ability-I',
    slug: 'numerical-verbal-ability-1',
    credits: 1,
    icon: 'Sigma',
    desc: 'Number System, Logical Reasoning, Grammar, Reading Comprehension, Percentages & Data Interpretation',
    matchers: ['pc262fy5-26', 'numerical-verbal-ability-1', 'numerical and verbal ability-i', 'numerical & verbal ability i', 'numerical and verbal ability i', 'nva-i'],
  },
  {
    id: 'PC262FY6-28',
    code: 'PC262FY6-28',
    name: 'IDEA Lab Workshop',
    slug: 'idea-lab-workshop',
    credits: 1,
    icon: 'Cpu',
    desc: 'Electronic Tools, Microcontrollers, PCB Milling, 3D CAD & Printing, Laser Cutting, CNC Router & IoT',
    matchers: ['pc262fy6-28', 'idea-lab-workshop', 'idea lab workshop', 'idea lab'],
  },
  {
    id: 'PC262FY6-31',
    code: 'PC262FY6-31',
    name: 'Programming Foundation Course',
    slug: 'programming-foundation',
    credits: 1,
    icon: 'Terminal',
    desc: 'Input/Output, Operators, Decision Making, Loops, Series Programming & Pattern Programming',
    matchers: ['pc262fy6-31', 'programming-foundation', 'programming foundation', 'programming foundation course', 'programming-foundation-course'],
  },
];

/**
 * Ensures all 16 canonical B.Tech CSE Year 1 subjects exist in public.subjects
 * for Semester 1 without altering existing subject UUIDs or uploaded materials.
 */
export async function adminEnsureCanonicalYear1Subjects(semesterId?: string): Promise<DbSubject[]> {
  const client = getSupabase();
  if (!client) return [];

  try {
    let targetSemId = isValidUuid(semesterId) ? semesterId : undefined;

    if (!targetSemId) {
      const { data: sems } = await client
        .from('semesters')
        .select('id, semester_number, branches!inner(code)')
        .eq('semester_number', 1)
        .eq('branches.code', 'B.Tech CSE')
        .limit(1);

      if (sems && sems.length > 0 && isValidUuid(sems[0].id)) {
        targetSemId = sems[0].id;
      } else {
        const { data: fallbackSem } = await client
          .from('semesters')
          .select('id')
          .eq('semester_number', 1)
          .limit(1);
        if (fallbackSem && fallbackSem.length > 0 && isValidUuid(fallbackSem[0].id)) {
          targetSemId = fallbackSem[0].id;
        }
      }
    }

    const { data: allDbSubjects } = await client
      .from('subjects')
      .select('id, name, code, slug, semester_id, credits, icon_name')
      .order('name', { ascending: true });

    const existingRows = (allDbSubjects || []) as DbSubject[];

    if (targetSemId) {
      const semRows = existingRows.filter((s) => s.semester_id === targetSemId);
      const missingPayloads: Array<Record<string, any>> = [];

      for (const def of CANONICAL_YEAR_1_DEFS) {
        const found = semRows.find((dbs) => {
          const slugL = (dbs.slug || '').toLowerCase();
          const codeL = (dbs.code || '').toLowerCase();
          const nameL = (dbs.name || '').toLowerCase();
          return (
            slugL === def.slug.toLowerCase() ||
            (def.code && codeL === def.code.toLowerCase()) ||
            nameL === def.name.toLowerCase() ||
            def.matchers.includes(slugL) ||
            (codeL && def.matchers.includes(codeL)) ||
            def.matchers.includes(nameL)
          );
        });

        if (!found) {
          missingPayloads.push({
            name: def.name,
            code: def.code || null,
            slug: def.slug,
            semester_id: targetSemId,
            description: def.desc,
            credits: def.credits,
            icon_name: def.icon,
          });
        }
      }

      if (missingPayloads.length > 0) {
        const { error: insertErr } = await client.from('subjects').insert(missingPayloads);
        if (insertErr) {
          // Fallback to inserting one-by-one so any single conflict doesn't block the others
          for (const item of missingPayloads) {
            await client.from('subjects').insert([item]).select('id').maybeSingle();
          }
        }
      }
    }

    const { data: refreshed } = await client
      .from('subjects')
      .select('id, name, code, slug, semester_id, credits, icon_name')
      .order('name', { ascending: true });

    return (refreshed as DbSubject[]) || existingRows;
  } catch (err) {
    console.warn('[adminEnsureCanonicalYear1Subjects Notice]', err);
    return [];
  }
}

/**
 * Uploads a real file (PDF, DOCX, ZIP) to the private 'materials' bucket
 * and registers the corresponding row in the public.materials table.
 */
export async function adminUploadMaterial(
  input: AdminUploadInput,
  file: File
): Promise<DbMaterial> {
  const client = getSupabase();
  if (!client) {
    throw new Error('Supabase client is not configured. Please check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  }

  // 1. Determine file type from extension
  const fileName = file.name;
  const ext = fileName.split('.').pop()?.toLowerCase() || 'pdf';
  const allowedExtensions = ['pdf', 'docx', 'zip'];
  if (!allowedExtensions.includes(ext)) {
    throw new Error(`Unsupported file type ".${ext}". Please select a PDF, DOCX, or ZIP file.`);
  }

  const fileSizeFormatted = formatFileSize(file.size);

  // 2. Resolve subject_id to guaranteed Supabase subjects.id UUID
  let resolvedSubjectId = input.subject_id;
  let resolvedSubjectSlug = input.subject_slug;

  // Try checking in Supabase subjects table first
  let targetSubjectRow: any = null;

  if (isValidUuid(resolvedSubjectId)) {
    const { data: dbSub } = await client
      .from('subjects')
      .select('id, slug, code, name')
      .eq('id', resolvedSubjectId)
      .maybeSingle();
    targetSubjectRow = dbSub;
  }

  // If not found by direct UUID, search by slug, code, or name
  if (!targetSubjectRow) {
    const cleanId = (resolvedSubjectId || '').toLowerCase().trim();
    const cleanSlug = (resolvedSubjectSlug || '').toLowerCase().trim();

    if (cleanSlug || cleanId) {
      const orParts = [
        cleanSlug ? `slug.eq.${cleanSlug}` : '',
        cleanId ? `slug.eq.${cleanId}` : '',
        cleanId ? `code.ilike.${cleanId}` : '',
        cleanSlug ? `name.ilike.${cleanSlug}` : '',
      ].filter(Boolean);

      if (orParts.length > 0) {
        const { data: foundByQuery } = await client
          .from('subjects')
          .select('id, slug, code, name')
          .or(orParts.join(','))
          .limit(1)
          .maybeSingle();

        if (foundByQuery && isValidUuid(foundByQuery.id)) {
          targetSubjectRow = foundByQuery;
          resolvedSubjectId = foundByQuery.id;
        }
      }
    }
  }

  // If still not found, check canonical definition against existing database rows or auto-create it
  if (!targetSubjectRow) {
    const cleanId = (resolvedSubjectId || '').toLowerCase().trim();
    const cleanSlug = (resolvedSubjectSlug || '').toLowerCase().trim();

    const canonical = CANONICAL_YEAR_1_DEFS.find((c) =>
      ('uuid' in c && c.uuid === resolvedSubjectId) ||
      c.id.toLowerCase() === cleanId ||
      c.code.toLowerCase() === cleanId ||
      c.slug === cleanSlug ||
      c.slug === cleanId ||
      c.matchers.includes(cleanId) ||
      c.matchers.includes(cleanSlug)
    );

    if (canonical) {
      resolvedSubjectSlug = canonical.slug;

      const orFilter = canonical.code
        ? `slug.eq.${canonical.slug},code.eq.${canonical.code},name.ilike.${canonical.name}`
        : `slug.eq.${canonical.slug},name.ilike.${canonical.name}`;

      const { data: foundInDb } = await client
        .from('subjects')
        .select('id, slug, code, name')
        .or(orFilter)
        .limit(1)
        .maybeSingle();

      if (foundInDb && isValidUuid(foundInDb.id)) {
        targetSubjectRow = foundInDb;
        resolvedSubjectId = foundInDb.id;
      } else {
        // Automatically insert the new canonical subject row into public.subjects
        let semId = isValidUuid(input.semester_id) ? input.semester_id : undefined;
        if (!semId) {
          const { data: semRows } = await client
            .from('semesters')
            .select('id')
            .eq('semester_number', 1)
            .limit(1);
          if (semRows && semRows.length > 0 && isValidUuid(semRows[0].id)) {
            semId = semRows[0].id;
          }
        }

        if (semId) {
          const { data: insertedSub } = await client
            .from('subjects')
            .insert([{
              name: canonical.name,
              code: canonical.code || null,
              slug: canonical.slug,
              semester_id: semId,
              description: canonical.desc,
              credits: canonical.credits,
              icon_name: canonical.icon,
            }])
            .select('id, slug, code, name')
            .maybeSingle();

          if (insertedSub && isValidUuid(insertedSub.id)) {
            targetSubjectRow = insertedSub;
            resolvedSubjectId = insertedSub.id;
          } else {
            // Re-query in case of a concurrent insert
            const { data: retriedSub } = await client
              .from('subjects')
              .select('id, slug, code, name')
              .or(orFilter)
              .limit(1)
              .maybeSingle();
            if (retriedSub && isValidUuid(retriedSub.id)) {
              targetSubjectRow = retriedSub;
              resolvedSubjectId = retriedSub.id;
            }
          }
        }
      }
    }
  }

  // Strict Foreign Key Safety: targetSubjectRow MUST be a verified row from public.subjects
  if (!targetSubjectRow || !isValidUuid(targetSubjectRow.id)) {
    throw new Error(
      `Cannot register material: Subject "${input.subject_id}" was not found in the database. Please select a valid subject from the dropdown.`
    );
  }

  // Guarantee that materials.subject_id receives the authentic public.subjects.id UUID
  resolvedSubjectId = targetSubjectRow.id;
  if (!resolvedSubjectSlug) {
    resolvedSubjectSlug = targetSubjectRow.slug || undefined;
  }

  // 3. Upload to private Supabase Storage bucket 'materials'
  const { fileUrl, filePath, fileName: sanitizedFileName } = await uploadMaterialFile(file, {
    desiredFileName: fileName,
    collegeSlug: input.college_slug || 'poornima-college-of-engineering',
    branchSlug: input.branch_slug || 'btech-cse',
    semesterSlug: input.semester_slug || 'sem-1',
    subjectSlug: resolvedSubjectSlug || 'subject',
    category: input.category,
  });

  // 4. Insert record into Postgres 'materials' table with valid subject UUID
  const insertPayload: Record<string, any> = {
    title: input.title.trim(),
    subject_id: resolvedSubjectId,
    category: input.category,
    unit: input.unit ?? null,
    topic: input.topic?.trim() || null,
    description: input.description?.trim() || null,
    file_url: fileUrl,
    file_path: filePath,
    file_name: sanitizedFileName,
    file_type: ext,
    file_size: fileSizeFormatted,
    published: input.published !== undefined ? input.published : true,
    download_count: 0,
  };

  const { data, error } = await client
    .from('materials')
    .insert([insertPayload])
    .select()
    .single();

  if (error) {
    console.error('[adminUploadMaterial Database Error]', error);
    // Attempt rollback of uploaded file if db insert fails
    try {
      await client.storage.from(MATERIALS_STORAGE_BUCKET).remove([filePath]);
    } catch {
      // ignore cleanup error
    }
    throw new Error(`Database error while registering material: ${error.message}`);
  }

  return data as DbMaterial;
}

/**
 * Fetch all materials for administrator view (includes both published & unpublished).
 */
export async function adminFetchAllMaterials(): Promise<AdminMaterialRecord[]> {
  const client = getSupabase();
  if (!client) return [];

  try {
    const { data, error } = await client
      .from('materials')
      .select(`
        *,
        subjects:subject_id (
          id,
          name,
          code,
          slug
        )
      `)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[adminFetchAllMaterials Error]', error);
      throw error;
    }

    if (!data) return [];

    return data.map((row: any) => ({
      ...row,
      subject_name: row.subjects?.name || 'Subject',
      subject_code: row.subjects?.code || '',
    })) as AdminMaterialRecord[];
  } catch (err: any) {
    console.error('[adminFetchAllMaterials Exception]', err);
    throw err;
  }
}

/**
 * Toggle whether a material is published or unpublished.
 */
export async function adminToggleMaterialPublished(
  materialId: string,
  published: boolean
): Promise<DbMaterial> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase client not configured.');

  const { data, error } = await client
    .from('materials')
    .update({ 
      published,
      updated_at: new Date().toISOString()
    })
    .eq('id', materialId)
    .select()
    .single();

  if (error) {
    console.error('[adminToggleMaterialPublished Error]', error);
    throw new Error(error.message);
  }

  return data as DbMaterial;
}

/**
 * Deletes a material from both the database and Supabase Storage bucket.
 */
export async function adminDeleteMaterial(
  materialId: string,
  filePath?: string
): Promise<void> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase client not configured.');

  // 1. If filePath wasn't passed, find the material to get its file_path
  let pathToDelete = filePath;
  if (!pathToDelete) {
    const { data: item } = await client
      .from('materials')
      .select('file_path')
      .eq('id', materialId)
      .maybeSingle();

    pathToDelete = item?.file_path;
  }

  // 2. Delete storage file from private bucket if present
  if (pathToDelete) {
    try {
      await client.storage.from(MATERIALS_STORAGE_BUCKET).remove([pathToDelete]);
    } catch (err) {
      console.warn('[adminDeleteMaterial Storage Warning]', err);
    }
  }

  // 3. Delete database record
  const { error } = await client
    .from('materials')
    .delete()
    .eq('id', materialId);

  if (error) {
    console.error('[adminDeleteMaterial Database Error]', error);
    throw new Error(error.message);
  }
}

/**
 * Edit material metadata.
 */
export async function adminEditMaterial(
  materialId: string,
  updates: Partial<CreateMaterialInput>
): Promise<DbMaterial> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase client not configured.');

  const payload: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };

  if (updates.title !== undefined) payload.title = updates.title.trim();
  if (updates.subject_id !== undefined) payload.subject_id = updates.subject_id;
  if (updates.category !== undefined) payload.category = updates.category;
  if (updates.unit !== undefined) payload.unit = updates.unit;
  if (updates.topic !== undefined) payload.topic = updates.topic ? updates.topic.trim() : null;
  if (updates.description !== undefined) payload.description = updates.description ? updates.description.trim() : null;
  if (updates.published !== undefined) payload.published = updates.published;

  const { data, error } = await client
    .from('materials')
    .update(payload)
    .eq('id', materialId)
    .select()
    .single();

  if (error) {
    console.error('[adminEditMaterial Error]', error);
    throw new Error(error.message);
  }

  return data as DbMaterial;
}

// ----------------------------------------------------------------------------
// 2. SUBJECT MANAGEMENT
// ----------------------------------------------------------------------------

export async function adminCreateSubject(input: CreateSubjectInput): Promise<DbSubject> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase client not configured.');

  const slugId = input.id || input.name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-');

  const { data, error } = await client
    .from('subjects')
    .insert([
      {
        id: slugId,
        name: input.name.trim(),
        code: input.code.trim().toUpperCase(),
        semester: input.semester,
        branch: input.branch,
        year: input.year,
        description: input.description || null,
      },
    ])
    .select()
    .single();

  if (error) throw error;
  return data as DbSubject;
}
